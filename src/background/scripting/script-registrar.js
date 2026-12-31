import { MSG, SCRIPT_IDS } from '../../shared/constants.js';
import { findMatchingRules } from '../../shared/rule-model.js';

const EXPECTED_INJECT_ERROR_RE =
  /cannot access|extensions gallery|no tab with id|frame with id|tab was closed|cannot be scripted/i;

function sameSortedStrings(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function buildDesiredScripts(activePatterns) {
  // Chrome MV3 requires path === '/*' (or '<all_urls>' / 'file:///*') when matchOriginAsFallback is true.
  const canMatchOriginAsFallback = activePatterns.every(
    (p) => p === '<all_urls>' || p === 'file:///*' || /^[^:]+:\/\/[^/]+\/\*$/.test(p)
  );
  return [
    {
      id: SCRIPT_IDS.MAIN,
      js: ['content-main.js'],
      matches: activePatterns,
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: true,
      matchOriginAsFallback: canMatchOriginAsFallback,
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
      matchOriginAsFallback: canMatchOriginAsFallback,
      persistAcrossSessions: true,
    },
  ];
}

function scriptConfigMatches(existingScript, desiredScript) {
  return (
    existingScript.id === desiredScript.id &&
    existingScript.world === desiredScript.world &&
    existingScript.runAt === desiredScript.runAt &&
    Boolean(existingScript.allFrames) === Boolean(desiredScript.allFrames) &&
    Boolean(existingScript.matchOriginAsFallback) === Boolean(desiredScript.matchOriginAsFallback) &&
    sameSortedStrings((existingScript.matches || []).slice().sort(), desiredScript.matches) &&
    sameSortedStrings((existingScript.js || []).slice().sort(), (desiredScript.js || []).slice().sort()) &&
    sameSortedStrings((existingScript.css || []).slice().sort(), (desiredScript.css || []).slice().sort())
  );
}

export function createScriptRegistrar(rulesStore) {
  let syncChain = Promise.resolve();

  async function notifyTabsConfigChanged() {
    try {
      const tabs = await chrome.tabs.query({});
      await Promise.all(
        tabs
          .filter((t) => Number.isInteger(t.id) && t.id >= 0)
          .map((t) =>
            chrome.tabs.sendMessage(t.id, { type: MSG.REFRESH_CONFIG }).catch(() => {})
          )
      );
    } catch (_) {}
  }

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

    if (activePatterns.length === 0) {
      if (existingIds.length > 0) {
        await chrome.scripting.unregisterContentScripts({ ids: existingIds });
      }
      await notifyTabsConfigChanged();
      return;
    }

    const desired = buildDesiredScripts(activePatterns);
    const existingById = new Map(existing.map((s) => [s.id, s]));
    if (
      hasExactPair &&
      desired.every((d) => {
        const cur = existingById.get(d.id);
        return cur ? scriptConfigMatches(cur, d) : false;
      })
    ) {
      await notifyTabsConfigChanged();
      return;
    }

    if (hasExactPair && typeof chrome.scripting.updateContentScripts === 'function') {
      await chrome.scripting.updateContentScripts(desired);
      await notifyTabsConfigChanged();
      return;
    }

    if (existingIds.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: existingIds });
    }
    await chrome.scripting.registerContentScripts(desired);
    await notifyTabsConfigChanged();
  }

  function syncRegisteredContentScripts() {
    const next = syncChain.then(doSync);
    // Keep syncChain recoverable while propagating failures to callers
    syncChain = next.catch(() => {});
    return next;
  }

  async function injectIntoMatchingTab(tabId) {
    if (!Number.isInteger(tabId) || tabId < 0) return;
    const settings = await rulesStore.getSettings();
    if (!settings.globalEnabled) return;

    let liveUrl = '';
    try {
      const tab = await chrome.tabs.get(tabId);
      liveUrl = (tab && tab.url) || '';
    } catch (_) {
      return;
    }
    if (!liveUrl || findMatchingRules(liveUrl, settings.rules).length === 0) return;

    // Deliberately target frameIds: [0] only during dynamic opt-in so unrelated cross-origin
    // iframes on the live page never receive scripts without matching a rule.
    let mainInjected = false;
    try {
      const probe = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        world: 'ISOLATED',
        func: () => {
          const orig = typeof window.origin === 'string' ? window.origin : '';
          const proto = (window.location && window.location.protocol) || '';
          if ((orig === 'null' && proto !== 'file:') || proto === 'data:') {
            return { alreadyInstalled: true, url: '' };
          }
          if (window.__mustPasteBridgeInstalled || window.__mustPasteInjecting) {
            return { alreadyInstalled: true, url: '' };
          }
          window.__mustPasteInjecting = true;
          return { alreadyInstalled: false, url: window.location.href || '' };
        },
      });
      const probeRes = probe && probe[0] && probe[0].result;
      if (!probeRes || probeRes.alreadyInstalled) return;

      // Re-verify the frame's live document URL to close any navigation TOCTOU window
      if (!probeRes.url || findMatchingRules(probeRes.url, settings.rules).length === 0) {
        await chrome.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          world: 'ISOLATED',
          func: () => {
            window.__mustPasteInjecting = false;
          },
        });
        return;
      }

      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ['content-main.js'],
        world: 'MAIN',
      });
      mainInjected = true;
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ['content-bridge.js'],
        world: 'ISOLATED',
      });
      await chrome.scripting.insertCSS({
        target: { tabId, frameIds: [0] },
        files: ['content-style.css'],
      });
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      if (!EXPECTED_INJECT_ERROR_RE.test(msg)) {
        console.warn('[MustPaste] Unexpected dynamic injection error:', err);
      }
      // Only release the injection lock if MAIN did not execute (never double-wrap prototypes)
      if (!mainInjected) {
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
  }

  return {
    syncRegisteredContentScripts,
    injectIntoMatchingTab,
  };
}
