"""Baseline tests proving EVERY trap genuinely blocks paste WITHOUT MustPaste loaded."""

from __future__ import annotations

import pytest

from conftest import (
    EMAIL_TOKEN,
    MULTILINE_TOKEN,
    TEST_TOKEN,
    copy_to_clipboard,
    open_suite_page,
    paste_into,
)


@pytest.fixture()
def baseline_page(baseline_context, test_server):
    page = open_suite_page(baseline_context, test_server)
    try:
        yield page
    finally:
        page.close()


def test_control_input_accepts_paste(baseline_page):
    """Sanity check: real Control+v clipboard paste works on an unblocked input."""
    ctrl = baseline_page.locator("#control-input")
    paste_into(baseline_page, ctrl, TEST_TOKEN)
    assert ctrl.input_value() == TEST_TOKEN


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
def test_standard_traps_block_without_extension(baseline_page, selector):
    el = baseline_page.locator(selector)
    paste_into(baseline_page, el, TEST_TOKEN)
    assert el.input_value() == "", f"Baseline trap {selector} failed to block paste!"


def test_t13_shift_insert_blocks_without_extension(baseline_page):
    el = baseline_page.locator("#t13")
    paste_into(baseline_page, el, TEST_TOKEN, shortcut="Shift+Insert")
    assert el.input_value() == ""


def test_t19_controlled_state_blocks_without_extension(baseline_page):
    el = baseline_page.locator("#t19")
    paste_into(baseline_page, el, TEST_TOKEN)
    assert el.input_value() == ""
    assert baseline_page.evaluate("window.__t19State") == ""


def test_t20a_textarea_multiline_blocks_without_extension(baseline_page):
    el = baseline_page.locator("#t20a")
    paste_into(baseline_page, el, MULTILINE_TOKEN)
    assert el.input_value() == ""


def test_t20b_email_blocks_without_extension(baseline_page):
    el = baseline_page.locator("#t20b")
    paste_into(baseline_page, el, EMAIL_TOKEN)
    assert el.input_value() == ""


def test_t21_contenteditable_blocks_without_extension(baseline_page):
    el = baseline_page.locator("#t21")
    paste_into(baseline_page, el, TEST_TOKEN)
    assert el.inner_text().strip() == ""


def test_t22a_open_shadow_dom_blocks_without_extension(baseline_page):
    el = baseline_page.locator("#t22a-host").locator("#t22a-input")
    paste_into(baseline_page, el, TEST_TOKEN)
    assert el.input_value() == ""


def test_t22b_closed_shadow_dom_blocks_without_extension(baseline_page):
    assert baseline_page.evaluate("document.getElementById('t22b-host').shadowRoot === null")
    copy_to_clipboard(baseline_page, TEST_TOKEN)
    baseline_page.evaluate("document.getElementById('t22b-host').focusInner()")
    baseline_page.keyboard.press("Control+v")
    baseline_page.wait_for_timeout(200)
    assert baseline_page.evaluate("document.getElementById('t22b-host').getTestValue()") == ""


def test_t23a_same_origin_iframe_blocks_without_extension(baseline_page):
    el = baseline_page.frame_locator("#frame-same-origin").locator("#t23a")
    paste_into(baseline_page, el, TEST_TOKEN)
    assert el.input_value() == ""


def test_t23b_srcdoc_iframe_blocks_without_extension(baseline_page):
    el = baseline_page.frame_locator("#frame-srcdoc").locator("#t23b")
    paste_into(baseline_page, el, TEST_TOKEN)
    assert el.input_value() == ""


def test_t23c_cross_origin_iframe_blocks_without_extension(baseline_page):
    el = baseline_page.frame_locator("#frame-cross-origin").locator("#t23c")
    paste_into(baseline_page, el, TEST_TOKEN)
    assert el.input_value() == ""


def test_t24a_contextmenu_blocks_without_extension(baseline_page):
    prevented = baseline_page.evaluate(
        """() => {
            const el = document.getElementById('t24a');
            const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            return !el.dispatchEvent(ev);
        }"""
    )
    assert prevented is True


def test_t24b_tampered_prototypes_iframe_blocks_without_extension(baseline_page):
    el = baseline_page.frame_locator("#frame-tampered").locator("#t24b")
    paste_into(baseline_page, el, TEST_TOKEN)
    assert el.input_value() == ""
