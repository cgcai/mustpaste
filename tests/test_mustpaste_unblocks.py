"""Validation tests proving MustPaste defeats EVERY paste-blocking technique when opted in."""

from __future__ import annotations

import pytest

from conftest import (
    EMAIL_TOKEN,
    MULTILINE_TOKEN,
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
        [{"id": "r-unblock-suite", "pattern": "http://127.0.0.1/*", "enabled": True}],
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


@pytest.mark.parametrize(
    "selector",
    [
        "#t01",
        "#t02",
        "#t03",
        "#t04",
        "#t05",
        "#t06",
        "#t07",
        "#t08",
        "#t09",
        "#t10",
        "#t11",
        "#t12",
        "#t14",
        "#t15",
        "#t16",
        "#t17",
        "#t18",
    ],
)
def test_standard_traps_unblocked_by_mustpaste(ext_page, selector):
    el = ext_page.locator(selector)
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=300)
    assert el.input_value() == TEST_TOKEN, f"MustPaste failed to unblock {selector}!"


def test_t13_shift_insert_unblocked(ext_page):
    el = ext_page.locator("#t13")
    paste_into(ext_page, el, TEST_TOKEN, shortcut="Shift+Insert", wait_ms=250)
    assert el.input_value() == TEST_TOKEN


def test_t19_controlled_state_unblocked(ext_page):
    el = ext_page.locator("#t19")
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=350)
    assert el.input_value() == TEST_TOKEN
    assert ext_page.evaluate("window.__t19State") == TEST_TOKEN


def test_t20a_textarea_multiline_unblocked(ext_page):
    el = ext_page.locator("#t20a")
    paste_into(ext_page, el, MULTILINE_TOKEN, wait_ms=250)
    assert el.input_value() == MULTILINE_TOKEN


def test_t20b_email_delta_unblocked(ext_page):
    el = ext_page.locator("#t20b")
    paste_into(ext_page, el, EMAIL_TOKEN, wait_ms=350)
    assert el.input_value() == EMAIL_TOKEN


def test_t21_contenteditable_unblocked(ext_page):
    el = ext_page.locator("#t21")
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=250)
    assert el.inner_text().strip() == TEST_TOKEN


def test_t22a_open_shadow_dom_unblocked(ext_page):
    el = ext_page.locator("#t22a-host").locator("#t22a-input")
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=250)
    assert el.input_value() == TEST_TOKEN


def test_t22b_closed_shadow_dom_unblocked(ext_page):
    assert ext_page.evaluate("document.getElementById('t22b-host').shadowRoot === null")
    copy_to_clipboard(ext_page, TEST_TOKEN)
    ext_page.evaluate("document.getElementById('t22b-host').focusInner()")
    ext_page.keyboard.press("Control+v")
    ext_page.wait_for_timeout(250)
    assert ext_page.evaluate("document.getElementById('t22b-host').getTestValue()") == TEST_TOKEN


def test_t23a_same_origin_iframe_unblocked(ext_page):
    el = ext_page.frame_locator("#frame-same-origin").locator("#t23a")
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=250)
    assert el.input_value() == TEST_TOKEN


def test_t23b_srcdoc_iframe_unblocked(ext_page):
    el = ext_page.frame_locator("#frame-srcdoc").locator("#t23b")
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=250)
    assert el.input_value() == TEST_TOKEN


def test_t23c_cross_origin_iframe_unblocked(ext_page):
    el = ext_page.frame_locator("#frame-cross-origin").locator("#t23c")
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=350)
    assert el.input_value() == TEST_TOKEN


def test_t24a_contextmenu_unblocked(ext_page):
    prevented = ext_page.evaluate(
        """() => {
            const el = document.getElementById('t24a');
            const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            return !el.dispatchEvent(ev);
        }"""
    )
    assert prevented is False


def test_t24b_tampered_prototypes_iframe_unblocked(ext_page):
    el = ext_page.frame_locator("#frame-tampered").locator("#t24b")
    paste_into(ext_page, el, TEST_TOKEN, wait_ms=250)
    assert el.input_value() == TEST_TOKEN
