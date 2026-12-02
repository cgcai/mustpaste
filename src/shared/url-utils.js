export function originFromUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'file:'
    ) {
      return parsed.origin;
    }
    return '';
  } catch (_) {
    return '';
  }
}

/**
 * Resolves the effective URL for rule matching without leaking parent tab opt-in
 * rules into cross-origin blob: or opaque sandboxed (senderOrigin === 'null') iframes.
 */
export function getEffectiveUrlForMatching(frameUrl, tabUrl, senderOrigin = '') {
  if (typeof frameUrl === 'string' && frameUrl.startsWith('blob:')) {
    try {
      const parsed = new URL(frameUrl);
      if (parsed.origin && (parsed.origin.startsWith('http://') || parsed.origin.startsWith('https://'))) {
        return `${parsed.origin}/`;
      }
    } catch (_) {}
    return '';
  }

  const opaqueChild =
    !frameUrl ||
    frameUrl.startsWith('about:') ||
    frameUrl.startsWith('data:');

  if (opaqueChild) {
    if (senderOrigin === 'null') return '';
    if (
      typeof senderOrigin === 'string' &&
      (senderOrigin.startsWith('http://') ||
        senderOrigin.startsWith('https://') ||
        senderOrigin.startsWith('file://'))
    ) {
      return `${senderOrigin}/`;
    }
    if (typeof frameUrl === 'string' && frameUrl.startsWith('about:') && !senderOrigin) {
      return tabUrl || '';
    }
    return '';
  }

  return frameUrl;
}
