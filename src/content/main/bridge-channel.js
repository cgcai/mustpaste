import {
  ALLOWED_TECHNIQUES,
  HANDSHAKE_ATTR,
  HANDSHAKE_EVENT,
  HANDSHAKE_READY_EVENT,
} from '../../shared/constants.js';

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
 * Private, zero-postMessage MAIN <-> ISOLATED channel authenticated by a 128-bit
 * random nonce exchanged synchronously at document_start before page scripts run.
 * Order-independent: works whether MAIN or ISOLATED executes first.
 * Immune to Function.prototype.call, RegExp.prototype, and DOM clobbering.
 */
export function createBridgeChannel(natives, state) {
  let channelNonce = null;

  const onHandshake = () => {
    if (channelNonce) return;
    const root = natives.getDocElement(document);
    if (!root) return;
    const candidate = natives.getAttribute(root, HANDSHAKE_ATTR);
    natives.removeAttribute(root, HANDSHAKE_ATTR);
    if (!isHex32(candidate, natives)) return;

    channelNonce = candidate;
    natives.removeEventListener(window, HANDSHAKE_EVENT, onHandshake, true);

    natives.addEventListener(
      window,
      `mp_${channelNonce}_on`,
      (e) => {
        natives.stopImmediatePropagation(e);
        state.enabled = true;
      },
      true
    );

    natives.addEventListener(
      window,
      `mp_${channelNonce}_off`,
      (e) => {
        natives.stopImmediatePropagation(e);
        state.enabled = false;
      },
      true
    );
  };

  natives.addEventListener(window, HANDSHAKE_EVENT, onHandshake, true);

  // Close the handshake window once DOMContentLoaded fires if registered during loading
  if (natives.getDocReadyState(document) === 'loading') {
    natives.addEventListener(
      document,
      'DOMContentLoaded',
      () => {
        if (!channelNonce) {
          natives.removeEventListener(window, HANDSHAKE_EVENT, onHandshake, true);
        }
      },
      { once: true, capture: true }
    );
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
