/**
 * Small XSS-safe DOM builder helper (always uses textContent, never innerHTML).
 * Only explicitly allowlisted safe DOM properties and ARIA/data attributes are permitted.
 */
const SAFE_PROPS = new Set([
  'className',
  'textContent',
  'title',
  'type',
  'value',
  'checked',
  'disabled',
  'hidden',
  'colSpan',
  'placeholder',
  'spellcheck',
  'id',
  'name',
  'accept',
  'autocomplete',
  'rows',
  'noValidate',
]);

const SAFE_ATTRS = new Set(['role', 'tabindex', 'for']);

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (key === 'dataset' && typeof val === 'object') {
      for (const [dk, dv] of Object.entries(val)) {
        if (dv !== undefined && dv !== null) {
          node.dataset[dk] = String(dv);
        }
      }
    } else if (key.startsWith('on') && typeof val === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (SAFE_PROPS.has(key)) {
      node[key] = val;
    } else if (key.startsWith('aria-') || SAFE_ATTRS.has(key)) {
      node.setAttribute(key, String(val));
    }
    // Reject/ignore unsafe sinks such as innerHTML, outerHTML, srcdoc, href, src, action, style, string on*
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}
