(() => {
  'use strict';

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
    if (labels.some((l) => !l || !HOST_LABEL_RE.test(l))) return false;
    return true;
  }

  function isValidMatchHost(host) {
    if (host === '*') return true;
    if (host.startsWith('*.')) {
      const base = host.slice(2);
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

  function normalizeRulePattern(rawInput) {
    if (typeof rawInput !== 'string') {
      return { ok: false, error: 'Rule must be a string.' };
    }
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, error: 'Rule cannot be empty.' };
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
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[a-z0-9.-]+:\d+(?:\/.*)?$/i.test(trimmed)) {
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

    return { ok: true, pattern: `${scheme}://${host}${path}` };
  }

  function defaultRuleForUrl(url) {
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

  function escapeRegexExceptStar(str) {
    return str.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  }

  function urlMatchesPattern(url, pattern) {
    if (!url || !pattern) return false;
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return false;
    }

    const urlScheme = parsed.protocol.slice(0, -1).toLowerCase();
    if (pattern === '<all_urls>') {
      return urlScheme === 'http' || urlScheme === 'https' || urlScheme === 'file' || urlScheme === 'ftp';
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
    const pathRe = new RegExp('^' + escapeRegexExceptStar(patPath) + '$');
    return pathRe.test(fullPath);
  }

  function normalizeRuleRecord(rule) {
    const now = Date.now();
    const createdAt = Number(rule && rule.createdAt) || now;
    const updatedAt = Number(rule && rule.updatedAt) || createdAt;
    return {
      id: String((rule && rule.id) || 'rule_' + now),
      pattern: String((rule && rule.pattern) || ''),
      enabled: rule && rule.enabled !== undefined ? Boolean(rule.enabled) : true,
      note: rule && typeof rule.note === 'string' ? rule.note : '',
      createdAt,
      updatedAt,
      neutralizedCount: Math.max(0, Number(rule && rule.neutralizedCount) || 0),
      matchCount: Math.max(0, Number(rule && rule.matchCount) || 0),
      lastMatchedAt: rule && rule.lastMatchedAt ? Number(rule.lastMatchedAt) : null,
      lastNeutralizedAt: rule && rule.lastNeutralizedAt ? Number(rule.lastNeutralizedAt) : null,
    };
  }

  function findMatchingRules(url, rules) {
    if (!url || !Array.isArray(rules)) return [];
    return rules.filter((r) => r && r.enabled && urlMatchesPattern(url, r.pattern));
  }

  function findAllMatchingRules(url, rules) {
    if (!url || !Array.isArray(rules)) return [];
    return rules
      .filter((r) => r && urlMatchesPattern(url, r.pattern))
      .map(normalizeRuleRecord)
      .sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        if (b.neutralizedCount !== a.neutralizedCount) {
          return b.neutralizedCount - a.neutralizedCount;
        }
        return a.pattern.localeCompare(b.pattern);
      });
  }

  function getRuleUsageStatus(rule) {
    const n = Number(rule && rule.neutralizedCount) || 0;
    const m = Number(rule && rule.matchCount) || 0;
    if (n > 0) return 'used';
    if (m > 0) return 'matched';
    return 'unused';
  }

  function formatRelativeTime(ts) {
    if (!ts) return 'Never';
    const diffMs = Math.max(0, Date.now() - Number(ts));
    const sec = Math.floor(diffMs / 1000);
    if (sec < 60) return 'Just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const days = Math.floor(hr / 24);
    if (days < 30) return `${days}d ago`;
    try {
      return new Date(Number(ts)).toLocaleDateString();
    } catch (_) {
      return `${days}d ago`;
    }
  }

  self.MustPasteRules = {
    normalizeRulePattern,
    defaultRuleForUrl,
    urlMatchesPattern,
    normalizeRuleRecord,
    findMatchingRules,
    findAllMatchingRules,
    getRuleUsageStatus,
    formatRelativeTime,
  };
})();
