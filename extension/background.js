'use strict';

const DEFAULT_SETTINGS = {
  globalEnabled: true,
  disabledOrigins: [],
};

const MAX_EVENTS_PER_TAB = 30;

async function getSettings() {
  const data = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return {
    globalEnabled: Boolean(data.globalEnabled),
    disabledOrigins: Array.isArray(data.disabledOrigins) ? data.disabledOrigins : [],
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

async function updateBadge(tabId) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    const [settings, tabStates] = await Promise.all([getSettings(), getAllTabStates()]);
    const state = tabStates[String(tabId)] || { origin: '', count: 0, events: [] };
    const siteDisabled = Boolean(state.origin && settings.disabledOrigins.includes(state.origin));
    const enabled = settings.globalEnabled && !siteDisabled;

    if (!enabled) {
      await chrome.action.setBadgeText({ tabId, text: 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#6b7280' });
    } else if (state.count > 0) {
      const label = state.count > 99 ? '99+' : String(state.count);
      await chrome.action.setBadgeText({ tabId, text: label });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#16a34a' });
    } else {
      await chrome.action.setBadgeText({ tabId, text: '' });
    }
  } catch (_) {
    // Tab may have closed
  }
}

async function refreshAllBadges() {
  const tabStates = await getAllTabStates();
  await Promise.all(
    Object.keys(tabStates).map((key) => updateBadge(Number(key)))
  );
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(DEFAULT_SETTINGS);
  await chrome.storage.local.set({
    globalEnabled: existing.globalEnabled !== undefined ? Boolean(existing.globalEnabled) : true,
    disabledOrigins: Array.isArray(existing.disabledOrigins) ? existing.disabledOrigins : [],
  });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const tabStates = await getAllTabStates();
  if (tabStates[String(tabId)]) {
    delete tabStates[String(tabId)];
    await setAllTabStates(tabStates);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  (async () => {
    const senderTabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;

    if (msg.type === 'FRAME_READY') {
      if (msg.isTopFrame && senderTabId !== null) {
        const tabStates = await getAllTabStates();
        const origin = msg.origin || originFromUrl(sender.tab?.url);
        tabStates[String(senderTabId)] = { origin, count: 0, events: [] };
        await setAllTabStates(tabStates);
        await updateBadge(senderTabId);
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'GET_EFFECTIVE_STATE') {
      const [settings, tabStates] = await Promise.all([getSettings(), getAllTabStates()]);
      const tabState = senderTabId !== null ? tabStates[String(senderTabId)] : null;
      const topOrigin = (tabState && tabState.origin) || originFromUrl(sender.tab?.url) || msg.frameOrigin || '';
      const frameOrigin = msg.frameOrigin || '';
      const siteDisabled =
        (Boolean(topOrigin) && settings.disabledOrigins.includes(topOrigin)) ||
        (Boolean(frameOrigin) && settings.disabledOrigins.includes(frameOrigin));
      const enabled = settings.globalEnabled && !siteDisabled;
      sendResponse({
        enabled,
        globalEnabled: settings.globalEnabled,
        siteDisabled,
        topOrigin,
      });
      return;
    }

    if (msg.type === 'PASTE_UNBLOCKED') {
      if (senderTabId !== null) {
        const tabStates = await getAllTabStates();
        const key = String(senderTabId);
        const cur = tabStates[key] || {
          origin: originFromUrl(sender.tab?.url) || msg.frameOrigin || '',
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
        await updateBadge(senderTabId);
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'GET_POPUP_STATE') {
      const [settings, tabStates] = await Promise.all([getSettings(), getAllTabStates()]);
      let targetTabId = typeof msg.tabId === 'number' && !Number.isNaN(msg.tabId) ? msg.tabId : null;
      let origin = '';

      if (targetTabId === null) {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tabs && tabs[0] && typeof tabs[0].id === 'number') {
          targetTabId = tabs[0].id;
          origin = originFromUrl(tabs[0].url);
        }
      }

      const tabState = targetTabId !== null ? tabStates[String(targetTabId)] : null;
      if (!origin && tabState && tabState.origin) {
        origin = tabState.origin;
      }

      const siteDisabled = Boolean(origin && settings.disabledOrigins.includes(origin));
      const enabled = settings.globalEnabled && !siteDisabled;

      sendResponse({
        tabId: targetTabId,
        origin,
        globalEnabled: settings.globalEnabled,
        siteDisabled,
        enabled,
        count: tabState ? tabState.count || 0 : 0,
        events: tabState && Array.isArray(tabState.events) ? tabState.events : [],
      });
      return;
    }

    if (msg.type === 'SET_GLOBAL_ENABLED') {
      const enabled = Boolean(msg.enabled);
      await chrome.storage.local.set({ globalEnabled: enabled });
      await refreshAllBadges();
      sendResponse({ ok: true, globalEnabled: enabled });
      return;
    }

    if (msg.type === 'TOGGLE_SITE_ENABLED') {
      const origin = String(msg.origin || '');
      const enableSite = Boolean(msg.enabled);
      const settings = await getSettings();
      const set = new Set(settings.disabledOrigins);
      if (origin) {
        if (enableSite) set.delete(origin);
        else set.add(origin);
      }
      const nextList = Array.from(set);
      await chrome.storage.local.set({ disabledOrigins: nextList });
      await refreshAllBadges();
      sendResponse({ ok: true, disabledOrigins: nextList });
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
