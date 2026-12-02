# MustPaste

**MustPaste** is an **opt-in** Manifest V3 Chrome extension that prevents websites matching your rules from blocking paste (`Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, right-click Paste, and Edit → Paste) in web forms, paired with a comprehensive interactive + automated Playwright/Chromium validation suite covering **29 paste-blocking traps**, **6 non-interference regression checks**, and **zero-injection opt-in guarantees**.

---

## Features

- **Opt-In by Default (True Zero-Injection No-Op)**: Ships with **no static `content_scripts`** and **zero default rules**. Until a page's URL matches an enabled rule, MustPaste registers no content scripts and injects **zero JavaScript and zero CSS** into the page.
- **Site-Scoped Popup with Collision Visibility**: The extension popup stays focused on the current site — showing only the rules matching the active tab (including disabled matches and an **overlapping/collision badge** when multiple wildcard rules match the same URL), per-rule usage badges, inline edit/delete, and a one-click button to open the full Dashboard.
- **Full-Page Rules Dashboard (`dashboard.html` / Options)**: Manage large rule lists with summary KPIs, live search (pattern + notes), status & usage filters (`Used`, `Matched Only`, `Unused`), 7 sort modes (neutralized count, recently used, created date, pattern A–Z/Z–A), a **URL Collision Tester**, and inline editing that preserves usage statistics.
- **Defeats 29 known paste-blocking techniques** on opted-in sites across classic inline attributes, DOM Level 0/2 listeners, capture-phase window blockers, keyboard shortcut traps, modifier-key `readOnly`/`blur` traps, `beforeinput` cancellation, `InputEvent.inputType` checks, length-delta reversion, React-18-style async controlled state rejection, `contenteditable` + `user-select: none`, open & closed Shadow DOM, same-origin / `srcdoc` / cross-origin iframes, `contextmenu` blocking, and adversarial prototype tampering.
- **Zero interference with normal forms**: Preserves normal typing, other shortcuts (`Ctrl+A`, `Ctrl+C`, `Ctrl+X`, `Ctrl+Z`, custom `Ctrl+S`), input formatters/masks (e.g., phone number masks), `input`/`change`/`submit` events, mid-string cursor & selection replacement, and global non-form `document.body` paste handlers.
- **Global Master Switch & Live Controls**: Pause or resume all rules globally, toggle or delete individual rules, and view live neutralized-attempt counts per tab.

---

## Installation (Unpacked in Chrome)

1. Open `chrome://extensions/` in Google Chrome (or any Chromium-based browser).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` folder in this repository.
4. Pin **MustPaste** to your toolbar. By default it is **Inactive** on every site until you click **+ Enable for this site** or add a URL match rule.

---

## Architecture & Defense Methodology

MustPaste uses Chrome MV3's **`chrome.scripting.registerContentScripts()`** API driven directly by your enabled rules (`extension/rules.js` + `extension/background.js`):

1. **Zero-Injection Dynamic Registration (`background.js`, `rules.js`)**:
   - When no rules are enabled (or the Global Master Switch is paused), all dynamic scripts are unregistered (`chrome.scripting.getRegisteredContentScripts()` is empty) — Chrome injects nothing into any page.
   - When rules are enabled, Chrome registers `content-main.js` (`world: "MAIN"`) and `content-bridge.js` + `content-style.css` (`world: "ISOLATED"`) strictly for those `matches` patterns at `runAt: "document_start"` with `allFrames: true` and `matchOriginAsFallback: true`.
2. **Tamper-Resistant Native API Snapshotting (`content-main.js`)**:
   Captures original native references (`EventTarget.prototype.addEventListener`, `Event.prototype.stopImmediatePropagation`, `Event.prototype.preventDefault`, `DataTransfer.prototype.getData`, native `HTMLInputElement`/`HTMLTextAreaElement` value/readOnly/disabled descriptors, `HTMLElement.prototype.focus`, `MessageChannel`, etc.) at `document_start` so adversarial scripts cannot neutralize the extension by monkey-patching prototypes.
3. **Capture-Phase Event Interception & Defense-in-Depth Wrappers**:
   - Stops hostile `paste`, `beforeinput` (`insertFromPaste` / `insertFromPasteAsQuotation`), paste-shortcut `keydown`/`keypress`/`keyup` (`Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, excluding `AltGr`), and editable-target `contextmenu` listeners before they execute.
   - Wraps `Event.prototype.preventDefault` and `Event.prototype.returnValue` setter as defense-in-depth while active.
   - Masks `InputEvent.prototype.inputType` (`insertFromPaste*` → `insertText`) on editable fields so `input` listeners checking `e.inputType` cannot reject paste.
4. **Modifier-Key Sabotage Recovery**:
   Detects when a site responds to `Control`/`Meta`/`Shift` `keydown` by setting `readOnly = true`, `disabled = true`, or calling `blur()` on the focused field, and synchronously restores writability and focus before the paste shortcut fires.
5. **Post-Paste Reversion Guard & Incremental `MessageChannel` Fallback**:
   Reads clipboard text synchronously during the trusted `paste` event, then verifies after native paste whether an `input` length-delta blocker or async controlled framework state reverted or cleared the field (while preserving legitimate formatters like phone masks). If reverted, replays insertion 1 character per `MessageChannel` macrotask using native value setters + synthetic `keydown`/`beforeinput`/`input`/`keyup` + final `change`.
6. **Shadow DOM, Iframes & CSP-Safe CSS**:
   - Privately maps `Element.prototype.attachShadow` roots in a closure `WeakMap` (preserving `host.shadowRoot === null` for closed Shadow DOMs) and detects declarative closed shadow hosts.
   - Injects `extension/content-style.css` via `chrome.scripting` (bypassing strict page CSP) only on rule-matched pages.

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

The automated suite launches real Chromium (`channel="chromium"`) and runs **72 tests** across 6 modules:
- **`tests/test_baseline_blocks.py`** (30 tests): Proves every trap genuinely blocks real `Control+v` / `Shift+Insert` paste without MustPaste.
- **`tests/test_opt_in_zero_injection.py`** (4 tests): Proves zero scripts are registered on default install, non-matching hosts (`127.0.0.2`) receive zero script/CSS injection (all native prototypes untouched `[native code]`), removing rules restores zero injection on reload, and rule normalization/validation works accurately.
- **`tests/test_mustpaste_unblocks.py`** (29 tests): Proves every trap is defeated when opted in via a matching rule.
- **`tests/test_no_regressions.py`** (6 tests): Proves normal forms, shortcuts, masks, and non-form global paste remain untouched.
- **`tests/test_popup_and_settings.py`** (1 E2E flow): Proves the site-scoped popup workflow (showing only matching rules, highlighting collisions, inline edit/delete, usage chips, Global Master Switch, and Disable for this site).
- **`tests/test_dashboard.py`** (2 E2E flows): Proves the full Rules Dashboard (KPIs, real per-rule usage tracking, add/edit/toggle/delete with stats preservation, search, status/usage filters, sorting, and URL Collision Tester).

### 2. Interactive Browser Testbed
To manually test MustPaste in your own Chrome browser:

```bash
python test-suite/server.py
```

Then open `http://127.0.0.1:8765/?crossPort=8766` in Chrome (and click MustPaste → **+ Enable for this site** to opt in).
