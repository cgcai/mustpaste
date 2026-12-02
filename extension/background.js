'use strict';

importScripts('rules.js');

const {
  normalizeRulePattern,
  defaultRuleForUrl,
  normalizeRuleRecord,
  findMatchingRules,
  findAllMatchingRules,
} = self.MustPasteRules;

const DEFAULT_SETTINGS = {
  globalEnabled: true,
  rules: [],
};

const SCRIPT_ID_MAIN = 'mustpaste-main';
const SCRIPT_ID_BRIDGE = 'mustpaste-bridge';
const MAX_EVENTS_PER_TAB = 30;

async function getSettings() {
  const data = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const rawRules = Array.isArray(data.rules) ? data.rules : [];
  return {
    globalEnabled: data.globalEnabled !== undefined ? Boolean(data.globalEnabled) : true,
    rules: rawRules.map(normalizeRuleRecord),
  };
}

async function getAllTabStates() {
  const data = await chrome.storage.session.get({ tabStates: {} });
  return data.tabStates && typeof data.tabStates === 'object' ? data.tabStates : {};
}

async function setAllTabStates(tabStates) {
  await chrome.storage.session.set({ tabStates });
}

function originFromUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:') {
      return parsed.origin;
    }
    return '';
  } catch (_) {
    return '';
  }
}

// Serialize all writes to chrome.storage.local `rules` so concurrent stats/edits never race
let rulesMutationChain = Promise.resolve();

function mutateRules(mutatorFn) {
  const next = rulesMutationChain.then(async () => {
    const settings = await getSettings();
    const result = await mutatorFn(settings.rules, settings);
    if (result && result.changed) {
      await chrome.storage.local.set({ rules: result.rules.map(normalizeRuleRecord) });
    }
    return result;
  });
  rulesMutationChain = next.catch(() => {});
  return next;
}

// Serialize dynamic content script registration and skip no-op re-registrations
let syncChain = Promise.resolve();

function syncRegisteredContentScripts() {
  syncChain = syncChain
    .then(_doSyncRegisteredContentScripts)
    .catch((err) => {
      console.error('[MustPaste] Failed syncing dynamic content scripts:', err);
    });
  return syncChain;
}

function sameSortedStringArray(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function _doSyncRegisteredContentScripts() {
  const settings = await getSettings();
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

  // Skip churn if registration already matches desired state exactly
  if (activePatterns.length === 0 && existingIds.length === 0) {
    return;
  }
  if (
    activePatterns.length > 0 &&
    existing.length === 2 &&
    existing.every((s) => s.id === SCRIPT_ID_MAIN || s.id === SCRIPT_ID_BRIDGE) &&
    existing.every((s) => sameSortedStringArray((s.matches || []).slice().sort(), activePatterns))
  ) {
    return;
  }

  if (existingIds.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: existingIds });
  }

  if (activePatterns.length > 0) {
    await chrome.scripting.registerContentScripts([
      {
        id: SCRIPT_ID_MAIN,
        js: ['content-main.js'],
        matches: activePatterns,
        runAt: 'document_start',
        world: 'MAIN',
        allFrames: true,
        matchOriginAsFallback: true,
        persistAcrossSessions: true,
      },
      {
        id: SCRIPT_ID_BRIDGE,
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

async function injectIntoMatchingTab(tabId, url) {
  if (typeof tabId !== 'number' || tabId < 0 || !url) return;
  const settings = await getSettings();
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

async function getTabUrl(tabId, tabStates) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab && tab.url) return tab.url;
  } catch (_) {}
  const st = tabStates && tabStates[String(tabId)];
  return (st && st.url) || '';
}

async function updateBadge(tabId) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    const [settings, tabStates] = await Promise.all([getSettings(), getAllTabStates()]);
    const url = await getTabUrl(tabId, tabStates);
    const state = tabStates[String(tabId)] || { count: 0, events: [] };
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
    } else if (state.count > 0) {
      const label = state.count > 99 ? '99+' : String(state.count);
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
      tabs
        .filter((t) => typeof t.id === 'number')
        .map((t) => updateBadge(t.id))
    );
  } catch (_) {}
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(['globalEnabled', 'rules']);
  const toSet = {};
  if (existing.globalEnabled === undefined) toSet.globalEnabled = true;
  if (!Array.isArray(existing.rules)) toSet.rules = [];
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.local.set(toSet);
  }
  await syncRegisteredContentScripts();
  await refreshAllBadges();
});

chrome.runtime.onStartup.addListener(async () => {
  await syncRegisteredContentScripts();
  await refreshAllBadges();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.globalEnabled || changes.rules)) {
    syncRegisteredContentScripts().then(() => refreshAllBadges());
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const tabStates = await getAllTabStates();
  if (tabStates[String(tabId)]) {
    delete tabStates[String(tabId)];
    await setAllTabStates(tabStates);
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'loading') {
    updateBadge(tabId);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  updateBadge(tabId);
});

function makeRuleId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'rule_' + crypto.randomUUID();
  }
  return 'rule_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function getEffectiveUrlForMatching(frameUrl, tabUrl) {
  const opaqueChild =
    !frameUrl ||
    frameUrl.startsWith('about:') ||
    frameUrl.startsWith('data:') ||
    frameUrl.startsWith('blob:');
  return opaqueChild ? tabUrl || '' : frameUrl;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  (async () => {
    const senderTabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;

    if (msg.type === 'FRAME_READY') {
      if (msg.isTopFrame && senderTabId !== null) {
        const tabStates = await getAllTabStates();
        const url = (sender.tab && sender.tab.url) || msg.frameUrl || '';
        const origin = msg.frameOrigin || originFromUrl(url);
        tabStates[String(senderTabId)] = { url, origin, count: 0, events: [] };
        await setAllTabStates(tabStates);

        // Credit matchCount & lastMatchedAt on enabled rules matching this top-level URL
        if (url) {
          const now = Date.now();
          await mutateRules((rules, settings) => {
            if (!settings.globalEnabled) return { changed: false, rules };
            const matchedIds = new Set(findMatchingRules(url, rules).map((r) => r.id));
            if (matchedIds.size === 0) return { changed: false, rules };
            const next = rules.map((r) =>
              matchedIds.has(r.id)
                ? { ...r, matchCount: r.matchCount + 1, lastMatchedAt: now }
                : r
            );
            return { changed: true, rules: next };
          });
        }

        await updateBadge(senderTabId);
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'GET_EFFECTIVE_STATE') {
      const settings = await getSettings();
      const frameUrl = msg.frameUrl || sender.url || '';
      const tabUrl = (sender.tab && sender.tab.url) || '';
      const targetUrl = getEffectiveUrlForMatching(frameUrl, tabUrl);
      const matches = findMatchingRules(targetUrl, settings.rules).length > 0;
      const enabled = settings.globalEnabled && matches;
      sendResponse({
        enabled,
        globalEnabled: settings.globalEnabled,
      });
      return;
    }

    if (msg.type === 'PASTE_UNBLOCKED') {
      const frameUrl = msg.frameUrl || sender.url || '';
      const tabUrl = (sender.tab && sender.tab.url) || '';
      const matchUrl = getEffectiveUrlForMatching(frameUrl, tabUrl);

      if (senderTabId !== null) {
        const tabStates = await getAllTabStates();
        const key = String(senderTabId);
        const url = tabUrl || frameUrl || '';
        const cur = tabStates[key] || {
          url,
          origin: originFromUrl(url) || msg.frameOrigin || '',
          count: 0,
          events: [],
        };
        cur.count = (cur.count || 0) + 1;
        cur.events = [
          {
            technique: String(msg.technique || 'paste'),
            tag: String(msg.tag || 'INPUT'),
            ts: Date.now(),
          },
          ...(Array.isArray(cur.events) ? cur.events : []),
        ].slice(0, MAX_EVENTS_PER_TAB);
        tabStates[key] = cur;
        await setAllTabStates(tabStates);
      }

      // Credit neutralizedCount & lastNeutralizedAt on matching enabled rule(s)
      if (matchUrl) {
        const now = Date.now();
        await mutateRules((rules, settings) => {
          if (!settings.globalEnabled) return { changed: false, rules };
          const matchedIds = new Set(findMatchingRules(matchUrl, rules).map((r) => r.id));
          if (matchedIds.size === 0) return { changed: false, rules };
          const next = rules.map((r) =>
            matchedIds.has(r.id)
              ? {
                  ...r,
                  neutralizedCount: r.neutralizedCount + 1,
                  matchCount: Math.max(1, r.matchCount),
                  lastMatchedAt: r.lastMatchedAt || now,
                  lastNeutralizedAt: now,
                }
              : r
          );
          return { changed: true, rules: next };
        });
      }

      if (senderTabId !== null) {
        await updateBadge(senderTabId);
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'GET_POPUP_STATE') {
      const [settings, tabStates] = await Promise.all([getSettings(), getAllTabStates()]);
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
        url = await getTabUrl(targetTabId, tabStates);
      }

      const tabState = targetTabId !== null ? tabStates[String(targetTabId)] : null;
      if (!url && tabState && tabState.url) url = tabState.url;

      const suggestedPattern = defaultRuleForUrl(url);
      const matchingRules = findAllMatchingRules(url, settings.rules);
      const enabledMatching = matchingRules.filter((r) => r.enabled);
      const active = settings.globalEnabled && enabledMatching.length > 0;

      sendResponse({
        tabId: targetTabId,
        url,
        origin: originFromUrl(url),
        suggestedPattern,
        globalEnabled: settings.globalEnabled,
        totalRuleCount: settings.rules.length,
        matchingRules,
        enabledMatchCount: enabledMatching.length,
        hasCollision: enabledMatching.length > 1,
        active,
        count: tabState ? tabState.count || 0 : 0,
        events: tabState && Array.isArray(tabState.events) ? tabState.events : [],
      });
      return;
    }

    if (msg.type === 'GET_DASHBOARD_STATE') {
      const settings = await getSettings();
      sendResponse({
        globalEnabled: settings.globalEnabled,
        rules: settings.rules,
      });
      return;
    }

    if (msg.type === 'OPEN_DASHBOARD') {
      const dashboardUrl = chrome.runtime.getURL('dashboard.html');
      const existingTabs = await chrome.tabs.query({ url: dashboardUrl });
      if (existingTabs && existingTabs[0] && typeof existingTabs[0].id === 'number') {
        await chrome.tabs.update(existingTabs[0].id, { active: true });
        if (typeof existingTabs[0].windowId === 'number') {
          await chrome.windows.update(existingTabs[0].windowId, { focused: true });
        }
      } else {
        await chrome.tabs.create({ url: dashboardUrl });
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'SET_GLOBAL_ENABLED') {
      const enabled = Boolean(msg.enabled);
      await chrome.storage.local.set({ globalEnabled: enabled });
      await syncRegisteredContentScripts();
      await refreshAllBadges();
      sendResponse({ ok: true, globalEnabled: enabled });
      return;
    }

    if (msg.type === 'ADD_RULE') {
      const normalized = normalizeRulePattern(msg.pattern);
      if (!normalized.ok) {
        sendResponse({ ok: false, error: normalized.error });
        return;
      }
      const note = typeof msg.note === 'string' ? msg.note.trim() : '';

      const outcome = await mutateRules((rules) => {
        const existingRule = rules.find((r) => r.pattern === normalized.pattern);
        if (existingRule) {
          if (existingRule.enabled) {
            return {
              changed: false,
              rules,
              ok: false,
              error: `Rule "${normalized.pattern}" already exists.`,
            };
          }
          const reactivated = {
            ...existingRule,
            enabled: true,
            note: note || existingRule.note,
            updatedAt: Date.now(),
          };
          return {
            changed: true,
            rules: rules.map((r) => (r.id === existingRule.id ? reactivated : r)),
            ok: true,
            rule: reactivated,
          };
        }
        const now = Date.now();
        const rule = normalizeRuleRecord({
          id: makeRuleId(),
          pattern: normalized.pattern,
          enabled: true,
          note,
          createdAt: now,
          updatedAt: now,
        });
        return { changed: true, rules: [...rules, rule], ok: true, rule };
      });

      if (!outcome.ok) {
        sendResponse({ ok: false, error: outcome.error });
        return;
      }

      await syncRegisteredContentScripts();

      if (typeof msg.tabId === 'number' && msg.tabId >= 0) {
        const tabUrl = await getTabUrl(msg.tabId, null);
        if (tabUrl && findMatchingRules(tabUrl, outcome.rules).length > 0) {
          await injectIntoMatchingTab(msg.tabId, tabUrl);
        }
      }

      await refreshAllBadges();
      sendResponse({ ok: true, rule: outcome.rule });
      return;
    }

    if (msg.type === 'UPDATE_RULE') {
      const normalized = normalizeRulePattern(msg.pattern);
      if (!normalized.ok) {
        sendResponse({ ok: false, error: normalized.error });
        return;
      }

      const outcome = await mutateRules((rules) => {
        const target = rules.find((r) => r.id === msg.id);
        if (!target) {
          return { changed: false, rules, ok: false, error: 'Rule not found.' };
        }
        const duplicate = rules.find(
          (r) => r.id !== msg.id && r.pattern === normalized.pattern
        );
        if (duplicate) {
          return {
            changed: false,
            rules,
            ok: false,
            error: `Another rule already uses "${normalized.pattern}".`,
          };
        }
        const updated = {
          ...target,
          pattern: normalized.pattern,
          note: msg.note !== undefined ? String(msg.note).trim() : target.note,
          enabled: msg.enabled !== undefined ? Boolean(msg.enabled) : target.enabled,
          updatedAt: Date.now(),
        };
        return {
          changed: true,
          rules: rules.map((r) => (r.id === msg.id ? updated : r)),
          ok: true,
          rule: updated,
        };
      });

      if (!outcome.ok) {
        sendResponse({ ok: false, error: outcome.error });
        return;
      }

      await syncRegisteredContentScripts();

      if (typeof msg.tabId === 'number' && msg.tabId >= 0 && outcome.rule.enabled) {
        const tabUrl = await getTabUrl(msg.tabId, null);
        if (tabUrl && findMatchingRules(tabUrl, outcome.rules).length > 0) {
          await injectIntoMatchingTab(msg.tabId, tabUrl);
        }
      }

      await refreshAllBadges();
      sendResponse({ ok: true, rule: outcome.rule });
      return;
    }

    if (msg.type === 'TOGGLE_RULE') {
      const nextEnabled = Boolean(msg.enabled);
      const outcome = await mutateRules((rules) => ({
        changed: true,
        rules: rules.map((r) =>
          r.id === msg.id ? { ...r, enabled: nextEnabled, updatedAt: Date.now() } : r
        ),
      }));

      await syncRegisteredContentScripts();

      if (nextEnabled && typeof msg.tabId === 'number' && msg.tabId >= 0) {
        const tabUrl = await getTabUrl(msg.tabId, null);
        if (tabUrl && findMatchingRules(tabUrl, outcome.rules).length > 0) {
          await injectIntoMatchingTab(msg.tabId, tabUrl);
        }
      }

      await refreshAllBadges();
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'REMOVE_RULE') {
      await mutateRules((rules) => ({
        changed: true,
        rules: rules.filter((r) => r.id !== msg.id),
      }));
      await syncRegisteredContentScripts();
      await refreshAllBadges();
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'ENABLE_MATCHING_FOR_TAB') {
      const targetUrl = String(msg.url || '');
      const outcome = await mutateRules((rules) => {
        const allMatching = findAllMatchingRules(targetUrl, rules);
        if (allMatching.length > 0) {
          const ids = new Set(allMatching.map((r) => r.id));
          return {
            changed: true,
            rules: rules.map((r) =>
              ids.has(r.id) ? { ...r, enabled: true, updatedAt: Date.now() } : r
            ),
            ok: true,
          };
        }
        const suggested = defaultRuleForUrl(targetUrl);
        if (!suggested) return { changed: false, rules, ok: false, error: 'Unsupported URL.' };
        const now = Date.now();
        const rule = normalizeRuleRecord({
          id: makeRuleId(),
          pattern: suggested,
          enabled: true,
          createdAt: now,
          updatedAt: now,
        });
        return { changed: true, rules: [...rules, rule], ok: true };
      });

      if (!outcome.ok) {
        sendResponse({ ok: false, error: outcome.error });
        return;
      }

      await syncRegisteredContentScripts();
      if (typeof msg.tabId === 'number' && msg.tabId >= 0 && targetUrl) {
        await injectIntoMatchingTab(msg.tabId, targetUrl);
      }
      await refreshAllBadges();
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'DISABLE_FOR_TAB') {
      const targetUrl = String(msg.url || '');
      await mutateRules((rules) => {
        const matchingIds = new Set(findMatchingRules(targetUrl, rules).map((r) => r.id));
        const next = msg.remove
          ? rules.filter((r) => !matchingIds.has(r.id))
          : rules.map((r) =>
              matchingIds.has(r.id) ? { ...r, enabled: false, updatedAt: Date.now() } : r
            );
        return { changed: true, rules: next };
      });
      await syncRegisteredContentScripts();
      await refreshAllBadges();
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'RESET_ALL_RULE_STATS') {
      await mutateRules((rules) => ({
        changed: true,
        rules: rules.map((r) => ({
          ...r,
          neutralizedCount: 0,
          matchCount: 0,
          lastMatchedAt: null,
          lastNeutralizedAt: null,
        })),
      }));
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'RESET_TAB_STATS') {
      const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : null;
      if (targetTabId !== null) {
        const tabStates = await getAllTabStates();
        const key = String(targetTabId);
        if (tabStates[key]) {
          tabStates[key].count = 0;
          tabStates[key].events = [];
          await setAllTabStates(tabStates);
          await updateBadge(targetTabId);
        }
      }
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: 'unknown_message' });
  })().catch((err) => {
    sendResponse({ ok: false, error: String(err) });
  });

  return true;
});
