# `src/background/` — Service Worker Architecture & Ground Rules

The MV3 service worker is the extension's privileged authority: it owns persistent rule storage, dynamic `chrome.scripting` registration, tab telemetry, toolbar badges, and message routing.

## Module Responsibilities
- `index.js` — Thin Chrome event listener entrypoint (`onInstalled`, `onStartup`, `storage.onChanged`, `tabs.onRemoved/onUpdated/onActivated`, `runtime.onMessage`).
- `wiring.js` — Dependency injection wiring all stores, registrar, badge controller, services, and router.
- `router.js` — `Map`-backed message dispatcher separating unprivileged `CONTENT_HANDLERS` from extension-UI-only `UI_HANDLERS`.
- `storage/` — `rules-store.js` (cached + serialized mutations), `tab-stats-store.js` (serialized session stats), `migrations.js` (monotonic v0/v1→v2 + rolling backups), `sync-mirror.js` (chunked `chrome.storage.sync` mirror).
- `scripting/script-registrar.js` — Atomic `chrome.scripting` registration/updates and live-tab dynamic injection.
- `services/` — Single-responsibility domain services:
  - `telemetry-service.js` — Frame readiness, effective state, per-tab rate-limited telemetry.
  - `rule-crud-service.js` — Rule CRUD, global toggle, tab enable/disable, stat resets, migrations.
  - `import-export-service.js` — Versioned JSON export and sanitized Merge/Replace import.
  - `ui-state-service.js` — Read-models for Popup & Dashboard and Dashboard tab navigation.
- `ui/badge-controller.js` — Toolbar badge state (`ON`, `OFF`, hit count).

## Non-Negotiable Ground Rules
1. **Strict sender authorization (`router.js`).** Keep `CONTENT_HANDLERS` and `UI_HANDLERS` in `Map` instances (never plain objects vulnerable to `Object.prototype` lookups). Every privileged UI RPC must verify `sender.id === chrome.runtime.id` and `sender.url.startsWith(chrome.runtime.getURL(''))`.
2. **Trust `sender.*`, never untrusted `msg.*`.** Derive top-frame status from `sender.frameId === 0` and URL/origin from `sender.url`, `sender.origin`, and `sender.tab.url`. Never let opaque sandboxed (`senderOrigin === 'null'`) or cross-origin `blob:` iframes inherit parent `tabUrl` opt-in rules.
3. **Serialize all storage mutations & keep caches coherent.**
   - Every write to `rules` or `globalEnabled` must go through `rulesStore`'s `mutationChain`.
   - Every write to `tabStates` must go through `tabStatsStore`'s `opChain`.
   - Always call `rulesStore.invalidateCache()` in `chrome.storage.onChanged` for local `rules`/`globalEnabled` changes.
4. **Never squash user data on update.** Migrations in `migrations.js` must be strictly monotonic and non-destructive, taking rolling backups before schema upgrades and preserving existing rules and stats.
5. **Prevent cross-tab RPC storms.** Filter `chrome.storage.onChanged` with `didActiveRuleDefinitionsChange()` so telemetry counter increments never trigger `syncRegisteredContentScripts()` or cross-tab config refreshes.
6. **Atomic script registration & live-tab TOCTOU defense.** Use `chrome.scripting.updateContentScripts()` when both scripts are registered. Always re-fetch `chrome.tabs.get(tabId).url` inside `injectIntoMatchingTab()` and deduplicate dynamically injected tabs atomically in the `ISOLATED` world.
7. **Sanitize all external imports.** Strip `__proto__`/`constructor`/`prototype` recursively, allowlist only canonical rule fields (`pickCanonicalRuleFields`), enforce `LIMITS.MAX_RULES`, and deduplicate IDs in both `merge` and `replace` modes.
8. **Clean up per-tab state on close.** `chrome.tabs.onRemoved` must clean up both `tabStatsStore` and `telemetryService` rate-limit windows.
