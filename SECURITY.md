# Security Policy

## Threat Model

MustPaste injects a `MAIN`-world content script into **user-selected** websites (commonly banking portals, password confirmations, and enterprise auth forms) to defeat web-form paste blocking. Because `MAIN`-world code shares an execution environment with untrusted or adversarial page JavaScript, every trust boundary is hardened with defense-in-depth:

- **Opt-In Zero-Injection Default:** `src/manifest.json` contains no static `content_scripts`, and MustPaste ships with zero default rules. Non-matching sites receive zero JavaScript and zero CSS.
- **Zero-`postMessage`, Zero-DOM-Attribute Channel (`MAIN` ↔ `ISOLATED`):** At `document_start`, the `ISOLATED` bridge generates a 128-bit cryptographic nonce and exchanges it synchronously via `InputEvent.data` (a C++ WebIDL slot never written to DOM attributes, preventing `MutationObserver` `attributeOldValue` capture and DOM clobbering). Handshake windows close automatically on `DOMContentLoaded` (or after dynamic injection completes).
- **Pre-Uncurried Natives & Zero-Throw WebIDL Brand Checks:** All DOM, Event, Collection, and primitive operations in `src/content/main/` are snapshotted and pre-uncurried at `document_start` (`primitives.js`, `natives.js`) with zero dynamic `.call()`, zero `instanceof`, and zero global `Symbol.for` sentinels.
- **Sanitizer-Bypass XSS Defense:** Pasting onto any non-`<input>`/`<textarea>` target (`contenteditable`, `designMode`, or declarative closed shadow hosts) unconditionally cancels Blink's default paste — including HTML-only clipboard payloads with empty `text/plain` — and inserts plain text only via `execCommand('insertText')`.
- **Password & Secret Hygiene:** Fallback incremental paste on secret-bearing inputs (`<input type="password">`, CSS `-webkit-text-security` masked PIN/SSN fields, and password/CVV `autocomplete` fields — including inputs downgraded to `type="text"` after paste) never broadcasts plaintext characters via bubbling `keydown`/`keyup` or `InputEvent.data`, aborts immediately on focus/selection drift or outside pointer clicks, and zeroes sensitive snapshots upon cleanup.
- **Privileged Background & Storage Isolation:** All extension storage areas (`chrome.storage.local`, `chrome.storage.sync`, and `chrome.storage.session`) are restricted to `TRUSTED_CONTEXTS` only, preventing untrusted or compromised web renderer processes from enumerating banking/government rules or tampering with storage. `src/background/router.js` uses `Map`-backed dispatch (immune to `Object.prototype` keys) and verifies `sender.id === chrome.runtime.id` plus extension-origin `sender.url` for all privileged UI RPCs. Opaque sandboxed (`window.origin === 'null'` / `sender.origin === 'null'`), `data:`, and cross-origin `blob:` frames never patch prototypes or inherit parent tab opt-in rules, and query/fragment/credential secrets are redacted before URL persistence or UI display.
- **Import, Matching & Supply-Chain Hardening:** Linear-time KMP glob matching (`O(N + M)` worst case), 2 MB import cap, O(1) canonical field allowlisting + recursive prototype-pollution stripping, strict MV3 CSP (`default-src 'self'; img-src 'self'; object-src 'none'`), and SHA-256 checksum pinning for standalone `esbuild` binaries across all platforms.

## Supported Versions

Security fixes are applied to the latest minor release on the default branch.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately via **GitHub Security Advisories** ("Security" → "Advisories" → "Report a vulnerability" on this repository) with:

1. A clear description of the vulnerability and affected component (`content/main`, `content/bridge`, `background`, `ui`, or build pipeline).
2. Minimal reproduction steps or a proof-of-concept test page/payload.
3. Any suggested remediation or mitigation.

We aim to acknowledge reports within 48 hours and coordinate a fix and regression test before public disclosure.
