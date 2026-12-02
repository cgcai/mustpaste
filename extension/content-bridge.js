(() => {
  'use strict';

  const isTopFrame = window === window.top;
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
          source: 'mustpaste-bridge',
          type: 'SET_CONFIG',
          enabled: lastEnabled,
        },
        '*'
      );
    } catch (_) {}
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyDisabledAttr(lastEnabled);
  }, { once: true });

  function syncFromStorageFallback() {
    try {
      chrome.storage.local.get(
        { globalEnabled: true, disabledOrigins: [] },
        (items) => {
          if (chrome.runtime.lastError) return;
          const disabledList = Array.isArray(items.disabledOrigins) ? items.disabledOrigins : [];
          const enabled = Boolean(items.globalEnabled) && !disabledList.includes(frameOrigin);
          pushConfigToMain(enabled);
        }
      );
    } catch (_) {}
  }

  function syncConfig() {
    try {
      chrome.runtime.sendMessage(
        { type: 'GET_EFFECTIVE_STATE', frameOrigin },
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

  // Notify service worker on frame startup
  try {
    chrome.runtime.sendMessage(
      { type: 'FRAME_READY', origin: frameOrigin, isTopFrame },
      () => {
        // Read lastError to avoid unchecked runtime.lastError warnings
        void chrome.runtime.lastError;
        syncConfig();
      }
    );
  } catch (_) {
    syncFromStorageFallback();
  }

  // Live toggle without page reload
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && (changes.globalEnabled || changes.disabledOrigins)) {
        syncConfig();
      }
    });
  } catch (_) {}

  // Forward telemetry from MAIN world to background service worker
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data !== 'object') return;
    if (e.data.source === 'mustpaste-main' && e.data.type === 'PASTE_UNBLOCKED') {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'PASTE_UNBLOCKED',
            technique: e.data.technique || 'paste',
            tag: e.data.tag || 'UNKNOWN',
            frameOrigin,
          },
          () => {
            void chrome.runtime.lastError;
          }
        );
      } catch (_) {}
    }
  });
})();
