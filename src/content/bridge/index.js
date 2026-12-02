import {
  ALLOWED_TECHNIQUES,
  HANDSHAKE_ATTR,
  HANDSHAKE_EVENT,
  HANDSHAKE_READY_EVENT,
  LIMITS,
  MSG,
  STORAGE_KEYS,
} from '../../shared/constants.js';

const SENTINEL = '__mustPasteBridgeInstalled';
const SAFE_TAG_RE = /^[A-Z][A-Z0-9-]{0,24}$/;

function generateNonceHex() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sanitizeTag(rawTag) {
  const upper = String(rawTag || '').toUpperCase();
  return SAFE_TAG_RE.test(upper) ? upper : 'INPUT';
}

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

  const nonce = generateNonceHex();
  let handshakeDone = false;
  let lastEnabled = true;

  // Sliding-window rate limiter against telemetry flooding
  const telemetryTimestamps = [];
  function allowTelemetry() {
    const now = Date.now();
    while (telemetryTimestamps.length > 0 && now - telemetryTimestamps[0] > 1000) {
      telemetryTimestamps.shift();
    }
    if (telemetryTimestamps.length >= LIMITS.MAX_TELEMETRY_PER_SEC) {
      return false;
    }
    telemetryTimestamps.push(now);
    return true;
  }

  function completeHandshake() {
    if (handshakeDone) return true;
    const root = document.documentElement;
    if (!root) return false;
    try {
      root.setAttribute(HANDSHAKE_ATTR, nonce);
      window.dispatchEvent(new Event(HANDSHAKE_EVENT));
      // MAIN synchronously consumes and removes HANDSHAKE_ATTR if already listening
      if (!root.hasAttribute(HANDSHAKE_ATTR)) {
        handshakeDone = true;
        window.removeEventListener(HANDSHAKE_READY_EVENT, onMainReady, true);
      }
    } finally {
      root.removeAttribute(HANDSHAKE_ATTR);
    }
    return handshakeDone;
  }

  function onMainReady() {
    if (handshakeDone) return;
    completeHandshake();
  }

  window.addEventListener(HANDSHAKE_READY_EVENT, onMainReady, true);

  // Register allowlisted, unforgeable synchronous telemetry listeners
  for (const tech of ALLOWED_TECHNIQUES) {
    window.addEventListener(
      `mp_${nonce}_t_${tech}`,
      () => {
        if (!allowTelemetry()) return;
        const activeTag = sanitizeTag(document.activeElement && document.activeElement.tagName);
        try {
          chrome.runtime.sendMessage(
            {
              type: MSG.PASTE_UNBLOCKED,
              technique: tech,
              tag: activeTag,
              frameUrl,
              frameOrigin,
            },
            () => {
              void chrome.runtime.lastError;
            }
          );
        } catch (_) {}
      },
      true
    );
  }

  completeHandshake();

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
    if (!handshakeDone) completeHandshake();
    applyDisabledAttr(lastEnabled);
    try {
      window.dispatchEvent(new Event(`mp_${nonce}_${lastEnabled ? 'on' : 'off'}`));
    } catch (_) {}
  }

  document.addEventListener(
    'DOMContentLoaded',
    () => {
      if (!handshakeDone) {
        completeHandshake();
        pushConfigToMain(lastEnabled);
      } else {
        applyDisabledAttr(lastEnabled);
      }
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
}
