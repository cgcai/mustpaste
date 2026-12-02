"""Security hardening tests for MustPaste content script, bridge, router, and UI."""

from __future__ import annotations

import json
import time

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
        [{"id": "r-sec-suite", "pattern": "http://127.0.0.1/*", "enabled": True}],
        global_enabled=True,
    )
    try:
        yield
    finally:
        set_extension_rules(ctx, [], global_enabled=True)


def test_contenteditable_html_paste_downgraded_to_plain_text_no_xss(extension_env, test_server):
    """Pasting rich HTML into contenteditable must downgrade to plain text and never inject DOM/XSS."""
    ctx, _ = extension_env
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=test_server.main_url)
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        # 1) Rich HTML clipboard payload with <img onerror> and <a href="javascript:...">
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
        page.wait_for_timeout(250)

        res = page.evaluate(
            """() => {
                const el = document.getElementById('t21');
                return {
                    xssFired: window.__xssFired,
                    text: el.textContent,
                    childElements: el.querySelectorAll('*').length,
                    hasImg: el.querySelector('img') !== null,
                    hasLink: el.querySelector('a') !== null,
                };
            }"""
        )
        assert res["xssFired"] is False
        assert res["childElements"] == 0, f"Unexpected HTML elements inserted: {res}"
        assert res["hasImg"] is False
        assert res["hasLink"] is False
        assert "SafePlainText-123" in res["text"]

        # 2) Literal HTML string in plain-text clipboard must also remain inert text
        page.evaluate("document.getElementById('t21').textContent = ''")
        literal_html = '<img src=x onerror="window.__xssFired=true">'
        paste_into(page, t21, literal_html, wait_ms=250)
        res2 = page.evaluate(
            """() => {
                const el = document.getElementById('t21');
                return {
                    xssFired: window.__xssFired,
                    text: el.textContent,
                    childElements: el.querySelectorAll('*').length,
                };
            }"""
        )
        assert res2["xssFired"] is False
        assert res2["childElements"] == 0
        assert literal_html in res2["text"]
    finally:
        page.close()


def test_untrusted_synthetic_paste_events_ignored(extension_env, test_server):
    """Capture-phase handlers must ignore untrusted (script-dispatched) events."""
    ctx, _ = extension_env
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        # Dispatch synthetic (isTrusted === false) contextmenu, paste, and keydown events
        result = page.evaluate(
            """() => {
                window.__t24aBlockerRan = false;
                const t24a = document.getElementById('t24a');
                const cm = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
                t24a.dispatchEvent(cm);

                const t01 = document.getElementById('t01');
                t01.focus();
                let pasteBlockedByPage = false;
                const onPaste = (e) => { if (e.defaultPrevented) pasteBlockedByPage = true; };
                const pe = new Event('paste', { bubbles: true, cancelable: true });
                t01.dispatchEvent(pe);

                const ke = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true });
                t01.dispatchEvent(ke);

                return {
                    t24aBlockerRan: window.__t24aBlockerRan,
                    pasteDefaultPrevented: pe.defaultPrevented,
                };
            }"""
        )
        # Because MustPaste ignores untrusted events, t24a's page listener STILL runs
        assert result["t24aBlockerRan"] is True
        # And t01's onpaste="return false" runs normally on the untrusted paste event
        assert result["pasteDefaultPrevented"] is True

        # Verify zero telemetry events were recorded for the untrusted events
        sw = ctx.service_workers[0]
        tab_states = sw.evaluate(
            "async () => (await chrome.storage.session.get({ tabStates: {} })).tabStates"
        )
        matching_states = [
            st for st in tab_states.values() if isinstance(st, dict) and test_server.main_url in st.get("url", "")
        ]
        assert all(st.get("count", 0) == 0 for st in matching_states)
    finally:
        page.close()


def test_postmessage_spoofing_disable_and_telemetry_flood_blocked(extension_env, test_server):
    """Page JS cannot spoof SET_CONFIG or PASTE_UNBLOCKED via window.postMessage, and observes zero bridge messages."""
    ctx, _ = extension_env
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        # Attempt to disable MustPaste and flood spoofed telemetry via postMessage
        page.evaluate(
            """() => {
                window.__observedBridgeMessages = [];
                window.addEventListener('message', (ev) => {
                    if (ev.data && (ev.data.source === 'mustpaste-main' || ev.data.source === 'mustpaste-bridge')) {
                        window.__observedBridgeMessages.push(ev.data);
                    }
                });
                window.postMessage({ source: 'mustpaste-bridge', type: 'SET_CONFIG', enabled: false }, '*');
                for (let i = 0; i < 25; i++) {
                    window.postMessage({
                        source: 'mustpaste-main',
                        type: 'PASTE_UNBLOCKED',
                        technique: '<script>alert(1)</script>',
                        tag: 'SPOOFED_TAG',
                    }, '*');
                }
            }"""
        )
        page.wait_for_timeout(150)

        # Clear our own spoofed messages from the spy, then perform a real paste
        page.evaluate("window.__observedBridgeMessages = []")
        t01 = page.locator("#t01")
        paste_into(page, t01, TEST_TOKEN, wait_ms=250)

        # MustPaste must STILL be enabled and unblock the real paste
        assert t01.input_value() == TEST_TOKEN

        # The page must NOT have observed any postMessage traffic from MustPaste during the real paste
        observed = page.evaluate("window.__observedBridgeMessages")
        assert observed == [], f"Unexpected postMessage traffic leaked to page: {observed}"

        # Check background session stats: no spoofed techniques/tags, count is small (real paste only)
        sw = ctx.service_workers[0]
        tab_states = sw.evaluate(
            "async () => (await chrome.storage.session.get({ tabStates: {} })).tabStates"
        )
        matching_states = [
            st for st in tab_states.values() if isinstance(st, dict) and test_server.main_url in st.get("url", "")
        ]
        assert len(matching_states) >= 1
        latest = matching_states[-1]
        assert latest["count"] < 10
        for ev in latest.get("events", []):
            assert "<script>" not in ev["technique"]
            assert ev["tag"] != "SPOOFED_TAG"
    finally:
        page.close()


def test_privileged_background_messages_reject_non_extension_senders(extension_env, test_server):
    """Privileged UI messages sent from a content-script (non-extension-origin) sender must be rejected."""
    ctx, _ = extension_env
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        sw = ctx.service_workers[0]
        results = sw.evaluate(
            """async (origin) => {
                const tabs = await chrome.tabs.query({});
                const tab = tabs.find((t) => t.url && t.url.startsWith(origin));
                if (!tab || typeof tab.id !== 'number') {
                    return { error: 'tab_not_found' };
                }
                const [{ result }] = await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    world: 'ISOLATED',
                    func: async () => {
                        const attempts = [
                            { type: 'ADD_RULE', pattern: 'https://evil.example/*' },
                            { type: 'EXPORT_DATA' },
                            { type: 'IMPORT_DATA', mode: 'replace', payload: { rules: [] } },
                            { type: 'REMOVE_RULE', id: 'r-sec-suite' },
                            { type: 'SET_GLOBAL_ENABLED', enabled: false },
                            { type: 'GET_DASHBOARD_STATE' },
                        ];
                        const out = [];
                        for (const msg of attempts) {
                            const resp = await chrome.runtime.sendMessage(msg);
                            out.push({ type: msg.type, resp });
                        }
                        return out;
                    },
                });
                return { results: result };
            }""",
            test_server.main_url,
        )
        assert "results" in results, f"Failed to run isolated-world probe: {results}"
        for item in results["results"]:
            assert item["resp"] == {"ok": False, "error": "unauthorized"}, (
                f"Expected unauthorized for {item['type']}, got {item['resp']}"
            )

        # Verify original rule is completely untouched
        stored = sw.evaluate("async () => (await chrome.storage.local.get(['rules', 'globalEnabled']))")
        assert stored["globalEnabled"] is True
        assert any(r["id"] == "r-sec-suite" for r in stored["rules"])
    finally:
        page.close()


def test_redos_pattern_matching_completes_in_linear_time(extension_env):
    """Pathological wildcard glob patterns must evaluate in linear time and respect length limits."""
    ctx, ext_id = extension_env
    dash = ctx.new_page()
    try:
        dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        evil_pattern = "https://example.com/" + ("*a" * 30) + "b"
        evil_url = "https://example.com/" + ("a" * 60) + "c"

        # Add the pathological pattern via authorized Dashboard RPC
        add_res = dash.evaluate(
            """async (pattern) => await chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern })""",
            evil_pattern,
        )
        assert add_res["ok"] is True
        rule_id = add_res["rule"]["id"]

        try:
            # Evaluate it in the URL Collision Tester and measure wall time
            t0 = time.monotonic()
            dash.locator("#dash-url-tester").fill(evil_url)
            dash.locator("#dash-url-tester-summary").wait_for(state="visible", timeout=2000)
            elapsed_ms = (time.monotonic() - t0) * 1000
            assert elapsed_ms < 500, f"Glob matching took too long ({elapsed_ms:.1f}ms) — possible ReDoS!"
            assert "No rules match" in dash.locator("#dash-url-tester-summary").inner_text()
        finally:
            dash.evaluate(
                "async (id) => await chrome.runtime.sendMessage({ type: 'REMOVE_RULE', id })",
                rule_id,
            )

        # Pattern exceeding MAX_PATTERN_LENGTH (512) must be rejected
        too_long = "https://example.com/" + ("a" * 520)
        long_res = dash.evaluate(
            """async (pattern) => await chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern })""",
            too_long,
        )
        assert long_res["ok"] is False
    finally:
        dash.close()


def test_import_blocks_prototype_pollution_and_dashboard_xss(extension_env):
    """Importing JSON with __proto__ keys and HTML/XSS note strings must not pollute prototypes or execute scripts."""
    ctx, ext_id = extension_env
    dash = ctx.new_page()
    try:
        dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        xss_note = '<img src=x onerror="window.__dashXss=1"><script>window.__dashXss=2</script>'
        malicious_json = (
            '{"app":"MustPaste","schemaVersion":2,"__proto__":{"polluted":true},'
            '"rules":[{"pattern":"https://proto-test.example/*","enabled":true,'
            f'"note":{json.dumps(xss_note)},'
            '"__proto__":{"isAdmin":true},"constructor":{"prototype":{"hacked":true}}}]}'
        )

        import_res = dash.evaluate(
            """async (rawJson) => {
                window.__dashXss = undefined;
                const payload = JSON.parse(rawJson);
                return await chrome.runtime.sendMessage({
                    type: 'IMPORT_DATA',
                    mode: 'merge',
                    payload,
                });
            }""",
            malicious_json,
        )
        assert import_res["ok"] is True

        # Reload dashboard so the imported rule renders in the table
        dash.reload(wait_until="load")
        dash.wait_for_timeout(200)

        check = dash.evaluate(
            """() => {
                const tbody = document.getElementById('dash-rules-body');
                return {
                    polluted: ({}).polluted,
                    isAdmin: ({}).isAdmin,
                    hacked: ({}).hacked,
                    dashXss: window.__dashXss,
                    injectedImgs: tbody.querySelectorAll('img').length,
                    injectedScripts: tbody.querySelectorAll('script').length,
                    bodyText: tbody.textContent,
                };
            }"""
        )
        assert check["polluted"] is None
        assert check["isAdmin"] is None
        assert check["hacked"] is None
        assert check["dashXss"] is None
        assert check["injectedImgs"] == 0
        assert check["injectedScripts"] == 0
        assert '<img src=x onerror="window.__dashXss=1">' in check["bodyText"]

        # Also check service worker prototype is unpolluted
        sw = ctx.service_workers[0]
        sw_check = sw.evaluate(
            "() => ({ polluted: ({}).polluted, isAdmin: ({}).isAdmin, hacked: ({}).hacked })"
        )
        assert sw_check == {"polluted": None, "isAdmin": None, "hacked": None}
    finally:
        # Clean up imported test rule
        dash.evaluate(
            """async () => {
                const st = await chrome.runtime.sendMessage({ type: 'GET_DASHBOARD_STATE' });
                for (const r of st.rules || []) {
                    if (r.pattern === 'https://proto-test.example/*') {
                        await chrome.runtime.sendMessage({ type: 'REMOVE_RULE', id: r.id });
                    }
                }
            }"""
        )
        dash.close()


def test_hijacked_global_event_constructors_do_not_break_mustpaste(extension_env, test_server):
    """Poisoning window.Event/InputEvent/KeyboardEvent/Array.from/performance.now after document_start must not break MustPaste."""
    ctx, _ = extension_env
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        # Poison globals in MAIN world after MustPaste has already snapshotted native references at document_start
        page.evaluate(
            """() => {
                window.InputEvent = function() { throw new Error('hijacked InputEvent'); };
                window.KeyboardEvent = function() { throw new Error('hijacked KeyboardEvent'); };
                window.Event = function() { throw new Error('hijacked Event'); };
                Array.from = function() { throw new Error('hijacked Array.from'); };
                performance.now = function() { throw new Error('hijacked performance.now'); };
            }"""
        )
        # T17 triggers reversion-fallback's simulated typing using InputEvent/KeyboardEvent/Event/Array.from
        t17 = page.locator("#t17")
        paste_into(page, t17, TEST_TOKEN, wait_ms=350)
        assert t17.input_value() == TEST_TOKEN
    finally:
        page.close()
