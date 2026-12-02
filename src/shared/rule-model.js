import { urlMatchesPattern } from './patterns.js';

let fallbackSeq = 0;

export function generateUniqueRuleId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'rule_' + crypto.randomUUID();
  }
  fallbackSeq += 1;
  return `rule_${Date.now()}_${fallbackSeq}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Normalizes a rule record while preserving any unrecognized custom/future fields
 * so forward/backward updates never silently drop user data.
 */
export function normalizeRuleRecord(rawRule) {
  const base = rawRule && typeof rawRule === 'object' ? rawRule : {};
  const now = Date.now();
  const createdAt = Number(base.createdAt) || now;
  const updatedAt = Number(base.updatedAt) || createdAt;
  const id =
    typeof base.id === 'string' && base.id.trim()
      ? base.id.trim()
      : generateUniqueRuleId();

  return {
    ...base,
    id,
    pattern: String(base.pattern || ''),
    enabled: base.enabled !== undefined ? Boolean(base.enabled) : true,
    note: typeof base.note === 'string' ? base.note : '',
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
