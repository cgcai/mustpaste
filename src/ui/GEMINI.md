# `src/ui/` — Extension UI (Popup & Dashboard) Ground Rules

`src/ui/` powers two extension pages running under strict MV3 CSP (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none';`):
- `popup/` — **Site-scoped** toolbar popup showing ONLY rules matching the active tab (with collision badges, inline edit/delete, and a direct Rules Dashboard launcher).
- `dashboard/` — **Full-page** Rules Dashboard (`dashboard.html` / Options) with KPIs, live search/filter/sort, URL Collision Tester, inline CRUD, and JSON Export/Import.
- `shared/` — XSS-safe DOM builder (`dom.js`) and runtime RPC wrapper (`rpc.js`).
- `styles/` — Shared design tokens (`tokens.css`) and reusable components (`components.css`).

## Non-Negotiable Ground Rules
1. **Zero DOM XSS — never assign non-empty `.innerHTML`.** Only `container.innerHTML = ''` is allowed to clear containers. Construct all DOM elements via `el()` in `src/ui/shared/dom.js` using `textContent` and `createTextNode`.
2. **Keep `dom.js` allowlist strictly safe.** Never add `innerHTML`, `outerHTML`, `srcdoc`, `href`, `src`, `action`, `formAction`, `style`, or string `on*` handlers to `SAFE_PROPS` or `SAFE_ATTRS`.
3. **Respect strict CSP.** Zero inline `<script>`, zero inline `<style>`, zero `on*` HTML attributes, and zero `data:` image URIs.
4. **Never swallow RPC errors silently.** Always inspect `res && res.ok !== false` after `sendRuntimeMessage(...)` and surface actionable errors visibly (`#popup-error` in Popup, `#dash-io-status` / `#dash-rule-error` in Dashboard).
5. **Accessibility & keyboard UX:**
   - Every row toggle checkbox and icon/row action button must have a descriptive `aria-label`.
   - Inline edit flows must auto-focus the primary input and support `Enter` (save) and `Escape` (cancel).
   - Preserve table scroll position and restore checkbox focus across toggle re-renders.
6. **Enforce client-side import bounds.** Reject oversized JSON files (`file.size > LIMITS.MAX_IMPORT_FILE_BYTES`) before calling `file.text()`, and defer `URL.revokeObjectURL` using `TIMING.BLOB_REVOKE_DELAY_MS`.
7. **Keep the Popup site-scoped.** Never dump the entire unfiltered rule list into the Popup; route full rule management to `dashboard.html` via `openDashboard()`.
