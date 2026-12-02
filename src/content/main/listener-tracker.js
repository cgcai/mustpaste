const TRACKED_EVENTS = new Set([
  'paste',
  'beforeinput',
  'keydown',
  'keypress',
  'keyup',
  'contextmenu',
]);

/**
 * Transparent pass-through listener counter for accurate telemetry.
 * Never wraps or alters the page's listener function, preserving removeEventListener identity.
 */
export function createListenerTracker(natives) {
  const listenerCounts = new WeakMap();

  function adjustCount(target, type, delta) {
    if (!target || (typeof target !== 'object' && typeof target !== 'function')) return;
    if (!TRACKED_EVENTS.has(type)) return;
    let map = listenerCounts.get(target);
    if (!map) {
      if (delta < 0) return;
      map = new Map();
      listenerCounts.set(target, map);
    }
    const next = Math.max(0, (map.get(type) || 0) + delta);
    if (next === 0) map.delete(type);
    else map.set(type, next);
  }

  EventTarget.prototype.addEventListener = function addEventListener(type, listener, options) {
    if (listener != null && typeof type === 'string') {
      adjustCount(this, type, 1);
    }
    return natives.addEventListener.call(this, type, listener, options);
  };

  EventTarget.prototype.removeEventListener = function removeEventListener(type, listener, options) {
    if (listener != null && typeof type === 'string') {
      adjustCount(this, type, -1);
    }
    return natives.removeEventListener.call(this, type, listener, options);
  };

  function hasPageListenerOnPath(path, types) {
    const nodes = new Set(path || []);
    if (document) nodes.add(document);
    nodes.add(window);
    for (const node of nodes) {
      if (!node) continue;
      const map = listenerCounts.get(node);
      for (const t of types) {
        if (map && (map.get(t) || 0) > 0) return true;
        try {
          if (node['on' + t]) return true;
        } catch (_) {}
        try {
          if (typeof node.hasAttribute === 'function' && node.hasAttribute('on' + t)) return true;
        } catch (_) {}
      }
    }
    return false;
  }

  return { hasPageListenerOnPath };
}
