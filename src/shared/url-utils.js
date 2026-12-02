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

export function getEffectiveUrlForMatching(frameUrl, tabUrl) {
  const opaqueChild =
    !frameUrl ||
    frameUrl.startsWith('about:') ||
    frameUrl.startsWith('data:') ||
    frameUrl.startsWith('blob:');
  return opaqueChild ? tabUrl || '' : frameUrl;
}
