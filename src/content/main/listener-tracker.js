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
 * Uses uncurried natives & native GlobalEventHandlers getters to prevent page getter
 * execution and <form> named-property DOM clobbering.
 */
export function createListenerTracker(natives) {
  const listenerCounts = new natives.WeakMapCtor();

  function adjustCount(target, type, delta) {
    if (!target || (typeof target !== 'object' && typeof target !== 'function')) return;
    if (!natives.setHas(TRACKED_EVENTS, type)) return;
    let map = natives.weakMapGet(listenerCounts, target);
    if (!map) {
      if (delta < 0) return;
      map = new natives.MapCtor();
      natives.weakMapSet(listenerCounts, target, map);
    }
    const next = natives.mathMax(0, (natives.mapGet(map, type) || 0) + delta);
    if (next === 0) natives.mapDelete(map, type);
    else natives.mapSet(map, type, next);
  }

  EventTarget.prototype.addEventListener = function addEventListener(type, listener, options) {
    if (listener != null && typeof type === 'string') {
      adjustCount(this, type, 1);
    }
    return natives.addEventListener(this, type, listener, options);
  };

  EventTarget.prototype.removeEventListener = function removeEventListener(type, listener, options) {
    if (listener != null && typeof type === 'string') {
      adjustCount(this, type, -1);
    }
    return natives.removeEventListener(this, type, listener, options);
  };

  function hasPageListenerOnPath(path, types) {
    const nodes = new natives.SetCtor();
    if (path) {
      for (let i = 0; i < path.length; i++) {
        natives.setAdd(nodes, path[i]);
      }
    }
    if (document) natives.setAdd(nodes, document);
    natives.setAdd(nodes, window);

    // Avoid Set.prototype[Symbol.iterator] hijacking by iterating path + document + window directly
    const list = [];
    if (path) {
      for (let i = 0; i < path.length; i++) natives.arrPush(list, path[i]);
    }
    if (document) natives.arrPush(list, document);
    natives.arrPush(list, window);

    for (let i = 0; i < list.length; i++) {
      const node = list[i];
      if (!node) continue;
      const map = natives.weakMapGet(listenerCounts, node);
      for (let j = 0; j < types.length; j++) {
        const t = types[j];
        if (map && (natives.mapGet(map, t) || 0) > 0) return true;
        if (natives.getNativeOnHandler(node, t)) return true;
        try {
          if (natives.isElement(node) && natives.hasAttribute(node, 'on' + t)) return true;
        } catch (_) {}
      }
    }
    return false;
  }

  return { hasPageListenerOnPath };
}
