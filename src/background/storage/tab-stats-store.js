import { ALLOWED_TECHNIQUES, MAX_EVENTS_PER_TAB, STORAGE_KEYS } from '../../shared/constants.js';
import { originFromUrl } from '../../shared/url-utils.js';

const SAFE_TAG_RE = /^[A-Z][A-Z0-9-]{0,24}$/;

function sanitizeTag(raw) {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return SAFE_TAG_RE.test(s) ? s : 'INPUT';
}

export function createTabStatsStore() {
  async function getAllTabStates() {
    const data = await chrome.storage.session.get({ [STORAGE_KEYS.TAB_STATES]: {} });
    const map = data[STORAGE_KEYS.TAB_STATES];
    return map && typeof map === 'object' ? map : {};
  }

  async function setAllTabStates(tabStates) {
    await chrome.storage.session.set({ [STORAGE_KEYS.TAB_STATES]: tabStates });
  }

  async function getTabState(tabId) {
    if (typeof tabId !== 'number' || tabId < 0) return null;
    const all = await getAllTabStates();
    return all[String(tabId)] || null;
  }

  async function resetTabState(tabId, { url, origin } = {}) {
    if (typeof tabId !== 'number' || tabId < 0) return;
    const all = await getAllTabStates();
    const prev = all[String(tabId)] || {};
    const nextUrl = url !== undefined ? url : prev.url || '';
    all[String(tabId)] = {
      url: nextUrl,
      origin: origin !== undefined ? origin : originFromUrl(nextUrl) || prev.origin || '',
      count: 0,
      events: [],
    };
    await setAllTabStates(all);
  }

  async function recordTabEvent(tabId, { url, frameOrigin, technique, tag }) {
    if (typeof tabId !== 'number' || tabId < 0) return;
    const all = await getAllTabStates();
    const key = String(tabId);
    const cur = all[key] || {
      url: url || '',
      origin: originFromUrl(url) || frameOrigin || '',
      count: 0,
      events: [],
    };
    cur.count = (cur.count || 0) + 1;
    const safeTechnique =
      typeof technique === 'string' && ALLOWED_TECHNIQUES.has(technique) ? technique : 'paste';
    cur.events = [
      {
        technique: safeTechnique,
        tag: sanitizeTag(tag),
        ts: Date.now(),
      },
      ...(Array.isArray(cur.events) ? cur.events : []),
    ].slice(0, MAX_EVENTS_PER_TAB);
    all[key] = cur;
    await setAllTabStates(all);
  }

  async function deleteTabState(tabId) {
    const all = await getAllTabStates();
    if (all[String(tabId)]) {
      delete all[String(tabId)];
      await setAllTabStates(all);
    }
  }

  async function getTabUrl(tabId) {
    if (typeof tabId === 'number' && tabId >= 0) {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab && tab.url) return tab.url;
      } catch (_) {}
      const st = await getTabState(tabId);
      if (st && st.url) return st.url;
    }
    return '';
  }

  return {
    getTabState,
    resetTabState,
    recordTabEvent,
    deleteTabState,
    getTabUrl,
  };
}
