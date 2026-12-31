import { focusOrOpenDashboardTab } from '../../shared/dashboard-nav.js';
import { defaultRuleForUrl } from '../../shared/patterns.js';
import { findAllMatchingRules } from '../../shared/rule-model.js';
import {
  originFromUrl,
  sanitizeUrlForStorage,
  stripUrlCredentialsAndFragment,
} from '../../shared/url-utils.js';

export function createUiStateService({ rulesStore, tabStatsStore }) {
  async function getPopupState(msg) {
    const settings = await rulesStore.getSettings();
    let targetTabId = Number.isInteger(msg.tabId) && msg.tabId >= 0 ? msg.tabId : null;
    let rawUrl = '';

    if (targetTabId === null) {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs && tabs[0] && Number.isInteger(tabs[0].id)) {
        targetTabId = tabs[0].id;
        rawUrl = tabs[0].url || '';
      }
    } else {
      rawUrl = await tabStatsStore.getTabUrl(targetTabId);
    }

    const tabState = await tabStatsStore.getTabState(targetTabId);
    if (!rawUrl && tabState && tabState.url) rawUrl = tabState.url;

    const matchableUrl = stripUrlCredentialsAndFragment(rawUrl);
    const liveOrigin = originFromUrl(matchableUrl);
    // Never surface stale telemetry counts/events from a previous cross-origin navigation
    const sameOriginState =
      tabState && (!liveOrigin || !tabState.origin || tabState.origin === liveOrigin)
        ? tabState
        : null;

    const suggestedPattern = defaultRuleForUrl(matchableUrl);
    const matchingRules = findAllMatchingRules(matchableUrl, settings.rules);
    const enabledMatching = matchingRules.filter((r) => r.enabled);

    return {
      ok: true,
      tabId: targetTabId,
      // Redact query/fragment/credential secrets before rendering into Popup DOM tooltips
      url: sanitizeUrlForStorage(matchableUrl),
      origin: liveOrigin,
      suggestedPattern,
      globalEnabled: settings.globalEnabled,
      totalRuleCount: settings.rules.length,
      matchingRules,
      enabledMatchCount: enabledMatching.length,
      hasCollision: enabledMatching.length > 1,
      active: settings.globalEnabled && enabledMatching.length > 0,
      count: sameOriginState ? sameOriginState.count || 0 : 0,
      events:
        sameOriginState && Array.isArray(sameOriginState.events) ? sameOriginState.events : [],
    };
  }

  async function getDashboardState() {
    const settings = await rulesStore.getSettings();
    return {
      ok: true,
      globalEnabled: settings.globalEnabled,
      rules: settings.rules,
    };
  }

  async function openDashboard() {
    await focusOrOpenDashboardTab();
    return { ok: true };
  }

  return {
    getPopupState,
    getDashboardState,
    openDashboard,
  };
}
