# MustPaste

**MustPaste** is an **opt-in** Manifest V3 Chrome extension that prevents websites matching your rules from blocking paste (`Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, right-click Paste, and Edit → Paste) in web forms, paired with a comprehensive interactive + automated Playwright/Chromium validation suite covering **58 paste-blocking traps** (29 core + 29 adversarial), **6 non-interference regression checks**, **zero-injection opt-in guarantees**, **banking/cross-origin security hardening suites**, and **upgrade/data-preservation tests**.

---

## Features

- **Opt-In by Default (True Zero-Injection No-Op)**: Ships with **no static `content_scripts`** and **zero default rules**. Until a page's URL matches an enabled rule, MustPaste registers no content scripts and injects **zero JavaScript and zero CSS** into the page.
- **Site-Scoped Popup with Collision Visibility**: Shows only rules matching the active tab (including disabled matches and an **`N overlapping`** badge when multiple wildcard rules collide), per-rule usage chips, inline edit/delete, and a direct button to open the Rules Dashboard.
- **Full-Page Rules Dashboard (`dashboard.html` / Options)**: Manage large rule lists with summary KPIs, live search (pattern + notes), status & usage filters (`Used`, `Matched Only`, `Unused`), 7 sort modes, a **URL Collision Tester**, inline editing that preserves stats, and **JSON Export / Import** (Merge or Replace).
- **Update-Safe User Data Preservation**: Versioned storage schema (`schemaVersion: 2`), monotonic non-destructive migrations with rolling pre-migration backups (`storageBackups`), chunked `chrome.storage.sync` mirror with automatic rehydration after local storage wipes, and stable build output path (`extension/`) so Chrome keeps the same Extension ID on reload.
- **Defeats 58 known & adversarial paste-blocking techniques** on opted-in sites while preserving normal typing, other shortcuts (`Ctrl+A`/`C`/`X`/`Z`/`S`), phone/card formatters, form events, mid-string cursor paste, and global non-form `document.body` paste.

---

## Installation (Unpacked in Chrome)

1. Open `chrome://extensions/` in Google Chrome (or any Chromium-based browser).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` folder in this repository (built & tracked in git so it works out of the box).
4. Pin **MustPaste** to your toolbar. Click **+ Enable for this site** or open the **Rules Dashboard** to add URL rules.

---

## Architecture & Build Pipeline

All source code lives in clean, single-responsibility ES modules under `src/` and is bundled & minified into `extension/` by `scripts/build.py` using a pinned standalone `esbuild` Go binary (cached in `.tools/esbuild/`, zero Node.js required):

```text
src/
├── shared/          # Pure domain logic: constants, patterns, rule-model, format, url-utils, sanitize, dashboard-nav, types
├── content/
│   ├── main/        # Modular MAIN-world engine (primitives, natives, text-utils, bridge-channel, target-resolver,
│   │                # listener-tracker, prototype-guards, keyboard-guard, reversion-fallback, paste-guard)
│   ├── bridge/      # ISOLATED-world config & telemetry bridge
│   └── styles/      # Scoped CSP-safe user-select CSS
├── background/
│   ├── storage/     # Serialized stores: migrations (v0/v1->v2 + backups), sync-mirror, cached rules-store, tab-stats-store
│   ├── scripting/   # Atomic chrome.scripting dynamic registration & live-tab frame injection
│   ├── services/    # 4 focused services: telemetry-service, rule-crud-service, import-export-service, ui-state-service
│   ├── ui/          # Toolbar badge controller
│   └── router.js    # Map-backed message dispatcher + wiring.js + thin index.js entrypoint
└── ui/
    ├── styles/      # Shared design tokens (tokens.css) & components (components.css)
    ├── shared/      # Shared RPC client + XSS-safe DOM builder
    ├── popup/       # Site-scoped popup controller + matching-rules-view
    └── dashboard/   # Dashboard controller, rule-query, kpi-view, rules-table-view
```

Architectural goals and agent ground rules are documented hierarchically in `GEMINI.md` (root), `src/content/GEMINI.md`, `src/background/GEMINI.md`, `src/ui/GEMINI.md`, and `tests/GEMINI.md`.

### Building & Verifying the Extension

```bash
# Production build (bundled + minified -> extension/)
uv run python scripts/build.py

# Verify extension/ matches src/ byte-for-byte (zero build drift)
uv run python scripts/build.py --check

# Lint Python scripts, tests, and test-suite
uv run ruff check scripts tests test-suite

# Development build (unminified + inline sourcemaps)
uv run python scripts/build.py --dev
```

---

## Supported Rule Syntax

| Input | Normalized Chrome Match Pattern | Matches |
|---|---|---|
| `example.com` | `*://example.com/*` | HTTP & HTTPS on `example.com` (all paths/ports) |
| `*.bank.com` | `*://*.bank.com/*` | `bank.com` and all subdomains |
| `https://site.com/forms/*` | `https://site.com/forms/*` | HTTPS on `site.com` under `/forms/` |
| `http://127.0.0.1:8765` | `http://127.0.0.1/*` | Port stripped automatically (Chrome match patterns match all ports) |
| `<all_urls>` | `<all_urls>` | All supported URLs (explicit opt-in) |

---

## Data Preservation Across Updates

1. **Stable Unpacked Output Path (`extension/`)**: Preserves Chrome's unpacked Extension ID and `chrome.storage` bucket when you reload after rebuilding.
2. **Schema Versioning & Non-Destructive Migrations**: `src/background/storage/migrations.js` upgrades legacy `v0`/`v1` storage to `schemaVersion: 2`, generates guaranteed-unique IDs when missing, preserves unrecognized extra fields, and stores rolling pre-migration snapshots in `storageBackups` (last 3).
3. **Initialization Barrier**: Every message handler and `storage.onChanged` hook awaits `ensureInitialized()`, eliminating startup/update races.
4. **Chunked `chrome.storage.sync` Mirror**: Rule definitions (omitting high-frequency counters) mirror to `chrome.storage.sync` and automatically rehydrate if `chrome.storage.local` is wiped.
5. **Dashboard Export / Import JSON**: Export versioned JSON backups and re-import in **Merge** (non-destructive default) or **Replace** mode.

---

## Security Architecture

Because MustPaste injects a `MAIN`-world content script into user-selected sensitive websites (banking, password managers, auth portals), the extension enforces defense-in-depth across every trust boundary:

1. **Zero-`postMessage`, Zero-DOM-Attribute Nonce Channel (`MAIN` ↔ `ISOLATED`)**: Eliminates `window.postMessage` and DOM attribute nonces completely. At `document_start`, the `ISOLATED` bridge generates a 128-bit cryptographic random nonce and performs an order-independent synchronous handshake via `InputEvent.data` (a C++ WebIDL slot never written to DOM attributes, preventing `MutationObserver` `attributeOldValue` capture and DOM clobbering), closing the handshake window on `DOMContentLoaded`. Config toggles (`mp_<nonce>_on`/`_off`) and telemetry (`mp_<nonce>_t_<technique>`) use unforgeable nonce-prefixed events with per-frame and per-tab 20/sec sliding-window rate limiters, strict technique/tag allowlists, active-rule verification, and `storage.onChanged` definition-diff filtering to prevent cross-tab RPC storms.
2. **Pre-Uncurried Natives & Zero-Throw WebIDL Brand Checks**: Every DOM, Event, Collection (`WeakMap`/`Map`/`Set`), and primitive method in `src/content/main/` is snapshotted and pre-uncurried via `Function.prototype.bind.call(Function.prototype.call, fn)` at `document_start`, and all element/event checks use zero-throw, zero-allocation WebIDL brand-checked native getters (pre-filtered on `Node.prototype.nodeType`/`Element.prototype.tagName` + boolean `readOnly` getters; zero dynamic `.call()`, zero `instanceof`, zero `RegExp.prototype[Symbol.replace]`, zero global `Symbol.for` sentinel).
3. **Plain-Text-Only `contenteditable` Paste (Sanitizer-Bypass XSS Defense)**: Intercepting `paste` on any non-`<input>`/`<textarea>` target (`contenteditable`, `designMode`, or declarative closed shadow hosts) unconditionally calls `preventDefault()` — even for HTML-only clipboard payloads with empty `text/plain` — and inserts only `text/plain` via `execCommand('insertText')`. Reversion fallback aborts on focus/selection drift and never broadcasts plaintext password characters via bubbling `keydown`/`keyup` or `InputEvent.data`.
4. **Strict Background Authorization, Frame Isolation & Atomic Registration**: `src/background/router.js` uses `Map`-backed handler dispatch (immune to `Object.prototype` keys) and requires `sender.id === chrome.runtime.id` + extension-origin `sender.url` for all privileged UI RPCs. Content script registration uses atomic `chrome.scripting.updateContentScripts`, dynamic tab injection re-verifies the live tab URL (`chrome.tabs.get`) with an atomic `ISOLATED`-world re-injection guard, and opaque sandboxed/`blob:` iframes never inherit unrelated parent tab opt-in rules.
5. **Linear-Time Globbing, Import Hardening & Verified Build Supply Chain**: URL path matching uses a KMP-backed `O(N + M)` worst-case glob matcher and rejects control characters / `#` fragments; JSON imports enforce a 2 MB file cap, recursive prototype-pollution stripping, canonical-field allowlisting, and replace-mode ID deduplication; `manifest.json` declares `img-src 'self'` CSP; and `scripts/build.py` pins and verifies SHA-256 checksums for every platform's `esbuild` tarball and binary.

---

## Running the Test Suites

### 1. Automated Playwright + Pytest Validation Suite
Requires [uv](https://docs.astral.sh/uv/) (Python 3.11+):

```bash
uv sync
uv run playwright install chromium
uv run python scripts/build.py
uv run pytest -v
```

The automated suite launches real Chromium (`channel="chromium"`) against the **minified production build** and runs **121 tests** across 14 modules:
- **`tests/test_adversarial_traps.py`** (6 multi-trap baseline + unblock suites): Proves 29 advanced adversarial paste-blocking traps (`A01`–`A29`: modifier decoy focus/fieldset/maxlength/inert/type/visibility/usermodify, right-click `mousedown`, legacy `textInput`, clipboard wiping, 150ms debounced & multi-rAF validators, typing-cadence speed gates, partial/whitespace/form-reset reversions, Shadow DOM `contenteditable`, modifier `keyup` clearers, password `keydown` gates, `InputEvent.data` fingerprinting, and `document.open()` iframes) block without MustPaste and are defeated with MustPaste.
- **`tests/test_sec_cross_origin_campaign.py`** (8 tests): Banking/government cross-origin isolation & hardening tests (`SEC-01`–`SEC-12`) covering opaque sandboxed `http`/`blob`/`data` zero-footprint bailout, `TRUSTED_CONTEXTS`-only `chrome.storage` lockdown + live push config refresh, URL query/fragment secret redaction & cross-origin navigation state wipe, dynamic handshake anti-hijack/anti-sniff, password-to-text downgrade & `-webkit-text-security` confidentiality, Popup cross-origin TOCTOU rejection, WebIDL receiver brand checks, outside-click fallback cancellation, and sync rehydration sanitization.
- **`tests/test_unit_js.py`** (5 test groups): Fast (<1s) pure JS unit tests for `patterns.js`, `rule-model.js`, `url-utils.js`, `sanitize.js`, `format.js`, `rule-query.js`, `text-utils.js`, `sync-mirror.js`, and `dom.js`.
- **`tests/test_repo_invariants.py`** (5 tests): Enforces zero build drift (`scripts/build.py --check`), version sync (`pyproject.toml` == `manifest.json`), `esbuild` SHA-256 verification, static security invariants, open-source repo hygiene, and `ruff` lint compliance.
- **`tests/test_baseline_blocks.py`** (30 tests): Proves all 29 traps (`T01`–`T24b`) genuinely block real `Control+v` / `Shift+Insert` paste without MustPaste.
- **`tests/test_opt_in_zero_injection.py`** (3 tests): Proves zero scripts are registered on default install, non-matching hosts (`127.0.0.2`) receive zero script/CSS injection, and removing rules restores zero injection on reload.
- **`tests/test_mustpaste_unblocks.py`** (29 tests): Proves every trap (`T01`–`T24b`) is defeated when opted in via a matching rule.
- **`tests/test_no_regressions.py`** (6 tests): Proves normal typing, other shortcuts, phone masks, form events, cursor/selection paste, and global `document.body` paste remain intact.
- **`tests/test_popup_and_settings.py`** (1 E2E flow): Proves the site-scoped popup (0-rule Dashboard button opening, matching rules, collision indicator, inline edit/delete, usage chips, Global Master Switch, Disable for site).
- **`tests/test_dashboard.py`** (2 E2E flows): Proves the Rules Dashboard (KPIs, real per-rule usage tracking, keyboard `Enter`/`Escape` inline edit & `aria-label` accessibility, add/edit/toggle/delete with stats preservation, search, filters, sorting, and URL Collision Tester).
- **`tests/test_sec_content_main.py`**, **`tests/test_sec_bridge_router.py`**, **`tests/test_sec_import_patterns.py`** (21 tests): Isolated security, hot-path & concurrency suites covering `contenteditable` HTML & HTML-only XSS downgrade, pre-uncurried prototype-poisoning immunity, zero-throw WebIDL brand checks, zero-DOM-attribute handshake (no `MutationObserver` nonce leak), fake-`Event` telemetry-forging prevention, DOM-clobbering & sentinel-spoofing immunity, `Map`-based router authz, inactive-tab telemetry rejection, import bloat/duplicate-ID/prototype-pollution stripping, password fallback confidentiality, `maxlength`/tail reversion fidelity, and serialized migration/storage concurrency.
- **`tests/test_upgrade_preservation.py`** (5 tests): Proves `v0`/`v1` schema migrations + rolling backups, update preservation of rules & stats, `chrome.storage.sync` recovery after local storage wipe, and Dashboard Export/Import (Merge & Replace).

### 2. Interactive Browser Testbed

```bash
python test-suite/server.py
```

Then open `http://127.0.0.1:8765/?crossPort=8766` in Chrome.
