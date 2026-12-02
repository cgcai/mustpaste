# MustPaste

**MustPaste** is a Manifest V3 Chrome extension that prevents websites from blocking paste (`Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, right-click Paste, and Edit → Paste) in web forms, paired with a comprehensive interactive + automated Playwright/Chromium validation suite covering **29 paste-blocking traps** and **6 non-interference regression checks**.

---

## Features

- **Defeats 29 known paste-blocking techniques** across classic inline attributes, DOM Level 0/2 listeners, capture-phase window blockers, keyboard shortcut traps, modifier-key `readOnly`/`blur` traps, `beforeinput` cancellation, `InputEvent.inputType` checks, length-delta reversion, React-18-style async controlled state rejection, `contenteditable` + `user-select: none`, open & closed Shadow DOM, same-origin / `srcdoc` / cross-origin iframes, `contextmenu` blocking, and adversarial prototype tampering.
- **Zero interference with normal forms**: Preserves normal typing, other shortcuts (`Ctrl+A`, `Ctrl+C`, `Ctrl+X`, `Ctrl+Z`, custom `Ctrl+S`), input formatters/masks (e.g., phone number masks), `input`/`change`/`submit` events, mid-string cursor & selection replacement, and global non-form `document.body` paste handlers.
- **Live Global & Per-Site Controls**: Toggle protection globally or per-origin from the popup with instant effect (no page reload required) and persistent storage.
- **Minimal Permissions & CSP-Safe**: Uses only `storage` and `activeTab`, with an extension-injected CSS stylesheet that never triggers page Content Security Policy violations.

---

## Installation (Unpacked in Chrome)

1. Open `chrome://extensions/` in Google Chrome (or any Chromium-based browser).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` folder in this repository.
4. Pin **MustPaste** to your toolbar to view live neutralized-block counts and toggle global or per-site protection.

---

## Architecture & Defense Methodology

MustPaste uses a layered Manifest V3 design running in **all frames** (`all_frames: true`, `match_about_blank: true`, `match_origin_as_fallback: true`) at `document_start`:

1. **`MAIN` World Execution at `document_start` (`extension/content-main.js`)**:
   Runs before any page script executes, ensuring MustPaste's `window` capture-phase listeners are registered first and cannot be preempted by site capture listeners.
2. **Tamper-Resistant Native API Snapshotting**:
   Captures original native references (`EventTarget.prototype.addEventListener`, `Event.prototype.stopImmediatePropagation`, `Event.prototype.preventDefault`, `DataTransfer.prototype.getData`, native `HTMLInputElement`/`HTMLTextAreaElement` value/readOnly/disabled descriptors, `HTMLElement.prototype.focus`, `MessageChannel`, etc.) at `document_start` so adversarial scripts cannot neutralize the extension by monkey-patching prototypes.
3. **Capture-Phase Event Interception & Defense-in-Depth Wrappers**:
   - Stops hostile `paste`, `beforeinput` (`insertFromPaste` / `insertFromPasteAsQuotation`), paste-shortcut `keydown`/`keypress`/`keyup` (`Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, excluding `AltGr`), and editable-target `contextmenu` listeners before they execute.
   - Wraps `Event.prototype.preventDefault` and `Event.prototype.returnValue` setter as defense-in-depth while active.
   - Masks `InputEvent.prototype.inputType` (`insertFromPaste*` → `insertText`) on editable fields so `input` listeners checking `e.inputType` cannot reject paste.
4. **Modifier-Key Sabotage Recovery**:
   Detects when a site responds to `Control`/`Meta`/`Shift` `keydown` by setting `readOnly = true`, `disabled = true`, or calling `blur()` on the focused field, and synchronously restores writability and focus before the paste shortcut fires.
5. **Post-Paste Reversion Guard & Incremental `MessageChannel` Fallback**:
   Reads clipboard text synchronously during the trusted `paste` event, then verifies after native paste whether an `input` length-delta blocker or async controlled framework state reverted or cleared the field (while carefully preserving legitimate formatters like phone masks). If reverted, replays insertion 1 character per `MessageChannel` macrotask using native value setters + synthetic `keydown`/`beforeinput`/`input`/`keyup` + final `change`, allowing both vanilla JS and React-18-style batched controlled state to accept every character.
6. **Shadow DOM, Cross-Origin Iframes & CSP-Safe CSS**:
   - Privately maps `Element.prototype.attachShadow` roots in a closure `WeakMap` (preserving `host.shadowRoot === null` for closed Shadow DOMs) and detects declarative closed shadow hosts.
   - Injects `extension/content-style.css` via `manifest.json` (bypassing strict page CSP) scoped to `:root:not([data-mustpaste-disabled="true"])` to override `user-select: none` on editable fields.
7. **ISOLATED Bridge & MV3 Service Worker (`content-bridge.js`, `background.js`, `popup.*`)**:
   - Persists global/per-site settings in `chrome.storage.local` and per-tab telemetry in `chrome.storage.session` (surviving MV3 service worker suspension).

---

## Paste-Blocking Test Suite Coverage

| ID | Category | Technique |
|---|---|---|
| `T01` | `paste` Event | Inline `<input onpaste="return false">` |
| `T02` | `paste` Event | Inline `<input type="password" onpaste="event.preventDefault()">` |
| `T03` | `paste` Event | DOM Level 0 IDL `el.onpaste = () => false` |
| `T04` | `paste` Event | `el.addEventListener('paste', e => e.preventDefault())` (bubble) |
| `T05` | `paste` Event | `window.addEventListener('paste', ..., true)` (capture) |
| `T06` | `paste` Event | Legacy `e.returnValue = false` |
| `T07` | `paste` Event | EventListener object `{ handleEvent(e) { e.preventDefault(); } }` |
| `T08` | `paste` Event | Delegated `document.addEventListener('paste', ...)` |
| `T09` | `paste` Event | Dynamically inserted input + `focus` re-attach + `MutationObserver` |
| `T10` | `paste` Event | Async `setTimeout(() => el.value = '', 0)` clearer on `paste` |
| `T11` | Keyboard | `keydown` blocking `Ctrl+V` / `Cmd+V` (`key` / `code` / `keyCode`) |
| `T12` | Keyboard | Inline `onkeydown="... return false"` |
| `T13` | Keyboard | `keydown` blocking `Shift+Insert` |
| `T14` | Keyboard | `keyup` clearing `el.value = ''` after `Ctrl+V` |
| `T15` | Keyboard | Modifier-key trap setting `readOnly = true` + `blur()` on `Control`/`Meta` |
| `T16` | Input Events | `beforeinput` canceling `e.inputType === 'insertFromPaste'` |
| `T17` | Input Events | `input` reverting value when `e.inputType === 'insertFromPaste'` |
| `T18` | Input Events | `input` length-delta (`> 1` char jump) value reversion |
| `T19` | Input Events | React-18-style microtask-batched controlled state rejecting delta `> 1` |
| `T20a` | Special Inputs | `<textarea>` multiline paste block (`onpaste` + `beforeinput`) |
| `T20b` | Special Inputs | `<input type="email">` (`selectionStart === null`) + length-delta block |
| `T21` | Special Inputs | `contenteditable="true"` with `user-select: none` + paste/beforeinput/keydown |
| `T22a` | Shadow DOM | Open Shadow DOM custom element blocking paste & keydown |
| `T22b` | Shadow DOM | Closed Shadow DOM custom element (`shadowRoot === null`) blocking paste & keydown |
| `T23a` | Iframes | Same-origin `<iframe>` blocking paste, keydown, beforeinput |
| `T23b` | Iframes | `<iframe srcdoc>` blocking paste & keydown |
| `T23c` | Iframes | Cross-origin `<iframe>` (separate port) blocking paste, keydown, beforeinput & delta |
| `T24a` | Context Menu | `oncontextmenu="return false"` + `addEventListener('contextmenu')` on input |
| `T24b` | Adversarial | Isolated iframe monkey-patching `stopImmediatePropagation` & `DataTransfer.getData` |

---

## Running the Test Suites

### 1. Automated Playwright + Pytest Validation Suite
Requires [uv](https://docs.astral.sh/uv/) (Python 3.11+):

```bash
uv sync
uv run playwright install chromium
uv run pytest -v
```

The automated suite launches real Chromium (`channel="chromium"`) in two persistent contexts:
- **Baseline (no extension)** (`tests/test_baseline_blocks.py`): Proves every single trap genuinely blocks real `Control+v` / `Shift+Insert` paste.
- **Protected (MustPaste loaded)** (`tests/test_mustpaste_unblocks.py`, `tests/test_no_regressions.py`, `tests/test_popup_and_settings.py`): Proves every trap is defeated, normal forms are unaffected, and popup stats & live toggles work end-to-end.

### 2. Interactive Browser Testbed
To manually test MustPaste in your own Chrome browser:

```bash
python test-suite/server.py
```

Then open `http://127.0.0.1:8765/?crossPort=8766` in Chrome.

---

## Decision Ledger

- **Pure Vanilla JS MV3 Extension (no bundler)**: Zero build step so `extension/` loads directly as an unpacked Chrome extension with minimal complexity and auditable source.
- **Playwright Bundled Chromium (`channel="chromium"`) via Python `uv`**: Branded Chrome 137+ removed `--load-extension`; Playwright's bundled Chromium supports MV3 unpacked extensions even in headless mode without requiring Node.js.
- **Minimal Permissions (`storage`, `activeTab`)**: Avoids requesting broad `tabs` permission by tracking top-frame origins in `chrome.storage.session` from `content-bridge.js`.
- **Non-Destructive Toggle Support**: All hooks dynamically check `state.enabled` rather than destructively stripping DOM attributes, enabling instant live enable/disable without reloading open tabs.
- **`MessageChannel` Per-Character Fallback**: Triggered only when native paste is actively reverted or cleared (preserving formatters/masks), yielding one macrotask per character so async-batched frameworks (React 18+, Vue 3) flush internal state cleanly.
