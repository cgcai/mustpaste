import { SCRIPT_IDS } from '../../shared/constants.js';
import { findMatchingRules } from '../../shared/rule-model.js';

function sameSortedStrings(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function buildDesiredScripts(activePatterns) {
  return [
    {
      id: SCRIPT_IDS.MAIN,
      js: ['content-main.js'],
      matches: activePatterns,
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: true,
      matchOriginAsFallback: true,
      persistAcrossSessions: true,
    },
    {
      id: SCRIPT_IDS.BRIDGE,
      js: ['content-bridge.js'],
      css: ['content-style.css'],
      matches: activePatterns,
      runAt: 'document_start',
      world: 'ISOLATED',
      allFrames: true,
      matchOriginAsFallback: true,
      persistAcrossSessions: true,
    },
  ];
}

export function createScriptRegistrar(rulesStore) {
  let syncChain = Promise.resolve();

  async function doSync() {
    const settings = await rulesStore.getSettings();
    const activePatterns = settings.globalEnabled
      ? Array.from(
          new Set(
            settings.rules
              .filter((r) => r && r.enabled && typeof r.pattern === 'string')
              .map((r) => r.pattern)
          )
        ).sort()
      : [];

    const existing = await chrome.scripting.getRegisteredContentScripts();
    const existingIds = existing.map((s) => s.id);
    const hasExactPair =
      existing.length === 2 &&
      existing.every((s) => s.id === SCRIPT_IDS.MAIN || s.id === SCRIPT_IDS.BRIDGE);

    // Skip churn if Chrome already has the exact desired script registration
    if (activePatterns.length === 0 && existingIds.length === 0) return;
    if (
      activePatterns.length > 0 &&
      hasExactPair &&
      existing.every((s) => sameSortedStrings((s.matches || []).slice().sort(), activePatterns))
    ) {
      return;
    }

    if (activePatterns.length === 0) {
      if (existingIds.length > 0) {
        await chrome.scripting.unregisterContentScripts({ ids: existingIds });
      }
      return;
    }

    const desired = buildDesiredScripts(activePatterns);

    // M4 Security Fix: Use atomic updateContentScripts when both scripts are already registered
    // so navigations never miss document_start and transient failures never wipe registrations.
    if (hasExactPair && typeof chrome.scripting.updateContentScripts === 'function') {
      await chrome.scripting.updateContentScripts(desired);
      return;
    }

    if (existingIds.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: existingIds });
    }
    await chrome.scripting.registerContentScripts(desired);
  }

  function syncRegisteredContentScripts() {
    syncChain = syncChain.then(doSync).catch((err) => {
      console.error('[MustPaste] Failed syncing dynamic content scripts:', err);
    });
    return syncChain;
  }

  async function injectIntoMatchingTab(tabId) {
    if (typeof tabId !== 'number' || tabId < 0) return;
    const settings = await rulesStore.getSettings();
    if (!settings.globalEnabled) return;

    // M1 Security Fix: Always re-fetch live tab URL immediately before injecting to prevent TOCTOU
    let liveUrl = '';
    try {
      const tab = await chrome.tabs.get(tabId);
      liveUrl = (tab && tab.url) || '';
    } catch (_) {
      return;
    }
    if (!liveUrl || findMatchingRules(liveUrl, settings.rules).length === 0) return;

    try {
      // H4 Security Fix: Atomic, unspoofable ISOLATED-world re-injection guard
      const probe = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        world: 'ISOLATED',
        func: () => {
          if (window.__mustPasteBridgeInstalled || window.__mustPasteInjecting) {
            return true;
          }
          window.__mustPasteInjecting = true;
          return false;
        },
      });
      if (probe && probe[0] && probe[0].result === true) return;

      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ['content-main.js'],
        world: 'MAIN',
      });
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ['content-bridge.js'],
        world: 'ISOLATED',
      });
      await chrome.scripting.insertCSS({
        target: { tabId, frameIds: [0] },
        files: ['content-style.css'],
      });
    } catch (_) {
      // Restricted/closed tab — clear pending flag if possible
      try {
        await chrome.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          world: 'ISOLATED',
          func: () => {
            window.__mustPasteInjecting = false;
          },
        });
      } catch (__) {}
    }
  }

  return {
    syncRegisteredContentScripts,
    injectIntoMatchingTab,
  };
}
