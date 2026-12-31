import { LIMITS } from './constants.js';
import { parseUrlForMatching, parsedUrlMatchesPattern } from './patterns.js';

function sanitizeCounter(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(n));
}

function sanitizeTimestamp(val, fallback = null) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.trunc(n);
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CANONICAL_RULE_KEYS = new Set([
  'id',
  'pattern',
  'enabled',
  'note',
  'createdAt',
  'updatedAt',
  'neutralizedCount',
  'matchCount',
  'lastMatchedAt',
  'lastNeutralizedAt',
]);

let fallbackSeq = 0;

/**
 * Recursively strips prototype-pollution keys (__proto__, constructor, prototype)
 * from objects and arrays up to a safe nesting depth.
 */
export function stripDangerousKeys(value, depth = 0) {
  if (depth > 8) return undefined;
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const arr = [];
    for (let i = 0; i < value.length; i++) {
      const cleaned = stripDangerousKeys(value[i], depth + 1);
      if (cleaned !== undefined) arr.push(cleaned);
    }
    return arr;
  }
  const clean = {};
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    const cleaned = stripDangerousKeys(value[key], depth + 1);
    if (cleaned !== undefined) {
      clean[key] = cleaned;
    }
  }
  return clean;
}

/**
 * Extracts ONLY canonical schema fields from an untrusted external rule object
 * (e.g. JSON import), dropping all arbitrary unrecognized keys/bloat.
 */
export function pickCanonicalRuleFields(rawRule) {
  if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) return {};
  const picked = {};
  for (const key of CANONICAL_RULE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(rawRule, key)) {
      picked[key] = rawRule[key];
    }
  }
  return picked;
}

export function generateUniqueRuleId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'rule_' + crypto.randomUUID();
  }
  fallbackSeq += 1;
  return `rule_${Date.now()}_${fallbackSeq}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Normalizes a rule record while preserving small safe custom/future fields (<= 1 KB)
 * and recursively stripping prototype-pollution keys (__proto__, constructor, prototype).
 */
export function normalizeRuleRecord(rawRule) {
  const cleaned =
    rawRule && typeof rawRule === 'object' && !Array.isArray(rawRule)
      ? stripDangerousKeys(rawRule)
      : {};
  const base = cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {};

  // Cap unrecognized extra fields to prevent chrome.storage.local quota exhaustion
  const extras = {};
  let hasExtras = false;
  for (const key of Object.keys(base)) {
    if (!CANONICAL_RULE_KEYS.has(key)) {
      extras[key] = base[key];
      hasExtras = true;
    }
  }
  let safeExtras = {};
  if (hasExtras) {
    try {
      if (JSON.stringify(extras).length <= LIMITS.MAX_EXTRA_FIELDS_BYTES) {
        safeExtras = extras;
      }
    } catch (_) {}
  }

  const now = Date.now();
  const createdAt = sanitizeTimestamp(base.createdAt, now);
  const updatedAt = sanitizeTimestamp(base.updatedAt, createdAt);
  const id =
    typeof base.id === 'string' && base.id.trim()
      ? base.id.trim().slice(0, 128)
      : generateUniqueRuleId();

  return {
    ...safeExtras,
    id,
    pattern: String(base.pattern || '').slice(0, LIMITS.MAX_PATTERN_LENGTH),
    enabled: base.enabled !== undefined ? Boolean(base.enabled) : true,
    note: typeof base.note === 'string' ? base.note.slice(0, LIMITS.MAX_NOTE_LENGTH) : '',
    createdAt,
    updatedAt,
    neutralizedCount: sanitizeCounter(base.neutralizedCount),
    matchCount: sanitizeCounter(base.matchCount),
    lastMatchedAt: sanitizeTimestamp(base.lastMatchedAt, null),
    lastNeutralizedAt: sanitizeTimestamp(base.lastNeutralizedAt, null),
  };
}

/**
 * Returns true iff the set of (id, pattern, enabled) rule definitions changed.
 * Returns false when only telemetry counters (neutralizedCount, matchCount, timestamps) changed.
 */
export function didActiveRuleDefinitionsChange(oldRules, newRules) {
  const a = Array.isArray(oldRules) ? oldRules : [];
  const b = Array.isArray(newRules) ? newRules : [];
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    const r1 = a[i];
    const r2 = b[i];
    if (!r1 || !r2) return true;
    if (r1.id !== r2.id || r1.pattern !== r2.pattern || Boolean(r1.enabled) !== Boolean(r2.enabled)) {
      return true;
    }
  }
  return false;
}

export function findMatchingRules(url, rules) {
  if (!url || !Array.isArray(rules) || rules.length === 0) return [];
  const parsed = parseUrlForMatching(url);
  if (!parsed) return [];
  return rules.filter((r) => r && r.enabled && parsedUrlMatchesPattern(parsed, r.pattern));
}

export function findAllMatchingRules(url, rules) {
  if (!url || !Array.isArray(rules) || rules.length === 0) return [];
  const parsed = parseUrlForMatching(url);
  if (!parsed) return [];
  return rules
    .filter((r) => r && parsedUrlMatchesPattern(parsed, r.pattern))
    .map(normalizeRuleRecord)
    .sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      if (b.neutralizedCount !== a.neutralizedCount) {
        return b.neutralizedCount - a.neutralizedCount;
      }
      return a.pattern.localeCompare(b.pattern);
    });
}

export function getRuleUsageStatus(rule) {
  const neutralized = Number(rule && rule.neutralizedCount) || 0;
  const matched = Number(rule && rule.matchCount) || 0;
  if (neutralized > 0) return 'used';
  if (matched > 0) return 'matched';
  return 'unused';
}

export function getLastUsedTimestamp(rule) {
  return Math.max(
    Number(rule && rule.lastNeutralizedAt) || 0,
    Number(rule && rule.lastMatchedAt) || 0
  );
}
