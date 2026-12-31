"""Shared pytest fixtures and helpers for MustPaste Playwright E2E validation."""

from __future__ import annotations

import pathlib
import sys
import tempfile
import time
from typing import Iterator

import pytest
from playwright.sync_api import BrowserContext, Locator, Page, sync_playwright

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
EXT_DIR = ROOT_DIR / "extension"
SUITE_DIR = ROOT_DIR / "test-suite"

if str(SUITE_DIR) not in sys.path:
    sys.path.insert(0, str(SUITE_DIR))

from server import DualOriginTestServer  # noqa: E402

TEST_TOKEN = "MustPaste-2026!@#"
MULTILINE_TOKEN = "Line 1\nLine 2\nLine 3"
EMAIL_TOKEN = "test.user+paste@example.com"


@pytest.fixture(scope="session")
def test_server() -> Iterator[DualOriginTestServer]:
    with DualOriginTestServer(main_port=0, cross_port=0, unmatched_port=0, verbose=False) as srv:
        yield srv


@pytest.fixture(scope="session")
def pw():
    with sync_playwright() as p:
        yield p


@pytest.fixture(scope="session")
def baseline_context(pw) -> Iterator[BrowserContext]:
    """Clean Chromium persistent context WITHOUT MustPaste loaded."""
    with tempfile.TemporaryDirectory(prefix="mustpaste-baseline-") as user_dir:
        ctx = pw.chromium.launch_persistent_context(
            user_dir,
            channel="chromium",
            headless=True,
        )
        try:
            yield ctx
        finally:
            ctx.close()


@pytest.fixture(scope="session")
def extension_env(pw) -> Iterator[tuple[BrowserContext, str]]:
    """Chromium persistent context WITH unpacked MustPaste MV3 extension loaded."""
    ext_path = str(EXT_DIR.resolve())
    with tempfile.TemporaryDirectory(prefix="mustpaste-ext-") as user_dir:
        ctx = pw.chromium.launch_persistent_context(
            user_dir,
            channel="chromium",
            headless=True,
            args=[
                f"--disable-extensions-except={ext_path}",
                f"--load-extension={ext_path}",
            ],
        )
        try:
            workers = ctx.service_workers
            sw = workers[0] if workers else ctx.wait_for_event("serviceworker", timeout=15000)
            # Wait for onInstalled default initialization to settle
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                ready = sw.evaluate(
                    "async () => { const d = await chrome.storage.local.get(['rules']); return Array.isArray(d.rules); }"
                )
                if ready:
                    break
                time.sleep(0.05)
            extension_id = sw.url.split("/")[2]
            yield ctx, extension_id
        finally:
            ctx.close()


def get_registered_scripts(ctx: BrowserContext) -> list[dict]:
    sw = ctx.service_workers[0]
    return sw.evaluate("async () => await chrome.scripting.getRegisteredContentScripts()")


def set_extension_rules(
    ctx: BrowserContext,
    rules: list[dict],
    global_enabled: bool = True,
) -> list[dict]:
    """Set rules in storage and wait until dynamic content script registration matches."""
    sw = ctx.service_workers[0]
    sw.evaluate(
        """async ({ rules, globalEnabled }) => {
            await chrome.storage.local.set({ schemaVersion: 2, globalEnabled, rules });
            if (rules.length === 0 && chrome.storage.sync) {
                await chrome.storage.sync.clear();
            }
        }""",
        {"rules": rules, "globalEnabled": global_enabled},
    )
    expected_patterns = (
        sorted({r["pattern"] for r in rules if r.get("enabled", True)}) if global_enabled else []
    )
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        registered = get_registered_scripts(ctx)
        if not expected_patterns:
            if len(registered) == 0:
                return registered
        else:
            ids = {s["id"] for s in registered}
            if ids == {"mustpaste-main", "mustpaste-bridge"}:
                if all(sorted(s.get("matches", [])) == expected_patterns for s in registered):
                    return registered
        time.sleep(0.05)
    raise AssertionError(
        f"Dynamic content scripts did not converge to {expected_patterns}; got {get_registered_scripts(ctx)}"
    )


def assert_not_injected(page: Page) -> None:
    """Assert ZERO content scripts and ZERO CSS were injected into `page`."""
    diag = page.evaluate(
        """() => {
            const t21 = document.getElementById('t21');
            return {
                sentinel: window[Symbol.for('mustpaste.installed.v1')],
                addEventListenerNative: EventTarget.prototype.addEventListener.toString().includes('[native code]'),
                preventDefaultNative: Event.prototype.preventDefault.toString().includes('[native code]'),
                attachShadowNative: Element.prototype.attachShadow.toString().includes('[native code]'),
                t21UserSelect: t21 ? getComputedStyle(t21).userSelect : null,
            };
        }"""
    )
    assert diag["sentinel"] is None, f"MustPaste sentinel unexpectedly present: {diag}"
    assert diag["addEventListenerNative"] is True, f"addEventListener was patched: {diag}"
    assert diag["preventDefaultNative"] is True, f"preventDefault was patched: {diag}"
    assert diag["attachShadowNative"] is True, f"attachShadow was patched: {diag}"
    assert diag["t21UserSelect"] == "none", f"Extension CSS unexpectedly injected: {diag}"


def assert_injected(page: Page) -> None:
    """Assert MustPaste MAIN world script IS installed on `page` (without relying on a global Symbol)."""
    diag = page.evaluate(
        """() => ({
            sentinelAbsent: window[Symbol.for('mustpaste.installed.v1')] === undefined,
            preventDefaultGuarded: !Event.prototype.preventDefault.toString().includes('[native code]'),
        })"""
    )
    assert diag["sentinelAbsent"] is True, f"Global Symbol sentinel should not be exposed: {diag}"
    assert diag["preventDefaultGuarded"] is True, f"Expected MustPaste MAIN script to be injected: {diag}"


def open_suite_page(
    context: BrowserContext,
    server: DualOriginTestServer,
    url: str | None = None,
) -> Page:
    page = context.new_page()
    try:
        page.goto(url or server.index_url, wait_until="load")
        page.frame_locator("#frame-cross-origin").locator("#t23c").wait_for(
            state="visible", timeout=10000
        )
        page.frame_locator("#frame-same-origin").locator("#t23a").wait_for(
            state="visible", timeout=10000
        )
        page.frame_locator("#frame-srcdoc").locator("#t23b").wait_for(
            state="visible", timeout=10000
        )
        page.frame_locator("#frame-tampered").locator("#t24b").wait_for(
            state="visible", timeout=10000
        )
        page.wait_for_timeout(120)
        return page
    except BaseException:
        page.close()
        raise


def copy_to_clipboard(page: Page, text: str) -> None:
    """Populate the real Chromium clipboard via Control+a + Control+c from #clipboard-source."""
    source = page.locator("#clipboard-source")
    source.fill(text)
    source.click()
    page.keyboard.press("Control+a")
    page.keyboard.press("Control+c")


def paste_into(
    page: Page,
    target: Locator,
    text: str = TEST_TOKEN,
    shortcut: str = "Control+v",
    wait_ms: int = 200,
) -> None:
    copy_to_clipboard(page, text)
    target.click()
    page.keyboard.press(shortcut)
    if wait_ms > 0:
        page.wait_for_timeout(wait_ms)
