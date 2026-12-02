import { findMatchingRules } from '../../shared/rule-model.js';

export function createBadgeController(rulesStore, tabStatsStore) {
  async function updateBadge(tabId) {
    if (typeof tabId !== 'number' || tabId < 0) return;
    try {
      const [settings, tabState, url] = await Promise.all([
        rulesStore.getSettings(),
        tabStatsStore.getTabState(tabId),
        tabStatsStore.getTabUrl(tabId),
      ]);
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

  async function refreshAllBadges() {
    try {
      const tabs = await chrome.tabs.query({});
      await Promise.all(
        tabs.filter((t) => typeof t.id === 'number').map((t) => updateBadge(t.id))
      );
    } catch (_) {}
  }

  return { updateBadge, refreshAllBadges };
}
