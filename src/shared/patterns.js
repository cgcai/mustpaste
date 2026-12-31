import { LIMITS } from './constants.js';

const ALLOWED_SCHEMES = new Set(['*', 'http', 'https', 'file']);
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const ALL_DIGITS_RE = /^\d+$/;
const MAX_PATTERN_CACHE_ENTRIES = 4096;
const compiledPatternCache = new Map();

const CANONICAL_IPV4_OCTET_RE = /^(?:0|[1-9]\d{0,2})$/;

function isCanonicalIpv4(host) {
  if (!IPV4_RE.test(host)) return false;
  return host.split('.').every((oct) => {
    if (!CANONICAL_IPV4_OCTET_RE.test(oct)) return false;
    const n = Number(oct);
    return n >= 0 && n <= 255;
  });
}

function isValidHostname(host) {
  if (!host || host.length > 253 || /\s/.test(host)) return false;
  if (host.includes('*')) return false;
  if (IPV4_RE.test(host)) {
    // Reject non-canonical leading-zero octets (e.g. 0177.0.0.1) to prevent GURL octal host confusion
    return isCanonicalIpv4(host);
  }
  const labels = host.split('.');
  if (labels.some((label) => !label || label.length > 63 || !HOST_LABEL_RE.test(label))) {
    return false;
  }
  // Reject malformed numeric-only multi-label pseudo-IPs (e.g. 1.2.3 or 1.2.3.4.5)
  if (labels.length > 1 && ALL_DIGITS_RE.test(labels[labels.length - 1])) {
    return false;
  }
  return true;
}

function isValidMatchHost(host) {
  if (host === '*') return true;
  if (host.startsWith('*.')) {
    const base = host.slice(2);
    // Chrome match patterns forbid subdomain wildcards on IPv4 literals (e.g. *://*.127.0.0.1/*)
    if (IPV4_RE.test(base)) return false;
    return isValidHostname(base);
  }
  return isValidHostname(host);
}

function stripPort(hostPort) {
  const colonIdx = hostPort.lastIndexOf(':');
  if (colonIdx === -1) return hostPort;
  const maybePort = hostPort.slice(colonIdx + 1);
  if (/^\d+$/.test(maybePort)) {
    return hostPort.slice(0, colonIdx);
  }
  return hostPort;
}

/**
 * KMP substring search within text[start..end) in guaranteed O(len + needle.length) worst-case time.
 */
function kmpIndexOf(text, needle, start, end) {
  const m = needle.length;
  if (m === 0) return start;
  if (end - start < m) return -1;

  const lps = new Int32Array(m);
  for (let i = 1, len = 0; i < m; ) {
    if (needle.charCodeAt(i) === needle.charCodeAt(len)) {
      len += 1;
      lps[i] = len;
      i += 1;
    } else if (len > 0) {
      len = lps[len - 1];
    } else {
      lps[i] = 0;
      i += 1;
    }
  }

  for (let i = start, j = 0; i < end; ) {
    if (text.charCodeAt(i) === needle.charCodeAt(j)) {
      i += 1;
      j += 1;
      if (j === m) return i - m;
    } else if (j > 0) {
      j = lps[j - 1];
    } else {
      i += 1;
    }
  }
  return -1;
}

function globMatchSegments(segs, text) {
  if (segs.length === 1) {
    return segs[0] === text;
  }

  const first = segs[0];
  if (first.length > 0 && !text.startsWith(first)) return false;
  let pos = first.length;

  const last = segs[segs.length - 1];
  const endLimit = text.length - last.length;
  if (endLimit < pos) return false;
  if (last.length > 0 && !text.endsWith(last)) return false;

  for (let s = 1; s < segs.length - 1; s++) {
    const seg = segs[s];
    if (seg.length === 0) continue;
    const found = kmpIndexOf(text, seg, pos, endLimit);
    if (found === -1) return false;
    pos = found + seg.length;
  }

  return true;
}

/**
 * Strict worst-case O(N + M) wildcard glob matcher ('*' matches 0+ chars).
 * Uses KMP-backed literal-segment matching -> zero RegExp, zero backtracking,
 * immune to both exponential ReDoS and quadratic worst-case glob inputs.
 */
export function globMatch(pattern, text) {
  return globMatchSegments(pattern.split('*'), text);
}

function getCompiledPattern(pattern) {
  if (typeof pattern !== 'string' || !pattern) return null;
  const cached = compiledPatternCache.get(pattern);
  if (cached !== undefined) return cached;

  let compiled = null;
  if (pattern === '<all_urls>') {
    compiled = { allUrls: true };
  } else {
    const m = pattern.match(/^(\*|http|https|file):\/\/([^/]*)(\/.*)$/i);
    if (m) {
      const patScheme = m[1].toLowerCase();
      const patHost = m[2].toLowerCase();
      const patPath = m[3];
      const isSubdomainWildcard = patHost.startsWith('*.');
      compiled = {
        allUrls: false,
        scheme: patScheme,
        host: patHost,
        isWildcardHost: patHost === '*',
        isSubdomainWildcard,
        baseHost: isSubdomainWildcard ? patHost.slice(2) : '',
        baseHostSuffix: isSubdomainWildcard ? '.' + patHost.slice(2) : '',
        pathSegs: patPath.split('*'),
      };
    }
  }

  if (compiledPatternCache.size >= MAX_PATTERN_CACHE_ENTRIES) {
    compiledPatternCache.clear();
  }
  compiledPatternCache.set(pattern, compiled);
  return compiled;
}

/**
 * Parses a URL string once for repeated matching against many rules.
 */
export function parseUrlForMatching(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    return {
      scheme: parsed.protocol.slice(0, -1).toLowerCase(),
      host: parsed.hostname.toLowerCase(),
      fullPath: parsed.pathname + parsed.search,
    };
  } catch (_) {
    return null;
  }
}

export function parsedUrlMatchesPattern(parsedUrl, pattern) {
  if (!parsedUrl || !pattern) return false;
  const compiled = getCompiledPattern(pattern);
  if (!compiled) return false;

  const urlScheme = parsedUrl.scheme;
  if (compiled.allUrls) {
    return (
      urlScheme === 'http' ||
      urlScheme === 'https' ||
      urlScheme === 'file' ||
      urlScheme === 'ftp'
    );
  }

  if (compiled.scheme === '*') {
    if (urlScheme !== 'http' && urlScheme !== 'https') return false;
  } else if (compiled.scheme !== urlScheme) {
    return false;
  }

  if (compiled.scheme !== 'file') {
    const urlHost = parsedUrl.host;
    if (compiled.isWildcardHost) {
      // Matches any host
    } else if (compiled.isSubdomainWildcard) {
      if (urlHost !== compiled.baseHost && !urlHost.endsWith(compiled.baseHostSuffix)) {
        return false;
      }
    } else if (urlHost !== compiled.host) {
      return false;
    }
  }

  return globMatchSegments(compiled.pathSegs, parsedUrl.fullPath);
}

export function normalizeRulePattern(rawInput) {
  if (typeof rawInput !== 'string') {
    return { ok: false, error: 'Rule must be a string.' };
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Rule cannot be empty.' };
  }
  if (trimmed.length > LIMITS.MAX_PATTERN_LENGTH) {
    return {
      ok: false,
      error: `Rule pattern is too long (max ${LIMITS.MAX_PATTERN_LENGTH} characters).`,
    };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, error: 'Rule cannot contain whitespace.' };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: 'Rule cannot contain control characters.' };
  }
  if (trimmed.includes('#')) {
    return { ok: false, error: 'Rule cannot contain URL hash fragments (#).' };
  }
  if (trimmed === '<all_urls>') {
    return { ok: true, pattern: '<all_urls>' };
  }

  let scheme = '*';
  let rest = trimmed;

  const schemeMatch = trimmed.match(/^([a-z*][a-z0-9+.-]*):\/\/(.*)$/i);
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase();
    rest = schemeMatch[2];
    if (!ALLOWED_SCHEMES.has(scheme)) {
      return {
        ok: false,
        error: `Unsupported scheme "${scheme}://". Use http://, https://, *://, or file://.`,
      };
    }
  } else if (
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) &&
    !/^[a-z0-9.-]+:\d+(?:\/.*)?$/i.test(trimmed)
  ) {
    return {
      ok: false,
      error: 'Unsupported scheme. Use http://, https://, *://, or a domain like example.com.',
    };
  }

  if (scheme === 'file') {
    if (!rest.startsWith('/')) {
      return { ok: false, error: 'file:// rules must have an empty host (e.g. file:///*).' };
    }
    const path = rest === '/' ? '/*' : rest;
    return { ok: true, pattern: `file://${path}` };
  }

  const slashIdx = rest.indexOf('/');
  const rawHostPort = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  let path = slashIdx === -1 ? '/*' : rest.slice(slashIdx);

  if (!rawHostPort) {
    return { ok: false, error: 'Rule must specify a host (e.g. example.com or *.bank.com).' };
  }
  if (/[?#]/.test(rawHostPort)) {
    return { ok: false, error: 'Host cannot contain query or hash characters.' };
  }

  const host = stripPort(rawHostPort).toLowerCase();
  if (!isValidMatchHost(host)) {
    return {
      ok: false,
      error: `Invalid host "${rawHostPort}". Use a domain (example.com), wildcard (*.example.com), or *.`,
    };
  }

  if (!path || path === '/') {
    path = '/*';
  } else if (!path.startsWith('/')) {
    path = '/' + path;
  }

  const normalized = `${scheme}://${host}${path}`;
  if (normalized.length > LIMITS.MAX_PATTERN_LENGTH) {
    return {
      ok: false,
      error: `Rule pattern is too long (max ${LIMITS.MAX_PATTERN_LENGTH} characters).`,
    };
  }
  return { ok: true, pattern: normalized };
}

export function defaultRuleForUrl(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const host = parsed.hostname.toLowerCase();
      if (!isValidHostname(host)) return null;
      return `${parsed.protocol}//${host}/*`;
    }
    if (parsed.protocol === 'file:') {
      return 'file:///*';
    }
    return null;
  } catch (_) {
    return null;
  }
}

export function urlMatchesPattern(url, pattern) {
  if (!url || !pattern) return false;
  const parsed = parseUrlForMatching(url);
  return parsed ? parsedUrlMatchesPattern(parsed, pattern) : false;
}
