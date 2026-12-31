"""Security hardening tests for JSON import, Dashboard XSS/ReDoS, and serialized storage concurrency."""

from __future__ import annotations

import json
import time

import pytest
from conftest import set_extension_rules
from playwright.sync_api import expect


@pytest.fixture()
def clean_dashboard(extension_env):
    ctx, ext_id = extension_env
    set_extension_rules(ctx, [], global_enabled=True)
    dash = ctx.new_page()
    dash.goto(f"chrome-extension://{ext_id}/dashboard.html", wait_until="load")
    try:
        yield ctx, dash
    finally:
        dash.close()
        set_extension_rules(ctx, [], global_enabled=True)


def test_redos_pattern_matching_completes_in_linear_time(clean_dashboard):
    """Pathological wildcard glob patterns must evaluate in linear time and respect length limits."""
    _, dash = clean_dashboard
    evil_pattern = "https://example.com/" + ("*a" * 30) + "b"
    evil_url = "https://example.com/" + ("a" * 60) + "c"

    add_res = dash.evaluate(
        "async (pattern) => await chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern })",
        evil_pattern,
    )
    assert add_res["ok"] is True

    t0 = time.monotonic()
    dash.locator("#dash-url-tester").fill(evil_url)
    expect(dash.locator("#dash-url-tester-summary")).to_be_visible()
    elapsed_ms = (time.monotonic() - t0) * 1000
    assert elapsed_ms < 500
    expect(dash.locator("#dash-url-tester-summary")).to_contain_text("No rules match")

    too_long = "https://example.com/" + ("a" * 520)
    long_res = dash.evaluate(
        "async (pattern) => await chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern })",
        too_long,
    )
    assert long_res["ok"] is False


def test_import_blocks_prototype_pollution_and_dashboard_xss(clean_dashboard):
    """Importing JSON with __proto__ keys and HTML/XSS note strings must not pollute prototypes or execute scripts."""
    ctx, dash = clean_dashboard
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
            return await chrome.runtime.sendMessage({
                type: 'IMPORT_DATA',
                mode: 'merge',
                payload: JSON.parse(rawJson),
            });
        }""",
        malicious_json,
    )
    assert import_res["ok"] is True

    dash.reload(wait_until="load")
    expect(dash.locator("#dash-rules-body")).to_contain_text("https://proto-test.example/*")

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

    sw = ctx.service_workers[0]
    sw_check = sw.evaluate(
        "() => ({ polluted: ({}).polluted, isAdmin: ({}).isAdmin, hacked: ({}).hacked })"
    )
    assert sw_check == {"polluted": None, "isAdmin": None, "hacked": None}


def test_m2_import_strips_extra_bloat_nested_proto_and_dedupes_replace_ids(clean_dashboard):
    """M2: JSON import must strip arbitrary bloat keys, strip nested __proto__, and deduplicate IDs in replace mode."""
    _, dash = clean_dashboard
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
    assert len({r["id"] for r in rules}) == 2
    for r in rules:
        assert "bloatKey" not in r
        assert "nested" not in r
        assert "extraSecret" not in r


def test_concurrent_rule_and_global_mutations_are_serialized(clean_dashboard):
    """Concurrent ADD_RULE and SET_GLOBAL_ENABLED RPCs must serialize cleanly without losing rules or global state."""
    _, dash = clean_dashboard
    res = dash.evaluate(
        """async () => {
            const ops = [
                chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern: 'https://c1.example/*' }),
                chrome.runtime.sendMessage({ type: 'SET_GLOBAL_ENABLED', enabled: false }),
                chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern: 'https://c2.example/*' }),
                chrome.runtime.sendMessage({ type: 'SET_GLOBAL_ENABLED', enabled: true }),
                chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern: 'https://c3.example/*' }),
            ];
            await Promise.all(ops);
            return await chrome.runtime.sendMessage({ type: 'GET_DASHBOARD_STATE' });
        }"""
    )
    assert res["globalEnabled"] is True
    patterns = {r["pattern"] for r in res["rules"]}
    assert patterns == {"https://c1.example/*", "https://c2.example/*", "https://c3.example/*"}


def test_concurrent_migrations_and_rule_mutations_are_serialized(clean_dashboard):
    """Concurrent RUN_MIGRATIONS and ADD_RULE RPCs must serialize on mutationChain without losing rules."""
    _, dash = clean_dashboard
    res = dash.evaluate(
        """async () => {
            await Promise.all([
                chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern: 'https://m1.example/*' }),
                chrome.runtime.sendMessage({ type: 'RUN_MIGRATIONS', reason: 'update' }),
                chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern: 'https://m2.example/*' }),
                chrome.runtime.sendMessage({ type: 'RUN_MIGRATIONS', reason: 'manual' }),
                chrome.runtime.sendMessage({ type: 'ADD_RULE', pattern: 'https://m3.example/*' }),
            ]);
            return await chrome.runtime.sendMessage({ type: 'GET_DASHBOARD_STATE' });
        }"""
    )
    patterns = {r["pattern"] for r in res["rules"]}
    assert patterns == {"https://m1.example/*", "https://m2.example/*", "https://m3.example/*"}


def test_dashboard_inline_edit_preserves_draft_on_validation_error(clean_dashboard):
    """Invalid pattern submission during inline edit must show error without wiping user's draft text."""
    _, dash = clean_dashboard
    dash.locator("#dash-rule-input").fill("https://draft.example/*")
    dash.locator("#dash-btn-add").click()
    expect(dash.locator("#kpi-total")).to_have_text("1")

    row = dash.locator("#dash-rules-body tr").first
    row.locator(".dash-btn-edit").click()
    row.locator(".dash-edit-pattern").fill("ftp://invalid-draft.example/*")
    row.locator(".dash-edit-note").fill("Unsaved note draft")
    row.locator(".dash-edit-pattern").press("Enter")

    expect(row.locator(".dash-edit-error")).to_be_visible()
    expect(row.locator(".dash-edit-pattern")).to_have_value("ftp://invalid-draft.example/*")
    expect(row.locator(".dash-edit-note")).to_have_value("Unsaved note draft")
