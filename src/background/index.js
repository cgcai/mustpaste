import { STORAGE_KEYS } from '../shared/constants.js';
import { formatRelativeTime } from '../shared/format.js';
import { defaultRuleForUrl, normalizeRulePattern, urlMatchesPattern } from '../shared/patterns.js';
import {
  findAllMatchingRules,
  findMatchingRules,
  getRuleUsageStatus,
  normalizeRuleRecord,
} from '../shared/rule-model.js';
import { createRouterMessageHandler } from './wiring.js';

// Expose pure domain helpers on service worker global for direct unit/E2E verification
self.MustPasteRules = {
  normalizeRulePattern,
  defaultRuleForUrl,
  urlMatchesPattern,
  normalizeRuleRecord,
  findMatchingRules,
  findAllMatchingRules,
  getRuleUsageStatus,
  formatRelativeTime,
};

const { rulesStore, tabStatsStore, scriptRegistrar, badgeController, handleMessage } =
  createRouterMessageHandler();

self.MustPasteMigrations = {
  runMigrations: async (reason = 'manual') => {
    const res = await rulesStore.resetInitForMigration(reason);
    await scriptRegistrar.syncRegisteredContentScripts();
    await badgeController.refreshAllBadges();
    return res;
  },
};

chrome.runtime.onInstalled.addListener(async (details) => {
  const reason = (details && details.reason) || 'install';
  await rulesStore.resetInitForMigration(reason);
  await scriptRegistrar.syncRegisteredContentScripts();
  await badgeController.refreshAllBadges();
});

chrome.runtime.onStartup.addListener(async () => {
  await rulesStore.ensureInitialized('startup');
  await scriptRegistrar.syncRegisteredContentScripts();
  await badgeController.refreshAllBadges();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (
    area === 'local' &&
    (changes[STORAGE_KEYS.GLOBAL_ENABLED] || changes[STORAGE_KEYS.RULES])
  ) {
    rulesStore
      .ensureInitialized()
      .then(() => scriptRegistrar.syncRegisteredContentScripts())
      .then(() => badgeController.refreshAllBadges());
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStatsStore.deleteTabState(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'loading') {
    badgeController.updateBadge(tabId);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  badgeController.updateBadge(tabId);
});

chrome.runtime.onMessage.addListener(handleMessage);
