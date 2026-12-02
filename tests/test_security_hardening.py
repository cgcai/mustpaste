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


def test_h1_poisoned_function_call_weakmap_and_instanceof_cannot_leak_or_bypass(
    extension_env, test_server
):
    """H1: Overriding Function.prototype.call, WeakMap.prototype.set, String/RegExp replace, and window.* ctors must not leak nonces/secrets or bypass guards."""
    ctx, _ = extension_env
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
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

        # Paste into #t01 (paste-event blocker) and #t17 (reversion fallback)
        t01 = page.locator("#t01")
        paste_into(page, t01, TEST_TOKEN, wait_ms=250)
        assert t01.input_value() == TEST_TOKEN

        t17 = page.locator("#t17")
        paste_into(page, t17, TEST_TOKEN, wait_ms=350)
        assert t17.input_value() == TEST_TOKEN

        leaked = page.evaluate("window.__leaked")
        assert leaked["nonces"] == [], f"Channel nonce leaked via Function.prototype.call: {leaked}"
        assert leaked["secrets"] == [], f"Pasted secret leaked via prototype hooks: {leaked}"
        assert leaked["shadowRoots"] == 0, f"Closed ShadowRoot leaked via WeakMap.prototype.set: {leaked}"
    finally:
        page.close()


def test_h2_contenteditable_html_only_clipboard_cannot_bypass_sanitizer_xss(
    extension_env, test_server
):
    """H2: HTML-only clipboard payload (no text/plain) pasted into contenteditable must NOT insert raw HTML or execute XSS."""
    ctx, _ = extension_env
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=test_server.main_url)
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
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
        page.wait_for_timeout(250)

        res = page.evaluate(
            """() => {
                const el = document.getElementById('t21');
                return {
                    xss: window.__htmlOnlyXss,
                    childElements: el.querySelectorAll('*').length,
                    innerHtml: el.innerHTML,
                };
            }"""
        )
        assert res["xss"] is False
        assert res["childElements"] == 0, f"HTML-only payload injected DOM elements: {res}"
    finally:
        page.close()


def test_h3_fake_event_preventDefault_cannot_forge_telemetry(extension_env, test_server):
    """H3: Passing fake { isTrusted: true, type: 'paste' } or Object.create(Event) to Event.prototype.preventDefault must NOT forge telemetry."""
    ctx, _ = extension_env
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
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
        page.wait_for_timeout(200)

        sw = ctx.service_workers[0]
        tab_states = sw.evaluate(
            "async () => (await chrome.storage.session.get({ tabStates: {} })).tabStates"
        )
        matching_states = [
            st for st in tab_states.values() if isinstance(st, dict) and test_server.main_url in st.get("url", "")
        ]
        assert all(st.get("count", 0) == 0 for st in matching_states), (
            f"Fake event forged telemetry: {matching_states}"
        )
    finally:
        page.close()


def test_h4_dom_clobbering_and_prespoofed_symbol_cannot_break_mustpaste(
    extension_env, test_server
):
    """H4: DOM clobbering document.documentElement and pre-defining Symbol.for sentinel cannot block dynamic injection or handshake."""
    ctx, _ = extension_env
    sw = ctx.service_workers[0]
    page = None
    try:
        # 1) Start with ZERO rules so page loads clean, pre-spoof Symbol.for sentinel + clobber document.documentElement
        set_extension_rules(ctx, [], global_enabled=True)
        page = open_suite_page(ctx, test_server)
        page.evaluate(
            """() => {
                window[Symbol.for('mustpaste.installed.v1')] = true;
                const img = document.createElement('img');
                img.name = 'documentElement';
                img.setAttribute('data-mp-k', '00000000000000000000000000000000');
                document.body.appendChild(img);
            }"""
        )

        # 2) Dynamically enable rule + inject into this live tab via authorized service worker call
        set_extension_rules(
            ctx,
            [{"id": "r-sec-suite", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        # Trigger dynamic injection via popup RPC (authorized extension origin)
        ext_id = sw.url.split("/")[2]
        tab_id = sw.evaluate(
            """async (prefix) => {
                const tabs = await chrome.tabs.query({});
                const m = tabs.find((t) => t.url && t.url.startsWith(prefix));
                return m ? m.id : -1;
            }""",
            test_server.main_url,
        )
        dash = ctx.new_page()
        try:
            dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
            dash.evaluate(
                """async ({ tabId, url }) => {
                    await chrome.runtime.sendMessage({ type: 'ENABLE_MATCHING_FOR_TAB', tabId, url });
                }""",
                {"tabId": tab_id, "url": test_server.index_url},
            )
        finally:
            dash.close()

        page.bring_to_front()
        page.wait_for_timeout(200)
        t01 = page.locator("#t01")
        paste_into(page, t01, TEST_TOKEN, wait_ms=250)
        assert t01.input_value() == TEST_TOKEN
    finally:
        if page is not None:
            page.close()
        set_extension_rules(
            ctx,
            [{"id": "r-sec-suite", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )


def test_h5_build_script_verifies_esbuild_sha256():
    """H5: scripts/build.py must reject tampered binaries/tarballs with mismatched SHA-256 checksums."""
    import importlib.util
    import pathlib

    build_py = pathlib.Path(__file__).resolve().parent.parent / "scripts" / "build.py"
    spec = importlib.util.spec_from_file_location("mustpaste_build", build_py)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    # Valid cached binary passes
    esbuild_bin = mod.ensure_esbuild()
    assert esbuild_bin.exists()

    # Mismatched digest raises RuntimeError
    with pytest.raises(RuntimeError, match="SHA-256 verification failed"):
        mod.verify_sha256(b"tampered-binary", "0" * 64, "test-binary")


def test_m1_and_l1_frame_url_isolation_and_router_prototype_lookup_blocked(
    extension_env, test_server
):
    """M1 & L1: blob:/sandboxed frames must not inherit unrelated tabUrl, and router must reject Object.prototype keys."""
    ctx, _ = extension_env
    sw = ctx.service_workers[0]

    # M1: Unit check on getEffectiveUrlForMatching
    eff = sw.evaluate(
        """() => {
            const fn = self.MustPasteRules.getEffectiveUrlForMatching;
            return {
                blobOther: fn('blob:https://widget.example/1234', 'https://bank.example/login', 'https://widget.example'),
                sandboxedSrcdoc: fn('about:srcdoc', 'https://bank.example/login', 'null'),
                sameOriginSrcdoc: fn('about:srcdoc', 'https://bank.example/login', 'https://bank.example'),
                dataOpaque: fn('data:text/html,hi', 'https://bank.example/login', 'null'),
            };
        }"""
    )
    assert eff["blobOther"] == "https://widget.example/"
    assert eff["sandboxedSrcdoc"] == ""
    assert eff["sameOriginSrcdoc"] == "https://bank.example/"
    assert eff["dataOpaque"] == ""

    # L1: Prototype keys sent from content script must return unknown_message
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        proto_res = sw.evaluate(
            """async (origin) => {
                const tabs = await chrome.tabs.query({});
                const tab = tabs.find((t) => t.url && t.url.startsWith(origin));
                const [{ result }] = await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    world: 'ISOLATED',
                    func: async () => {
                        const out = [];
                        for (const badType of ['toString', 'constructor', 'valueOf', 'hasOwnProperty']) {
                            const r = await chrome.runtime.sendMessage({ type: badType });
                            out.push({ badType, r });
                        }
                        return out;
                    },
                });
                return result;
            }""",
            test_server.main_url,
        )
        for item in proto_res:
            assert item["r"] == {"ok": False, "error": "unknown_message"}, f"Unexpected router response: {item}"
    finally:
        page.close()


def test_m2_import_strips_extra_bloat_nested_proto_and_dedupes_replace_ids(extension_env):
    """M2: JSON import must strip arbitrary bloat keys, strip nested __proto__, and deduplicate duplicate IDs in replace mode."""
    ctx, ext_id = extension_env
    dash = ctx.new_page()
    try:
        dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        raw_payload = json.dumps(
            {
                "app": "MustPaste",
                "schemaVersion": 2,
                "rules": [
                    {
                        "id": "dup-id",
                        "pattern": "https://one.example/*",
                        "enabled": True,
                        "bloatKey": "X" * 50000,
                        "nested": {"__proto__": {"bad": 1}, "ok": 2},
                    },
                    {
                        "id": "dup-id",
                        "pattern": "https://two.example/*",
                        "enabled": True,
                        "extraSecret": "drop-me",
                    },
                ],
            }
        )
        res = dash.evaluate(
            """async (raw) => await chrome.runtime.sendMessage({
                type: 'IMPORT_DATA',
                mode: 'replace',
                payload: JSON.parse(raw),
            })""",
            raw_payload,
        )
        assert res["ok"] is True

        state = dash.evaluate("async () => await chrome.runtime.sendMessage({ type: 'GET_DASHBOARD_STATE' })")
        rules = state["rules"]
        assert len(rules) == 2
        ids = [r["id"] for r in rules]
        assert len(set(ids)) == 2, f"Duplicate IDs survived replace import: {ids}"
        for r in rules:
            assert "bloatKey" not in r
            assert "nested" not in r
            assert "extraSecret" not in r
    finally:
        set_extension_rules(
            ctx,
            [{"id": "r-sec-suite", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        dash.close()


def test_m3_and_l3_password_fallback_no_keydown_leak_and_linear_glob_match(
    extension_env, test_server
):
    """M3 & L3: Reversion fallback on <input type='password'> must not broadcast plaintext keydown/keyup to window, and globMatch must be strictly linear."""
    ctx, _ = extension_env
    sw = ctx.service_workers[0]

    # L3: Worst-case quadratic input for naive glob must complete in < 50ms, and control chars / # rejected
    l3 = sw.evaluate(
        """() => {
            const { globMatch, normalizeRulePattern } = self.MustPasteRules;
            const pat = '*' + 'a'.repeat(400) + 'b';
            const txt = 'a'.repeat(20000);
            const t0 = performance.now();
            const matched = globMatch(pat, txt);
            const elapsed = performance.now() - t0;
            return {
                matched,
                elapsed,
                ctrlBad: normalizeRulePattern('https://example.com/a\\x00b').ok,
                hashBad: normalizeRulePattern('https://example.com/a#frag').ok,
            };
        }"""
    )
    assert l3["matched"] is False
    assert l3["elapsed"] < 50, f"globMatch took {l3['elapsed']}ms — not linear!"
    assert l3["ctrlBad"] is False
    assert l3["hashBad"] is False

    # M3: Password input reversion fallback must NOT broadcast plaintext keydown/keyup characters
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        page.evaluate(
            """() => {
                window.__pwKeys = [];
                window.__pwInputData = [];
                window.addEventListener('keydown', (e) => {
                    if (!e.isTrusted) window.__pwKeys.push(e.key);
                });
                window.addEventListener('keyup', (e) => {
                    if (!e.isTrusted) window.__pwKeys.push(e.key);
                });
                window.addEventListener('input', (e) => {
                    if (!e.isTrusted && e.data) window.__pwInputData.push(e.data);
                });
                // Ensure #t18 (length-delta trap) is type="password"
                document.getElementById('t18').type = 'password';
            }"""
        )
        t18 = page.locator("#t18")
        paste_into(page, t18, TEST_TOKEN, wait_ms=350)
        assert t18.input_value() == TEST_TOKEN

        leaked = page.evaluate("() => ({ keys: window.__pwKeys, data: window.__pwInputData })")
        assert leaked["keys"] == [], f"Password chars broadcast via synthetic keydown/keyup: {leaked}"
        assert leaked["data"] == [], f"Password chars broadcast via synthetic InputEvent.data: {leaked}"
    finally:
        page.close()
