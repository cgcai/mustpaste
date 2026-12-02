"""Shared pytest fixtures and helpers for MustPaste Playwright E2E validation."""

from __future__ import annotations

import pathlib
import sys
import tempfile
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
    with DualOriginTestServer(main_port=0, cross_port=0, verbose=False) as srv:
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
            extension_id = sw.url.split("/")[2]
            yield ctx, extension_id
        finally:
            ctx.close()


def open_suite_page(context: BrowserContext, server: DualOriginTestServer) -> Page:
    page = context.new_page()
    page.goto(server.index_url, wait_until="load")
    # Wait for cross-origin iframe to finish loading
    page.frame_locator("#frame-cross-origin").locator("#t23c").wait_for(state="visible", timeout=10000)
    page.frame_locator("#frame-same-origin").locator("#t23a").wait_for(state="visible", timeout=10000)
    page.frame_locator("#frame-srcdoc").locator("#t23b").wait_for(state="visible", timeout=10000)
    page.frame_locator("#frame-tampered").locator("#t24b").wait_for(state="visible", timeout=10000)
    # Brief settle so content-bridge config sync completes
    page.wait_for_timeout(120)
    return page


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
    page.wait_for_timeout(wait_ms)
