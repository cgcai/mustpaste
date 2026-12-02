# MustPaste

**MustPaste** is an **opt-in** Manifest V3 Chrome extension that prevents websites matching your rules from blocking paste (`Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, right-click Paste, and Edit → Paste) in web forms, paired with a comprehensive interactive + automated Playwright/Chromium validation suite covering **29 paste-blocking traps**, **6 non-interference regression checks**, **zero-injection opt-in guarantees**, **7 security hardening tests**, and **upgrade/data-preservation tests**.

---

## Features

- **Opt-In by Default (True Zero-Injection No-Op)**: Ships with **no static `content_scripts`** and **zero default rules**. Until a page's URL matches an enabled rule, MustPaste registers no content scripts and injects **zero JavaScript and zero CSS** into the page.
- **Site-Scoped Popup with Collision Visibility**: Shows only rules matching the active tab (including disabled matches and an **`N overlapping`** badge when multiple wildcard rules collide), per-rule usage chips, inline edit/delete, and a direct button to open the Rules Dashboard.
- **Full-Page Rules Dashboard (`dashboard.html` / Options)**: Manage large rule lists with summary KPIs, live search (pattern + notes), status & usage filters (`Used`, `Matched Only`, `Unused`), 7 sort modes, a **URL Collision Tester**, inline editing that preserves stats, and **JSON Export / Import** (Merge or Replace).
- **Update-Safe User Data Preservation**: Versioned storage schema (`schemaVersion: 2`), monotonic non-destructive migrations with rolling pre-migration backups (`storageBackups`), chunked `chrome.storage.sync` mirror with automatic rehydration after local storage wipes, and stable build output path (`extension/`) so Chrome keeps the same Extension ID on reload.
- **Defeats 29 known paste-blocking techniques** on opted-in sites while preserving normal typing, other shortcuts (`Ctrl+A`/`C`/`X`/`Z`/`S`), phone/card formatters, form events, mid-string cursor paste, and global non-form `document.body` paste.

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
├── shared/          # Pure domain logic: constants, patterns, rule-model, format, url-utils
├── content/
│   ├── main/        # Modular MAIN-world engine (natives, bridge-channel, target-resolver,
│   │                # listener-tracker, prototype-guards, keyboard-guard, reversion-fallback, paste-guard)
│   ├── bridge/      # ISOLATED-world config & telemetry bridge
│   └── styles/      # Scoped CSP-safe user-select CSS
├── background/
│   ├── storage/     # migrations (v0/v1->v2 + rolling backups), sync-mirror, rules-store, tab-stats-store
│   ├── scripting/   # Idempotent chrome.scripting dynamic registration & frame injection
│   ├── services/    # rule-service domain use-cases (CRUD, usage tracking, Export/Import)
│   ├── ui/          # Toolbar badge controller
│   └── router.js    # Message dispatcher + wiring.js + thin index.js entrypoint
└── ui/
    ├── styles/      # Shared design tokens (tokens.css) & components (components.css)
    ├── shared/      # Shared RPC client + XSS-safe DOM builder
    ├── popup/       # Site-scoped popup controller + matching-rules-view
    └── dashboard/   # Dashboard controller, rule-query, kpi-view, rules-table-view
```

### Building the Extension

```bash
# Production build (bundled + minified -> extension/)
uv run python scripts/build.py

# Development build (unminified + inline sourcemaps)
uv run python scripts/build.py --dev

# Package into an alternate directory
uv run python scripts/build.py --out dist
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

1. **Zero-`postMessage`, Nonce-Authenticated Bridge (`MAIN` ↔ `ISOLATED`)**: Eliminates `window.postMessage` completely. At `document_start`, the `ISOLATED` bridge generates a 128-bit cryptographic random nonce and performs an order-independent synchronous handshake via a transient attribute removed in `finally`. Config toggles (`mp_<nonce>_on`/`_off`) and telemetry (`mp_<nonce>_t_<technique>`) use unforgeable nonce-prefixed events with a 20/sec sliding-window rate limiter and strict technique/tag allowlists.
2. **Plain-Text-Only `contenteditable` Paste (Sanitizer-Bypass XSS Defense)**: Intercepting `paste` on `contenteditable` targets calls `preventDefault()` and inserts `clipboardData.getData('text/plain')` via `execCommand('insertText')`, ensuring untrusted clipboard `text/html` (`<img onerror>`, `<a href="javascript:...">`) is never parsed into the DOM when site sanitizers are bypassed.
3. **Strict Background Sender Authorization**: `src/background/router.js` separates content-script handlers (`FRAME_READY`, `GET_EFFECTIVE_STATE`, `PASTE_UNBLOCKED`) from privileged UI handlers (`ADD_RULE`, `UPDATE_RULE`, `REMOVE_RULE`, `IMPORT_DATA`, `EXPORT_DATA`, `SET_GLOBAL_ENABLED`, etc.) and requires `sender.id === chrome.runtime.id` plus an extension-origin `sender.url` (`chrome-extension://<id>/...`) for all privileged RPCs.
4. **`isTrusted` Enforcement, Snapshotted Natives & Secret Zeroing**: Capture-phase paste/beforeinput/keydown/contextmenu guards reject untrusted synthetic events (`!e.isTrusted`). Native prototypes, getters, and constructors (`Event`, `InputEvent`, `KeyboardEvent`, `Promise`, `Array.from`, `performance.now`) are snapshotted at `document_start` before page JS runs, and pasted strings in reversion-fallback snapshots are explicitly zeroed on cleanup.
5. **ReDoS, Prototype Pollution & Extension UI XSS Defenses**: URL path matching uses an `O(N + M)` two-pointer glob matcher instead of dynamic `RegExp`; JSON imports strip `__proto__`/`constructor`/`prototype` keys and enforce pattern/note/rule limits (`512` chars / `200` chars / `2000` rules); `src/ui/shared/dom.js` enforces an explicit safe-property allowlist (never `innerHTML`, `href`, `src`, or string `on*`); and `manifest.json` declares a strict `content_security_policy.extension_pages`.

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

The automated suite launches real Chromium (`channel="chromium"`) against the **minified production build** and runs **84 tests** across 8 modules:
- **`tests/test_baseline_blocks.py`** (30 tests): Proves all 29 traps (`T01`–`T24b`) genuinely block real `Control+v` / `Shift+Insert` paste without MustPaste.
- **`tests/test_opt_in_zero_injection.py`** (4 tests): Proves zero scripts are registered on default install, non-matching hosts (`127.0.0.2`) receive zero script/CSS injection, removing rules restores zero injection on reload, and rule normalization/validation works accurately.
- **`tests/test_mustpaste_unblocks.py`** (29 tests): Proves every trap (`T01`–`T24b`) is defeated when opted in via a matching rule.
- **`tests/test_no_regressions.py`** (6 tests): Proves normal typing, other shortcuts, phone masks, form events, cursor/selection paste, and global `document.body` paste remain intact.
- **`tests/test_popup_and_settings.py`** (1 E2E flow): Proves the site-scoped popup (0-rule Dashboard button opening, matching rules, collision indicator, inline edit/delete, usage chips, Global Master Switch, Disable for site).
- **`tests/test_dashboard.py`** (2 E2E flows): Proves the Rules Dashboard (KPIs, real per-rule usage tracking, add/edit/toggle/delete with stats preservation, search, filters, sorting, and URL Collision Tester).
- **`tests/test_security_hardening.py`** (7 tests): Proves `contenteditable` HTML-paste XSS downgrade, untrusted synthetic event rejection, `postMessage` spoofing/flooding defense, background RPC sender-origin authorization, linear-time ReDoS-safe glob matching, prototype-pollution + Dashboard XSS import protection, and resilience against hijacked global event constructors.
- **`tests/test_upgrade_preservation.py`** (5 tests): Proves `v0`/`v1` schema migrations + rolling backups, update preservation of rules & stats, `chrome.storage.sync` recovery after local storage wipe, and Dashboard Export/Import (Merge & Replace).

### 2. Interactive Browser Testbed

```bash
python test-suite/server.py
```

Then open `http://127.0.0.1:8765/?crossPort=8766` in Chrome.
