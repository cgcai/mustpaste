import { parseUrlForMatching, parsedUrlMatchesPattern } from '../../shared/patterns.js';
import { getLastUsedTimestamp, getRuleUsageStatus } from '../../shared/rule-model.js';

export function filterAndSortRules(rules, { search = '', status = 'all', usage = 'all', sortBy = 'neutralized_desc' }) {
  const q = search.trim().toLowerCase();

  const filtered = rules.filter((rule) => {
    if (status === 'enabled' && !rule.enabled) return false;
    if (status === 'disabled' && rule.enabled) return false;

    const ruleUsage = getRuleUsageStatus(rule);
    if (usage !== 'all' && ruleUsage !== usage) return false;

    if (q) {
      const hay = `${rule.pattern} ${rule.note || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    switch (sortBy) {
      case 'neutralized_desc':
        return b.neutralizedCount - a.neutralizedCount || a.pattern.localeCompare(b.pattern);
      case 'neutralized_asc':
        return a.neutralizedCount - b.neutralizedCount || a.pattern.localeCompare(b.pattern);
      case 'last_used_desc':
        return getLastUsedTimestamp(b) - getLastUsedTimestamp(a) || b.neutralizedCount - a.neutralizedCount;
      case 'created_desc':
        return b.createdAt - a.createdAt;
      case 'created_asc':
        return a.createdAt - b.createdAt;
      case 'pattern_asc':
        return a.pattern.localeCompare(b.pattern);
      case 'pattern_desc':
        return b.pattern.localeCompare(a.pattern);
      default:
        return 0;
    }
  });

  return filtered;
}

export function evaluateUrlCollisions(rules, rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return {
      active: false,
      matchedIds: new Set(),
      totalMatchCount: 0,
      enabledMatchCount: 0,
    };
  }

  const testUrl = /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = parseUrlForMatching(testUrl);
  const matched = parsed ? rules.filter((r) => parsedUrlMatchesPattern(parsed, r.pattern)) : [];
  const enabledMatched = matched.filter((r) => r.enabled);

  return {
    active: true,
    matchedIds: new Set(matched.map((r) => r.id)),
    totalMatchCount: matched.length,
    enabledMatchCount: enabledMatched.length,
  };
}
