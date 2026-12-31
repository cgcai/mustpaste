import { STORAGE_KEYS } from '../shared/constants.js';
import { didActiveRuleDefinitionsChange } from '../shared/rule-model.js';
import { createRouterMessageHandler } from './wiring.js';

// SEC-02 Fix: Lock all extension storage areas to TRUSTED_CONTEXTS only so untrusted
// or compromised web renderer processes running content scripts cannot read banking/gov
// rule lists or tamper with stored rules.
function restrictStorageToTrustedContexts() {
  for (const areaName of ['local', 'sync', 'session']) {
    const area = chrome.storage && chrome.storage[areaName];
    if (area && typeof area.setAccessLevel === 'function') {
      area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
    }
  }
}

restrictStorageToTrustedContexts();

const {
  rulesStore,
  tabStatsStore,
  scriptRegistrar,
  badgeController,
  telemetryService,
  handleMessage,
} = createRouterMessageHandler();

chrome.runtime.onInstalled.addListener(async (details) => {
  restrictStorageToTrustedContexts();
  const reason = (details && details.reason) || 'install';
  await rulesStore.resetInitForMigration(reason);
  await scriptRegistrar.syncRegisteredContentScripts().catch((err) => {
    console.error('[MustPaste] Sync failed on install:', err);
  });
  await badgeController.refreshAllBadges();
});

chrome.runtime.onStartup.addListener(async () => {
  restrictStorageToTrustedContexts();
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
  if (changeInfo.url) {
    // SEC-03 Fix: Wipe stale cross-origin tab state & sensitive URLs when a tab navigates
    // to another origin (even when the destination is unmatched and runs zero content scripts).
    tabStatsStore
      .clearIfOriginChanged(tabId, changeInfo.url)
      .then((cleared) => {
        if (cleared) telemetryService.clearTabRateLimit(tabId);
      })
      .finally(() => {
        badgeController.updateBadge(tabId);
      });
    return;
  }
  if (changeInfo.status === 'loading') {
    badgeController.updateBadge(tabId);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  badgeController.updateBadge(tabId);
});

chrome.runtime.onMessage.addListener(handleMessage);
