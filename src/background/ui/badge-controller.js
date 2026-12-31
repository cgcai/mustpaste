import { findMatchingRules } from '../../shared/rule-model.js';

export function createBadgeController(rulesStore, tabStatsStore) {
  let refreshInFlight = null;
  let refreshQueued = false;

  async function applyBadgeForTab(tabId, url, settings, tabState) {
    try {
      const count = tabState ? tabState.count || 0 : 0;
      const matches = findMatchingRules(url, settings.rules);

      if (!settings.globalEnabled) {
        if (matches.length > 0) {
          await chrome.action.setBadgeText({ tabId, text: 'OFF' });
          await chrome.action.setBadgeBackgroundColor({ tabId, color: '#6b7280' });
        } else {
          await chrome.action.setBadgeText({ tabId, text: '' });
        }
      } else if (matches.length === 0) {
        await chrome.action.setBadgeText({ tabId, text: '' });
      } else if (count > 0) {
        const label = count > 99 ? '99+' : String(count);
        await chrome.action.setBadgeText({ tabId, text: label });
        await chrome.action.setBadgeBackgroundColor({ tabId, color: '#16a34a' });
      } else {
        await chrome.action.setBadgeText({ tabId, text: 'ON' });
        await chrome.action.setBadgeBackgroundColor({ tabId, color: '#16a34a' });
      }
    } catch (_) {
      // Tab may have closed
    }
  }

  async function updateBadge(tabId) {
    if (typeof tabId !== 'number' || tabId < 0) return;
    try {
      const [settings, tabState, url] = await Promise.all([
        rulesStore.getSettings(),
        tabStatsStore.getTabState(tabId),
        tabStatsStore.getTabUrl(tabId),
      ]);
      await applyBadgeForTab(tabId, url, settings, tabState);
    } catch (_) {
      // Tab may have closed
    }
  }

  async function doRefreshAllBadges() {
    try {
      const [settings, allTabStates, tabs] = await Promise.all([
        rulesStore.getSettings(),
        tabStatsStore.getAllTabStates(),
        chrome.tabs.query({}),
      ]);
      await Promise.all(
        tabs
          .filter((t) => typeof t.id === 'number')
          .map((t) => {
            const tabState = allTabStates[String(t.id)] || null;
            const url = t.url || (tabState && tabState.url) || '';
            return applyBadgeForTab(t.id, url, settings, tabState);
          })
      );
    } catch (_) {}
  }

  function refreshAllBadges() {
    if (refreshInFlight) {
      refreshQueued = true;
      return refreshInFlight;
    }
    refreshInFlight = (async () => {
      do {
        refreshQueued = false;
        await doRefreshAllBadges();
      } while (refreshQueued);
    })().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  return { updateBadge, refreshAllBadges };
}
