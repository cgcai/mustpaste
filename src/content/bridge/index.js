import { BRIDGE_MSG, BRIDGE_SOURCE, MSG, STORAGE_KEYS } from '../../shared/constants.js';

const SENTINEL = '__mustPasteBridgeInstalled';

if (!window[SENTINEL]) {
  window[SENTINEL] = true;

  const isTopFrame = window === window.top;
  const frameUrl = (() => {
    try {
      return window.location.href || '';
    } catch (_) {
      return '';
    }
  })();
  const frameOrigin = (() => {
    try {
      return window.location.origin || '';
    } catch (_) {
      return '';
    }
  })();

  let lastEnabled = true;

  function applyDisabledAttr(enabled) {
    const root = document.documentElement;
    if (!root) return;
    if (enabled) {
      root.removeAttribute('data-mustpaste-disabled');
    } else {
      root.setAttribute('data-mustpaste-disabled', 'true');
    }
  }

  function pushConfigToMain(enabled) {
    lastEnabled = Boolean(enabled);
    applyDisabledAttr(lastEnabled);
    try {
      window.postMessage(
        {
          source: BRIDGE_SOURCE.BRIDGE,
          type: BRIDGE_MSG.SET_CONFIG,
          enabled: lastEnabled,
        },
        '*'
      );
    } catch (_) {}
  }

  document.addEventListener(
    'DOMContentLoaded',
    () => {
      applyDisabledAttr(lastEnabled);
    },
    { once: true }
  );

  function syncFromStorageFallback() {
    try {
      chrome.storage.local.get({ [STORAGE_KEYS.GLOBAL_ENABLED]: true }, (items) => {
        if (chrome.runtime.lastError) return;
        pushConfigToMain(Boolean(items[STORAGE_KEYS.GLOBAL_ENABLED]));
      });
    } catch (_) {}
  }

  function syncConfig() {
    try {
      chrome.runtime.sendMessage(
        { type: MSG.GET_EFFECTIVE_STATE, frameUrl, frameOrigin },
        (resp) => {
          if (chrome.runtime.lastError || !resp || typeof resp.enabled !== 'boolean') {
            syncFromStorageFallback();
            return;
          }
          pushConfigToMain(resp.enabled);
        }
      );
    } catch (_) {
      syncFromStorageFallback();
    }
  }

  try {
    chrome.runtime.sendMessage(
      { type: MSG.FRAME_READY, frameUrl, frameOrigin, isTopFrame },
      () => {
        void chrome.runtime.lastError;
        syncConfig();
      }
    );
  } catch (_) {
    syncFromStorageFallback();
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (
        area === 'local' &&
        (changes[STORAGE_KEYS.GLOBAL_ENABLED] || changes[STORAGE_KEYS.RULES])
      ) {
        syncConfig();
      }
    });
  } catch (_) {}

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data !== 'object') return;
    if (e.data.source === BRIDGE_SOURCE.MAIN && e.data.type === BRIDGE_MSG.PASTE_UNBLOCKED) {
      try {
        chrome.runtime.sendMessage(
          {
            type: MSG.PASTE_UNBLOCKED,
            technique: e.data.technique || 'paste',
            tag: e.data.tag || 'UNKNOWN',
            frameUrl,
            frameOrigin,
          },
          () => {
            void chrome.runtime.lastError;
          }
        );
      } catch (_) {}
    }
  });
}
