export const SAFE_TAG_RE = /^[A-Z][A-Z0-9-]{0,24}$/;

/**
 * Sanitizes an HTML tag name for telemetry display and storage.
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeTag(raw) {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return SAFE_TAG_RE.test(upper) ? upper : 'INPUT';
}
