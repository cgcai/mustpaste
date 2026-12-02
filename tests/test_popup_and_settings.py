"""Popup UI, opt-in rule management, telemetry counter, and global pause E2E tests."""

from __future__ import annotations

from conftest import (
    TEST_TOKEN,
    assert_injected,
    assert_not_injected,
    get_registered_scripts,
    open_suite_page,
    paste_into,
    set_extension_rules,
)


def _get_tab_id_for_url(ctx, url_prefix: str) -> int:
    sw = ctx.service_workers[0]
    tab_id = sw.evaluate(
        """async (prefix) => {
            const tabs = await chrome.tabs.query({});
            const match = tabs.find(t => t.url && t.url.startsWith(prefix));
            return match ? match.id : -1;
        }""",
        url_prefix,
    )
    assert tab_id > 0, f"Could not find tab for {url_prefix}"
    return int(tab_id)


def test_popup_opt_in_rules_stats_and_toggles(extension_env, test_server):
    ctx, ext_id = extension_env
    set_extension_rules(ctx, [], global_enabled=True)

    suite_page = open_suite_page(ctx, test_server)
    popup_page = None

    try:
        # 1. Opt-in default: ZERO injection, traps block
        assert_not_injected(suite_page)
        paste_into(suite_page, suite_page.locator("#t01"), TEST_TOKEN, wait_ms=200)
        assert suite_page.locator("#t01").input_value() == ""

        tab_id = _get_tab_id_for_url(ctx, test_server.main_url)

        # 2. Open popup -> should show INACTIVE and 0 rules
        popup_page = ctx.new_page()
        popup_page.goto(f"chrome-extension://{ext_id}/popup.html?tabId={tab_id}", wait_until="load")
        popup_page.wait_for_timeout(200)

        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "INACTIVE"
        assert popup_page.locator("#rule-count").inner_text().strip() == "0"
        assert "not injected" in popup_page.locator("#site-match-status").inner_text().lower()

        # 3. Click "+ Enable for this site" -> registers rule & injects into current tab immediately
        popup_page.locator("#btn-site-action").click()
        popup_page.wait_for_timeout(300)

        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "ACTIVE"
        assert popup_page.locator("#rule-count").inner_text().strip() == "1"
        assert popup_page.locator("#rules-list .rule-pattern").first.inner_text().strip() == "http://127.0.0.1/*"

        registered = get_registered_scripts(ctx)
        assert {s["id"] for s in registered} == {"mustpaste-main", "mustpaste-bridge"}
        assert all(s["matches"] == ["http://127.0.0.1/*"] for s in registered)

        # Switch to suite_page WITHOUT reload -> immediate injection unblocks traps
        suite_page.bring_to_front()
        suite_page.wait_for_timeout(150)
        for sel in ("#t01", "#t04", "#t11"):
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=250)
            assert suite_page.locator(sel).input_value() == TEST_TOKEN

        # Reload suite_page -> full document_start injection + telemetry counter updates
        suite_page.reload(wait_until="load")
        suite_page.wait_for_timeout(200)
        assert_injected(suite_page)
        for sel in ("#t01", "#t04", "#t11", "#t16", "#t18"):
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=280)
            assert suite_page.locator(sel).input_value() == TEST_TOKEN

        popup_page.bring_to_front()
        popup_page.reload(wait_until="load")
        popup_page.wait_for_timeout(200)
        assert int(popup_page.locator("#blocked-count").inner_text().strip()) > 0
        assert popup_page.locator("#event-log .event-item").count() > 0

        # 4. Custom rule input validation & normalization
        popup_page.locator("#rule-input").fill("ftp://bad.example/*")
        popup_page.locator("#btn-add-rule").click()
        popup_page.wait_for_timeout(150)
        assert popup_page.locator("#rule-error").is_visible()

        popup_page.locator("#rule-input").fill("*.example.org")
        popup_page.locator("#btn-add-rule").click()
        popup_page.wait_for_timeout(250)
        assert popup_page.locator("#rule-error").is_hidden()
        assert popup_page.locator("#rule-count").inner_text().strip() == "2"
        patterns = [
            popup_page.locator("#rules-list .rule-pattern").nth(i).inner_text().strip()
            for i in range(popup_page.locator("#rules-list .rule-pattern").count())
        ]
        assert "*://*.example.org/*" in patterns

        # Delete the custom *.example.org rule
        custom_row = popup_page.locator("#rules-list .rule-item", has_text="*://*.example.org/*")
        custom_row.locator(".rule-delete").click()
        popup_page.wait_for_timeout(250)
        assert popup_page.locator("#rule-count").inner_text().strip() == "1"

        # 5. Global Master Switch -> Pause unregisters all scripts
        popup_page.locator("label.switch:has(#toggle-global)").click()
        popup_page.wait_for_timeout(300)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "PAUSED"
        assert get_registered_scripts(ctx) == []

        suite_page.bring_to_front()
        suite_page.wait_for_timeout(150)
        suite_page.locator("#t01").fill("")
        paste_into(suite_page, suite_page.locator("#t01"), TEST_TOKEN, wait_ms=200)
        assert suite_page.locator("#t01").input_value() == ""

        suite_page.reload(wait_until="load")
        suite_page.wait_for_timeout(150)
        assert_not_injected(suite_page)

        # Resume Global Master Switch
        popup_page.bring_to_front()
        popup_page.locator("label.switch:has(#toggle-global)").click()
        popup_page.wait_for_timeout(300)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "ACTIVE"
        assert len(get_registered_scripts(ctx)) == 2

        # 6. Click "Disable for this site" -> unregisters rule & restores zero injection on reload
        popup_page.locator("#btn-site-action").click()
        popup_page.wait_for_timeout(300)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "INACTIVE"
        assert get_registered_scripts(ctx) == []

        suite_page.bring_to_front()
        suite_page.reload(wait_until="load")
        suite_page.wait_for_timeout(150)
        assert_not_injected(suite_page)
        paste_into(suite_page, suite_page.locator("#t01"), TEST_TOKEN, wait_ms=200)
        assert suite_page.locator("#t01").input_value() == ""
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if popup_page is not None:
            popup_page.close()
        suite_page.close()
