import {
  ALLOWED_TECHNIQUES,
  HANDSHAKE_EVENT,
  HANDSHAKE_READY_EVENT,
  LIMITS,
  MSG,
} from '../../shared/constants.js';
import { sanitizeTag } from '../../shared/sanitize.js';
import { stripUrlCredentialsAndFragment } from '../../shared/url-utils.js';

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
    return stripUrlCredentialsAndFragment(window.location.href || '');
  } catch (_) {
    return '';
  }
}

function getFrameOrigin() {
  try {
    if (typeof window.origin === 'string' && window.origin) {
      return window.origin;
    }
    return window.location.origin || '';
  } catch (_) {
    return '';
  }
}

function isOpaqueRestrictedFrame() {
  try {
    const orig = getFrameOrigin();
    const proto = (window.location && window.location.protocol) || '';
    return (orig === 'null' && proto !== 'file:') || proto === 'data:';
  } catch (_) {
    return true;
  }
}

function applyDisabledAttrToRoot(enabled) {
  const root = getRootElement();
  if (!root) return;
  if (enabled) {
    root.removeAttribute('data-mustpaste-disabled');
  } else {
    root.setAttribute('data-mustpaste-disabled', 'true');
  }
}

function generateNonceHex() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

if (!window[SENTINEL]) {
  window[SENTINEL] = true;

  // SEC-01 Fix: Never activate or establish telemetry inside opaque sandboxed (<iframe sandbox>
  // without allow-same-origin, CSP: sandbox) or data: frames; immediately disable injected CSS.
  if (isOpaqueRestrictedFrame()) {
    applyDisabledAttrToRoot(false);
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        applyDisabledAttrToRoot(false);
      },
      { once: true }
    );
  } else {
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

    function pushConfigToMain(enabled) {
      hasAuthoritativeConfig = true;
      lastEnabled = Boolean(enabled);
      applyDisabledAttrToRoot(lastEnabled);
      if (!handshakeDone) return;
      dispatchConfigEvent(lastEnabled);
    }

    document.addEventListener(
      'DOMContentLoaded',
      () => {
        // Close the document_start handshake window permanently once DOM is parsed
        window.removeEventListener(HANDSHAKE_READY_EVENT, onMainReady, true);
        applyDisabledAttrToRoot(lastEnabled);
      },
      { once: true }
    );

    // SEC-02 Fix: Renderer content scripts hold ZERO access to chrome.storage.local / sync.
    // Query authoritative boolean frame state from the background service worker, retrying once
    // on transient SW cold-wake before failing closed (pushConfigToMain(false)).
    function syncConfig(isRetry = false) {
      if (isOpaqueRestrictedFrame()) {
        pushConfigToMain(false);
        return;
      }
      try {
        chrome.runtime.sendMessage(
          { type: MSG.GET_EFFECTIVE_STATE, frameUrl: getFrameUrl(), frameOrigin: getFrameOrigin() },
          (resp) => {
            if (chrome.runtime.lastError || !resp || typeof resp.enabled !== 'boolean') {
              if (!isRetry) {
                setTimeout(() => syncConfig(true), 60);
                return;
              }
              pushConfigToMain(false);
              return;
            }
            pushConfigToMain(resp.enabled);
          }
        );
      } catch (_) {
        pushConfigToMain(false);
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
      pushConfigToMain(false);
    }

    // Receive push refresh notifications from the background service worker when rules/global toggle change
    try {
      chrome.runtime.onMessage.addListener((msg, sender) => {
        if (sender && sender.id === chrome.runtime.id && msg && msg.type === MSG.REFRESH_CONFIG) {
          syncConfig();
        }
      });
    } catch (_) {}
  }
}
