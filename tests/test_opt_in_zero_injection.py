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
from playwright.sync_api import expect


def test_default_install_registers_zero_scripts_and_is_noop(extension_env, test_server):
    ctx, _ = extension_env
    set_extension_rules(ctx, [], global_enabled=True)
    assert get_registered_scripts(ctx) == []

    page = open_suite_page(ctx, test_server)
    try:
        assert_not_injected(page)
        for sel in ("#t01", "#t04", "#t11", "#t16", "#t18"):
            paste_into(page, page.locator(sel), TEST_TOKEN, wait_ms=150)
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

        matched_page = open_suite_page(ctx, test_server, url=test_server.index_url)
        try:
            assert_injected(matched_page)
            for sel in ("#t01", "#t11", "#t18"):
                el = matched_page.locator(sel)
                paste_into(matched_page, el, TEST_TOKEN, wait_ms=0)
                expect(el).to_have_value(TEST_TOKEN)
        finally:
            matched_page.close()

        unmatched_page = open_suite_page(ctx, test_server, url=test_server.unmatched_index_url)
        try:
            assert_not_injected(unmatched_page)
            for sel in ("#t01", "#t04", "#t11", "#t16", "#t18"):
                paste_into(unmatched_page, unmatched_page.locator(sel), TEST_TOKEN, wait_ms=150)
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
        paste_into(page, page.locator("#t01"), TEST_TOKEN, wait_ms=0)
        expect(page.locator("#t01")).to_have_value(TEST_TOKEN)

        set_extension_rules(ctx, [], global_enabled=True)
        assert get_registered_scripts(ctx) == []

        page.reload(wait_until="load")
        assert_not_injected(page)
        for sel in ("#t01", "#t11", "#t16"):
            paste_into(page, page.locator(sel), TEST_TOKEN, wait_ms=150)
            assert page.locator(sel).input_value() == ""
    finally:
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)
