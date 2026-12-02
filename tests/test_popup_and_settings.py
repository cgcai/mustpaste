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
from playwright.sync_api import expect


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
        assert_not_injected(suite_page)
        paste_into(suite_page, suite_page.locator("#t01"), TEST_TOKEN, wait_ms=150)
        assert suite_page.locator("#t01").input_value() == ""

        tab_id = _get_tab_id_for_url(ctx, test_server.main_url)

        popup_page = ctx.new_page()
        popup_page.goto(f"chrome-extension://{ext_id}/popup.html?tabId={tab_id}", wait_until="load")

        expect(popup_page.locator("#status-pill")).to_have_text("Inactive")
        expect(popup_page.locator("#matching-count")).to_have_text("0")
        expect(popup_page.locator("#collision-pill")).to_be_hidden()
        expect(popup_page.locator("#btn-manage-all")).to_have_text("Open Rules Dashboard →")

        with ctx.expect_page(timeout=5000) as dash_page_info:
            popup_page.locator("#btn-manage-all").click()
        opened_dash = dash_page_info.value
        opened_dash.wait_for_load_state("load")
        assert opened_dash.url == f"chrome-extension://{ext_id}/dashboard.html"
        expect(opened_dash.locator("#kpi-total")).to_have_text("0")
        opened_dash.close()
        popup_page.bring_to_front()

        popup_page.locator("#btn-site-action").click()
        expect(popup_page.locator("#status-pill")).to_have_text("Active")
        expect(popup_page.locator("#matching-count")).to_have_text("1")
        expect(popup_page.locator("#matching-rules-list .rule-pattern").first).to_have_text(
            "http://127.0.0.1/*"
        )

        # Immediate injection works without reload
        suite_page.bring_to_front()
        for sel in ("#t01", "#t04", "#t11"):
            el = suite_page.locator(sel)
            paste_into(suite_page, el, TEST_TOKEN, wait_ms=0)
            expect(el).to_have_value(TEST_TOKEN)

        # Reload suite_page -> full document_start injection + per-rule usage increments
        suite_page.reload(wait_until="load")
        assert_injected(suite_page)
        for sel in ("#t01", "#t04", "#t11", "#t16", "#t18"):
            el = suite_page.locator(sel)
            paste_into(suite_page, el, TEST_TOKEN, wait_ms=0)
            expect(el).to_have_value(TEST_TOKEN)

        # Add colliding rule (*://127.0.0.1/*) and unrelated rule (*://*.unrelated.example/*)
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

        expect(popup_page.locator("#matching-count")).to_have_text("2")
        expect(popup_page.locator("#matching-rules-list .rule-item")).to_have_count(2)
        shown_patterns = [
            popup_page.locator("#matching-rules-list .rule-pattern").nth(i).inner_text().strip()
            for i in range(2)
        ]
        assert set(shown_patterns) == {"http://127.0.0.1/*", "*://127.0.0.1/*"}
        assert "*://*.unrelated.example/*" not in shown_patterns
        expect(popup_page.locator("#collision-pill")).to_be_visible()
        expect(popup_page.locator("#collision-pill")).to_contain_text("2 overlapping")
        expect(popup_page.locator("#btn-manage-all")).to_contain_text("3 rules")

        main_row = popup_page.locator("#matching-rules-list .rule-item", has_text="http://127.0.0.1/*")
        expect(main_row.locator(".usage-chip")).to_contain_text("neutralized")
        assert int(popup_page.locator("#blocked-count").inner_text().strip()) > 0

        # Inline Edit & Delete of colliding rule inside popup
        collide_row = popup_page.locator("#matching-rules-list .rule-item", has_text="*://127.0.0.1/*")
        collide_row.locator(".rule-edit").click()
        expect(collide_row.locator(".rule-edit-input")).to_be_focused()
        collide_row.locator(".rule-edit-input").fill("http://127.0.0.1/?*")
        collide_row.locator(".rule-edit-save").click()

        edited_row = popup_page.locator("#matching-rules-list .rule-item", has_text="http://127.0.0.1/?*")
        expect(edited_row).to_have_count(1)
        edited_row.locator(".rule-delete").click()
        expect(popup_page.locator("#matching-count")).to_have_text("1")
        expect(popup_page.locator("#collision-pill")).to_be_hidden()

        # Global Master Switch -> Pause unregisters all scripts
        popup_page.locator("label.switch:has(#toggle-global)").click()
        expect(popup_page.locator("#status-pill")).to_have_text("Paused")
        assert get_registered_scripts(ctx) == []

        suite_page.bring_to_front()
        suite_page.reload(wait_until="load")
        assert_not_injected(suite_page)

        popup_page.bring_to_front()
        popup_page.locator("label.switch:has(#toggle-global)").click()
        expect(popup_page.locator("#status-pill")).to_have_text("Active")

        # Click "Disable for this site" -> disables matching rule -> zero injection on reload
        popup_page.locator("#btn-site-action").click()
        expect(popup_page.locator("#status-pill")).to_have_text("Inactive")
        expect(popup_page.locator("#matching-count")).to_have_text("1")

        suite_page.bring_to_front()
        suite_page.reload(wait_until="load")
        assert_not_injected(suite_page)
        paste_into(suite_page, suite_page.locator("#t01"), TEST_TOKEN, wait_ms=150)
        assert suite_page.locator("#t01").input_value() == ""
    finally:
        set_extension_rules(ctx, [], global_enabled=True)
        if popup_page is not None:
            popup_page.close()
        suite_page.close()
