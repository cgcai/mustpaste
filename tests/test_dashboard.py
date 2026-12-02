"""Full-page Rules Dashboard E2E tests: KPIs, usage tracking, CRUD, keyboard UX, search/filter/sort, collision tester."""

from __future__ import annotations

from conftest import (
    TEST_TOKEN,
    get_registered_scripts,
    open_suite_page,
    paste_into,
    set_extension_rules,
)
from playwright.sync_api import expect


def test_dashboard_kpis_real_usage_tracking_and_crud(extension_env, test_server):
    ctx, ext_id = extension_env
    suite_page = None
    dash_page = None

    try:
        set_extension_rules(
            ctx,
            [
                {"id": "r-local", "pattern": "http://127.0.0.1/*", "enabled": True, "createdAt": 1000},
                {"id": "r-unused", "pattern": "*://*.unused-one.example/*", "enabled": True, "createdAt": 2000},
                {"id": "r-disabled", "pattern": "https://disabled.example/*", "enabled": False, "createdAt": 3000},
            ],
            global_enabled=True,
        )

        suite_page = open_suite_page(ctx, test_server)
        for sel in ("#t01", "#t04", "#t11"):
            el = suite_page.locator(sel)
            paste_into(suite_page, el, TEST_TOKEN, wait_ms=0)
            expect(el).to_have_value(TEST_TOKEN)

        dash_page = ctx.new_page()
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")

        expect(dash_page.locator("#kpi-total")).to_have_text("3")
        expect(dash_page.locator("#kpi-enabled-sub")).to_contain_text("2 enabled · 1 disabled")
        expect(dash_page.locator("#kpi-used")).to_have_text("1")
        expect(dash_page.locator("#kpi-unused")).to_have_text("2")
        assert int(dash_page.locator("#kpi-neutralized").inner_text().strip()) >= 3

        local_row = dash_page.locator("#dash-rules-body tr", has_text="http://127.0.0.1/*")
        expect(local_row.locator(".usage-pill")).to_have_text("Used")
        expect(local_row.locator(".dash-rule-toggle")).to_have_attribute("aria-label", "Toggle rule http://127.0.0.1/*")
        initial_hits = int(local_row.locator(".dash-rule-neutralized").inner_text().strip())
        assert initial_hits >= 3

        unused_row = dash_page.locator("#dash-rules-body tr", has_text="*://*.unused-one.example/*")
        expect(unused_row.locator(".usage-pill")).to_have_text("Unused")
        expect(unused_row.locator(".dash-rule-neutralized")).to_have_text("0")

        # Add invalid rule -> error shown
        dash_page.locator("#dash-rule-input").fill("ftp://bad.example/*")
        dash_page.locator("#dash-btn-add").click()
        expect(dash_page.locator("#dash-rule-error")).to_be_visible()

        # Add valid rule with note
        dash_page.locator("#dash-rule-input").fill("*.portal.example")
        dash_page.locator("#dash-note-input").fill("HR portal")
        dash_page.locator("#dash-btn-add").click()
        expect(dash_page.locator("#dash-rule-error")).to_be_hidden()
        expect(dash_page.locator("#kpi-total")).to_have_text("4")
        portal_row = dash_page.locator("#dash-rules-body tr", has_text="*://*.portal.example/*")
        expect(portal_row.locator(".dash-rule-note")).to_have_text("HR portal")

        # Inline edit keyboard UX: Escape cancels, Enter saves while PRESERVING neutralizedCount!
        edit_row = dash_page.locator('#dash-rules-body tr[data-rule-id="r-local"]')
        edit_row.locator(".dash-btn-edit").click()
        expect(edit_row.locator(".dash-edit-pattern")).to_be_focused()
        edit_row.locator(".dash-edit-pattern").press("Escape")
        expect(edit_row.locator(".dash-edit-pattern")).to_have_count(0)

        edit_row.locator(".dash-btn-edit").click()
        edit_row.locator(".dash-edit-pattern").fill("*://127.0.0.1/*")
        edit_row.locator(".dash-edit-note").fill("Local test suite")
        edit_row.locator(".dash-edit-note").press("Enter")

        edited_row = dash_page.locator("#dash-rules-body tr", has_text="*://127.0.0.1/*")
        expect(edited_row).to_have_count(1)
        expect(edited_row.locator(".dash-rule-note")).to_have_text("Local test suite")
        expect(edited_row.locator(".dash-rule-neutralized")).to_have_text(str(initial_hits))

        registered = get_registered_scripts(ctx)
        assert any("*://127.0.0.1/*" in s["matches"] for s in registered)

        # Toggle & Delete portal rule
        portal_row = dash_page.locator("#dash-rules-body tr", has_text="*://*.portal.example/*")
        portal_row.locator(".dash-rule-toggle").uncheck()
        expect(dash_page.locator("#kpi-enabled-sub")).to_contain_text("2 enabled · 2 disabled")

        portal_row.locator(".dash-btn-delete").click()
        expect(dash_page.locator("#kpi-total")).to_have_text("3")
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if dash_page is not None:
            dash_page.close()
        if suite_page is not None:
            suite_page.close()


def test_dashboard_search_filter_sort_and_url_tester(extension_env):
    ctx, ext_id = extension_env
    dash_page = None

    try:
        now = 1_700_000_000_000
        set_extension_rules(
            ctx,
            [
                {
                    "id": "r1",
                    "pattern": "*://*.bank.example/*",
                    "note": "Primary bank wildcard",
                    "enabled": True,
                    "createdAt": now - 50000,
                    "neutralizedCount": 25,
                    "matchCount": 10,
                    "lastMatchedAt": now - 1000,
                    "lastNeutralizedAt": now - 1000,
                },
                {
                    "id": "r2",
                    "pattern": "https://login.bank.example/*",
                    "note": "Specific login page",
                    "enabled": True,
                    "createdAt": now - 40000,
                    "neutralizedCount": 5,
                    "matchCount": 8,
                    "lastMatchedAt": now - 500,
                    "lastNeutralizedAt": now - 500,
                },
                {
                    "id": "r3",
                    "pattern": "https://docs.work.example/*",
                    "note": "Internal wiki",
                    "enabled": True,
                    "createdAt": now - 30000,
                    "neutralizedCount": 0,
                    "matchCount": 4,
                    "lastMatchedAt": now - 2000,
                    "lastNeutralizedAt": None,
                },
                {
                    "id": "r4",
                    "pattern": "https://alpha.unused.example/*",
                    "note": "Old signup form",
                    "enabled": True,
                    "createdAt": now - 20000,
                    "neutralizedCount": 0,
                    "matchCount": 0,
                    "lastMatchedAt": None,
                    "lastNeutralizedAt": None,
                },
                {
                    "id": "r5",
                    "pattern": "https://zeta.disabled.example/*",
                    "note": "Temporarily off",
                    "enabled": False,
                    "createdAt": now - 10000,
                    "neutralizedCount": 2,
                    "matchCount": 3,
                    "lastMatchedAt": now - 9000,
                    "lastNeutralizedAt": now - 9000,
                },
            ],
            global_enabled=True,
        )

        dash_page = ctx.new_page()
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        expect(dash_page.locator("#kpi-total")).to_have_text("5")

        def visible_patterns() -> list[str]:
            loc = dash_page.locator("#dash-rules-body .dash-rule-pattern")
            return [loc.nth(i).inner_text().strip() for i in range(loc.count())]

        assert visible_patterns() == [
            "*://*.bank.example/*",
            "https://login.bank.example/*",
            "https://zeta.disabled.example/*",
            "https://alpha.unused.example/*",
            "https://docs.work.example/*",
        ]

        dash_page.locator("#dash-sort").select_option("pattern_asc")
        assert visible_patterns()[0] == "*://*.bank.example/*"
        assert visible_patterns()[-1] == "https://zeta.disabled.example/*"

        dash_page.locator("#dash-sort").select_option("pattern_desc")
        assert visible_patterns()[0] == "https://zeta.disabled.example/*"

        dash_page.locator("#dash-sort").select_option("created_desc")
        assert visible_patterns()[0] == "https://zeta.disabled.example/*"

        dash_page.locator("#dash-sort").select_option("created_asc")
        assert visible_patterns()[0] == "*://*.bank.example/*"

        dash_page.locator("#dash-filter-status").select_option("disabled")
        assert visible_patterns() == ["https://zeta.disabled.example/*"]

        dash_page.locator("#dash-filter-status").select_option("enabled")
        assert len(visible_patterns()) == 4
        dash_page.locator("#dash-filter-status").select_option("all")

        dash_page.locator("#dash-filter-usage").select_option("used")
        assert set(visible_patterns()) == {
            "*://*.bank.example/*",
            "https://login.bank.example/*",
            "https://zeta.disabled.example/*",
        }

        dash_page.locator("#dash-filter-usage").select_option("matched")
        assert visible_patterns() == ["https://docs.work.example/*"]

        dash_page.locator("#dash-filter-usage").select_option("unused")
        assert visible_patterns() == ["https://alpha.unused.example/*"]
        dash_page.locator("#dash-filter-usage").select_option("all")

        dash_page.locator("#dash-search").fill("bank.example")
        assert len(visible_patterns()) == 2
        dash_page.locator("#dash-search").fill("Internal wiki")
        assert visible_patterns() == ["https://docs.work.example/*"]
        dash_page.locator("#dash-search").fill("")

        dash_page.locator("#dash-url-tester").fill("https://login.bank.example/auth")
        expect(dash_page.locator("#dash-url-tester-summary")).to_contain_text("2 enabled rules match")
        expect(dash_page.locator("#dash-rules-body tr.row-url-match")).to_have_count(2)
        expect(dash_page.locator("#dash-rules-body tr.row-url-collision")).to_have_count(2)
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if dash_page is not None:
            dash_page.close()
