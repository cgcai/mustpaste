import { LIMITS } from './constants.js';

const ALLOWED_SCHEMES = new Set(['*', 'http', 'https', 'file']);
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;

function isValidHostname(host) {
  if (!host || /\s/.test(host)) return false;
  if (host.includes('*')) return false;
  if (IPV4_RE.test(host)) {
    return host.split('.').every((oct) => {
      const n = Number(oct);
      return n >= 0 && n <= 255;
    });
  }
  const labels = host.split('.');
  return !labels.some((label) => !label || !HOST_LABEL_RE.test(label));
}

function isValidMatchHost(host) {
  if (host === '*') return true;
  if (host.startsWith('*.')) {
    return isValidHostname(host.slice(2));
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
 * Linear-time O(N + M) wildcard glob matcher ('*' matches 0+ chars).
 * Zero RegExp compilation -> 100% immune to catastrophic backtracking (ReDoS).
 */
export function globMatch(pattern, text) {
  let pi = 0;
  let ti = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (ti < text.length) {
    if (pi < pattern.length && pattern[pi] === text[ti]) {
      pi += 1;
      ti += 1;
    } else if (pi < pattern.length && pattern[pi] === '*') {
      starIdx = pi;
      matchIdx = ti;
      pi += 1;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx += 1;
      ti = matchIdx;
    } else {
      return false;
    }
  }

  while (pi < pattern.length && pattern[pi] === '*') {
    pi += 1;
  }
  return pi === pattern.length;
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
      return `${parsed.protocol}//${parsed.hostname.toLowerCase()}/*`;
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
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    return false;
  }

  const urlScheme = parsed.protocol.slice(0, -1).toLowerCase();
  if (pattern === '<all_urls>') {
    return (
      urlScheme === 'http' ||
      urlScheme === 'https' ||
      urlScheme === 'file' ||
      urlScheme === 'ftp'
    );
  }

  const m = pattern.match(/^(\*|http|https|file):\/\/([^/]*)(\/.*)$/i);
  if (!m) return false;

  const patScheme = m[1].toLowerCase();
  const patHost = m[2].toLowerCase();
  const patPath = m[3];

  if (patScheme === '*') {
    if (urlScheme !== 'http' && urlScheme !== 'https') return false;
  } else if (patScheme !== urlScheme) {
    return false;
  }

  if (patScheme !== 'file') {
    const urlHost = parsed.hostname.toLowerCase();
    if (patHost === '*') {
      // Matches any host
    } else if (patHost.startsWith('*.')) {
      const base = patHost.slice(2);
      if (urlHost !== base && !urlHost.endsWith('.' + base)) return false;
    } else if (urlHost !== patHost) {
      return false;
    }
  }

  const fullPath = parsed.pathname + parsed.search;
  return globMatch(patPath, fullPath);
}
