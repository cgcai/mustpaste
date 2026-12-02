import { BRIDGE_MSG, BRIDGE_SOURCE } from '../../shared/constants.js';

export function createBridgeChannel(natives, state) {
  natives.addEventListener.call(
    window,
    'message',
    (e) => {
      if (e.source !== window || !e.data || typeof e.data !== 'object') return;
      if (e.data.source === BRIDGE_SOURCE.BRIDGE && e.data.type === BRIDGE_MSG.SET_CONFIG) {
        state.enabled = Boolean(e.data.enabled);
      }
    },
    true
  );

  function reportUnblocked(technique, target) {
    try {
      natives.postMessage(
        {
          source: BRIDGE_SOURCE.MAIN,
          type: BRIDGE_MSG.PASTE_UNBLOCKED,
          technique: String(technique || 'paste'),
          tag: target && target.tagName ? String(target.tagName) : 'UNKNOWN',
        },
        '*'
      );
    } catch (_) {
      // Ignore postMessage failures in restricted frames
    }
  }

  return { reportUnblocked };
}
