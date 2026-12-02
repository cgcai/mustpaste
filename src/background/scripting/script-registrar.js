import { SCRIPT_IDS } from '../../shared/constants.js';
import { findMatchingRules } from '../../shared/rule-model.js';

function sameSortedStrings(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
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

    // Skip churn if Chrome already has the exact desired script registration
    if (activePatterns.length === 0 && existingIds.length === 0) return;
    if (
      activePatterns.length > 0 &&
      existing.length === 2 &&
      existing.every((s) => s.id === SCRIPT_IDS.MAIN || s.id === SCRIPT_IDS.BRIDGE) &&
      existing.every((s) => sameSortedStrings((s.matches || []).slice().sort(), activePatterns))
    ) {
      return;
    }

    if (existingIds.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: existingIds });
    }

    if (activePatterns.length > 0) {
      await chrome.scripting.registerContentScripts([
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
      ]);
    }
  }

  function syncRegisteredContentScripts() {
    syncChain = syncChain.then(doSync).catch((err) => {
      console.error('[MustPaste] Failed syncing dynamic content scripts:', err);
    });
    return syncChain;
  }

  async function injectIntoMatchingTab(tabId, url) {
    if (typeof tabId !== 'number' || tabId < 0 || !url) return;
    const settings = await rulesStore.getSettings();
    if (!settings.globalEnabled) return;
    if (findMatchingRules(url, settings.rules).length === 0) return;

    try {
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
      // Restricted or closed tab
    }
  }

  return {
    syncRegisteredContentScripts,
    injectIntoMatchingTab,
  };
}
