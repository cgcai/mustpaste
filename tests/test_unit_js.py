"""Fast pure-JS unit tests for src/shared/*, rule-query.js, and text-utils.js (<1s total)."""

from __future__ import annotations

import importlib.util
import pathlib
import subprocess
import tempfile

import pytest

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
SRC_DIR = ROOT_DIR / "src"


def _load_build_module():
    build_py = ROOT_DIR / "scripts" / "build.py"
    spec = importlib.util.spec_from_file_location("mustpaste_build_unit", build_py)
    mod = importlib.util.module_from_spec(spec)
    assert spec is not None and spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def js_unit_page(baseline_context):
    """Bundle pure JS modules once via esbuild into a single headless about:blank page."""
    build_mod = _load_build_module()
    esbuild_bin = build_mod.ensure_esbuild()

    harness_src = """
import * as patterns from './src/shared/patterns.js';
import * as ruleModel from './src/shared/rule-model.js';
import * as urlUtils from './src/shared/url-utils.js';
import * as sanitize from './src/shared/sanitize.js';
import * as format from './src/shared/format.js';
import * as ruleQuery from './src/ui/dashboard/rule-query.js';
import * as textUtils from './src/content/main/text-utils.js';

window.__unit = {
  patterns,
  ruleModel,
  urlUtils,
  sanitize,
  format,
  ruleQuery,
  textUtils,
};
"""
    with tempfile.TemporaryDirectory(prefix="mustpaste-unit-") as tmp:
        tmp_dir = pathlib.Path(tmp)
        entry = tmp_dir / "entry.js"
        out = tmp_dir / "bundle.js"
        # Use absolute POSIX paths so esbuild resolves cleanly from tmp_dir
        entry.write_text(
            harness_src.replace("'./src/", f"'{SRC_DIR.as_posix()}/"),
            encoding="utf-8",
        )
        res = subprocess.run(
            [
                str(esbuild_bin),
                str(entry),
                "--bundle",
                "--format=iife",
                "--target=chrome120",
                f"--outfile={out}",
            ],
            cwd=str(ROOT_DIR),
            capture_output=True,
            text=True,
            check=False,
        )
        assert res.returncode == 0, f"esbuild unit bundle failed:\n{res.stderr}"
        bundle_code = out.read_text(encoding="utf-8")

    page = baseline_context.new_page()
    page.set_content("<!doctype html><html><body></body></html>")
    page.add_script_tag(content=bundle_code)
    try:
        yield page
    finally:
        page.close()


def test_unit_patterns_normalization_validation_and_matching(js_unit_page):
    res = js_unit_page.evaluate(
        """() => {
            const { normalizeRulePattern, defaultRuleForUrl, urlMatchesPattern, globMatch } = window.__unit.patterns;
            const pat = '*' + 'a'.repeat(400) + 'b';
            const txt = 'a'.repeat(20000);
            const t0 = performance.now();
            const worstMatch = globMatch(pat, txt);
            const worstMs = performance.now() - t0;
            return {
                domain: normalizeRulePattern('example.com'),
                wildcard: normalizeRulePattern('*.bank.com'),
                withPortPath: normalizeRulePattern('http://127.0.0.1:8765/forms/*'),
                httpsPort: normalizeRulePattern('https://sub.example.com:8443'),
                fileRule: normalizeRulePattern('file:///'),
                allUrls: normalizeRulePattern('<all_urls>'),
                empty: normalizeRulePattern(''),
                ftpBad: normalizeRulePattern('ftp://example.com/*'),
                spacesBad: normalizeRulePattern('not a valid host'),
                midStarBad: normalizeRulePattern('https://a*b.com/*'),
                ctrlBad: normalizeRulePattern('https://example.com/a\\x00b'),
                hashBad: normalizeRulePattern('https://example.com/a#frag'),
                tooLong: normalizeRulePattern('https://example.com/' + 'a'.repeat(520)),
                defHttp: defaultRuleForUrl('https://Portal.Bank.com:8443/login?x=1'),
                defChrome: defaultRuleForUrl('chrome://extensions'),
                matchSub: urlMatchesPattern('https://login.bank.com/auth', '*://*.bank.com/*'),
                matchApex: urlMatchesPattern('https://bank.com/auth', '*://*.bank.com/*'),
                noMatchOther: urlMatchesPattern('https://evilbank.com/auth', '*://*.bank.com/*'),
                matchPath: urlMatchesPattern('http://127.0.0.1:8765/forms/signup', 'http://127.0.0.1/forms/*'),
                noMatchPath: urlMatchesPattern('http://127.0.0.1:8765/other', 'http://127.0.0.1/forms/*'),
                globMulti: globMatch('/a/*/c/*/e', '/a/123/c/456/e'),
                globMultiNo: globMatch('/a/*/c/*/e', '/a/123/c/456/f'),
                worstMatch,
                worstMs,
            };
        }"""
    )
    assert res["domain"] == {"ok": True, "pattern": "*://example.com/*"}
    assert res["wildcard"] == {"ok": True, "pattern": "*://*.bank.com/*"}
    assert res["withPortPath"] == {"ok": True, "pattern": "http://127.0.0.1/forms/*"}
    assert res["httpsPort"] == {"ok": True, "pattern": "https://sub.example.com/*"}
    assert res["fileRule"] == {"ok": True, "pattern": "file:///*"}
    assert res["allUrls"] == {"ok": True, "pattern": "<all_urls>"}
    for bad in ("empty", "ftpBad", "spacesBad", "midStarBad", "ctrlBad", "hashBad", "tooLong"):
        assert res[bad]["ok"] is False, f"Expected {bad} to fail: {res[bad]}"
    assert res["defHttp"] == "https://portal.bank.com/*"
    assert res["defChrome"] is None
    assert res["matchSub"] is True
    assert res["matchApex"] is True
    assert res["noMatchOther"] is False
    assert res["matchPath"] is True
    assert res["noMatchPath"] is False
    assert res["globMulti"] is True
    assert res["globMultiNo"] is False
    assert res["worstMatch"] is False
    assert res["worstMs"] < 50


def test_unit_rule_model_sanitization_budgets_and_diffing(js_unit_page):
    res = js_unit_page.evaluate(
        """() => {
            const {
                stripDangerousKeys,
                pickCanonicalRuleFields,
                normalizeRuleRecord,
                didActiveRuleDefinitionsChange,
                getRuleUsageStatus,
            } = window.__unit.ruleModel;
            const nestedRaw = JSON.parse('{"a":1,"__proto__":{"p":1},"child":{"constructor":{"x":2},"ok":true}}');
            const stripped = stripDangerousKeys(nestedRaw);
            const canonical = pickCanonicalRuleFields({ id: 'r1', pattern: '*://a.com/*', bloat: 'X'.repeat(5000) });
            const smallExtra = normalizeRuleRecord({ pattern: '*://a.com/*', customTag: 'keep-me' });
            const hugeExtra = normalizeRuleRecord({ pattern: '*://a.com/*', huge: 'Y'.repeat(5000) });

            const r1 = normalizeRuleRecord({ id: 'r1', pattern: '*://a.com/*', enabled: true, neutralizedCount: 1 });
            const r1Hit = { ...r1, neutralizedCount: 99, matchCount: 50 };
            const r1Disabled = { ...r1, enabled: false };

            return {
                strippedHasProto: Object.prototype.hasOwnProperty.call(stripped, '__proto__'),
                strippedChildOk: stripped.child.ok,
                strippedChildHasCtor: Object.prototype.hasOwnProperty.call(stripped.child, 'constructor'),
                canonicalHasBloat: 'bloat' in canonical,
                smallExtraKept: smallExtra.customTag === 'keep-me',
                hugeExtraDropped: !('huge' in hugeExtra),
                statsOnlyDiff: didActiveRuleDefinitionsChange([r1], [r1Hit]),
                enabledDiff: didActiveRuleDefinitionsChange([r1], [r1Disabled]),
                statusUsed: getRuleUsageStatus({ neutralizedCount: 1, matchCount: 0 }),
                statusMatched: getRuleUsageStatus({ neutralizedCount: 0, matchCount: 2 }),
                statusUnused: getRuleUsageStatus({ neutralizedCount: 0, matchCount: 0 }),
            };
        }"""
    )
    assert res["strippedHasProto"] is False
    assert res["strippedChildOk"] is True
    assert res["strippedChildHasCtor"] is False
    assert res["canonicalHasBloat"] is False
    assert res["smallExtraKept"] is True
    assert res["hugeExtraDropped"] is True
    assert res["statsOnlyDiff"] is False
    assert res["enabledDiff"] is True
    assert res["statusUsed"] == "used"
    assert res["statusMatched"] == "matched"
    assert res["statusUnused"] == "unused"


def test_unit_url_utils_sanitize_format_and_query(js_unit_page):
    res = js_unit_page.evaluate(
        """() => {
            const { originFromUrl, getEffectiveUrlForMatching } = window.__unit.urlUtils;
            const { sanitizeTag } = window.__unit.sanitize;
            const { formatRelativeTime, getRuleUsageBadge } = window.__unit.format;
            const { filterAndSortRules, evaluateUrlCollisions } = window.__unit.ruleQuery;

            const rules = [
                { id: '1', pattern: '*://*.bank.example/*', note: 'Primary', enabled: true, neutralizedCount: 10, matchCount: 5, createdAt: 100 },
                { id: '2', pattern: 'https://login.bank.example/*', note: 'Login', enabled: true, neutralizedCount: 2, matchCount: 3, createdAt: 200 },
                { id: '3', pattern: 'https://off.example/*', note: 'Off', enabled: false, neutralizedCount: 0, matchCount: 0, createdAt: 300 },
            ];
            const sorted = filterAndSortRules(rules, { sortBy: 'pattern_desc' }).map(r => r.id);
            const col = evaluateUrlCollisions(rules, 'login.bank.example/auth');

            return {
                originOk: originFromUrl('https://bank.example:8443/path'),
                originChrome: originFromUrl('chrome://settings'),
                blobOther: getEffectiveUrlForMatching('blob:https://widget.example/123', 'https://bank.example/', 'https://widget.example'),
                sandboxedSrcdoc: getEffectiveUrlForMatching('about:srcdoc', 'https://bank.example/', 'null'),
                sameOriginSrcdoc: getEffectiveUrlForMatching('about:srcdoc', 'https://bank.example/', 'https://bank.example'),
                dataOpaque: getEffectiveUrlForMatching('data:text/html,hi', 'https://bank.example/', 'null'),
                tagValid: sanitizeTag('textarea'),
                tagInvalid: sanitizeTag('<script>'),
                relNever: formatRelativeTime(null),
                relNow: formatRelativeTime(Date.now() - 5000),
                badgeUsed: getRuleUsageBadge(rules[0]).pillText,
                sorted,
                colEnabled: col.enabledMatchCount,
            };
        }"""
    )
    assert res["originOk"] == "https://bank.example:8443"
    assert res["originChrome"] == ""
    assert res["blobOther"] == "https://widget.example/"
    assert res["sandboxedSrcdoc"] == ""
    assert res["sameOriginSrcdoc"] == "https://bank.example/"
    assert res["dataOpaque"] == ""
    assert res["tagValid"] == "TEXTAREA"
    assert res["tagInvalid"] == "INPUT"
    assert res["relNever"] == "Never"
    assert res["relNow"] == "Just now"
    assert res["badgeUsed"] == "Used"
    assert res["sorted"] == ["3", "2", "1"]
    assert res["colEnabled"] == 2


def test_unit_text_utils_char_code_helpers(js_unit_page):
    res = js_unit_page.evaluate(
        """() => {
            const { normalizePastedText, isNumericString, sliceCodePoints } = window.__unit.textUtils;
            const sliced = sliceCodePoints('A😀B🚀C', 3);
            return {
                inputNorm: normalizePastedText(true, 'a\\r\\nb\\rc\\nd'),
                taNorm: normalizePastedText(false, 'a\\r\\nb\\rc\\nd'),
                numOk1: isNumericString(' -123.45e+6 '),
                numOk2: isNumericString('42'),
                numBad1: isNumericString('12e'),
                numBad2: isNumericString('12abc'),
                slicedChars: sliced.chars,
                slicedRest: sliced.rest,
            };
        }"""
    )
    assert res["inputNorm"] == "abcd"
    assert res["taNorm"] == "a\nb\nc\nd"
    assert res["numOk1"] is True
    assert res["numOk2"] is True
    assert res["numBad1"] is False
    assert res["numBad2"] is False
    assert res["slicedChars"] == ["A", "😀", "B"]
    assert res["slicedRest"] == "🚀C"
