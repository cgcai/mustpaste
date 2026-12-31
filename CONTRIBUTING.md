# Contributing to MustPaste

Thank you for considering contributing to MustPaste! This guide covers local setup, architecture conventions, security ground rules, and the verification checklist required for pull requests.

## Prerequisites

MustPaste keeps its toolchain **Node.js-free**. You only need:

- [Python 3.11+](https://www.python.org/)
- [uv](https://docs.astral.sh/uv/)

```bash
uv sync
uv run playwright install chromium
```

## Development Workflow

All editable source code lives under `src/`. Never edit `extension/` directly — it is generated from `src/` by `scripts/build.py` using a pinned, SHA-256-verified standalone `esbuild` binary cached in `.tools/esbuild/`.

```bash
# Production build (bundled + minified -> extension/)
uv run python scripts/build.py

# Development build (unminified + inline sourcemaps -> extension/)
uv run python scripts/build.py --dev

# Verify extension/ matches a fresh production build byte-for-byte
uv run python scripts/build.py --check

# Lint Python scripts, tests, and test-suite
uv run ruff check scripts tests test-suite

# Run the full test suite (unit, invariants, security, E2E)
uv run pytest -v
```

To test interactively in a browser:

```bash
uv run python test-suite/server.py
```

Then open `http://127.0.0.1:8765/?crossPort=8766` in Chrome with `extension/` loaded via `chrome://extensions/` → **Load unpacked**.

## Architecture & Module Map

- `src/shared/` — Pure domain logic: constants, KMP linear-time patterns, rule model, URL matching, sanitization, formatting, JSDoc typedefs.
- `src/content/main/` — `MAIN`-world paste-protection engine (pre-uncurried primitives/natives, nonce bridge channel, target resolver, listener tracker, prototype/keyboard/paste/reversion guards).
- `src/content/bridge/` — `ISOLATED`-world authenticated config & rate-limited telemetry bridge.
- `src/background/` — MV3 service worker: serialized `rules-store` & `tab-stats-store`, monotonic `migrations`, UTF-8-budgeted `sync-mirror`, atomic `script-registrar`, 4 domain services, `Map`-backed `router`, and `badge-controller`.
- `src/ui/` — Strict-CSP, XSS-safe Popup and full-page Rules Dashboard.
- `tests/` — Fast JS unit tests (`test_unit_js.py`), static/build invariants (`test_repo_invariants.py`), 29-trap baseline/unblock E2E tests, regression tests, security hardening tests, and migration/upgrade tests.

## Non-Negotiable Ground Rules

1. **Zero static `content_scripts` in `src/manifest.json`.** Injection must remain strictly dynamic via `chrome.scripting`.
2. **Never edit `extension/` manually.** Always rebuild via `uv run python scripts/build.py` and verify zero drift via `--check`.
3. **Keep `src/content/main/` tamper-proof:**
   - Zero dynamic `.call(` outside `primitives.js`.
   - Zero `instanceof` checks on DOM/Event types (use WebIDL brand-checked guards from `natives.js`).
   - Zero `window.postMessage` and zero global `Symbol.for` sentinels.
   - Always check `natives.getEventType(e)` and `e.isTrusted === true` before acting.
4. **Keep `src/ui/` XSS-safe:** Never assign non-empty `.innerHTML`; construct DOM nodes through `el()` in `src/ui/shared/dom.js`.
5. **Keep versions in sync:** `pyproject.toml` `[project].version` must match `src/manifest.json` `"version"`.
6. **Never weaken security or invariant tests** in `tests/test_repo_invariants.py` or `tests/test_sec_*.py`.

## Pull Request Checklist

Before submitting a PR, verify all four commands pass cleanly:

```bash
uv run python scripts/build.py
uv run python scripts/build.py --check
uv run ruff check scripts tests test-suite
uv run pytest -v
```
