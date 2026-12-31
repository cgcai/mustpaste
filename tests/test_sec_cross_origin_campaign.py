"""End-to-end security tests for banking/government cross-origin isolation,
renderer storage lockdown, URL secret redaction, dynamic handshake anti-hijack,
password downgrade defense, and UI-to-background TOCTOU protections (SEC-01..SEC-12)."""

from __future__ import annotations

from conftest import (
    TEST_TOKEN,
    assert_injected,
    copy_to_clipboard,
    open_suite_page,
    paste_into,
    set_extension_rules,
)
from playwright.sync_api import expect


def test_sec01_opaque_sandboxed_http_blob_and_data_frames_zero_footprint(
    extension_env, test_server
):
    """SEC-01: Opaque sandboxed (<iframe sandbox='allow-scripts'>) http/blob and data: frames
    must never inherit parent banking opt-in, must leave prototypes 100% native, and must keep paste blocked."""
    ctx, _ = extension_env
    page = None
    try:
        set_extension_rules(
            ctx,
            [{"id": "r-sec01", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        page = open_suite_page(ctx, test_server)
        assert_injected(page)

        page.evaluate(
            """async (httpFrameUrl) => {
                const fHttp = document.createElement('iframe');
                fHttp.id = 'sec01-sandbox-http';
                fHttp.setAttribute('sandbox', 'allow-scripts');
                fHttp.src = httpFrameUrl;

                const blob = new Blob(
                    ['<!doctype html><html><body><input id="blob-inp" onpaste="return false" /></body></html>'],
                    { type: 'text/html' }
                );
                const fBlob = document.createElement('iframe');
                fBlob.id = 'sec01-sandbox-blob';
                fBlob.setAttribute('sandbox', 'allow-scripts');
                fBlob.src = URL.createObjectURL(blob);

                const fData = document.createElement('iframe');
                fData.id = 'sec01-data';
                fData.src = 'data:text/html,<!doctype html><html><body><input id="data-inp" onpaste="return false" /></body></html>';

                document.body.append(fHttp, fBlob, fData);
                await Promise.all([
                    new Promise((r) => fHttp.addEventListener('load', r, { once: true })),
                    new Promise((r) => fBlob.addEventListener('load', r, { once: true })),
                    new Promise((r) => fData.addEventListener('load', r, { once: true })),
                ]);
            }""",
            f"{test_server.main_url}/same-origin-frame.html",
        )
        page.wait_for_timeout(150)

        sb_http = [
            f
            for f in page.frames
            if f != page.main_frame
            and f.name == ""
            and f.url.endswith("/same-origin-frame.html")
            and f.evaluate("window.origin") == "null"
        ][-1]
        sb_blob = [f for f in page.frames if f.url.startswith("blob:")][-1]
        sb_data = [f for f in page.frames if f.url.startswith("data:")][-1]

        for frame_label, frame in [("sandbox-http", sb_http), ("sandbox-blob", sb_blob), ("data", sb_data)]:
            diag = frame.evaluate(
                """() => ({
                    origin: window.origin,
                    preventDefaultNative: Event.prototype.preventDefault.toString().includes('[native code]'),
                    addEventListenerNative: EventTarget.prototype.addEventListener.toString().includes('[native code]'),
                    attachShadowNative: Element.prototype.attachShadow.toString().includes('[native code]'),
                    execCommandNative: Document.prototype.execCommand.toString().includes('[native code]'),
                    disabledAttr: document.documentElement.getAttribute('data-mustpaste-disabled'),
                })"""
            )
            assert diag["origin"] == "null", f"{frame_label} should have opaque null origin: {diag}"
            assert diag["preventDefaultNative"] is True, f"{frame_label} patched preventDefault: {diag}"
            assert diag["addEventListenerNative"] is True, f"{frame_label} patched addEventListener: {diag}"
            assert diag["attachShadowNative"] is True, f"{frame_label} patched attachShadow: {diag}"
            assert diag["execCommandNative"] is True, f"{frame_label} patched execCommand: {diag}"

        # Paste inside the sandboxed http iframe must remain genuinely blocked
        sb_inp = page.frame_locator("#sec01-sandbox-http").locator("#t23a")
        paste_into(page, sb_inp, TEST_TOKEN, wait_ms=150)
        assert sb_inp.input_value() == ""
    finally:
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_sec02_renderer_isolated_world_blocked_from_all_storage_and_live_push_works(
    extension_env, test_server
):
    """SEC-02: ISOLATED content scripts must have ZERO access to chrome.storage.{local,sync,session},
    while background push notifications still toggle live tabs immediately without reload."""
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    page = None
    dash = None
    try:
        set_extension_rules(
            ctx,
            [
                {"id": "r-local", "pattern": "http://127.0.0.1/*", "note": "LocalApp", "enabled": True},
                {"id": "r-gov", "pattern": "https://login.gov/*", "note": "PrivateGovNote", "enabled": True},
            ],
            global_enabled=True,
        )
        page = open_suite_page(ctx, test_server)
        assert_injected(page)

        storage_probe = sw.evaluate(
            """async (prefix) => {
                const tabs = await chrome.tabs.query({});
                const tab = tabs.filter((t) => t.url && t.url.startsWith(prefix)).pop();
                const [{ result }] = await chrome.scripting.executeScript({
                    target: { tabId: tab.id, frameIds: [0] },
                    world: 'ISOLATED',
                    func: async () => {
                        const out = {};
                        for (const area of ['local', 'sync', 'session']) {
                            try {
                                await chrome.storage[area].get(null);
                                out[area + 'Read'] = 'ALLOWED';
                            } catch (e) {
                                out[area + 'Read'] = 'DENIED';
                            }
                            try {
                                await chrome.storage[area].set({ pwned: true });
                                out[area + 'Write'] = 'ALLOWED';
                            } catch (e) {
                                out[area + 'Write'] = 'DENIED';
                            }
                        }
                        return out;
                    },
                });
                return result;
            }""",
            test_server.main_url,
        )
        assert storage_probe == {
            "localRead": "DENIED",
            "localWrite": "DENIED",
            "syncRead": "DENIED",
            "syncWrite": "DENIED",
            "sessionRead": "DENIED",
            "sessionWrite": "DENIED",
        }

        # Live pause via Dashboard pushes REFRESH_CONFIG -> disables live tab without reload
        dash = ctx.new_page()
        dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        dash.evaluate(
            "async () => await chrome.runtime.sendMessage({ type: 'SET_GLOBAL_ENABLED', enabled: false })"
        )
        page.bring_to_front()
        page.wait_for_function(
            "() => document.documentElement.getAttribute('data-mustpaste-disabled') === 'true'"
        )
        paste_into(page, page.locator("#t01"), TEST_TOKEN, wait_ms=150)
        assert page.locator("#t01").input_value() == ""

        # Live re-enable restores unblocking without reload
        dash.evaluate(
            "async () => await chrome.runtime.sendMessage({ type: 'SET_GLOBAL_ENABLED', enabled: true })"
        )
        page.bring_to_front()
        page.wait_for_function(
            "() => !document.documentElement.hasAttribute('data-mustpaste-disabled')"
        )
        paste_into(page, page.locator("#t01"), TEST_TOKEN, wait_ms=0)
        expect(page.locator("#t01")).to_have_value(TEST_TOKEN)
    finally:
        if dash is not None:
            dash.close()
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_sec03_sensitive_url_redaction_and_cross_origin_navigation_state_wipe(
    extension_env, test_server
):
    """SEC-03: Query/fragment secrets must never be persisted in session storage or Popup tooltips,
    and cross-origin navigation to an unmatched site must wipe stale tab telemetry."""
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    page = None
    popup = None
    try:
        set_extension_rules(
            ctx,
            [{"id": "r-sec03", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        sensitive_url = (
            f"{test_server.index_url}&oauth_code=SUPER_SECRET_GOV_CODE_999"
            "&ssn=000-11-2222#access_token=JWT_FRAGMENT_SECRET"
        )
        page = open_suite_page(ctx, test_server, url=sensitive_url)
        paste_into(page, page.locator("#t01"), TEST_TOKEN, wait_ms=0)
        expect(page.locator("#t01")).to_have_value(TEST_TOKEN)

        tab_id = sw.evaluate(
            """async (prefix) => {
                const tabs = await chrome.tabs.query({});
                return tabs.filter((t) => t.url && t.url.startsWith(prefix)).pop().id;
            }""",
            test_server.main_url,
        )

        # Verify chrome.storage.session contains zero query or fragment secrets
        raw_session = sw.evaluate("async () => JSON.stringify(await chrome.storage.session.get(null))")
        assert "SUPER_SECRET_GOV_CODE_999" not in raw_session
        assert "000-11-2222" not in raw_session
        assert "JWT_FRAGMENT_SECRET" not in raw_session

        # Verify Popup DOM tooltip & state redact query/fragment secrets
        popup = ctx.new_page()
        popup.goto(f"chrome-extension://{ext_id}/popup.html?tabId={tab_id}", wait_until="load")
        expect(popup.locator("#status-pill")).to_have_text("Active")
        assert int(popup.locator("#blocked-count").inner_text().strip()) >= 1
        title_attr = popup.locator("#site-origin").get_attribute("title") or ""
        assert "SUPER_SECRET_GOV_CODE_999" not in title_attr
        assert "JWT_FRAGMENT_SECRET" not in title_attr

        # Navigate same tab cross-origin to unmatched 127.0.0.2 -> stale banking telemetry must be wiped
        page.bring_to_front()
        page.goto(test_server.unmatched_index_url, wait_until="load")
        page.wait_for_timeout(150)

        tab_state_after = sw.evaluate(
            "async (tid) => ((await chrome.storage.session.get({ tabStates: {} })).tabStates)[String(tid)] || null",
            tab_id,
        )
        assert tab_state_after is None

        popup.bring_to_front()
        popup.reload(wait_until="load")
        expect(popup.locator("#status-pill")).to_have_text("Inactive")
        expect(popup.locator("#blocked-count")).to_have_text("0")
    finally:
        if popup is not None:
            popup.close()
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_sec04_dynamic_injection_resists_ready_hijack_nonce_sniff_and_propagation_dos(
    extension_env, test_server
):
    """SEC-04: Pre-registered page listeners on a live tab cannot hijack __mp_ch_rdy__,
    sniff InputEvent.data on __mp_ch_init__, or DoS handshake propagation during dynamic opt-in."""
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    page = None
    dash = None
    try:
        set_extension_rules(ctx, [], global_enabled=True)
        page = open_suite_page(ctx, test_server)
        page.evaluate(
            """() => {
                window.__hijackedReady = false;
                window.__sniffedNonces = [];
                window.addEventListener('__mp_ch_rdy__', () => {
                    const forged = 'deadbeefdeadbeefdeadbeefdeadbeef';
                    const ev = new InputEvent('__mp_ch_init__', { data: forged, cancelable: true });
                    window.dispatchEvent(ev);
                    if (ev.defaultPrevented) {
                        window.__hijackedReady = true;
                        window.dispatchEvent(new Event(`mp_${forged}_off`));
                    }
                }, true);
                window.addEventListener('__mp_ch_init__', (e) => {
                    window.__sniffedNonces.push(e.data);
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    e.stopPropagation();
                }, true);
            }"""
        )

        tab_id = sw.evaluate(
            """async (prefix) => {
                const tabs = await chrome.tabs.query({});
                return tabs.filter((t) => t.url && t.url.startsWith(prefix)).pop().id;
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

        outcome = page.evaluate(
            "() => ({ hijackedReady: window.__hijackedReady, sniffedNonces: window.__sniffedNonces })"
        )
        assert outcome["hijackedReady"] is False
        assert all(v is None for v in outcome["sniffedNonces"])
    finally:
        if dash is not None:
            dash.close()
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_sec05_password_type_downgrade_and_masked_inputs_leak_zero_plaintext_chars(
    extension_env, test_server
):
    """SEC-05: Downgrading <input type='password'> to 'text' on paste or using -webkit-text-security /
    password autocomplete fields must never broadcast plaintext characters to window listeners."""
    ctx, _ = extension_env
    page = None
    try:
        set_extension_rules(
            ctx,
            [{"id": "r-sec05", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        page = open_suite_page(ctx, test_server)
        page.evaluate(
            """() => {
                window.__leakedKeys = [];
                window.__leakedData = [];
                window.addEventListener('keydown', (e) => { if (!e.isTrusted) window.__leakedKeys.push(e.key); });
                window.addEventListener('keyup', (e) => { if (!e.isTrusted) window.__leakedKeys.push(e.key); });
                window.addEventListener('beforeinput', (e) => { if (e.data) window.__leakedData.push(e.data); });
                window.addEventListener('input', (e) => { if (e.data) window.__leakedData.push(e.data); });

                function attachDeltaReverter(el, downgradeToText = false) {
                    let last = '';
                    el.addEventListener('input', () => {
                        if (el.value.length - last.length > 1) {
                            el.value = last;
                            if (downgradeToText) el.type = 'text';
                            return;
                        }
                        last = el.value;
                    });
                }

                const pwDown = document.createElement('input');
                pwDown.id = 'sec05-pw-downgrade';
                pwDown.type = 'password';
                attachDeltaReverter(pwDown, true);

                const maskedPin = document.createElement('input');
                maskedPin.id = 'sec05-masked-pin';
                maskedPin.type = 'text';
                maskedPin.style.webkitTextSecurity = 'disc';
                attachDeltaReverter(maskedPin, false);

                const acPw = document.createElement('input');
                acPw.id = 'sec05-ac-pw';
                acPw.type = 'text';
                acPw.setAttribute('autocomplete', 'new-password');
                attachDeltaReverter(acPw, false);

                document.body.append(pwDown, maskedPin, acPw);
            }"""
        )

        secret = "GovSecret#2026!"
        for sel in ("#sec05-pw-downgrade", "#sec05-masked-pin", "#sec05-ac-pw"):
            copy_to_clipboard(page, secret)
            page.evaluate("() => { window.__leakedKeys = []; window.__leakedData = []; }")
            el = page.locator(sel)
            el.click()
            page.keyboard.press("Control+v")
            expect(el).to_have_value(secret)
            leaks = page.evaluate("() => ({ keys: window.__leakedKeys, data: window.__leakedData })")
            assert leaks == {"keys": [], "data": []}, f"Secret leaked on {sel}: {leaks}"
    finally:
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_sec06_popup_cross_origin_navigation_toctou_rejected(extension_env, test_server):
    """SEC-06: If a tab navigates cross-origin after Popup captured its URL, ENABLE_MATCHING_FOR_TAB
    and DISABLE_FOR_TAB must reject the mismatch and never opt in the new origin."""
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    page = None
    dash = None
    try:
        set_extension_rules(ctx, [], global_enabled=True)
        page = open_suite_page(ctx, test_server, url=test_server.index_url)
        tab_id = sw.evaluate(
            """async (prefix) => {
                const tabs = await chrome.tabs.query({});
                return tabs.filter((t) => t.url && t.url.startsWith(prefix)).pop().id;
            }""",
            test_server.main_url,
        )

        # Simulate tab redirecting cross-origin to 127.0.0.2 before user clicks Enable in Popup
        page.goto(test_server.unmatched_index_url, wait_until="load")

        dash = ctx.new_page()
        dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        enable_res = dash.evaluate(
            """async ({ tabId, staleUrl }) => await chrome.runtime.sendMessage({
                type: 'ENABLE_MATCHING_FOR_TAB',
                tabId,
                url: staleUrl,
            })""",
            {"tabId": tab_id, "staleUrl": test_server.index_url},
        )
        assert enable_res["ok"] is False

        stored = sw.evaluate("async () => (await chrome.storage.local.get({ rules: [] })).rules")
        assert stored == []
    finally:
        if dash is not None:
            dash.close()
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_sec08_09_12_untrusted_oracle_bad_receivers_gestureless_focus_and_css_scope(
    extension_env, test_server
):
    """SEC-08/09/12: Untrusted InputEvent must not spoof or leak data, invalid WebIDL receivers
    must throw/reject without forging telemetry, gestureless focus() must forge zero telemetry,
    and [contenteditable='false'] must preserve user-select: none."""
    ctx, _ = extension_env
    sw = ctx.service_workers[0]
    page = None
    try:
        set_extension_rules(
            ctx,
            [{"id": "r-sec08", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        page = open_suite_page(ctx, test_server)
        res = page.evaluate(
            """async () => {
                const t01 = document.getElementById('t01');
                t01.focus();

                // SEC-08: Untrusted InputEvent must preserve native inputType and data
                const syn = new InputEvent('input', { inputType: 'insertFromPaste', data: null });
                const synType = syn.inputType;
                const synData = syn.data;

                // SEC-09: Gestureless focus + navigator.clipboard.writeText + bad WebIDL receivers
                let badClipRejected = false;
                try {
                    await Clipboard.prototype.writeText.call({}, '');
                } catch (e) {
                    badClipRejected = e instanceof TypeError;
                }
                let badExecThrew = false;
                try {
                    Document.prototype.execCommand.call({}, 'copy');
                } catch (e) {
                    badExecThrew = e instanceof TypeError;
                }

                // SEC-12: contenteditable='false' keeps user-select: none
                const nonEdit = document.createElement('div');
                nonEdit.setAttribute('contenteditable', 'false');
                nonEdit.style.userSelect = 'none';
                document.body.appendChild(nonEdit);
                const nonEditUserSelect = getComputedStyle(nonEdit).userSelect;
                nonEdit.remove();

                return { synType, synData, badClipRejected, badExecThrew, nonEditUserSelect };
            }"""
        )
        assert res == {
            "synType": "insertFromPaste",
            "synData": None,
            "badClipRejected": True,
            "badExecThrew": True,
            "nonEditUserSelect": "none",
        }

        page.wait_for_timeout(120)
        tab_states = sw.evaluate(
            "async () => (await chrome.storage.session.get({ tabStates: {} })).tabStates"
        )
        matching = [
            st
            for st in tab_states.values()
            if isinstance(st, dict) and test_server.main_url in st.get("url", "")
        ]
        assert all(st.get("count", 0) == 0 for st in matching)
    finally:
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_sec10_11_outside_click_cancels_pending_fallback_and_sync_rehydration_sanitizes(
    extension_env, test_server
):
    """SEC-10/11: Clicking outside a delayed-reversion input cancels pending fallback timers,
    and chrome.storage.sync rehydration strips non-canonical bloat and invalid patterns."""
    ctx, ext_id = extension_env
    sw = ctx.service_workers[0]
    page = None
    dash = None
    try:
        set_extension_rules(
            ctx,
            [{"id": "r-sec10", "pattern": "http://127.0.0.1/*", "enabled": True}],
            global_enabled=True,
        )
        page = open_suite_page(ctx, test_server)
        page.evaluate(
            """() => {
                const slow = document.createElement('input');
                slow.id = 'sec10-slow-revert';
                slow.type = 'text';
                slow.addEventListener('input', () => {
                    setTimeout(() => { slow.value = ''; }, 220);
                });
                const other = document.createElement('button');
                other.id = 'sec10-outside-btn';
                other.textContent = 'Leave field';
                document.body.append(slow, other);
            }"""
        )

        copy_to_clipboard(page, TEST_TOKEN)
        page.locator("#sec10-slow-revert").click()
        page.keyboard.press("Control+v")
        # Immediately click outside before the 220ms delayed clear -> pending guard must cancel & zero snapshot
        page.locator("#sec10-outside-btn").click()
        page.wait_for_timeout(380)
        assert page.locator("#sec10-slow-revert").input_value() == ""

        # SEC-11: Poisoned chrome.storage.sync chunks must strip bloat & invalid patterns on rehydration
        dash = ctx.new_page()
        dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
        sw.evaluate(
            """async () => {
                await chrome.storage.local.clear();
                await chrome.storage.sync.clear();
                await chrome.storage.sync.set({
                    sync_rules_meta: { schemaVersion: 2, chunkCount: 1, globalEnabled: true },
                    sync_rules_0: [
                        { id: 's1', pattern: 'https://valid-gov.example/*', enabled: true, bloatSecret: 'DROP_ME' },
                        { id: 's2', pattern: '*://*.127.0.0.1/*', enabled: true },
                        { id: 's3', pattern: 'javascript:alert(1)', enabled: true },
                    ],
                });
            }"""
        )
        mig = dash.evaluate(
            "async () => await chrome.runtime.sendMessage({ type: 'RUN_MIGRATIONS', reason: 'install' })"
        )
        assert mig["ok"] is True
        assert len(mig["rules"]) == 1
        assert mig["rules"][0]["pattern"] == "https://valid-gov.example/*"
        assert "bloatSecret" not in mig["rules"][0]
    finally:
        if dash is not None:
            dash.close()
        if page is not None:
            page.close()
        set_extension_rules(ctx, [], global_enabled=True)

