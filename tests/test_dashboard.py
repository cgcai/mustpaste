"""Full-page Rules Dashboard E2E tests: KPIs, usage tracking, CRUD, search/filter/sort, collision tester."""

from __future__ import annotations

from conftest import (
    TEST_TOKEN,
    get_registered_scripts,
    open_suite_page,
    paste_into,
    set_extension_rules,
)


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

        # Trigger real visits + neutralized paste attempts on http://127.0.0.1/*
        suite_page = open_suite_page(ctx, test_server)
        for sel in ("#t01", "#t04", "#t11"):
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=250)
            assert suite_page.locator(sel).input_value() == TEST_TOKEN
        suite_page.wait_for_timeout(200)

        # Open Rules Dashboard
        dash_page = ctx.new_page()
        dash_page.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        dash_page.wait_for_timeout(250)

        assert dash_page.locator("#kpi-total").inner_text().strip() == "3"
        assert "2 enabled · 1 disabled" in dash_page.locator("#kpi-enabled-sub").inner_text().strip()
        assert int(dash_page.locator("#kpi-neutralized").inner_text().strip()) >= 3
        assert dash_page.locator("#kpi-used").inner_text().strip() == "1"
        assert dash_page.locator("#kpi-unused").inner_text().strip() == "2"

        local_row = dash_page.locator("#dash-rules-body tr", has_text="http://127.0.0.1/*")
        assert local_row.locator(".usage-pill").inner_text().strip() == "Used"
        initial_hits = int(local_row.locator(".dash-rule-neutralized").inner_text().strip())
        assert initial_hits >= 3

        unused_row = dash_page.locator("#dash-rules-body tr", has_text="*://*.unused-one.example/*")
        assert unused_row.locator(".usage-pill").inner_text().strip() == "Unused"
        assert unused_row.locator(".dash-rule-neutralized").inner_text().strip() == "0"

        # Add invalid rule -> error shown
        dash_page.locator("#dash-rule-input").fill("ftp://bad.example/*")
        dash_page.locator("#dash-btn-add").click()
        dash_page.wait_for_timeout(150)
        assert dash_page.locator("#dash-rule-error").is_visible()

        # Add valid rule with note
        dash_page.locator("#dash-rule-input").fill("*.portal.example")
        dash_page.locator("#dash-note-input").fill("HR portal")
        dash_page.locator("#dash-btn-add").click()
        dash_page.wait_for_timeout(250)
        assert dash_page.locator("#dash-rule-error").is_hidden()
        assert dash_page.locator("#kpi-total").inner_text().strip() == "4"
        portal_row = dash_page.locator("#dash-rules-body tr", has_text="*://*.portal.example/*")
        assert portal_row.locator(".dash-rule-note").inner_text().strip() == "HR portal"

        # Edit http://127.0.0.1/* inline -> pattern & note update while PRESERVING neutralizedCount!
        edit_row = dash_page.locator('#dash-rules-body tr[data-rule-id="r-local"]')
        edit_row.locator(".dash-btn-edit").click()
        edit_row.locator(".dash-edit-pattern").fill("*://127.0.0.1/*")
        edit_row.locator(".dash-edit-note").fill("Local test suite")
        edit_row.locator(".dash-btn-save").click()
        dash_page.wait_for_timeout(300)

        edited_row = dash_page.locator("#dash-rules-body tr", has_text="*://127.0.0.1/*")
        assert edited_row.count() == 1
        assert edited_row.locator(".dash-rule-note").inner_text().strip() == "Local test suite"
        assert int(edited_row.locator(".dash-rule-neutralized").inner_text().strip()) == initial_hits

        registered = get_registered_scripts(ctx)
        assert any("*://127.0.0.1/*" in s["matches"] for s in registered)

        # Toggle & Delete portal rule
        portal_row = dash_page.locator("#dash-rules-body tr", has_text="*://*.portal.example/*")
        portal_row.locator(".dash-rule-toggle").uncheck()
        dash_page.wait_for_timeout(200)
        assert "2 enabled · 2 disabled" in dash_page.locator("#kpi-enabled-sub").inner_text().strip()

        portal_row.locator(".dash-btn-delete").click()
        dash_page.wait_for_timeout(250)
        assert dash_page.locator("#kpi-total").inner_text().strip() == "3"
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
        dash_page.wait_for_timeout(250)

        def visible_patterns() -> list[str]:
            loc = dash_page.locator("#dash-rules-body .dash-rule-pattern")
            return [loc.nth(i).inner_text().strip() for i in range(loc.count())]

        # Default sort: neutralized_desc
        assert visible_patterns() == [
            "*://*.bank.example/*",
            "https://login.bank.example/*",
            "https://zeta.disabled.example/*",
            "https://alpha.unused.example/*",
            "https://docs.work.example/*",
        ]

        # Sort: pattern_asc
        dash_page.locator("#dash-sort").select_option("pattern_asc")
        assert visible_patterns()[0] == "*://*.bank.example/*"
        assert visible_patterns()[-1] == "https://zeta.disabled.example/*"

        # Sort: pattern_desc
        dash_page.locator("#dash-sort").select_option("pattern_desc")
        assert visible_patterns()[0] == "https://zeta.disabled.example/*"

        # Sort: created_desc (newest first -> r5)
        dash_page.locator("#dash-sort").select_option("created_desc")
        assert visible_patterns()[0] == "https://zeta.disabled.example/*"

        # Sort: created_asc (oldest first -> r1)
        dash_page.locator("#dash-sort").select_option("created_asc")
        assert visible_patterns()[0] == "*://*.bank.example/*"

        # Filter by status: disabled
        dash_page.locator("#dash-filter-status").select_option("disabled")
        assert visible_patterns() == ["https://zeta.disabled.example/*"]

        # Filter by status: enabled
        dash_page.locator("#dash-filter-status").select_option("enabled")
        assert len(visible_patterns()) == 4
        dash_page.locator("#dash-filter-status").select_option("all")

        # Filter by usage: used / matched / unused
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

        # Search by pattern & by note
        dash_page.locator("#dash-search").fill("bank.example")
        assert len(visible_patterns()) == 2
        dash_page.locator("#dash-search").fill("Internal wiki")
        assert visible_patterns() == ["https://docs.work.example/*"]
        dash_page.locator("#dash-search").fill("")

        # URL Collision Tester: https://login.bank.example/auth collides on 2 enabled rules
        dash_page.locator("#dash-url-tester").fill("https://login.bank.example/auth")
        summary = dash_page.locator("#dash-url-tester-summary").inner_text().lower()
        assert "2 enabled rules match" in summary and "collision" in summary
        assert dash_page.locator("#dash-rules-body tr.row-url-match").count() == 2
        assert dash_page.locator("#dash-rules-body tr.row-url-collision").count() == 2
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if dash_page is not None:
            dash_page.close()
