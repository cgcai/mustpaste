import {
  ALLOWED_TECHNIQUES,
  HANDSHAKE_EVENT,
  HANDSHAKE_READY_EVENT,
  LIMITS,
  MSG,
  STORAGE_KEYS,
} from '../../shared/constants.js';
import { didActiveRuleDefinitionsChange, findMatchingRules } from '../../shared/rule-model.js';
import { sanitizeTag } from '../../shared/sanitize.js';

const SENTINEL = '__mustPasteBridgeInstalled';

const getDocElement = Object.getOwnPropertyDescriptor(Document.prototype, 'documentElement')?.get;
const getDocReadyState = Object.getOwnPropertyDescriptor(Document.prototype, 'readyState')?.get;
const getDocActiveElement = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement')?.get;
const getElTagName = Object.getOwnPropertyDescriptor(Element.prototype, 'tagName')?.get;

function getRootElement() {
  try {
    return getDocElement ? getDocElement.call(document) : document.documentElement;
  } catch (_) {
    return null;
  }
}

function getActiveTagName() {
  try {
    const active = getDocActiveElement ? getDocActiveElement.call(document) : document.activeElement;
    if (!active) return '';
    return getElTagName ? getElTagName.call(active) : active.tagName || '';
  } catch (_) {
    return '';
  }
}

function getReadyState() {
  try {
    return getDocReadyState ? getDocReadyState.call(document) : document.readyState;
  } catch (_) {
    return 'complete';
  }
}

function getFrameUrl() {
  try {
    return window.location.href || '';
  } catch (_) {
    return '';
  }
}

function getFrameOrigin() {
  try {
    return window.location.origin || '';
  } catch (_) {
    return '';
  }
}

function generateNonceHex() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

if (!window[SENTINEL]) {
  window[SENTINEL] = true;

  const isTopFrame = window === window.top;
  const nonce = generateNonceHex();
  let handshakeDone = false;
  let hasAuthoritativeConfig = false;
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

  function dispatchConfigEvent(enabled) {
    try {
      window.dispatchEvent(new Event(`mp_${nonce}_${enabled ? 'on' : 'off'}`));
    } catch (_) {}
  }

  function completeHandshake() {
    if (handshakeDone) return true;
    try {
      const ev = new InputEvent(HANDSHAKE_EVENT, { data: nonce, cancelable: true });
      const notCancelled = window.dispatchEvent(ev);
      // MAIN synchronously calls preventDefault() to acknowledge nonce receipt without touching DOM
      if (!notCancelled || ev.defaultPrevented) {
        handshakeDone = true;
        window.removeEventListener(HANDSHAKE_READY_EVENT, onMainReady, true);
        if (hasAuthoritativeConfig) {
          dispatchConfigEvent(lastEnabled);
        }
      }
    } catch (_) {}
    return handshakeDone;
  }

  function onMainReady() {
    if (handshakeDone || getReadyState() !== 'loading') {
      window.removeEventListener(HANDSHAKE_READY_EVENT, onMainReady, true);
      return;
    }
    completeHandshake();
  }

  // Register allowlisted, unforgeable synchronous telemetry listeners
  for (const tech of ALLOWED_TECHNIQUES) {
    window.addEventListener(
      `mp_${nonce}_t_${tech}`,
      () => {
        if (!allowTelemetry()) return;
        const activeTag = sanitizeTag(getActiveTagName());
        try {
          chrome.runtime.sendMessage(
            {
              type: MSG.PASTE_UNBLOCKED,
              technique: tech,
              tag: activeTag,
              frameUrl: getFrameUrl(),
              frameOrigin: getFrameOrigin(),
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

  // H4 Security Fix: Only listen for onMainReady during document_start ('loading').
  // On dynamic injection (readyState !== 'loading'), MAIN is already listening, so run once synchronously.
  const startedDuringLoading = getReadyState() === 'loading';
  if (startedDuringLoading) {
    window.addEventListener(HANDSHAKE_READY_EVENT, onMainReady, true);
  }
  completeHandshake();

  function applyDisabledAttr(enabled) {
    const root = getRootElement();
    if (!root) return;
    if (enabled) {
      root.removeAttribute('data-mustpaste-disabled');
    } else {
      root.setAttribute('data-mustpaste-disabled', 'true');
    }
  }

  function pushConfigToMain(enabled) {
    hasAuthoritativeConfig = true;
    lastEnabled = Boolean(enabled);
    applyDisabledAttr(lastEnabled);
    if (!handshakeDone) return;
    dispatchConfigEvent(lastEnabled);
  }

  document.addEventListener(
    'DOMContentLoaded',
    () => {
      // Close the document_start handshake window permanently once DOM is parsed
      window.removeEventListener(HANDSHAKE_READY_EVENT, onMainReady, true);
      applyDisabledAttr(lastEnabled);
    },
    { once: true }
  );

  // M1 Security Fix: Fail-closed fallback evaluating BOTH globalEnabled and rules
  function syncFromStorageFallback() {
    try {
      chrome.storage.local.get(
        { [STORAGE_KEYS.GLOBAL_ENABLED]: true, [STORAGE_KEYS.RULES]: [] },
        (items) => {
          if (chrome.runtime.lastError) {
            pushConfigToMain(false);
            return;
          }
          const globalEnabled = Boolean(items[STORAGE_KEYS.GLOBAL_ENABLED]);
          const rules = Array.isArray(items[STORAGE_KEYS.RULES]) ? items[STORAGE_KEYS.RULES] : [];
          const url = getFrameUrl();
          const matched = Boolean(url) && findMatchingRules(url, rules).length > 0;
          pushConfigToMain(globalEnabled && matched);
        }
      );
    } catch (_) {
      pushConfigToMain(false);
    }
  }

  function syncConfig() {
    try {
      chrome.runtime.sendMessage(
        { type: MSG.GET_EFFECTIVE_STATE, frameUrl: getFrameUrl(), frameOrigin: getFrameOrigin() },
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
      {
        type: MSG.FRAME_READY,
        frameUrl: getFrameUrl(),
        frameOrigin: getFrameOrigin(),
        isTopFrame,
      },
      () => {
        void chrome.runtime.lastError;
        syncConfig();
      }
    );
  } catch (_) {
    syncFromStorageFallback();
  }

  // H3 Security Fix: Only re-sync when globalEnabled or active rule definitions actually change
  // (never trigger cross-tab RPC storms on high-frequency telemetry counter updates)
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[STORAGE_KEYS.GLOBAL_ENABLED]) {
        syncConfig();
        return;
      }
      const rulesChange = changes[STORAGE_KEYS.RULES];
      if (rulesChange && didActiveRuleDefinitionsChange(rulesChange.oldValue, rulesChange.newValue)) {
        syncConfig();
      }
    });
  } catch (_) {}
}
