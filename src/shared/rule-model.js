import { LIMITS } from './constants.js';
import { urlMatchesPattern } from './patterns.js';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
let fallbackSeq = 0;

export function stripDangerousKeys(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const clean = {};
  for (const key of Object.keys(obj)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    clean[key] = obj[key];
  }
  return clean;
}

export function generateUniqueRuleId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'rule_' + crypto.randomUUID();
  }
  fallbackSeq += 1;
  return `rule_${Date.now()}_${fallbackSeq}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Normalizes a rule record while preserving safe unrecognized custom/future fields
 * and stripping prototype-pollution keys (__proto__, constructor, prototype).
 */
export function normalizeRuleRecord(rawRule) {
  const base = stripDangerousKeys(rawRule);
  const now = Date.now();
  const createdAt = Number(base.createdAt) || now;
  const updatedAt = Number(base.updatedAt) || createdAt;
  const id =
    typeof base.id === 'string' && base.id.trim()
      ? base.id.trim().slice(0, 128)
      : generateUniqueRuleId();

  return {
    ...base,
    id,
    pattern: String(base.pattern || '').slice(0, LIMITS.MAX_PATTERN_LENGTH),
    enabled: base.enabled !== undefined ? Boolean(base.enabled) : true,
    note: typeof base.note === 'string' ? base.note.slice(0, LIMITS.MAX_NOTE_LENGTH) : '',
    createdAt,
    updatedAt,
    neutralizedCount: Math.max(0, Number(base.neutralizedCount) || 0),
    matchCount: Math.max(0, Number(base.matchCount) || 0),
    lastMatchedAt: base.lastMatchedAt ? Number(base.lastMatchedAt) : null,
    lastNeutralizedAt: base.lastNeutralizedAt ? Number(base.lastNeutralizedAt) : null,
  };
}

export function findMatchingRules(url, rules) {
  if (!url || !Array.isArray(rules)) return [];
  return rules.filter((r) => r && r.enabled && urlMatchesPattern(url, r.pattern));
}

export function findAllMatchingRules(url, rules) {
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
