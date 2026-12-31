import {
  ALLOWED_TECHNIQUES,
  HANDSHAKE_EVENT,
  HANDSHAKE_READY_EVENT,
} from '../../shared/constants.js';

const DYNAMIC_HANDSHAKE_TIMEOUT_MS = 5000;

function isHex32(s, natives) {
  if (typeof s !== 'string' || s.length !== 32) return false;
  for (let i = 0; i < 32; i++) {
    const c = natives.strCharCodeAt(s, i);
    const isDigit = c >= 48 && c <= 57;
    const isLowerHex = c >= 97 && c <= 102;
    if (!isDigit && !isLowerHex) return false;
  }
  return true;
}

/**
 * Private, zero-postMessage, zero-DOM-attribute MAIN <-> ISOLATED channel authenticated
 * by a 128-bit random nonce exchanged synchronously via InputEvent.data (C++ WebIDL slot,
 * never written to DOM attributes so MutationObserver cannot capture attributeOldValue).
 * Order-independent: works whether MAIN or ISOLATED executes first.
 * Immune to Function.prototype.call, RegExp.prototype, and DOM clobbering.
 */
export function createBridgeChannel(natives, state) {
  let channelNonce = null;
  let dynamicCloseTimer = null;

  const closeHandshakeWindow = () => {
    natives.removeEventListener(window, HANDSHAKE_EVENT, onHandshake, true);
    if (dynamicCloseTimer !== null) {
      natives.clearTimeout(dynamicCloseTimer);
      dynamicCloseTimer = null;
    }
  };

  const onHandshake = (e) => {
    if (channelNonce) return;
    const candidate = natives.getInputData(e);
    if (!isHex32(candidate, natives)) return;

    channelNonce = candidate;
    natives.stopImmediatePropagation(e);
    // Synchronous ACK to ISOLATED without touching any DOM attribute
    natives.preventDefault(e);
    closeHandshakeWindow();

    natives.addEventListener(
      window,
      `mp_${channelNonce}_on`,
      (ev) => {
        natives.stopImmediatePropagation(ev);
        state.enabled = true;
      },
      true
    );

    natives.addEventListener(
      window,
      `mp_${channelNonce}_off`,
      (ev) => {
        natives.stopImmediatePropagation(ev);
        state.enabled = false;
      },
      true
    );
  };

  natives.addEventListener(window, HANDSHAKE_EVENT, onHandshake, true);

  // Close the handshake window once DOMContentLoaded fires (or shortly after dynamic injection)
  if (natives.getDocReadyState(document) === 'loading') {
    natives.addEventListener(
      document,
      'DOMContentLoaded',
      () => {
        if (!channelNonce) closeHandshakeWindow();
      },
      { once: true, capture: true }
    );
  } else {
    dynamicCloseTimer = natives.setTimeout(() => {
      dynamicCloseTimer = null;
      if (!channelNonce) closeHandshakeWindow();
    }, DYNAMIC_HANDSHAKE_TIMEOUT_MS);
  }

  // If ISOLATED ran before MAIN, notify it synchronously that MAIN is ready for the nonce
  try {
    natives.dispatchEvent(window, new natives.EventCtor(HANDSHAKE_READY_EVENT));
  } catch (_) {
    // Ignore in restricted frames
  }

  function reportUnblocked(technique) {
    if (!channelNonce) return;
    const safeTech = natives.setHas(ALLOWED_TECHNIQUES, technique) ? technique : 'paste';
    try {
      natives.dispatchEvent(window, new natives.EventCtor(`mp_${channelNonce}_t_${safeTech}`));
    } catch (_) {
      // Ignore dispatch failures in restricted frames
    }
  }

  return { reportUnblocked };
}
