import { focusOrOpenDashboardTab } from '../../shared/dashboard-nav.js';
import { defaultRuleForUrl } from '../../shared/patterns.js';
import { findAllMatchingRules } from '../../shared/rule-model.js';
import { originFromUrl } from '../../shared/url-utils.js';

export function createUiStateService({ rulesStore, tabStatsStore }) {
  async function getPopupState(msg) {
    const settings = await rulesStore.getSettings();
    let targetTabId =
      typeof msg.tabId === 'number' && !Number.isNaN(msg.tabId) ? msg.tabId : null;
    let url = '';

    if (targetTabId === null) {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs && tabs[0] && typeof tabs[0].id === 'number') {
        targetTabId = tabs[0].id;
        url = tabs[0].url || '';
      }
    } else {
      url = await tabStatsStore.getTabUrl(targetTabId);
    }

    const tabState = await tabStatsStore.getTabState(targetTabId);
    if (!url && tabState && tabState.url) url = tabState.url;

    const suggestedPattern = defaultRuleForUrl(url);
    const matchingRules = findAllMatchingRules(url, settings.rules);
    const enabledMatching = matchingRules.filter((r) => r.enabled);

    return {
      ok: true,
      tabId: targetTabId,
      url,
      origin: originFromUrl(url),
      suggestedPattern,
      globalEnabled: settings.globalEnabled,
      totalRuleCount: settings.rules.length,
      matchingRules,
      enabledMatchCount: enabledMatching.length,
      hasCollision: enabledMatching.length > 1,
      active: settings.globalEnabled && enabledMatching.length > 0,
      count: tabState ? tabState.count || 0 : 0,
      events: tabState && Array.isArray(tabState.events) ? tabState.events : [],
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
