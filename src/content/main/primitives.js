/**
 * Snapshots and pre-uncurries core JS primitives, collections, timers, and constructors
 * at document_start. All initial Function.prototype.call / bind invocations live here
 * so no runtime code in src/content/main/ ever performs dynamic .call() lookups.
 */
export function capturePrimitives() {
  const fnCall = Function.prototype.call;
  const fnBind = Function.prototype.bind;
  const uncurry = (fn) => (fn ? fnBind.call(fnCall, fn) : null);
  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;

  const getDesc = (proto, prop) => {
    try {
      return proto ? getOwnPropertyDescriptor(proto, prop) || null : null;
    } catch (_) {
      return null;
    }
  };
  const uncurryGet = (proto, prop) => {
    const d = getDesc(proto, prop);
    return d && d.get ? uncurry(d.get) : null;
  };
  const uncurrySet = (proto, prop) => {
    const d = getDesc(proto, prop);
    return d && d.set ? uncurry(d.set) : null;
  };

  // Built-in collections & primitives
  const WeakMapCtor = WeakMap;
  const weakMapGet = uncurry(WeakMap.prototype.get);
  const weakMapSet = uncurry(WeakMap.prototype.set);
  const weakMapDelete = uncurry(WeakMap.prototype.delete);
  const MapCtor = Map;
  const mapGet = uncurry(Map.prototype.get);
  const mapSet = uncurry(Map.prototype.set);
  const mapDelete = uncurry(Map.prototype.delete);
  const SetCtor = Set;
  const setHas = uncurry(Set.prototype.has);
  const setAdd = uncurry(Set.prototype.add);
  const strSlice = uncurry(String.prototype.slice);
  const strTrim = uncurry(String.prototype.trim);
  const strToLowerCase = uncurry(String.prototype.toLowerCase);
  const strIncludes = uncurry(String.prototype.includes);
  const strCharCodeAt = uncurry(String.prototype.charCodeAt);
  const arrPush = uncurry(Array.prototype.push);
  const arrShift = uncurry(Array.prototype.shift);
  const arrPop = uncurry(Array.prototype.pop);
  const arrJoin = uncurry(Array.prototype.join);
  const mathMax = Math.max;
  const mathMin = Math.min;

  // MessagePort
  const portPostMessage =
    typeof MessagePort !== 'undefined' ? uncurry(MessagePort.prototype.postMessage) : null;
  const portSetOnMessage =
    typeof MessagePort !== 'undefined' ? uncurrySet(MessagePort.prototype, 'onmessage') : null;

  // Timers & Constructors
  const setTimeout = fnBind.call(window.setTimeout, window);
  const clearTimeout = fnBind.call(window.clearTimeout, window);
  const queueMicrotask = fnBind.call(window.queueMicrotask, window);
  const perfNow =
    window.performance && typeof window.performance.now === 'function'
      ? fnBind.call(window.performance.now, window.performance)
      : () => Date.now();

  const MessageChannelCtor = window.MessageChannel;
  const EventCtor = window.Event;
  const InputEventCtor = window.InputEvent;
  const KeyboardEventCtor = window.KeyboardEvent;
  const PromiseCtor = window.Promise;

  return Object.freeze({
    uncurry,
    getDesc,
    uncurryGet,
    uncurrySet,
    defineProperty,
    getOwnPropertyDescriptor,
    WeakMapCtor,
    weakMapGet,
    weakMapSet,
    weakMapDelete,
    MapCtor,
    mapGet,
    mapSet,
    mapDelete,
    SetCtor,
    setHas,
    setAdd,
    strSlice,
    strTrim,
    strToLowerCase,
    strIncludes,
    strCharCodeAt,
    arrPush,
    arrShift,
    arrPop,
    arrJoin,
    mathMax,
    mathMin,
    portPostMessage,
    portSetOnMessage,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    perfNow,
    MessageChannelCtor,
    EventCtor,
    InputEventCtor,
    KeyboardEventCtor,
    PromiseCtor,
  });
}
