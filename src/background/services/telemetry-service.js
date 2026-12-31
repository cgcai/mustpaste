import { ALLOWED_TECHNIQUES, LIMITS } from '../../shared/constants.js';
import { findMatchingRules } from '../../shared/rule-model.js';
import { sanitizeTag } from '../../shared/sanitize.js';
import { getEffectiveUrlForMatching, originFromUrl } from '../../shared/url-utils.js';

function resolveAuthoritativeFrameUrl(msg, sender) {
  const senderUrl = (sender && typeof sender.url === 'string' && sender.url) || '';
  if (
    senderUrl &&
    msg &&
    typeof msg.frameUrl === 'string' &&
    msg.frameUrl &&
    originFromUrl(msg.frameUrl) &&
    originFromUrl(msg.frameUrl) === originFromUrl(senderUrl)
  ) {
    return msg.frameUrl;
  }
  return senderUrl;
}

export function createTelemetryService({ rulesStore, tabStatsStore, badgeController }) {
  const tabTelemetryWindows = new Map();

  function clearTabRateLimit(tabId) {
    if (typeof tabId === 'number' && tabId >= 0) {
      tabTelemetryWindows.delete(String(tabId));
    }
  }

  function allowTabTelemetry(tabId) {
    const key = tabId === null ? '__no_tab__' : String(tabId);
    const now = Date.now();
    let stamps = tabTelemetryWindows.get(key);
    if (!stamps) {
      stamps = [];
      tabTelemetryWindows.set(key, stamps);
    }
    while (stamps.length > 0 && now - stamps[0] > 1000) {
      stamps.shift();
    }
    if (stamps.length >= LIMITS.MAX_TELEMETRY_PER_SEC) {
      return false;
    }
    stamps.push(now);
    if (tabTelemetryWindows.size > 200) {
      for (const [k, arr] of tabTelemetryWindows.entries()) {
        if (arr.length === 0 || now - arr[arr.length - 1] > 5000) {
          tabTelemetryWindows.delete(k);
        }
      }
    }
    return true;
  }

  async function handleFrameReady(msg, sender) {
    const tabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
    const isTopFrame = sender.frameId === 0;
    if (isTopFrame && tabId !== null) {
      const url = (sender.tab && sender.tab.url) || sender.url || '';
      const origin = originFromUrl(url);
      await tabStatsStore.resetTabState(tabId, { url, origin });

      if (url) {
        const now = Date.now();
        await rulesStore.mutateRules(
          (rules, settings) => {
            if (!settings.globalEnabled) return { changed: false, rules };
            const matchedIds = new Set(findMatchingRules(url, rules).map((r) => r.id));
            if (matchedIds.size === 0) return { changed: false, rules };
            const next = rules.map((r) =>
              matchedIds.has(r.id)
                ? { ...r, matchCount: r.matchCount + 1, lastMatchedAt: now }
                : r
            );
            return { changed: true, rules: next };
          },
          { syncToCloud: false }
        );
      }

      await badgeController.updateBadge(tabId);
    }
    return { ok: true };
  }

  async function getEffectiveState(msg, sender) {
    const settings = await rulesStore.getSettings();
    const frameUrl = resolveAuthoritativeFrameUrl(msg, sender);
    const senderOrigin = (sender && typeof sender.origin === 'string' && sender.origin) || '';
    const tabUrl = (sender.tab && sender.tab.url) || '';
    const targetUrl = getEffectiveUrlForMatching(frameUrl, tabUrl, senderOrigin);
    const matches = findMatchingRules(targetUrl, settings.rules).length > 0;
    return {
      enabled: settings.globalEnabled && matches,
      globalEnabled: settings.globalEnabled,
    };
  }

  async function handlePasteUnblocked(msg, sender) {
    if (typeof msg.technique !== 'string' || !ALLOWED_TECHNIQUES.has(msg.technique)) {
      return { ok: false, error: 'invalid_technique' };
    }
    const tabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
    if (!allowTabTelemetry(tabId)) {
      return { ok: false, error: 'rate_limited' };
    }
    const safeTag = sanitizeTag(msg.tag);
    const frameUrl = resolveAuthoritativeFrameUrl(msg, sender);
    const senderOrigin = (sender && typeof sender.origin === 'string' && sender.origin) || '';
    const tabUrl = (sender.tab && sender.tab.url) || '';
    const matchUrl = getEffectiveUrlForMatching(frameUrl, tabUrl, senderOrigin);
    if (!matchUrl) {
      return { ok: false, error: 'unmatched_frame' };
    }

    const now = Date.now();
    const outcome = await rulesStore.mutateRules(
      (rules, settings) => {
        if (!settings.globalEnabled) return { changed: false, rules, active: false };
        const matchedIds = new Set(findMatchingRules(matchUrl, rules).map((r) => r.id));
        if (matchedIds.size === 0) return { changed: false, rules, active: false };
        const next = rules.map((r) =>
          matchedIds.has(r.id)
            ? {
                ...r,
                neutralizedCount: r.neutralizedCount + 1,
                matchCount: Math.max(1, r.matchCount),
                lastMatchedAt: r.lastMatchedAt || now,
                lastNeutralizedAt: now,
              }
            : r
        );
        return { changed: true, rules: next, active: true };
      },
      { syncToCloud: false }
    );

    if (!outcome || !outcome.active) {
      return { ok: false, error: 'inactive' };
    }

    if (tabId !== null) {
      await tabStatsStore.recordTabEvent(tabId, {
        url: tabUrl || frameUrl || '',
        frameOrigin: senderOrigin || originFromUrl(frameUrl) || '',
        technique: msg.technique,
        tag: safeTag,
      });
      await badgeController.updateBadge(tabId);
    }
    return { ok: true };
  }

  return {
    clearTabRateLimit,
    handleFrameReady,
    getEffectiveState,
    handlePasteUnblocked,
  };
}
