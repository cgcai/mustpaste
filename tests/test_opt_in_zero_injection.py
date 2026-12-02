"""Tests proving opt-in default behavior and true ZERO script/CSS injection on non-matching sites."""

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


def test_default_install_registers_zero_scripts_and_is_noop(extension_env, test_server):
    ctx, _ = extension_env
    set_extension_rules(ctx, [], global_enabled=True)
    assert get_registered_scripts(ctx) == []

    page = open_suite_page(ctx, test_server)
    try:
        assert_not_injected(page)
        for sel in ("#t01", "#t04", "#t11", "#t16", "#t18"):
            paste_into(page, page.locator(sel), TEST_TOKEN, wait_ms=200)
            assert page.locator(sel).input_value() == "", f"{sel} should remain blocked with no rules!"
    finally:
        page.close()


def test_rule_injects_only_on_matching_host_and_not_on_unmatched_host(extension_env, test_server):
    ctx, _ = extension_env
    try:
        registered = set_extension_rules(
            ctx,
            [{"id": "r-main", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        assert {s["id"] for s in registered} == {"mustpaste-main", "mustpaste-bridge"}
        assert all(s["matches"] == ["http://127.0.0.1/*"] for s in registered)

        # 1. Matching host (127.0.0.1) IS injected and unblocks paste
        matched_page = open_suite_page(ctx, test_server, url=test_server.index_url)
        try:
            assert_injected(matched_page)
            for sel in ("#t01", "#t11", "#t18"):
                paste_into(matched_page, matched_page.locator(sel), TEST_TOKEN, wait_ms=300)
                assert matched_page.locator(sel).input_value() == TEST_TOKEN
        finally:
            matched_page.close()

        # 2. Non-matching host (127.0.0.2) has ZERO injection and stays a complete no-op
        unmatched_page = open_suite_page(ctx, test_server, url=test_server.unmatched_index_url)
        try:
            assert_not_injected(unmatched_page)
            for sel in ("#t01", "#t04", "#t11", "#t16", "#t18"):
                paste_into(unmatched_page, unmatched_page.locator(sel), TEST_TOKEN, wait_ms=200)
                assert unmatched_page.locator(sel).input_value() == "", (
                    f"{sel} on unmatched host 127.0.0.2 should NOT be unblocked!"
                )
        finally:
            unmatched_page.close()
    finally:
        set_extension_rules(ctx, [], global_enabled=True)


def test_removing_rule_restores_zero_injection_on_reload(extension_env, test_server):
    ctx, _ = extension_env
    page = None
    try:
        set_extension_rules(
            ctx,
            [{"id": "r-temp", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        page = open_suite_page(ctx, test_server)
        assert_injected(page)
        paste_into(page, page.locator("#t01"), TEST_TOKEN, wait_ms=200)
        assert page.locator("#t01").input_value() == TEST_TOKEN

        # Remove rule and reload -> ZERO scripts registered and ZERO injection
        set_extension_rules(ctx, [], global_enabled=True)
        assert get_registered_scripts(ctx) == []

        page.reload(wait_until="load")
        page.wait_for_timeout(150)
        assert_not_injected(page)
        for sel in ("#t01", "#t11", "#t16"):
            paste_into(page, page.locator(sel), TEST_TOKEN, wait_ms=200)
            assert page.locator(sel).input_value() == ""
    finally:
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_rule_normalization_and_validation(extension_env):
    ctx, _ = extension_env
    sw = ctx.service_workers[0]
    results = sw.evaluate(
        """() => {
            const { normalizeRulePattern, urlMatchesPattern } = self.MustPasteRules;
            return {
                domain: normalizeRulePattern('example.com'),
                wildcard: normalizeRulePattern('*.bank.com'),
                withPortPath: normalizeRulePattern('http://127.0.0.1:8765/forms/*'),
                httpsPort: normalizeRulePattern('https://sub.example.com:8443'),
                allUrls: normalizeRulePattern('<all_urls>'),
                empty: normalizeRulePattern(''),
                ftpBad: normalizeRulePattern('ftp://example.com/*'),
                spacesBad: normalizeRulePattern('not a valid host'),
                midStarBad: normalizeRulePattern('https://a*b.com/*'),
                matchSub: urlMatchesPattern('https://login.bank.com/auth', '*://*.bank.com/*'),
                matchApex: urlMatchesPattern('https://bank.com/auth', '*://*.bank.com/*'),
                noMatchOther: urlMatchesPattern('https://evilbank.com/auth', '*://*.bank.com/*'),
                matchPath: urlMatchesPattern('http://127.0.0.1:8765/forms/signup', 'http://127.0.0.1/forms/*'),
                noMatchPath: urlMatchesPattern('http://127.0.0.1:8765/other', 'http://127.0.0.1/forms/*'),
            };
        }"""
    )
    assert results["domain"] == {"ok": True, "pattern": "*://example.com/*"}
    assert results["wildcard"] == {"ok": True, "pattern": "*://*.bank.com/*"}
    assert results["withPortPath"] == {"ok": True, "pattern": "http://127.0.0.1/forms/*"}
    assert results["httpsPort"] == {"ok": True, "pattern": "https://sub.example.com/*"}
    assert results["allUrls"] == {"ok": True, "pattern": "<all_urls>"}

    assert results["empty"]["ok"] is False
    assert results["ftpBad"]["ok"] is False
    assert results["spacesBad"]["ok"] is False
    assert results["midStarBad"]["ok"] is False

    assert results["matchSub"] is True
    assert results["matchApex"] is True
    assert results["noMatchOther"] is False
    assert results["matchPath"] is True
    assert results["noMatchPath"] is False
