import {
  ALLOWED_TECHNIQUES,
  HANDSHAKE_ATTR,
  HANDSHAKE_EVENT,
  HANDSHAKE_READY_EVENT,
} from '../../shared/constants.js';

/**
 * Private, zero-postMessage MAIN <-> ISOLATED channel authenticated by a 128-bit
 * random nonce exchanged synchronously at document_start before page scripts run.
 * Order-independent: works whether MAIN or ISOLATED executes first.
 */
export function createBridgeChannel(natives, state) {
  let channelNonce = null;

  const onHandshake = () => {
    if (channelNonce) return;
    const root = document.documentElement;
    if (!root) return;
    const candidate = natives.getAttribute.call(root, HANDSHAKE_ATTR);
    natives.removeAttribute.call(root, HANDSHAKE_ATTR);
    if (!candidate || !/^[a-f0-9]{32}$/.test(candidate)) return;

    channelNonce = candidate;
    natives.removeEventListener.call(window, HANDSHAKE_EVENT, onHandshake, true);

    natives.addEventListener.call(
      window,
      `mp_${channelNonce}_on`,
      (e) => {
        natives.stopImmediatePropagation.call(e);
        state.enabled = true;
      },
      true
    );

    natives.addEventListener.call(
      window,
      `mp_${channelNonce}_off`,
      (e) => {
        natives.stopImmediatePropagation.call(e);
        state.enabled = false;
      },
      true
    );
  };

  natives.addEventListener.call(window, HANDSHAKE_EVENT, onHandshake, true);

  // If ISOLATED ran before MAIN, notify it synchronously that MAIN is ready for the nonce
  try {
    natives.dispatchEvent.call(window, new natives.EventCtor(HANDSHAKE_READY_EVENT));
  } catch (_) {
    // Ignore in restricted frames
  }

  function reportUnblocked(technique) {
    if (!channelNonce) return;
    const safeTech = ALLOWED_TECHNIQUES.has(technique) ? technique : 'paste';
    try {
      natives.dispatchEvent.call(window, new natives.EventCtor(`mp_${channelNonce}_t_${safeTech}`));
    } catch (_) {
      // Ignore dispatch failures in restricted frames
    }
  }

  return { reportUnblocked };
}
