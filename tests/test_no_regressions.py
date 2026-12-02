"""Regression & non-interference tests proving MustPaste does not break normal forms."""

from __future__ import annotations

import pytest

from conftest import (
    TEST_TOKEN,
    assert_injected,
    copy_to_clipboard,
    open_suite_page,
    paste_into,
    set_extension_rules,
)


@pytest.fixture(scope="module", autouse=True)
def enable_test_origin_rule(extension_env):
    ctx, _ = extension_env
    set_extension_rules(
        ctx,
        [{"id": "r-regressions", "pattern": "http://127.0.0.1/*", "enabled": True}],
        global_enabled=True,
    )
    try:
        yield
    finally:
        set_extension_rules(ctx, [], global_enabled=True)


@pytest.fixture()
def ext_page(extension_env, test_server):
    ctx, _ = extension_env
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        yield page
    finally:
        page.close()


def test_r01_normal_typing_and_editing(ext_page):
    el = ext_page.locator("#r01-typing")
    el.click()
    ext_page.keyboard.type("Hello123")
    ext_page.keyboard.press("Backspace")
    ext_page.keyboard.press("Backspace")
    ext_page.keyboard.type("!")
    assert el.input_value() == "Hello1!"


def test_r02_other_shortcuts_preserved(ext_page):
    el = ext_page.locator("#r02-shortcuts")
    el.click()
    ext_page.keyboard.type("AlphaBeta")
    ext_page.keyboard.press("Control+a")
    ext_page.keyboard.press("Control+c")
    ext_page.keyboard.press("Backspace")
    assert el.input_value() == ""
    ext_page.keyboard.press("Control+z")
    assert el.input_value() == "AlphaBeta"
    ext_page.keyboard.press("Control+s")
    assert ext_page.evaluate("window.__ctrlSCount") == 1


def test_r03_phone_formatter_preserved(ext_page):
    el = ext_page.locator("#r03-phone-mask")
    paste_into(ext_page, el, "5551234567", wait_ms=250)
    assert el.input_value() == "(555) 123-4567"


def test_r04_form_events_and_submit(ext_page):
    el = ext_page.locator("#r04-input")
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=200)
    ext_page.locator("#r04-submit").click()
    events = ext_page.evaluate("window.__r04Events")
    submitted = ext_page.evaluate("window.__r04SubmittedValue")
    assert "input" in events
    assert "submit" in events
    assert submitted == TEST_TOKEN


def test_r05_cursor_and_selection_paste(ext_page):
    el = ext_page.locator("#r05-prefilled")
    copy_to_clipboard(ext_page, "Chrome")
    ext_page.evaluate(
        """() => {
            const el = document.getElementById('r05-prefilled');
            el.focus();
            el.setSelectionRange(6, 11);
        }"""
    )
    ext_page.keyboard.press("Control+v")
    ext_page.wait_for_timeout(150)
    assert el.input_value() == "Hello Chrome"

    copy_to_clipboard(ext_page, "Fast ")
    ext_page.evaluate(
        """() => {
            const el = document.getElementById('r05-prefilled');
            el.focus();
            el.setSelectionRange(6, 6);
        }"""
    )
    ext_page.keyboard.press("Control+v")
    ext_page.wait_for_timeout(150)
    assert el.input_value() == "Hello Fast Chrome"


def test_r06_global_non_form_paste_untouched(ext_page):
    copy_to_clipboard(ext_page, "GlobalSnippet99")
    ext_page.evaluate("if (document.activeElement) document.activeElement.blur();")
    ext_page.keyboard.press("Control+v")
    ext_page.wait_for_timeout(150)
    assert ext_page.evaluate("window.__r06GlobalPasteText") == "GlobalSnippet99"
