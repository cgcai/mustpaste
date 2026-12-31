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
 * Redacts query strings, hash fragments, Basic-Auth credentials, and local filesystem paths
 * before any URL is persisted in session storage or rendered into UI tooltips.
 */
export function sanitizeUrlForStorage(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}${parsed.pathname}`;
    }
    if (parsed.protocol === 'file:') {
      return 'file:///';
    }
    return '';
  } catch (_) {
    return '';
  }
}

/**
 * Strips Basic-Auth credentials and #hash fragments (e.g. OAuth implicit tokens) while
 * preserving pathname + search for in-memory rule evaluation over IPC.
 */
export function stripUrlCredentialsAndFragment(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'file:'
    ) {
      parsed.username = '';
      parsed.password = '';
      parsed.hash = '';
      return parsed.href;
    }
    if (parsed.protocol === 'about:' || parsed.protocol === 'blob:' || parsed.protocol === 'data:') {
      const hashIdx = url.indexOf('#');
      return hashIdx === -1 ? url : url.slice(0, hashIdx);
    }
    return '';
  } catch (_) {
    return '';
  }
}

/**
 * Resolves the effective URL for rule matching without leaking parent tab opt-in
 * rules into cross-origin blob:, data:, or opaque sandboxed (senderOrigin === 'null') frames.
 */
export function getEffectiveUrlForMatching(
  frameUrl,
  tabUrl,
  senderOrigin = '',
  isTopFrame = false
) {
  const isFileUrl = typeof frameUrl === 'string' && frameUrl.startsWith('file://');

  // Opaque sandboxed documents (<iframe sandbox> without allow-same-origin or CSP: sandbox)
  // report senderOrigin === 'null' even when their URL is http(s):// or blob:http(s)://.
  // Only local file:// documents legitimately report 'null' origin in Blink.
  if (senderOrigin === 'null' && !isFileUrl) {
    return '';
  }

  if (typeof frameUrl === 'string' && frameUrl.startsWith('data:')) {
    return '';
  }

  if (typeof frameUrl === 'string' && frameUrl.startsWith('blob:')) {
    try {
      const parsed = new URL(frameUrl);
      if (
        parsed.origin &&
        (parsed.origin.startsWith('http://') || parsed.origin.startsWith('https://'))
      ) {
        if (
          senderOrigin &&
          (senderOrigin.startsWith('http://') || senderOrigin.startsWith('https://')) &&
          senderOrigin !== parsed.origin
        ) {
          return '';
        }
        return `${parsed.origin}/`;
      }
    } catch (_) {}
    return '';
  }

  const opaqueChild = !frameUrl || (typeof frameUrl === 'string' && frameUrl.startsWith('about:'));

  if (opaqueChild) {
    if (
      typeof senderOrigin === 'string' &&
      (senderOrigin.startsWith('http://') ||
        senderOrigin.startsWith('https://') ||
        senderOrigin.startsWith('file://'))
    ) {
      return `${senderOrigin}/`;
    }
    // Never let a subframe (isTopFrame === false) with unknown senderOrigin inherit parent tabUrl
    if (
      isTopFrame &&
      typeof frameUrl === 'string' &&
      frameUrl.startsWith('about:') &&
      !senderOrigin
    ) {
      return tabUrl || '';
    }
    return '';
  }

  return typeof frameUrl === 'string' ? frameUrl : '';
}
