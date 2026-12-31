# `src/content/` — Content Script Architecture & Ground Rules

This directory contains MustPaste's highest-risk security boundary:
- `main/` runs in the page's **`MAIN` world** at `document_start` alongside untrusted or hostile website JS.
- `bridge/` runs in Chrome's **`ISOLATED` world** and relays authenticated config/telemetry between `MAIN` and the background service worker.
- `styles/` injects minimal CSP-safe `user-select` overrides scoped to editable elements.

## Module Responsibilities
- `main/primitives.js` — Snapshots and pre-uncurries core JS primitives (`Function.prototype.call/bind`, `WeakMap`/`Map`/`Set`/`String`/`Array`/`Math`, timers, event constructors, `MessagePort`).
- `main/natives.js` — Snapshots and pre-uncurries DOM/Event/Keyboard/Selection/Clipboard/GlobalEventHandlers APIs and WebIDL brand-checked type guards on top of `primitives.js`.
- `main/text-utils.js` — Pure char-code text helpers (`normalizePastedText`, `isNumericString`, `sliceCodePoints`) with zero `RegExp` or `Symbol.iterator` reliance.
- `main/bridge-channel.js` & `bridge/index.js` — 128-bit cryptographic nonce-authenticated `MAIN` ↔ `ISOLATED` channel.
- `main/target-resolver.js` — Editable-target resolution across open/closed Shadow DOM and `designMode`.
- `main/listener-tracker.js` — Pass-through listener counter for accurate telemetry.
- `main/prototype-guards.js`, `main/keyboard-guard.js`, `main/paste-guard.js`, `main/reversion-fallback.js` — Multi-layer paste-unblocking guards.

## Non-Negotiable Ground Rules
1. **Zero dynamic `.call(` in `src/content/main/*.js` outside `primitives.js`.** Every DOM, Event, Collection, and String operation must go through pre-uncurried helpers from `natives`. (Enforced statically by `tests/test_repo_invariants.py`.)
2. **Zero `instanceof` checks on DOM/Event types.** Use WebIDL brand-checked guards (`natives.isHTMLInputElement`, `natives.isHTMLElement`, `natives.getEventType`, etc.) so overwriting `window.HTMLInputElement` or passing fake plain objects cannot bypass or spoof MustPaste.
3. **Zero `window.postMessage`, zero DOM-attribute nonce exposure, and zero global `Symbol.for` sentinels.** Never reintroduce `postMessage`, DOM attribute nonces (`data-mp-k`), or `window[Symbol.for(...)]`. Exchange the 128-bit handshake nonce via `InputEvent.data` with synchronous `preventDefault()` ACK, closing the handshake window permanently on `DOMContentLoaded` (or after dynamic injection timeout).
4. **Brand-check and verify `isTrusted` first.** Every capture-phase and prototype guard must verify `natives.getEventType(e)` and `e.isTrusted === true` before acting, and call `natives.stopImmediatePropagation(e)` **before** any telemetry inspection.
5. **Unconditional plain-text downgrade on non-input paste (XSS defense).** On any target that is not a native `<input>` or `<textarea>` (`contenteditable`, `designMode`, declarative closed shadow hosts), **unconditionally** call `natives.preventDefault(e)` — even when `text/plain` is empty (HTML-only clipboard payloads) — and only insert plain text via `execCommand('insertText')`.
6. **Secret & password hygiene:**
   - Never broadcast plaintext `<input type="password">` characters via synthetic bubbling `keydown`/`keyup` or `InputEvent.data`.
   - Always re-verify focus/selection stays inside `target` on every `contenteditable` fallback iteration.
   - Always zero sensitive snapshot strings in cleanup and use bounded `sliceCodePoints` (never `Array.from` or `RegExp.prototype[Symbol.replace]` on pasted text).
7. **Zero renderer `chrome.storage` access & fail closed in `bridge/index.js`.** Extension storage (`local`, `sync`, `session`) is locked to `TRUSTED_CONTEXTS` only; `bridge/index.js` must never touch `chrome.storage`, must bail out with zero footprint on opaque sandboxed (`window.origin === 'null'` non-`file:`) and `data:` frames, must default to `false` on `GET_EFFECTIVE_STATE` error, and must re-sync on authenticated `{ type: 'REFRESH_CONFIG' }` background push notifications.
