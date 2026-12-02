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


def test_v0_legacy_storage_migrates_with_backup(extension_env):
    ctx, _ = extension_env
    sw = ctx.service_workers[0]
    try:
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

        res = sw.evaluate("async () => await self.MustPasteMigrations.runMigrations('update')")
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
        set_extension_rules(ctx, [], global_enabled=True)


def test_v1_rules_without_ids_or_stats_migrate_without_squashing(extension_env):
    ctx, _ = extension_env
    sw = ctx.service_workers[0]
    try:
        # Seed legacy v1 rules (no schemaVersion, no IDs, no stats/notes, plus custom extra field)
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

        res = sw.evaluate("async () => await self.MustPasteMigrations.runMigrations('update')")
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
        set_extension_rules(ctx, [], global_enabled=True)


def test_extension_update_preserves_existing_rules_and_stats(extension_env, test_server):
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    suite_page = None
    dash_page = None

    try:
        set_extension_rules(ctx, [], global_enabled=True)

        # Add rules via Dashboard UI
        dash_page = ctx.new_page()
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        dash_page.wait_for_timeout(200)

        dash_page.locator("#dash-rule-input").fill("http://127.0.0.1/*")
        dash_page.locator("#dash-note-input").fill("Keep across update")
        dash_page.locator("#dash-btn-add").click()
        dash_page.wait_for_timeout(250)

        # Trigger real paste neutralizations
        suite_page = open_suite_page(ctx, test_server)
        for sel in ("#t01", "#t04", "#t11"):
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=250)
            assert suite_page.locator(sel).input_value() == TEST_TOKEN
        suite_page.wait_for_timeout(200)

        before = sw.evaluate("async () => (await chrome.storage.local.get(['rules'])).rules")
        assert len(before) == 1
        hits_before = before[0]["neutralizedCount"]
        assert hits_before >= 3

        # Simulate extension update migration
        after = sw.evaluate("async () => await self.MustPasteMigrations.runMigrations('update')")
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

        # Add rules through Dashboard (which writes to local + mirrors to chrome.storage.sync)
        dash_page = ctx.new_page()
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        dash_page.wait_for_timeout(200)

        for pat, note in (
            ("http://127.0.0.1/*", "Local suite"),
            ("*.recovery.example", "Synced bank"),
        ):
            dash_page.locator("#dash-rule-input").fill(pat)
            dash_page.locator("#dash-note-input").fill(note)
            dash_page.locator("#dash-btn-add").click()
            dash_page.wait_for_timeout(200)

        # Wipe chrome.storage.local completely (simulating reinstall / local profile wipe)
        sw.evaluate("async () => await chrome.storage.local.clear()")

        # Run startup/install migration -> must automatically rehydrate from chrome.storage.sync!
        res = sw.evaluate("async () => await self.MustPasteMigrations.runMigrations('install')")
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
        dash_page.wait_for_timeout(200)

        # 1. Verify Export JSON payload via runtime EXPORT_DATA & button click
        exported = dash_page.evaluate(
            "() => new Promise(r => chrome.runtime.sendMessage({ type: 'EXPORT_DATA' }, r))"
        )
        assert exported["ok"] is True
        assert exported["payload"]["app"] == "MustPaste"
        assert exported["payload"]["schemaVersion"] == 2
        assert len(exported["payload"]["rules"]) == 1

        # 2. Import JSON in MERGE mode: overlapping rule A + brand new rule B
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
            dash_page.wait_for_timeout(300)

            assert dash_page.locator("#dash-io-status").is_visible()
            assert "1 added, 1 merged" in dash_page.locator("#dash-io-status").inner_text()
            assert dash_page.locator("#kpi-total").inner_text().strip() == "2"

            # Existing rule was NOT squashed: neutralizedCount stayed 12 (max of 12 and 3)!
            keep_row = dash_page.locator("#dash-rules-body tr", has_text="https://keep.example/*")
            assert keep_row.locator(".dash-rule-neutralized").inner_text().strip() == "12"
            assert keep_row.locator(".dash-rule-note").inner_text().strip() == "Updated note from import"

            # 3. Test REPLACE mode
            replace_file = pathlib.Path(tmp) / "replace.json"
            replace_file.write_text(
                json.dumps({"rules": [{"pattern": "https://only-this.example/*", "enabled": True}]}),
                encoding="utf-8",
            )
            dash_page.locator("#dash-import-mode").select_option("replace")
            dash_page.locator("#dash-import-file").set_input_files(str(replace_file))
            dash_page.wait_for_timeout(300)

            assert dash_page.locator("#kpi-total").inner_text().strip() == "1"
            assert (
                dash_page.locator("#dash-rules-body .dash-rule-pattern").first.inner_text().strip()
                == "https://only-this.example/*"
            )
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if dash_page is not None:
            dash_page.close()
