const TRACKED_EVENTS = new Set([
  'paste',
  'beforeinput',
  'textInput',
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

  function isValidListener(listener) {
    return typeof listener === 'function' || (typeof listener === 'object' && listener !== null);
  }

  EventTarget.prototype.addEventListener = function addEventListener(type, listener, options) {
    const result = natives.addEventListener(this, type, listener, options);
    if (typeof type === 'string' && isValidListener(listener)) {
      adjustCount(this, type, 1);
    }
    return result;
  };

  EventTarget.prototype.removeEventListener = function removeEventListener(type, listener, options) {
    const result = natives.removeEventListener(this, type, listener, options);
    if (typeof type === 'string' && isValidListener(listener)) {
      adjustCount(this, type, -1);
    }
    return result;
  };

  function hasPageListenerOnPath(path, types) {
    // Deduplicate path + document + window without Set.prototype[Symbol.iterator]
    const seen = new natives.SetCtor();
    const list = [];
    const addUnique = (node) => {
      if (!node || natives.setHas(seen, node)) return;
      natives.setAdd(seen, node);
      natives.arrPush(list, node);
    };
    if (path) {
      for (let i = 0; i < path.length; i++) addUnique(path[i]);
    }
    addUnique(document);
    addUnique(window);

    for (let i = 0; i < list.length; i++) {
      const node = list[i];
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
