"""Tests verifying user rules and stats are preserved across extension updates, migrations, wipes, and import/export."""

from __future__ import annotations

import json
import pathlib
import tempfile

from conftest import (
    TEST_TOKEN,
    get_registered_scripts,
    open_suite_page,
    paste_into,
    set_extension_rules,
)
from playwright.sync_api import expect


def _run_migrations_via_ui(dash_page, reason: str = "update") -> dict:
    """Invoke RUN_MIGRATIONS via authorized extension UI RPC (no production test globals)."""
    res = dash_page.evaluate(
        "async (reason) => await chrome.runtime.sendMessage({ type: 'RUN_MIGRATIONS', reason })",
        reason,
    )
    assert res and res.get("ok") is True, f"RUN_MIGRATIONS failed: {res}"
    return res


def test_v0_legacy_storage_migrates_with_backup(extension_env):
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    dash_page = ctx.new_page()
    try:
        # Open dashboard BEFORE seeding legacy storage so its initial refresh doesn't race the seed
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        expect(dash_page.locator("#kpi-total")).to_be_visible()

        sw.evaluate(
            """async () => {
                await chrome.storage.local.clear();
                if (chrome.storage.sync) await chrome.storage.sync.clear();
                await chrome.storage.local.set({
                    globalEnabled: true,
                    disabledOrigins: ['https://old-bank.example'],
                });
            }"""
        )

        res = _run_migrations_via_ui(dash_page, "update")
        assert res["schemaVersion"] == 2
        assert res["rules"] == []

        stored = sw.evaluate("async () => await chrome.storage.local.get(null)")
        assert stored["schemaVersion"] == 2
        assert stored["rules"] == []
        assert len(stored["storageBackups"]) >= 1
        assert stored["storageBackups"][0]["fromVersion"] == 0
        assert stored["storageBackups"][0]["data"]["disabledOrigins"] == [
            "https://old-bank.example"
        ]
    finally:
        dash_page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_v1_rules_without_ids_or_stats_migrate_without_squashing(extension_env):
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    dash_page = ctx.new_page()
    try:
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        expect(dash_page.locator("#kpi-total")).to_be_visible()

        sw.evaluate(
            """async () => {
                await chrome.storage.local.clear();
                if (chrome.storage.sync) await chrome.storage.sync.clear();
                await chrome.storage.local.set({
                    globalEnabled: true,
                    rules: [
                        { pattern: 'http://127.0.0.1/*', enabled: true, customTag: 'keep-me' },
                        { pattern: '*://*.bank.example/*', enabled: true },
                        { pattern: 'https://paused.example/*', enabled: false },
                    ],
                });
            }"""
        )

        res = _run_migrations_via_ui(dash_page, "update")
        assert res["schemaVersion"] == 2
        assert len(res["rules"]) == 3

        ids = [r["id"] for r in res["rules"]]
        assert len(set(ids)) == 3, f"Expected 3 distinct IDs, got {ids}"

        by_pat = {r["pattern"]: r for r in res["rules"]}
        assert by_pat["http://127.0.0.1/*"]["customTag"] == "keep-me"
        assert by_pat["http://127.0.0.1/*"]["neutralizedCount"] == 0
        assert by_pat["https://paused.example/*"]["enabled"] is False

        stored = sw.evaluate("async () => await chrome.storage.local.get(['storageBackups'])")
        assert len(stored["storageBackups"]) >= 1
        assert len(stored["storageBackups"][0]["data"]["rules"]) == 3

        registered = get_registered_scripts(ctx)
        assert {s["id"] for s in registered} == {"mustpaste-main", "mustpaste-bridge"}
        assert sorted(registered[0]["matches"]) == ["*://*.bank.example/*", "http://127.0.0.1/*"]
    finally:
        dash_page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_extension_update_preserves_existing_rules_and_stats(extension_env, test_server):
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    suite_page = None
    dash_page = None

    try:
        set_extension_rules(ctx, [], global_enabled=True)

        dash_page = ctx.new_page()
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        expect(dash_page.locator("#kpi-total")).to_have_text("0")

        dash_page.locator("#dash-rule-input").fill("http://127.0.0.1/*")
        dash_page.locator("#dash-note-input").fill("Keep across update")
        dash_page.locator("#dash-btn-add").click()
        expect(dash_page.locator("#kpi-total")).to_have_text("1")

        suite_page = open_suite_page(ctx, test_server)
        for sel in ("#t01", "#t04", "#t11"):
            el = suite_page.locator(sel)
            paste_into(suite_page, el, TEST_TOKEN, wait_ms=0)
            expect(el).to_have_value(TEST_TOKEN)

        dash_page.bring_to_front()
        expect(dash_page.locator("#kpi-neutralized")).not_to_have_text("0")

        before = sw.evaluate("async () => (await chrome.storage.local.get(['rules'])).rules")
        assert len(before) == 1
        hits_before = before[0]["neutralizedCount"]
        assert hits_before >= 3

        after = _run_migrations_via_ui(dash_page, "update")
        assert len(after["rules"]) == 1
        assert after["rules"][0]["pattern"] == "http://127.0.0.1/*"
        assert after["rules"][0]["note"] == "Keep across update"
        assert after["rules"][0]["neutralizedCount"] == hits_before
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if suite_page is not None:
            suite_page.close()
        if dash_page is not None:
            dash_page.close()


def test_sync_mirror_recovers_rules_after_local_storage_wipe(extension_env):
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    dash_page = None

    try:
        set_extension_rules(ctx, [], global_enabled=True)

        dash_page = ctx.new_page()
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        expect(dash_page.locator("#kpi-total")).to_have_text("0")

        for idx, (pat, note) in enumerate(
            (("http://127.0.0.1/*", "Local suite"), ("*.recovery.example", "Synced bank")),
            start=1,
        ):
            dash_page.locator("#dash-rule-input").fill(pat)
            dash_page.locator("#dash-note-input").fill(note)
            dash_page.locator("#dash-btn-add").click()
            expect(dash_page.locator("#dash-rule-input")).to_have_value("")
            expect(dash_page.locator("#kpi-total")).to_have_text(str(idx))

        sw.evaluate("async () => await chrome.storage.local.clear()")

        res = _run_migrations_via_ui(dash_page, "install")
        assert res["rehydratedFromSync"] is True
        recovered = {r["pattern"]: r for r in res["rules"]}
        assert set(recovered.keys()) == {"http://127.0.0.1/*", "*://*.recovery.example/*"}
        assert recovered["*://*.recovery.example/*"]["note"] == "Synced bank"

        registered = get_registered_scripts(ctx)
        assert sorted(registered[0]["matches"]) == ["*://*.recovery.example/*", "http://127.0.0.1/*"]
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if dash_page is not None:
            dash_page.close()


def test_dashboard_export_and_import_merge_preserves_existing_rules(extension_env):
    ctx, ext_id = extension_env
    dash_page = None

    try:
        set_extension_rules(
            ctx,
            [
                {
                    "id": "r-existing",
                    "pattern": "https://keep.example/*",
                    "note": "Original note",
                    "enabled": True,
                    "createdAt": 1000,
                    "neutralizedCount": 12,
                    "matchCount": 8,
                    "lastMatchedAt": 5000,
                    "lastNeutralizedAt": 5000,
                }
            ],
            global_enabled=True,
        )

        dash_page = ctx.new_page()
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        expect(dash_page.locator("#kpi-total")).to_have_text("1")

        exported = dash_page.evaluate(
            "() => new Promise(r => chrome.runtime.sendMessage({ type: 'EXPORT_DATA' }, r))"
        )
        assert exported["ok"] is True
        assert exported["payload"]["app"] == "MustPaste"
        assert exported["payload"]["schemaVersion"] == 2
        assert len(exported["payload"]["rules"]) == 1

        import_payload = {
            "app": "MustPaste",
            "schemaVersion": 2,
            "rules": [
                {
                    "pattern": "https://keep.example/*",
                    "note": "Updated note from import",
                    "enabled": True,
                    "neutralizedCount": 3,
                },
                {
                    "pattern": "*.imported.example",
                    "note": "Brand new rule",
                    "enabled": True,
                },
            ],
        }

        with tempfile.TemporaryDirectory() as tmp:
            import_file = pathlib.Path(tmp) / "backup.json"
            import_file.write_text(json.dumps(import_payload), encoding="utf-8")

            dash_page.locator("#dash-import-mode").select_option("merge")
            dash_page.locator("#dash-import-file").set_input_files(str(import_file))

            expect(dash_page.locator("#dash-io-status")).to_be_visible()
            expect(dash_page.locator("#dash-io-status")).to_contain_text("1 added, 1 merged")
            expect(dash_page.locator("#kpi-total")).to_have_text("2")

            keep_row = dash_page.locator("#dash-rules-body tr", has_text="https://keep.example/*")
            expect(keep_row.locator(".dash-rule-neutralized")).to_have_text("12")
            expect(keep_row.locator(".dash-rule-note")).to_have_text("Updated note from import")

            replace_file = pathlib.Path(tmp) / "replace.json"
            replace_file.write_text(
                json.dumps({"rules": [{"pattern": "https://only-this.example/*", "enabled": True}]}),
                encoding="utf-8",
            )
            dash_page.locator("#dash-import-mode").select_option("replace")
            dash_page.locator("#dash-import-file").set_input_files(str(replace_file))

            expect(dash_page.locator("#kpi-total")).to_have_text("1")
            expect(dash_page.locator("#dash-rules-body .dash-rule-pattern").first).to_have_text(
                "https://only-this.example/*"
            )
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if dash_page is not None:
            dash_page.close()
