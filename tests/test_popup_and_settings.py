"""Site-scoped popup UI, collision detection, inline edit/delete, and global switch E2E tests."""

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


def test_popup_site_scoped_matching_collisions_edit_and_toggles(extension_env, test_server):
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

        # 2. Open popup -> INACTIVE, 0 matching rules, 0 total rules
        popup_page = ctx.new_page()
        popup_page.goto(f"chrome-extension://{ext_id}/popup.html?tabId={tab_id}", wait_until="load")
        popup_page.wait_for_timeout(200)

        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "INACTIVE"
        assert popup_page.locator("#matching-count").inner_text().strip() == "0"
        assert popup_page.locator("#collision-pill").is_hidden()
        assert popup_page.locator("#btn-manage-all").inner_text().strip() == "Open Rules Dashboard →"

        # Clicking the Manage/Dashboard button with 0 rules MUST open dashboard.html (not a no-op!)
        with ctx.expect_page(timeout=5000) as dash_page_info:
            popup_page.locator("#btn-manage-all").click()
        opened_dash = dash_page_info.value
        opened_dash.wait_for_load_state("load")
        assert opened_dash.url == f"chrome-extension://{ext_id}/dashboard.html"
        assert opened_dash.locator("#kpi-total").inner_text().strip() == "0"
        opened_dash.close()
        popup_page.bring_to_front()

        # 3. Click "+ Enable for this site" -> adds http://127.0.0.1/* and injects immediately
        popup_page.locator("#btn-site-action").click()
        popup_page.wait_for_timeout(300)

        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "ACTIVE"
        assert popup_page.locator("#matching-count").inner_text().strip() == "1"
        assert (
            popup_page.locator("#matching-rules-list .rule-pattern").first.inner_text().strip()
            == "http://127.0.0.1/*"
        )

        # Immediate injection works without reload
        suite_page.bring_to_front()
        suite_page.wait_for_timeout(150)
        for sel in ("#t01", "#t04", "#t11"):
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=250)
            assert suite_page.locator(sel).input_value() == TEST_TOKEN

        # Reload suite_page -> full document_start injection + per-rule usage increments
        suite_page.reload(wait_until="load")
        suite_page.wait_for_timeout(200)
        assert_injected(suite_page)
        for sel in ("#t01", "#t04", "#t11", "#t16", "#t18"):
            paste_into(suite_page, suite_page.locator(sel), TEST_TOKEN, wait_ms=280)
            assert suite_page.locator(sel).input_value() == TEST_TOKEN

        # 4. Add a colliding rule (*://127.0.0.1/*) AND an unrelated rule (*://*.unrelated.example/*)
        sw = ctx.service_workers[0]
        sw.evaluate(
            """async () => {
                const { rules = [] } = await chrome.storage.local.get({ rules: [] });
                rules.push(
                    { id: 'r-collide', pattern: '*://127.0.0.1/*', enabled: true, createdAt: Date.now() },
                    { id: 'r-unrelated', pattern: '*://*.unrelated.example/*', enabled: true, createdAt: Date.now() }
                );
                await chrome.storage.local.set({ rules });
            }"""
        )
        popup_page.bring_to_front()
        popup_page.reload(wait_until="load")
        popup_page.wait_for_timeout(250)

        # Popup MUST show ONLY the 2 colliding rules for this site (NOT the unrelated rule!)
        assert popup_page.locator("#matching-count").inner_text().strip() == "2"
        assert popup_page.locator("#matching-rules-list .rule-item").count() == 2
        shown_patterns = [
            popup_page.locator("#matching-rules-list .rule-pattern").nth(i).inner_text().strip()
            for i in range(2)
        ]
        assert set(shown_patterns) == {"http://127.0.0.1/*", "*://127.0.0.1/*"}
        assert "*://*.unrelated.example/*" not in shown_patterns
        assert popup_page.locator("#collision-pill").is_visible()
        assert "2 overlapping" in popup_page.locator("#collision-pill").inner_text().lower()
        assert "3 rules" in popup_page.locator("#btn-manage-all").inner_text().lower()

        # Usage chip on http://127.0.0.1/* reflects neutralized count > 0
        main_row = popup_page.locator("#matching-rules-list .rule-item", has_text="http://127.0.0.1/*")
        assert "neutralized" in main_row.locator(".usage-chip").inner_text().lower()
        assert int(popup_page.locator("#blocked-count").inner_text().strip()) > 0

        # 5. Inline Edit & Delete of colliding rule inside popup
        collide_row = popup_page.locator("#matching-rules-list .rule-item", has_text="*://127.0.0.1/*")
        collide_row.locator(".rule-edit").click()
        collide_row.locator(".rule-edit-input").fill("http://127.0.0.1/?*")
        collide_row.locator(".rule-edit-save").click()
        popup_page.wait_for_timeout(250)

        edited_row = popup_page.locator("#matching-rules-list .rule-item", has_text="http://127.0.0.1/?*")
        assert edited_row.count() == 1
        edited_row.locator(".rule-delete").click()
        popup_page.wait_for_timeout(250)
        assert popup_page.locator("#matching-count").inner_text().strip() == "1"
        assert popup_page.locator("#collision-pill").is_hidden()

        # 6. Global Master Switch -> Pause unregisters all scripts
        popup_page.locator("label.switch:has(#toggle-global)").click()
        popup_page.wait_for_timeout(300)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "PAUSED"
        assert get_registered_scripts(ctx) == []

        suite_page.bring_to_front()
        suite_page.reload(wait_until="load")
        suite_page.wait_for_timeout(150)
        assert_not_injected(suite_page)

        # Resume Global Master Switch
        popup_page.bring_to_front()
        popup_page.locator("label.switch:has(#toggle-global)").click()
        popup_page.wait_for_timeout(300)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "ACTIVE"

        # 7. Click "Disable for this site" -> disables matching rule for 127.0.0.1 -> zero injection on reload
        popup_page.locator("#btn-site-action").click()
        popup_page.wait_for_timeout(300)
        assert popup_page.locator("#status-pill").inner_text().strip().upper() == "INACTIVE"
        # Disabled matching rule still appears in popup so user sees why it's disabled
        assert popup_page.locator("#matching-count").inner_text().strip() == "1"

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
