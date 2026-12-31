"""Security hardening tests for MAIN<->ISOLATED bridge, background router authz, and dynamic injection."""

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
        [{"id": "r-sec-bridge", "pattern": "http://127.0.0.1/*", "enabled": True}],
        global_enabled=True,
    )
    page = open_suite_page(ctx, test_server)
    assert_injected(page)
    try:
        yield ctx, page
    finally:
        page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_postmessage_spoofing_disable_and_telemetry_flood_blocked(opted_in_page, test_server):
    """Page JS cannot spoof SET_CONFIG or PASTE_UNBLOCKED via window.postMessage, and observes zero bridge messages."""
    ctx, page = opted_in_page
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
    page.wait_for_timeout(120)

    page.evaluate("window.__observedBridgeMessages = []")
    t01 = page.locator("#t01")
    paste_into(page, t01, TEST_TOKEN, wait_ms=0)
    expect(t01).to_have_value(TEST_TOKEN)

    assert page.evaluate("window.__observedBridgeMessages") == []

    sw = ctx.service_workers[0]
    tab_states = sw.evaluate(
        "async () => (await chrome.storage.session.get({ tabStates: {} })).tabStates"
    )
    matching = [
        st for st in tab_states.values() if isinstance(st, dict) and test_server.main_url in st.get("url", "")
    ]
    assert len(matching) >= 1
    latest = matching[-1]
    assert latest["count"] < 10
    for ev in latest.get("events", []):
        assert "<script>" not in ev["technique"]
        assert ev["tag"] != "SPOOFED_TAG"


def test_privileged_background_messages_and_prototype_keys_rejected(opted_in_page, test_server):
    """Privileged UI RPCs and Object.prototype keys from a content-script sender must be rejected."""
    ctx, _ = opted_in_page
    sw = ctx.service_workers[0]
    results = sw.evaluate(
        """async (origin) => {
            const tabs = await chrome.tabs.query({});
            const tab = tabs.find((t) => t.url && t.url.startsWith(origin));
            const [{ result }] = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                world: 'ISOLATED',
                func: async () => {
                    const privileged = [
                        { type: 'ADD_RULE', pattern: 'https://evil.example/*' },
                        { type: 'EXPORT_DATA' },
                        { type: 'IMPORT_DATA', mode: 'replace', payload: { rules: [] } },
                        { type: 'REMOVE_RULE', id: 'r-sec-bridge' },
                        { type: 'SET_GLOBAL_ENABLED', enabled: false },
                        { type: 'GET_DASHBOARD_STATE' },
                    ];
                    const protoKeys = ['toString', 'constructor', 'valueOf', 'hasOwnProperty'];
                    const privOut = [];
                    for (const msg of privileged) {
                        privOut.push({ type: msg.type, resp: await chrome.runtime.sendMessage(msg) });
                    }
                    const protoOut = [];
                    for (const k of protoKeys) {
                        protoOut.push({ type: k, resp: await chrome.runtime.sendMessage({ type: k }) });
                    }
                    return { privOut, protoOut };
                },
            });
            return result;
        }""",
        test_server.main_url,
    )
    for item in results["privOut"]:
        assert item["resp"] == {"ok": False, "error": "unauthorized"}
    for item in results["protoOut"]:
        assert item["resp"] == {"ok": False, "error": "unknown_message"}

    stored = sw.evaluate("async () => await chrome.storage.local.get(['rules', 'globalEnabled'])")
    assert stored["globalEnabled"] is True
    assert any(r["id"] == "r-sec-bridge" for r in stored["rules"])


def test_h4_dom_clobbering_and_prespoofed_symbol_cannot_break_dynamic_injection(
    extension_env, test_server
):
    """H4: DOM clobbering document.documentElement and pre-defining Symbol.for cannot block dynamic injection."""
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    page = None
    dash = None
    try:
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

        tab_id = sw.evaluate(
            """async (prefix) => {
                const tabs = await chrome.tabs.query({});
                const m = tabs.find((t) => t.url && t.url.startsWith(prefix));
                return m ? m.id : -1;
            }""",
            test_server.main_url,
        )
        dash = ctx.new_page()
        dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        res = dash.evaluate(
            """async ({ tabId, url }) => await chrome.runtime.sendMessage({
                type: 'ENABLE_MATCHING_FOR_TAB',
                tabId,
                url,
            })""",
            {"tabId": tab_id, "url": test_server.index_url},
        )
        assert res["ok"] is True

        page.bring_to_front()
        t01 = page.locator("#t01")
        paste_into(page, t01, TEST_TOKEN, wait_ms=0)
        expect(t01).to_have_value(TEST_TOKEN)
    finally:
        if dash is not None:
            dash.close()
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_dynamic_injection_leaks_zero_nonce_to_mutation_observer(extension_env, test_server):
    """Dynamic injection handshake via InputEvent.data must touch ZERO DOM attributes (no MutationObserver nonce leak)."""
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    page = None
    dash = None
    try:
        set_extension_rules(ctx, [], global_enabled=True)
        page = open_suite_page(ctx, test_server)
        page.evaluate(
            """() => {
                window.__observedAttrs = [];
                const obs = new MutationObserver((recs) => {
                    for (const r of recs) {
                        window.__observedAttrs.push({
                            name: r.attributeName,
                            oldValue: r.oldValue,
                            val: r.target && r.target.getAttribute ? r.target.getAttribute(r.attributeName) : null,
                        });
                    }
                });
                obs.observe(document.documentElement, {
                    attributes: true,
                    attributeOldValue: true,
                    subtree: true,
                });
            }"""
        )

        tab_id = sw.evaluate(
            """async (prefix) => {
                const tabs = await chrome.tabs.query({});
                const m = tabs.find((t) => t.url && t.url.startsWith(prefix));
                return m ? m.id : -1;
            }""",
            test_server.main_url,
        )
        dash = ctx.new_page()
        dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        res = dash.evaluate(
            """async ({ tabId, url }) => await chrome.runtime.sendMessage({
                type: 'ENABLE_MATCHING_FOR_TAB',
                tabId,
                url,
            })""",
            {"tabId": tab_id, "url": test_server.index_url},
        )
        assert res["ok"] is True

        page.bring_to_front()
        t01 = page.locator("#t01")
        paste_into(page, t01, TEST_TOKEN, wait_ms=0)
        expect(t01).to_have_value(TEST_TOKEN)

        observed = page.evaluate("window.__observedAttrs")
        for rec in observed:
            assert rec["name"] != "data-mp-k"
            for field in (rec["oldValue"], rec["val"]):
                if isinstance(field, str):
                    assert not (len(field) == 32 and all(c in "0123456789abcdef" for c in field))
    finally:
        if dash is not None:
            dash.close()
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_telemetry_rejected_when_globally_paused(opted_in_page, test_server):
    """PASTE_UNBLOCKED from a tab when globalEnabled is false must be rejected and not pollute tabStats."""
    ctx, _ = opted_in_page
    sw = ctx.service_workers[0]
    set_extension_rules(
        ctx,
        [{"id": "r-sec-bridge", "pattern": "http://127.0.0.1/*", "enabled": True}],
        global_enabled=False,
    )
    resp = sw.evaluate(
        """async (origin) => {
            const tabs = await chrome.tabs.query({});
            const tab = tabs.find((t) => t.url && t.url.startsWith(origin));
            const [{ result }] = await chrome.scripting.executeScript({
                target: { tabId: tab.id, frameIds: [0] },
                world: 'ISOLATED',
                func: async () => await chrome.runtime.sendMessage({
                    type: 'PASTE_UNBLOCKED',
                    technique: 'paste-event',
                    tag: 'INPUT',
                    frameUrl: window.location.href,
                    frameOrigin: window.location.origin,
                }),
            });
            const states = (await chrome.storage.session.get({ tabStates: {} })).tabStates;
            return { result, tabState: states[String(tab.id)] || null };
        }""",
        test_server.main_url,
    )
    assert resp["result"] == {"ok": False, "error": "inactive"}
    assert (resp["tabState"] or {}).get("count", 0) == 0
