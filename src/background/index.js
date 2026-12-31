import { STORAGE_KEYS } from '../shared/constants.js';
import { didActiveRuleDefinitionsChange } from '../shared/rule-model.js';
import { createRouterMessageHandler } from './wiring.js';

const {
  rulesStore,
  tabStatsStore,
  scriptRegistrar,
  badgeController,
  telemetryService,
  handleMessage,
} = createRouterMessageHandler();

chrome.runtime.onInstalled.addListener(async (details) => {
  const reason = (details && details.reason) || 'install';
  await rulesStore.resetInitForMigration(reason);
  await scriptRegistrar.syncRegisteredContentScripts().catch((err) => {
    console.error('[MustPaste] Sync failed on install:', err);
  });
  await badgeController.refreshAllBadges();
});

chrome.runtime.onStartup.addListener(async () => {
  await rulesStore.ensureInitialized('startup');
  await scriptRegistrar.syncRegisteredContentScripts().catch((err) => {
    console.error('[MustPaste] Sync failed on startup:', err);
  });
  await badgeController.refreshAllBadges();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const globalChanged = Boolean(changes[STORAGE_KEYS.GLOBAL_ENABLED]);
  const rulesChange = changes[STORAGE_KEYS.RULES];
  if (!globalChanged && !rulesChange) return;

  // Keep in-memory cache hot and avoid duplicate sync/refresh for our own internal writes;
  // any direct external write invalidates cache and re-syncs immediately.
  if (rulesStore.matchesCachedState(changes)) {
    return;
  }

  rulesStore.invalidateCache();
  const defsChanged =
    Boolean(rulesChange) &&
    didActiveRuleDefinitionsChange(rulesChange.oldValue, rulesChange.newValue);
  if (globalChanged || defsChanged) {
    rulesStore
      .ensureInitialized()
      .then(() => scriptRegistrar.syncRegisteredContentScripts())
      .then(() => badgeController.refreshAllBadges())
      .catch((err) => {
        console.error('[MustPaste] Sync failed on storage change:', err);
      });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStatsStore.deleteTabState(tabId);
  telemetryService.clearTabRateLimit(tabId);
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
