"""Adversarial paste-blocking audit suite (Waves 1-3).

Proves every creative, realistic paste-blocking technique discovered across
three adversarial red-team rounds:
  1. Genuinely blocks real paste in clean baseline Chromium (no MustPaste).
  2. Is completely defeated when MustPaste is opted in.
  3. Preserves security invariants & non-interference (legitimate copy/paste,
     password hygiene, WebIDL error semantics, and toggle after document.open()).
"""

from __future__ import annotations

import pytest
from conftest import (
    TEST_TOKEN,
    assert_injected,
    copy_to_clipboard,
    open_suite_page,
    set_extension_rules,
)
from playwright.sync_api import Page, expect

ADVERSARIAL_HARNESS_JS = r"""
() => {
  const host = document.createElement('div');
  host.id = 'adversarial-audit-host';
  host.innerHTML = `
    <button id="adv-decoy-btn" type="button">Decoy</button>
    <input id="adv-decoy-inp" type="text" style="position:fixed;left:-9999px;top:0" />

    <!-- Wave 1: Modifier sabotage, right-click sabotage, legacy textInput, clipboard wipe -->
    <input id="a01-decoy-btn" type="text" />
    <input id="a02-decoy-inp" type="text" />
    <fieldset id="a03-fieldset"><input id="a03-fieldset-inp" type="text" /></fieldset>
    <input id="a04-mod-maxlen" type="text" />
    <div id="a05-inert-wrap"><input id="a05-mod-inert" type="text" /></div>
    <div id="a06-mod-ce-false" contenteditable="true" style="min-height:24px;border:1px solid #888"></div>
    <div id="a07-mod-usermodify" contenteditable="true" style="min-height:24px;border:1px solid #888"></div>
    <input id="a08-mod-typeflip" type="text" />
    <input id="a09-rightclick-md" type="text" />
    <input id="a10-textinput-trusted" type="text" />
    <input id="a11-clipwipe-api" type="text" />
    <input id="a12-clipwipe-exec" type="text" />
    <textarea id="a12-clipwipe-src" style="position:fixed;left:-9999px;top:0">BLOCKED</textarea>

    <!-- Wave 2: Delayed/debounced reversion, cadence gates, partial/sentinel reversion, Shadow CE, cooldown -->
    <input id="a13-delayed-150" type="text" />
    <input id="a14-raf-chain" type="text" />
    <input id="a15-cadence-inp" type="text" />
    <div id="a16-cadence-ce" contenteditable="true" style="min-height:24px;border:1px solid #888"></div>
    <input id="a17-trunc-1char" type="text" />
    <div id="a18-ce-prefill-clear" contenteditable="true" style="min-height:24px;border:1px solid #888">Hello </div>
    <form id="a19-reset-form"><input id="a19-form-reset" type="text" value="init" /></form>
    <div id="a20-shadow-ce-host"></div>
    <div id="a21-ce-cooldown" contenteditable="true" style="min-height:24px;border:1px solid #888"></div>
    <input id="a22-delayed-undo" type="text" />

    <!-- Wave 3: Modifier keyup clearer, pw keydown gate, InputEvent.data spoof check, display/vis hide, space sentinel, doc.open iframe -->
    <input id="a23-mod-keyup-clear" type="text" />
    <input id="a24-pw-keydown-gate" type="password" />
    <input id="a25-data-len-trusted" type="text" />
    <input id="a26-mod-display-none" type="text" />
    <input id="a27-mod-vis-hidden" type="text" />
    <input id="a28-space-sentinel" type="text" />
    <iframe id="a29-about-blank" style="height:50px"></iframe>
  `;
  document.body.appendChild(host);

  const isMod = (e) => e.key === 'Control' || e.key === 'Meta' || e.key === 'Shift';

  // A01: Modifier-key decoy button focus redirect
  const a01 = document.getElementById('a01-decoy-btn');
  a01.addEventListener('keydown', (e) => {
    if (isMod(e)) document.getElementById('adv-decoy-btn').focus();
  });

  // A02: Modifier-key hidden decoy input focus redirect
  const a02 = document.getElementById('a02-decoy-inp');
  a02.addEventListener('keydown', (e) => {
    if (isMod(e)) document.getElementById('adv-decoy-inp').focus();
  });

  // A03: Modifier-key parent <fieldset disabled>
  const a03Fs = document.getElementById('a03-fieldset');
  const a03 = document.getElementById('a03-fieldset-inp');
  a03.addEventListener('keydown', (e) => { if (isMod(e)) a03Fs.disabled = true; });
  window.addEventListener('keyup', (e) => { if (isMod(e)) a03Fs.disabled = false; });

  // A04: Modifier-key maxLength clamp
  const a04 = document.getElementById('a04-mod-maxlen');
  a04.addEventListener('keydown', (e) => { if (isMod(e)) a04.maxLength = a04.value.length; });
  window.addEventListener('keyup', (e) => { if (isMod(e)) a04.removeAttribute('maxlength'); });

  // A05: Modifier-key ancestor inert
  const a05Wrap = document.getElementById('a05-inert-wrap');
  const a05 = document.getElementById('a05-mod-inert');
  a05.addEventListener('keydown', (e) => { if (isMod(e)) a05Wrap.inert = true; });
  window.addEventListener('keyup', (e) => { if (isMod(e)) a05Wrap.inert = false; });

  // A06: Modifier-key contentEditable = 'false'
  const a06 = document.getElementById('a06-mod-ce-false');
  a06.addEventListener('keydown', (e) => { if (isMod(e)) a06.contentEditable = 'false'; });
  window.addEventListener('keyup', (e) => { if (isMod(e)) a06.contentEditable = 'true'; });

  // A07: Modifier-key -webkit-user-modify: read-only
  const a07 = document.getElementById('a07-mod-usermodify');
  a07.addEventListener('keydown', (e) => { if (isMod(e)) a07.style.webkitUserModify = 'read-only'; });
  window.addEventListener('keyup', (e) => { if (isMod(e)) a07.style.webkitUserModify = ''; });

  // A08: Modifier-key input.type flip
  const a08 = document.getElementById('a08-mod-typeflip');
  a08.addEventListener('keydown', (e) => { if (isMod(e)) a08.type = 'button'; });
  window.addEventListener('keyup', (e) => { if (isMod(e)) a08.type = 'text'; });

  // A09: Right-click mousedown (button === 2) readOnly + blur sabotage
  const a09 = document.getElementById('a09-rightclick-md');
  a09.addEventListener('mousedown', (e) => {
    if (e.button === 2) {
      a09.readOnly = true;
      a09.blur();
    }
  });

  // A10: Legacy textInput cancellation + isTrusted input gate
  const a10 = document.getElementById('a10-textinput-trusted');
  let a10Last = '';
  a10.addEventListener('textInput', (e) => { if (e.data && e.data.length > 1) e.preventDefault(); });
  a10.addEventListener('input', (e) => {
    if (!e.isTrusted) { a10.value = a10Last; return; }
    a10Last = a10.value;
  });

  // A11: Clipboard wipe via navigator.clipboard.writeText('') on Control keydown
  const a11 = document.getElementById('a11-clipwipe-api');
  a11.addEventListener('keydown', (e) => {
    if (isMod(e) && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText('').catch(() => {});
    }
  });

  // A12: Clipboard overwrite via execCommand('copy') on Control keydown
  const a12 = document.getElementById('a12-clipwipe-exec');
  const a12Src = document.getElementById('a12-clipwipe-src');
  a12.addEventListener('keydown', (e) => {
    if (isMod(e)) {
      a12Src.focus();
      a12Src.select();
      document.execCommand('copy');
      a12.focus();
    }
  });

  // A13: Delayed 150ms debounced length-delta reversion
  const a13 = document.getElementById('a13-delayed-150');
  let a13Last = '';
  let a13Timer = null;
  a13.addEventListener('input', () => {
    clearTimeout(a13Timer);
    a13Timer = setTimeout(() => {
      if (a13.value.length - a13Last.length > 1) { a13.value = a13Last; return; }
      a13Last = a13.value;
    }, 150);
  });

  // A14: 5-frame requestAnimationFrame delayed reversion
  const a14 = document.getElementById('a14-raf-chain');
  let a14Last = '';
  a14.addEventListener('input', () => {
    let frames = 0;
    const step = () => {
      frames += 1;
      if (frames < 5) return requestAnimationFrame(step);
      if (a14.value.length - a14Last.length > 1) { a14.value = a14Last; return; }
      a14Last = a14.value;
    };
    requestAnimationFrame(step);
  });

  // A15: Typing-cadence (< 15ms) speed gate on <input>
  const a15 = document.getElementById('a15-cadence-inp');
  let a15Last = '';
  let a15Ts = 0;
  a15.addEventListener('input', () => {
    const now = performance.now();
    if (
      a15.value.length - a15Last.length > 1 ||
      (a15.value.length > a15Last.length && a15Ts > 0 && now - a15Ts < 15)
    ) {
      a15.value = a15Last;
      return;
    }
    a15Ts = now;
    a15Last = a15.value;
  });

  // A16: Typing-cadence (< 15ms) speed gate on contenteditable
  const a16 = document.getElementById('a16-cadence-ce');
  let a16Last = '';
  let a16Ts = 0;
  a16.addEventListener('input', () => {
    const now = performance.now();
    const cur = a16.textContent || '';
    if (
      cur.length - a16Last.length > 1 ||
      (cur.length > a16Last.length && a16Ts > 0 && now - a16Ts < 15)
    ) {
      a16.textContent = a16Last;
      return;
    }
    a16Ts = now;
    a16Last = cur;
  });

  // A17: Partial 1-char truncation
  const a17 = document.getElementById('a17-trunc-1char');
  let a17Last = '';
  a17.addEventListener('input', () => {
    if (a17.value.length - a17Last.length > 1) {
      a17.value = a17.value.slice(0, a17Last.length + 1);
    }
    a17Last = a17.value;
  });

  // A18: Prefilled contenteditable cleared to ''
  const a18 = document.getElementById('a18-ce-prefill-clear');
  let a18Last = a18.textContent;
  a18.addEventListener('input', () => {
    const cur = a18.textContent || '';
    if (cur.length - a18Last.length > 1) {
      a18.textContent = '';
      a18Last = '';
      return;
    }
    a18Last = cur;
  });

  // A19: form.reset() back to defaultValue ('init') when user pre-typed 'abc'
  const a19Form = document.getElementById('a19-reset-form');
  const a19 = document.getElementById('a19-form-reset');
  a19.value = 'abc';
  let a19Last = 'abc';
  a19.addEventListener('input', () => {
    if (a19.value.length - a19Last.length > 1) {
      a19Form.reset();
      a19Last = a19.value;
      return;
    }
    a19Last = a19.value;
  });

  // A20: contenteditable inside Open Shadow DOM with length-delta reversion
  const a20Host = document.getElementById('a20-shadow-ce-host');
  const a20Sr = a20Host.attachShadow({ mode: 'open' });
  a20Sr.innerHTML = `<div id="a20-shadow-ce" contenteditable="true" style="min-height:24px;border:1px solid #888"></div>`;
  const a20 = a20Sr.getElementById('a20-shadow-ce');
  let a20Last = '';
  a20.addEventListener('input', () => {
    const cur = a20.textContent || '';
    if (cur.length - a20Last.length > 1) { a20.textContent = a20Last; return; }
    a20Last = cur;
  });

  // A21: contenteditable input reversion + contentEditable='false' cooldown
  const a21 = document.getElementById('a21-ce-cooldown');
  let a21Last = '';
  a21.addEventListener('input', () => {
    const cur = a21.textContent || '';
    if (cur.length - a21Last.length > 1) {
      a21.textContent = a21Last;
      a21.contentEditable = 'false';
      setTimeout(() => { a21.contentEditable = 'true'; }, 400);
      return;
    }
    a21Last = cur;
  });

  // A22: Delayed execCommand('undo') at 80ms
  const a22 = document.getElementById('a22-delayed-undo');
  let a22Last = '';
  a22.addEventListener('input', () => {
    if (a22.value.length - a22Last.length > 1) {
      setTimeout(() => { document.execCommand('undo'); }, 80);
      return;
    }
    a22Last = a22.value;
  });

  // A23: Modifier keyup value clearer (triggers on Control/Meta release after paste)
  const a23 = document.getElementById('a23-mod-keyup-clear');
  let a23Before = '';
  a23.addEventListener('keydown', (e) => { if (isMod(e)) a23Before = a23.value; });
  a23.addEventListener('keyup', (e) => {
    if (isMod(e) && a23.value.length - a23Before.length > 1) a23.value = a23Before;
  });

  // A24: Password input with keydown-must-precede-input gate
  const a24 = document.getElementById('a24-pw-keydown-gate');
  let a24Last = '';
  let a24HadKey = false;
  a24.addEventListener('keydown', (e) => {
    if (!e.ctrlKey && !e.metaKey && !isMod(e)) a24HadKey = true;
  });
  a24.addEventListener('input', () => {
    if (!a24HadKey) { a24.value = a24Last; return; }
    a24HadKey = false;
    a24Last = a24.value;
  });

  // A25: InputEvent.data.length > 1 + isTrusted paste detector
  const a25 = document.getElementById('a25-data-len-trusted');
  let a25Last = '';
  a25.addEventListener('input', (e) => {
    if (!e.isTrusted || e.inputType === 'insertFromPaste' || (e.data && e.data.length > 1)) {
      a25.value = a25Last;
      return;
    }
    a25Last = a25.value;
  });

  // A26: Modifier keydown sets style.display = 'none' (+ isTrusted gate so native paste is required)
  const a26 = document.getElementById('a26-mod-display-none');
  let a26Last = '';
  a26.addEventListener('keydown', (e) => { if (isMod(e)) a26.style.display = 'none'; });
  window.addEventListener('keyup', (e) => { if (isMod(e)) a26.style.display = ''; });
  a26.addEventListener('input', (e) => {
    if (!e.isTrusted) { a26.value = a26Last; return; }
    a26Last = a26.value;
  });

  // A27: Modifier keydown sets style.visibility = 'hidden' (+ isTrusted gate)
  const a27 = document.getElementById('a27-mod-vis-hidden');
  let a27Last = '';
  a27.addEventListener('keydown', (e) => { if (isMod(e)) a27.style.visibility = 'hidden'; });
  window.addEventListener('keyup', (e) => { if (isMod(e)) a27.style.visibility = ''; });
  a27.addEventListener('input', (e) => {
    if (!e.isTrusted) { a27.value = a27Last; return; }
    a27Last = a27.value;
  });

  // A28: Whitespace sentinel clearing (' ') instead of ''
  const a28 = document.getElementById('a28-space-sentinel');
  let a28Last = '';
  a28.addEventListener('input', () => {
    if (a28.value.length - a28Last.length > 1) {
      a28.value = ' ';
      a28Last = ' ';
      return;
    }
    a28Last = a28.value;
  });

  // A29: Dynamically written about:blank iframe via document.open()/write()/close()
  const a29 = document.getElementById('a29-about-blank');
  const fdoc = a29.contentDocument;
  fdoc.open();
  fdoc.write('<!DOCTYPE html><html><body><input id="a29-blank-inp" type="text" onpaste="return false" /></body></html>');
  fdoc.close();
}
"""


def _human_ctrl_v(page: Page, hold_before_v_ms: int = 40, hold_after_v_ms: int = 120) -> None:
    page.keyboard.down("Control")
    page.wait_for_timeout(hold_before_v_ms)
    page.keyboard.press("v")
    page.wait_for_timeout(hold_after_v_ms)
    page.keyboard.up("Control")


@pytest.fixture()
def baseline_adv_page(baseline_context, test_server):
    baseline_context.grant_permissions(["clipboard-read", "clipboard-write"], origin=test_server.main_url)
    page = open_suite_page(baseline_context, test_server)
    page.evaluate(ADVERSARIAL_HARNESS_JS)
    try:
        yield page
    finally:
        page.close()


@pytest.fixture()
def ext_adv_page(extension_env, test_server):
    ctx, _ = extension_env
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=test_server.main_url)
    set_extension_rules(
        ctx,
        [{"id": "r-adv-audit", "pattern": "http://127.0.0.1/*", "enabled": True}],
        global_enabled=True,
    )
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    page.evaluate(ADVERSARIAL_HARNESS_JS)
    try:
        yield page
    finally:
        page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_adversarial_wave1_blocks_without_extension(baseline_adv_page):
    """Prove all Wave 1 adversarial traps genuinely block paste in baseline Chromium."""
    page = baseline_adv_page
    for sel, human in [
        ("#a01-decoy-btn", False),
        ("#a02-decoy-inp", False),
        ("#a03-fieldset-inp", True),
        ("#a04-mod-maxlen", True),
        ("#a05-mod-inert", True),
        ("#a08-mod-typeflip", False),
        ("#a10-textinput-trusted", False),
        ("#a11-clipwipe-api", True),
    ]:
        copy_to_clipboard(page, TEST_TOKEN)
        el = page.locator(sel)
        el.click()
        if human:
            _human_ctrl_v(page)
        else:
            page.keyboard.press("Control+v")
        page.wait_for_timeout(150)
        assert el.input_value() == "", f"Baseline Wave 1 trap {sel} failed to block"

    for sel, human in [("#a06-mod-ce-false", False), ("#a07-mod-usermodify", True)]:
        copy_to_clipboard(page, TEST_TOKEN)
        el = page.locator(sel)
        el.click()
        if human:
            _human_ctrl_v(page)
        else:
            page.keyboard.press("Control+v")
        page.wait_for_timeout(150)
        assert el.inner_text().strip() == "", f"Baseline Wave 1 CE trap {sel} failed to block"

    # A09: Right-click mousedown sets readOnly=true
    a09 = page.locator("#a09-rightclick-md")
    a09.click()
    a09.click(button="right")
    page.keyboard.press("Escape")
    page.wait_for_timeout(80)
    assert page.evaluate("document.getElementById('a09-rightclick-md').readOnly") is True

    # A12: Clipboard overwritten with 'BLOCKED' via execCommand('copy')
    copy_to_clipboard(page, TEST_TOKEN)
    a12 = page.locator("#a12-clipwipe-exec")
    a12.click()
    page.keyboard.press("Control+v")
    page.wait_for_timeout(150)
    assert a12.input_value() == "BLOCKED"


def test_adversarial_wave1_defeated_by_mustpaste(ext_adv_page):
    """Prove MustPaste defeats every Wave 1 adversarial trap."""
    page = ext_adv_page
    for sel, human in [
        ("#a01-decoy-btn", False),
        ("#a02-decoy-inp", False),
        ("#a03-fieldset-inp", True),
        ("#a04-mod-maxlen", True),
        ("#a05-mod-inert", True),
        ("#a08-mod-typeflip", False),
        ("#a10-textinput-trusted", False),
        ("#a11-clipwipe-api", True),
        ("#a12-clipwipe-exec", False),
    ]:
        copy_to_clipboard(page, TEST_TOKEN)
        el = page.locator(sel)
        el.click()
        if human:
            _human_ctrl_v(page)
        else:
            page.keyboard.press("Control+v")
        expect(el).to_have_value(TEST_TOKEN)

    for sel, human in [("#a06-mod-ce-false", False), ("#a07-mod-usermodify", True)]:
        copy_to_clipboard(page, TEST_TOKEN)
        el = page.locator(sel)
        el.click()
        if human:
            _human_ctrl_v(page)
        else:
            page.keyboard.press("Control+v")
        expect(el).to_have_text(TEST_TOKEN)

    # A09: Right-click mousedown readOnly + blur restored immediately
    a09 = page.locator("#a09-rightclick-md")
    a09.click()
    a09.click(button="right")
    page.keyboard.press("Escape")
    page.wait_for_timeout(80)
    assert page.evaluate(
        "() => ({ ro: document.getElementById('a09-rightclick-md').readOnly, focused: document.activeElement?.id === 'a09-rightclick-md' })"
    ) == {"ro": False, "focused": True}


def test_adversarial_wave2_blocks_without_extension(baseline_adv_page):
    """Prove all Wave 2 adversarial traps genuinely block paste in baseline Chromium."""
    page = baseline_adv_page
    for sel, expected_blocked in [
        ("#a13-delayed-150", ""),
        ("#a14-raf-chain", ""),
        ("#a15-cadence-inp", ""),
        ("#a17-trunc-1char", "M"),
        ("#a22-delayed-undo", ""),
    ]:
        copy_to_clipboard(page, TEST_TOKEN)
        el = page.locator(sel)
        el.click()
        page.keyboard.press("Control+v")
        page.wait_for_timeout(300)
        assert el.input_value() == expected_blocked, f"Baseline Wave 2 trap {sel} failed"

    # A19: form.reset() back to 'init'
    copy_to_clipboard(page, TEST_TOKEN)
    a19 = page.locator("#a19-form-reset")
    a19.click()
    page.keyboard.press("End")
    page.keyboard.press("Control+v")
    page.wait_for_timeout(200)
    assert a19.input_value() == "init"

    # CE traps: A16, A18, A20 (shadow), A21 (cooldown)
    for loc, append_end in [
        (page.locator("#a16-cadence-ce"), False),
        (page.locator("#a18-ce-prefill-clear"), True),
        (page.locator("#a20-shadow-ce-host").locator("#a20-shadow-ce"), False),
        (page.locator("#a21-ce-cooldown"), False),
    ]:
        copy_to_clipboard(page, TEST_TOKEN)
        loc.click()
        if append_end:
            page.keyboard.press("End")
        page.keyboard.press("Control+v")
        page.wait_for_timeout(200)
        assert loc.inner_text().strip() == ""


def test_adversarial_wave2_defeated_by_mustpaste(ext_adv_page):
    """Prove MustPaste defeats every Wave 2 adversarial trap."""
    page = ext_adv_page
    for sel, timeout_ms in [
        ("#a13-delayed-150", 6000),
        ("#a14-raf-chain", 5000),
        ("#a15-cadence-inp", 3000),
        ("#a17-trunc-1char", 2000),
        ("#a22-delayed-undo", 2000),
    ]:
        copy_to_clipboard(page, TEST_TOKEN)
        el = page.locator(sel)
        el.click()
        page.keyboard.press("Control+v")
        expect(el).to_have_value(TEST_TOKEN, timeout=timeout_ms)

    # A19: form.reset() rebuilds 'abc' + pasted token
    copy_to_clipboard(page, TEST_TOKEN)
    a19 = page.locator("#a19-form-reset")
    a19.click()
    page.keyboard.press("End")
    page.keyboard.press("Control+v")
    expect(a19).to_have_value("abc" + TEST_TOKEN, timeout=3000)

    # A16: cadence-gated contenteditable
    copy_to_clipboard(page, TEST_TOKEN)
    a16 = page.locator("#a16-cadence-ce")
    a16.click()
    page.keyboard.press("Control+v")
    expect(a16).to_have_text(TEST_TOKEN, timeout=3000)

    # A18: prefilled contenteditable cleared to ''
    copy_to_clipboard(page, TEST_TOKEN)
    a18 = page.locator("#a18-ce-prefill-clear")
    a18.click()
    page.keyboard.press("End")
    page.keyboard.press("Control+v")
    expect(a18).to_have_text("Hello " + TEST_TOKEN, timeout=3000)

    # A20: Shadow DOM contenteditable reversion
    copy_to_clipboard(page, TEST_TOKEN)
    a20 = page.locator("#a20-shadow-ce-host").locator("#a20-shadow-ce")
    a20.click()
    page.keyboard.press("Control+v")
    expect(a20).to_have_text(TEST_TOKEN, timeout=3000)

    # A21: contenteditable cooldown (contentEditable='false' on input)
    copy_to_clipboard(page, TEST_TOKEN)
    a21 = page.locator("#a21-ce-cooldown")
    a21.click()
    page.keyboard.press("Control+v")
    expect(a21).to_have_text(TEST_TOKEN, timeout=3000)


def test_adversarial_wave3_blocks_without_extension(baseline_adv_page):
    """Prove all Wave 3 adversarial traps genuinely block paste in baseline Chromium."""
    page = baseline_adv_page
    for sel, expected_blocked, hold_after in [
        ("#a23-mod-keyup-clear", "", 360),
        ("#a24-pw-keydown-gate", "", 0),
        ("#a25-data-len-trusted", "", 0),
        ("#a26-mod-display-none", "", 120),
        ("#a27-mod-vis-hidden", "", 120),
        ("#a28-space-sentinel", " ", 0),
    ]:
        copy_to_clipboard(page, TEST_TOKEN)
        el = page.locator(sel)
        el.click()
        if hold_after > 0:
            _human_ctrl_v(page, hold_before_v_ms=40, hold_after_v_ms=hold_after)
        else:
            page.keyboard.press("Control+v")
        page.wait_for_timeout(150)
        assert el.input_value() == expected_blocked, f"Baseline Wave 3 trap {sel} failed"

    # A29: dynamically written about:blank iframe
    copy_to_clipboard(page, TEST_TOKEN)
    a29 = page.frame_locator("#a29-about-blank").locator("#a29-blank-inp")
    a29.click()
    page.keyboard.press("Control+v")
    page.wait_for_timeout(150)
    assert a29.input_value() == ""


def test_adversarial_wave3_defeated_by_mustpaste(ext_adv_page):
    """Prove MustPaste defeats every Wave 3 adversarial trap + preserves WebIDL & M3 invariants."""
    page = ext_adv_page

    # Check M3 password hygiene stays intact even with A24's non-bubbling keydown
    page.evaluate(
        """() => {
            window.__a24WindowLeaks = [];
            window.addEventListener('keydown', (e) => { if (!e.isTrusted) window.__a24WindowLeaks.push(e.key); });
            window.addEventListener('keyup', (e) => { if (!e.isTrusted) window.__a24WindowLeaks.push(e.key); });
        }"""
    )

    for sel, hold_after in [
        ("#a23-mod-keyup-clear", 360),
        ("#a24-pw-keydown-gate", 0),
        ("#a25-data-len-trusted", 0),
        ("#a26-mod-display-none", 120),
        ("#a27-mod-vis-hidden", 120),
        ("#a28-space-sentinel", 0),
    ]:
        if sel == "#a24-pw-keydown-gate":
            page.evaluate("window.__a24WindowLeaks = []")
        copy_to_clipboard(page, TEST_TOKEN)
        el = page.locator(sel)
        el.click()
        if hold_after > 0:
            _human_ctrl_v(page, hold_before_v_ms=40, hold_after_v_ms=hold_after)
        else:
            page.keyboard.press("Control+v")
        expect(el).to_have_value(TEST_TOKEN, timeout=3000)
        if sel == "#a24-pw-keydown-gate":
            # Verify M3: A24 password fallback never bubbled any keydown/keyup to window
            assert page.evaluate("window.__a24WindowLeaks") == []

    # A29: dynamically written about:blank iframe after document.open()/write()/close()
    copy_to_clipboard(page, TEST_TOKEN)
    a29 = page.frame_locator("#a29-about-blank").locator("#a29-blank-inp")
    a29.click()
    page.keyboard.press("Control+v")
    expect(a29).to_have_value(TEST_TOKEN, timeout=3000)

    # Verify InputEvent.prototype.data WebIDL TypeError preserved on invalid receiver
    threw = page.evaluate(
        """() => {
            try {
                Object.getOwnPropertyDescriptor(InputEvent.prototype, 'data').get.call({});
                return false;
            } catch (e) {
                return e instanceof TypeError;
            }
        }"""
    )
    assert threw is True
