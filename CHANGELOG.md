# Changelog

All notable changes to MustPaste are documented in this file.

## [1.4.0]

### Adversarial Paste-Blocking Countermeasures (29 New Traps `A01`–`A29`)
- Extended modifier-key and right-click (`pointerdown`/`mousedown` button 2) sabotage recovery to snapshot and restore decoy focus redirects (both buttons and hidden inputs), `<fieldset disabled>` ancestors, `inert` ancestors, `maxLength` clamping, `input.type` flips, inline `display: none` / `visibility: hidden` hiding, `contentEditable = "false"`, and `-webkit-user-modify: read-only`.
- Added scoped clipboard-wipe protection guarding `Clipboard.prototype.writeText`/`write` and `Document.prototype.execCommand('copy'/'cut')` during modifier holds, gesture-driven editable focus, right-click, and active paste windows without interfering with `Ctrl+C`/`Ctrl+X` or Copy buttons.
- Added capture-phase and prototype guards for legacy Blink `textInput` (`TextEvent`) paste cancellation, modifier-release `keyup` value clearers, consistent single-code-point `InputEvent.prototype.data` on trusted paste events, non-bubbling `'Unidentified'` key events for `keydown`-gated password inputs, and `Document.prototype.open` listener reattachment for dynamically written `about:blank` iframes.
- Upgraded `reversion-fallback.js` with multi-stage delayed checks (`0 / 60 / 105 / 180 / 320 ms`), post-run paced replay for debounced (`150ms`) and multi-`requestAnimationFrame` validators, adaptive per-character cadence backoff (`20 / 40 / 80 ms`) with `contenteditable` caret restoration, 1-char truncation & whitespace-sentinel & `form.reset()` (`defaultValue`) recovery, Shadow DOM `contenteditable` selection resolution, and `contenteditable` cooldown recovery.

### Banking & Cross-Origin Security Hardening (`SEC-01`–`SEC-12`)
- Restricted `chrome.storage.local`, `chrome.storage.sync`, and `chrome.storage.session` to `TRUSTED_CONTEXTS` only, removing all renderer `chrome.storage` access from `content/bridge` and replacing `storage.onChanged` polling with `{ type: 'REFRESH_CONFIG' }` background push notifications.
- Enforced zero-footprint bailout (zero prototype patches, disabled extension CSS) and strict `senderOrigin === 'null'` rejection across opaque sandboxed `http(s):`, `blob:`, `CSP: sandbox`, and `data:` frames, and restricted `about:` `tabUrl` fallback strictly to top frames (`frameId === 0`).
- Added `stripUrlCredentialsAndFragment()` on IPC URLs and `sanitizeUrlForStorage()` (`origin + pathname` only; `'file:///'` for local files) before session storage or Popup display, plus `clearIfOriginChanged()` on `chrome.tabs.onUpdated` to wipe stale cross-origin tab telemetry on navigation to unmatched sites.
- Hardened live-tab dynamic injection against `__mp_ch_rdy__` nonce hijacking, passive `__mp_ch_init__` `InputEvent.data` sniffing, and `stop[Immediate]Propagation` / `preventDefault` / `returnValue` handshake DoS.
- Extended secret-field confidentiality beyond `type="password"` to `-webkit-text-security` masked PIN/SSN fields and password/CVV `autocomplete` fields, latching sensitivity at `paste` capture time to defeat `type="text"` downgrade attacks, and cancelling pending/active fallbacks on outside pointer clicks, `pagehide`, or live disable.
- Added cross-origin navigation TOCTOU checks in `ENABLE_MATCHING_FOR_TAB` / `DISABLE_FOR_TAB`, rejected `*.IPv4` and non-canonical leading-zero IPv4 host patterns, enforced WebIDL receiver brand checks & gesture gating on clipboard/execCommand guards, capped/sanitized `chrome.storage.sync` rehydration, and excluded `[contenteditable="false"]` from `user-select` CSS overrides.
- Replaced DOM-attribute (`data-mp-k`) `MAIN` ↔ `ISOLATED` handshake with a zero-DOM-attribute `InputEvent.data` + `preventDefault()` synchronous ACK handshake, eliminating `MutationObserver` `attributeOldValue` nonce exposure during dynamic injection and removing DOM clobbering surface.
- Fixed handshake/config race in `content/bridge` so authoritative `enabled = false` config arriving before `MAIN` finishes initializing is replayed immediately once the handshake completes.
- Hardened `telemetry-service.js` to verify `globalEnabled` and rule match status before recording tab events or updating badges.
- Tightened dynamic tab injection TOCTOU checks in `script-registrar.js` by re-verifying the live document `location.href` inside the `ISOLATED` probe and preventing double `MAIN` injection on partial failure.
- Added strict RFC 1035 hostname length/label validation and IPv6 literal handling in `patterns.js`, finite integer sanitization for rule counters/timestamps in `rule-model.js`, and O(1) canonical field extraction before recursive key stripping in `import-export-service.js`.
- Serialized `resetInitForMigration()` onto `rulesStore`'s `mutationChain` to prevent migration/mutation races.
- Staged `scripts/build.py` output in a temporary directory before replacing `extension/` so failed builds never leave the output directory half-deleted.

### Hot-Path Performance & Bug Fixes
- Rewrote `src/content/main/natives.js` WebIDL brand checks to pre-filter on `Node.prototype.nodeType` and `Element.prototype.tagName` using zero-allocation boolean getters (`readOnly`) instead of `value`, eliminating V8 `TypeError` exception churn and multi-KB string copies on every DOM/event traversal.
- Fixed `keyboard-guard.js` swallowing `keyup` when typing `v` shortly after `Ctrl+V`, eliminated modifier key-repeat snapshot churn, and cleared stale `modifierSnapshot` on non-paste/non-modifier keydowns.
- Fixed `reversion-fallback.js` `maxlength` + `>2000` char tail overflow (preserving suffix), `contenteditable` `>2000` char tail truncation, identical-selection double paste, `isNumericString` edge cases (`""`, `"-"`, `"."`, `"e5"`), and per-character `MessageChannel` port leaks (now reusing a single lazy channel).
- Fixed `listener-tracker.js` to invoke native `addEventListener`/`removeEventListener` before adjusting counts so throwing calls cannot desync telemetry.
- Added single-parse `parseUrlForMatching()` and bounded compiled-pattern caching in `patterns.js` (eliminating O(R) `new URL()` allocations per match check).
- Eliminated cold-start `storageBackups` and `chrome.storage.sync` I/O on normal MV3 service worker wake-ups (`migrations.js`), kept `rulesStore` cache warm across self-writes, and collapsed `badge-controller.js` `refreshAllBadges()` from O(N) tab/storage IPCs to 3 parallel IPCs.
- Fixed `sync-mirror.js` chunk budgeting to measure exact UTF-8 byte lengths (`TextEncoder`) instead of UTF-16 `.length`, preventing silent sync failures on CJK/emoji notes.
- Fixed `dom.js` silently dropping `false` boolean properties (e.g. `spellcheck: false`), preserved draft text on Dashboard inline edit validation errors, surfaced Dashboard `refresh()` RPC errors, and added `:focus-visible` keyboard accessibility outlines.

### Open-Source Readiness
- Added `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `.editorconfig`, and GitHub Actions CI workflow (`.github/workflows/ci.yml`).

## [1.3.2]

- Staff-engineer quality upgrade, hierarchical `GEMINI.md` architecture guides, second blind security audit fixes (pre-uncurried natives, HTML-only clipboard XSS defense, WebIDL brand checks, frame isolation, SHA-256 `esbuild` pinning), modular `src/` architecture with zero-Node build pipeline, and full 99-test Playwright + pytest suite.
