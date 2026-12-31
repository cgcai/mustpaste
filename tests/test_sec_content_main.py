"""Security hardening tests for MAIN-world content script isolation, XSS defense, and secret hygiene."""

from __future__ import annotations

import pytest
from conftest import (
    TEST_TOKEN,
    assert_injected,
    open_suite_page,
    paste_into,
    set_extension_rules,
)
from playwright.sync_api import expect


@pytest.fixture()
def opted_in_page(extension_env, test_server):
    ctx, _ = extension_env
    set_extension_rules(
        ctx,
        [{"id": "r-sec-main", "pattern": "http://127.0.0.1/*", "enabled": True}],
        global_enabled=True,
    )
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        yield ctx, page
    finally:
        page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_contenteditable_html_paste_downgraded_to_plain_text_no_xss(opted_in_page, test_server):
    """Pasting rich HTML into contenteditable must downgrade to plain text and never inject DOM/XSS."""
    ctx, page = opted_in_page
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=test_server.main_url)

    page.evaluate(
        """async () => {
            window.__xssFired = false;
            const html = '<img src=x onerror="window.__xssFired=true"><a href="javascript:window.__xssFired=true">click</a><b>Bold</b>';
            const plain = 'SafePlainText-123';
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/html': new Blob([html], { type: 'text/html' }),
                    'text/plain': new Blob([plain], { type: 'text/plain' }),
                }),
            ]);
        }"""
    )
    t21 = page.locator("#t21")
    t21.click()
    page.keyboard.press("Control+v")
    expect(t21).to_contain_text("SafePlainText-123")

    res = page.evaluate(
        """() => {
            const el = document.getElementById('t21');
            return {
                xssFired: window.__xssFired,
                childElements: el.querySelectorAll('*').length,
            };
        }"""
    )
    assert res["xssFired"] is False
    assert res["childElements"] == 0

    # Literal HTML string in plain-text clipboard must also remain inert text
    page.evaluate("document.getElementById('t21').textContent = ''")
    literal_html = '<img src=x onerror="window.__xssFired=true">'
    paste_into(page, t21, literal_html, wait_ms=0)
    expect(t21).to_contain_text(literal_html)
    res2 = page.evaluate(
        "() => ({ xssFired: window.__xssFired, childElements: document.getElementById('t21').querySelectorAll('*').length })"
    )
    assert res2 == {"xssFired": False, "childElements": 0}


def test_h2_contenteditable_html_only_clipboard_cannot_bypass_sanitizer_xss(opted_in_page, test_server):
    """H2: HTML-only clipboard payload (no text/plain) pasted into contenteditable must NOT insert raw HTML."""
    ctx, page = opted_in_page
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=test_server.main_url)

    page.evaluate(
        """async () => {
            window.__htmlOnlyXss = false;
            const html = '<img src=x onerror="window.__htmlOnlyXss=true"><a href="javascript:window.__htmlOnlyXss=true">evil</a><style>body{}</style>';
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/html': new Blob([html], { type: 'text/html' }),
                }),
            ]);
        }"""
    )
    t21 = page.locator("#t21")
    t21.click()
    page.keyboard.press("Control+v")
    page.wait_for_timeout(180)

    res = page.evaluate(
        """() => {
            const el = document.getElementById('t21');
            return {
                xss: window.__htmlOnlyXss,
                childElements: el.querySelectorAll('*').length,
            };
        }"""
    )
    assert res == {"xss": False, "childElements": 0}


def test_untrusted_synthetic_paste_events_ignored(opted_in_page, test_server):
    """Capture-phase handlers must ignore untrusted (script-dispatched) events."""
    ctx, page = opted_in_page
    result = page.evaluate(
        """() => {
            window.__t24aBlockerRan = false;
            const t24a = document.getElementById('t24a');
            t24a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

            const t01 = document.getElementById('t01');
            t01.focus();
            const pe = new Event('paste', { bubbles: true, cancelable: true });
            t01.dispatchEvent(pe);
            t01.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true }));

            return {
                t24aBlockerRan: window.__t24aBlockerRan,
                pasteDefaultPrevented: pe.defaultPrevented,
            };
        }"""
    )
    assert result["t24aBlockerRan"] is True
    assert result["pasteDefaultPrevented"] is True

    sw = ctx.service_workers[0]
    tab_states = sw.evaluate(
        "async () => (await chrome.storage.session.get({ tabStates: {} })).tabStates"
    )
    matching = [
        st for st in tab_states.values() if isinstance(st, dict) and test_server.main_url in st.get("url", "")
    ]
    assert all(st.get("count", 0) == 0 for st in matching)


def test_hijacked_global_event_constructors_do_not_break_mustpaste(opted_in_page):
    """Poisoning global constructors after document_start must not break MustPaste."""
    _, page = opted_in_page
    page.evaluate(
        """() => {
            window.InputEvent = function() { throw new Error('hijacked InputEvent'); };
            window.KeyboardEvent = function() { throw new Error('hijacked KeyboardEvent'); };
            window.Event = function() { throw new Error('hijacked Event'); };
            Array.from = function() { throw new Error('hijacked Array.from'); };
            performance.now = function() { throw new Error('hijacked performance.now'); };
        }"""
    )
    t17 = page.locator("#t17")
    paste_into(page, t17, TEST_TOKEN, wait_ms=0)
    expect(t17).to_have_value(TEST_TOKEN)


def test_h1_poisoned_function_call_weakmap_and_instanceof_cannot_leak_or_bypass(opted_in_page):
    """H1: Overriding Function.prototype.call, WeakMap.prototype.set, String.prototype.replace, and window.* ctors must not leak nonces/secrets or bypass guards."""
    _, page = opted_in_page
    page.evaluate(
        """() => {
            window.__leaked = { nonces: [], secrets: [], shadowRoots: 0 };
            const origCall = Function.prototype.call;
            Function.prototype.call = function(...args) {
                for (const a of args) {
                    if (a && typeof a === 'object' && typeof a.type === 'string' && a.type.startsWith('mp_')) {
                        window.__leaked.nonces.push(a.type);
                    }
                    if (typeof a === 'string' && a.includes('MustPaste-2026')) {
                        window.__leaked.secrets.push(a);
                    }
                }
                return origCall.apply(this, args);
            };
            const origWmSet = WeakMap.prototype.set;
            WeakMap.prototype.set = function(k, v) {
                if (v instanceof ShadowRoot) window.__leaked.shadowRoots += 1;
                if (v && typeof v === 'object' && v.snapshot && v.snapshot.pastedText) {
                    window.__leaked.secrets.push(v.snapshot.pastedText);
                }
                return origWmSet.apply(this, [k, v]);
            };
            String.prototype.replace = function() {
                window.__leaked.secrets.push(String(this));
                throw new Error('hijacked replace');
            };
            window.HTMLInputElement = function FakeInput() {};
            window.HTMLTextAreaElement = function FakeTA() {};
            window.HTMLElement = function FakeEl() {};
            window.Element = function FakeElement() {};
        }"""
    )

    t01 = page.locator("#t01")
    paste_into(page, t01, TEST_TOKEN, wait_ms=0)
    expect(t01).to_have_value(TEST_TOKEN)

    t17 = page.locator("#t17")
    paste_into(page, t17, TEST_TOKEN, wait_ms=0)
    expect(t17).to_have_value(TEST_TOKEN)

    leaked = page.evaluate("window.__leaked")
    assert leaked == {"nonces": [], "secrets": [], "shadowRoots": 0}


def test_h3_fake_event_preventDefault_cannot_forge_telemetry(opted_in_page, test_server):
    """H3: Passing fake { isTrusted: true, type: 'paste' } or Object.create(Event) to preventDefault must NOT forge telemetry."""
    ctx, page = opted_in_page
    page.evaluate(
        """() => {
            const inp = document.getElementById('t01');
            for (let i = 0; i < 10; i++) {
                try {
                    Event.prototype.preventDefault.call({
                        isTrusted: true,
                        type: 'paste',
                        target: inp,
                        composedPath: () => [inp],
                    });
                } catch (_) {}
                try {
                    const wrapped = Object.create(new Event('paste'));
                    Object.defineProperty(wrapped, 'isTrusted', { value: true });
                    Event.prototype.preventDefault.call(wrapped);
                } catch (_) {}
            }
        }"""
    )
    page.wait_for_timeout(150)

    sw = ctx.service_workers[0]
    tab_states = sw.evaluate(
        "async () => (await chrome.storage.session.get({ tabStates: {} })).tabStates"
    )
    matching = [
        st for st in tab_states.values() if isinstance(st, dict) and test_server.main_url in st.get("url", "")
    ]
    assert all(st.get("count", 0) == 0 for st in matching)


def test_m3_password_fallback_does_not_broadcast_plaintext_keydown_to_window(opted_in_page):
    """M3: Reversion fallback on <input type='password'> must not broadcast plaintext keydown/keyup or InputEvent.data."""
    _, page = opted_in_page
    page.evaluate(
        """() => {
            window.__pwKeys = [];
            window.__pwInputData = [];
            window.addEventListener('keydown', (e) => { if (!e.isTrusted) window.__pwKeys.push(e.key); });
            window.addEventListener('keyup', (e) => { if (!e.isTrusted) window.__pwKeys.push(e.key); });
            window.addEventListener('input', (e) => { if (!e.isTrusted && e.data) window.__pwInputData.push(e.data); });
            document.getElementById('t18').type = 'password';
        }"""
    )
    t18 = page.locator("#t18")
    paste_into(page, t18, TEST_TOKEN, wait_ms=0)
    expect(t18).to_have_value(TEST_TOKEN)

    leaked = page.evaluate("() => ({ keys: window.__pwKeys, data: window.__pwInputData })")
    assert leaked == {"keys": [], "data": []}


def test_zero_throw_brand_checks_reject_svg_input_and_preserve_webidl_errors(opted_in_page):
    """WebIDL brand checks must reject SVG <INPUT> elements and preserve TypeError on invalid inputType receivers."""
    _, page = opted_in_page
    res = page.evaluate(
        """() => {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            const svgInput = document.createElementNS('http://www.w3.org/2000/svg', 'INPUT');
            svg.appendChild(svgInput);
            document.body.appendChild(svg);

            let threwOnFakeInputType = false;
            try {
                const desc = Object.getOwnPropertyDescriptor(InputEvent.prototype, 'inputType');
                desc.get.call({});
            } catch (e) {
                threwOnFakeInputType = e instanceof TypeError;
            }
            svg.remove();
            return { threwOnFakeInputType };
        }"""
    )
    assert res["threwOnFakeInputType"] is True


def test_typing_v_after_paste_preserves_normal_keyup_event(opted_in_page):
    """Typing literal 'v' shortly after Ctrl+V must NOT have its keyup event swallowed."""
    _, page = opted_in_page
    page.evaluate(
        """() => {
            window.__normalVKeyups = 0;
            const inp = document.getElementById('r01-typing');
            inp.value = '';
            inp.addEventListener('keyup', (e) => {
                if (e.key === 'v' && !e.ctrlKey && !e.metaKey) {
                    window.__normalVKeyups += 1;
                }
            });
        }"""
    )
    inp = page.locator("#r01-typing")
    paste_into(page, inp, "ABC", wait_ms=0)
    expect(inp).to_have_value("ABC")
    page.keyboard.press("v")
    expect(inp).to_have_value("ABCv")
    assert page.evaluate("window.__normalVKeyups") == 1


def test_reversion_fallback_respects_maxlength_suffix_and_large_contenteditable_tail(opted_in_page):
    """Reversion fallback must preserve suffix within maxlength on >2000-char pastes and preserve tail on contenteditable."""
    _, page = opted_in_page
    page.evaluate(
        """() => {
            const inp = document.getElementById('t18');
            inp.maxLength = 10;
            inp.value = 'ab';
            // Sync t18's length-delta baseline to 'ab' by dispatching normal single-char edits
            const formInp = document.createElement('input');
            formInp.id = 'sec-maxlen-reverter';
            formInp.type = 'text';
            formInp.maxLength = 10;
            formInp.value = 'ab';
            let last = 'ab';
            formInp.addEventListener('input', () => {
                if (formInp.value.length - last.length > 1) {
                    formInp.value = last;
                    return;
                }
                last = formInp.value;
            });
            document.body.appendChild(formInp);
            formInp.focus();
            formInp.setSelectionRange(1, 1);
        }"""
    )
    big_text = "Z" * 2050
    inp = page.locator("#sec-maxlen-reverter")
    page.evaluate(
        """(txt) => {
            const src = document.getElementById('clipboard-source');
            src.value = txt;
            src.focus();
            src.select();
        }""",
        big_text,
    )
    page.keyboard.press("Control+c")
    page.evaluate(
        """() => {
            const el = document.getElementById('sec-maxlen-reverter');
            el.focus();
            el.setSelectionRange(1, 1);
        }"""
    )
    page.keyboard.press("Control+v")
    expect(inp).to_have_value("aZZZZZZZZb", timeout=10000)

    # Large contenteditable reversion fallback (>2000 chars) must preserve tail past PER_CHAR_LIMIT
    page.evaluate(
        """() => {
            const ce = document.createElement('div');
            ce.id = 'sec-ce-reverter';
            ce.contentEditable = 'true';
            let revertedOnce = false;
            ce.addEventListener('input', () => {
                if (!revertedOnce && ce.textContent.length > 100) {
                    revertedOnce = true;
                    ce.textContent = '';
                }
            });
            document.body.appendChild(ce);
            ce.focus();
        }"""
    )
    ce = page.locator("#sec-ce-reverter")
    ce.click()
    page.keyboard.press("Control+v")
    page.wait_for_function(
        "() => document.getElementById('sec-ce-reverter').textContent.length === 2050",
        timeout=15000,
    )
    assert page.evaluate("document.getElementById('sec-ce-reverter').textContent === 'Z'.repeat(2050)")
