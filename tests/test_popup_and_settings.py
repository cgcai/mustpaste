"""Popup UI, telemetry counter, per-site toggle, and global toggle E2E tests."""

from __future__ import annotations

from conftest import TEST_TOKEN, open_suite_page, paste_into


def _get_tab_id_for_url(ctx, url_prefix: str) -> int:
    sw = ctx.service_workers[0]
    tab_id = sw.evaluate(
        """async (origin) => {
            const { tabStates = {} } = await chrome.storage.session.get({ tabStates: {} });
            for (const [id, st] of Object.entries(tabStates)) {
                if (st && st.origin === origin) return Number(id);
            }
            return -1;
        }""",
        url_prefix,
    )
    assert tab_id > 0, f"Could not find tab for {url_prefix}"
    return int(tab_id)


def test_popup_stats_and_toggles(extension_env, test_server):
    ctx, ext_id = extension_env
    suite_page = open_suite_page(ctx, test_server)
    popup_page = None

    try:
        # Trigger several blocked paste attempts to populate stats
        for sel in ("#t01", "#t04", "#t11", "#t16", "#t18"):
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=250)
            assert suite_page.locator(sel).input_value() == TEST_TOKEN

        suite_page.wait_for_timeout(200)
        tab_id = _get_tab_id_for_url(ctx, test_server.main_url)

        # Open extension popup targeting that tab
        popup_page = ctx.new_page()
        popup_page.goto(f"chrome-extension://{ext_id}/popup.html?tabId={tab_id}", wait_until="load")
        popup_page.wait_for_timeout(200)

        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "ACTIVE"
        assert popup_page.locator("#site-origin").inner_text().strip() == test_server.main_url
        count = int(popup_page.locator("#blocked-count").inner_text().strip())
        assert count > 0, f"Expected blocked count > 0, got {count}"
        assert popup_page.locator("#event-log .event-item").count() > 0

        # 1. Disable for THIS SITE -> live toggle without reloading suite_page
        popup_page.locator("label.switch:has(#toggle-site)").click()
        popup_page.wait_for_timeout(250)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "PAUSED"

        suite_page.bring_to_front()
        suite_page.wait_for_timeout(150)
        for sel in ("#t01", "#t04", "#t11", "#t16"):
            suite_page.locator(sel).fill("")
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=200)
            assert suite_page.locator(sel).input_value() == "", f"{sel} should block when site disabled!"

        # Reload suite_page -> per-site disable must persist
        suite_page.reload(wait_until="load")
        suite_page.wait_for_timeout(200)
        paste_into(suite_page, suite_page.locator("#t01"), TEST_TOKEN, wait_ms=200)
        assert suite_page.locator("#t01").input_value() == ""

        # 2. Re-enable for THIS SITE -> traps immediately unblock again
        popup_page.bring_to_front()
        popup_page.reload(wait_until="load")
        popup_page.wait_for_timeout(150)
        popup_page.locator("label.switch:has(#toggle-site)").click()
        popup_page.wait_for_timeout(250)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "ACTIVE"

        suite_page.bring_to_front()
        suite_page.wait_for_timeout(150)
        for sel in ("#t01", "#t04", "#t11", "#t16"):
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=200)
            assert suite_page.locator(sel).input_value() == TEST_TOKEN

        # 3. Disable GLOBALLY -> traps block again
        popup_page.bring_to_front()
        popup_page.locator("label.switch:has(#toggle-global)").click()
        popup_page.wait_for_timeout(250)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "PAUSED"

        suite_page.bring_to_front()
        suite_page.wait_for_timeout(150)
        suite_page.locator("#t01").fill("")
        paste_into(suite_page, suite_page.locator("#t01"), TEST_TOKEN, wait_ms=200)
        assert suite_page.locator("#t01").input_value() == ""

        # 4. Re-enable GLOBALLY -> traps unblock again (leave clean state)
        popup_page.bring_to_front()
        popup_page.locator("label.switch:has(#toggle-global)").click()
        popup_page.wait_for_timeout(250)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "ACTIVE"

        suite_page.bring_to_front()
        suite_page.wait_for_timeout(150)
        paste_into(suite_page, suite_page.locator("#t01"), TEST_TOKEN, wait_ms=200)
        assert suite_page.locator("#t01").input_value() == TEST_TOKEN
    finally:
        # Ensure globalEnabled is restored even if an assertion fails
        try:
            sw = ctx.service_workers[0]
            sw.evaluate("chrome.storage.local.set({ globalEnabled: true, disabledOrigins: [] })")
        except Exception:
            pass
        if popup_page is not None:
            popup_page.close()
        suite_page.close()
