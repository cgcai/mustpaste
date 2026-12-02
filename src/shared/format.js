import { getRuleUsageStatus } from './rule-model.js';

export function formatRelativeTime(ts) {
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

export function getRuleUsageBadge(rule) {
  const status = getRuleUsageStatus(rule);
  if (status === 'used') {
    return {
      status,
      chipClass: 'usage-chip usage-used',
      pillClass: 'usage-pill usage-pill-used',
      chipText: `${rule.neutralizedCount} neutralized`,
      pillText: 'Used',
      title: `Last neutralized: ${formatRelativeTime(rule.lastNeutralizedAt)}`,
    };
  }
  if (status === 'matched') {
    return {
      status,
      chipClass: 'usage-chip usage-matched',
      pillClass: 'usage-pill usage-pill-matched',
      chipText: `Matched (${rule.matchCount}×)`,
      pillText: 'Matched',
      title: `Last matched: ${formatRelativeTime(rule.lastMatchedAt)}`,
    };
  }
  return {
    status,
    chipClass: 'usage-chip usage-unused',
    pillClass: 'usage-pill usage-pill-unused',
    chipText: 'Unused',
    pillText: 'Unused',
    title: 'Never matched a page yet',
  };
}
