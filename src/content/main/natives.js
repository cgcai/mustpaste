/**
 * Snapshots and pre-uncurries native DOM / Event / Prototype APIs & constructors
 * at document_start so page scripts monkey-patching Function.prototype.call,
 * WeakMap/Map/Set/String/RegExp/Array prototypes, DOM prototypes, or window globals
 * cannot intercept secrets, steal nonces, or bypass MustPaste.
 */
export function captureNatives() {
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

  // EventTarget & Event
  const addEventListener = uncurry(EventTarget.prototype.addEventListener);
  const removeEventListener = uncurry(EventTarget.prototype.removeEventListener);
  const dispatchEvent = uncurry(EventTarget.prototype.dispatchEvent);
  const preventDefault = uncurry(Event.prototype.preventDefault);
  const stopPropagation = uncurry(Event.prototype.stopPropagation);
  const stopImmediatePropagation = uncurry(Event.prototype.stopImmediatePropagation);
  const composedPath = uncurry(Event.prototype.composedPath);
  const rawGetEventType = uncurryGet(Event.prototype, 'type');
  const returnValueDesc = getDesc(Event.prototype, 'returnValue');
  const getEventReturnValue = returnValueDesc && returnValueDesc.get ? uncurry(returnValueDesc.get) : null;
  const setEventReturnValue = returnValueDesc && returnValueDesc.set ? uncurry(returnValueDesc.set) : null;
  const inputTypeDesc = getDesc(InputEvent.prototype, 'inputType');
  const rawGetInputEventType = inputTypeDesc && inputTypeDesc.get ? uncurry(inputTypeDesc.get) : null;
  const rawGetClipboardData = uncurryGet(ClipboardEvent.prototype, 'clipboardData');
  const rawGetInputDataTransfer = uncurryGet(InputEvent.prototype, 'dataTransfer');

  // KeyboardEvent & UIEvent
  const rawGetKey = uncurryGet(KeyboardEvent.prototype, 'key');
  const rawGetCode = uncurryGet(KeyboardEvent.prototype, 'code');
  const rawGetCtrlKey = uncurryGet(KeyboardEvent.prototype, 'ctrlKey');
  const rawGetMetaKey = uncurryGet(KeyboardEvent.prototype, 'metaKey');
  const rawGetAltKey = uncurryGet(KeyboardEvent.prototype, 'altKey');
  const rawGetShiftKey = uncurryGet(KeyboardEvent.prototype, 'shiftKey');
  const rawGetKeyCode = uncurryGet(KeyboardEvent.prototype, 'keyCode');
  const rawGetWhich = uncurryGet(UIEvent.prototype, 'which');

  // DataTransfer
  const getDataTransferTypes = uncurryGet(DataTransfer.prototype, 'types');
  const getData = uncurry(DataTransfer.prototype.getData);

  // Element, HTMLElement, Node, Document, ShadowRoot, Selection
  const attachShadow = uncurry(Element.prototype.attachShadow);
  const rawGetShadowRoot = uncurryGet(Element.prototype, 'shadowRoot');
  const getAttribute = uncurry(Element.prototype.getAttribute);
  const hasAttribute = uncurry(Element.prototype.hasAttribute);
  const removeAttribute = uncurry(Element.prototype.removeAttribute);
  const rawGetTagName = uncurryGet(Element.prototype, 'tagName');
  const rawGetTabIndex = uncurryGet(HTMLElement.prototype, 'tabIndex');
  const rawGetIsContentEditable = uncurryGet(HTMLElement.prototype, 'isContentEditable');
  const focus = uncurry(HTMLElement.prototype.focus);
  const rawGetIsConnected = uncurryGet(Node.prototype, 'isConnected');
  const rawGetTextContent = uncurryGet(Node.prototype, 'textContent');
  const containsNode = uncurry(Node.prototype.contains);
  const rawGetDocElement = uncurryGet(Document.prototype, 'documentElement');
  const rawGetDocBody = uncurryGet(Document.prototype, 'body');
  const rawGetDocDesignMode = uncurryGet(Document.prototype, 'designMode');
  const rawGetDocReadyState = uncurryGet(Document.prototype, 'readyState');
  const rawGetDocActiveElement = uncurryGet(Document.prototype, 'activeElement');
  const getDocSelection = uncurry(Document.prototype.getSelection);
  const rawGetSelectionAnchorNode =
    typeof Selection !== 'undefined' ? uncurryGet(Selection.prototype, 'anchorNode') : null;
  const rawGetSrActiveElement = uncurryGet(ShadowRoot.prototype, 'activeElement');
  const execCommand = uncurry(Document.prototype.execCommand);

  // Input & TextArea descriptors
  const inputValueGet = uncurryGet(HTMLInputElement.prototype, 'value');
  const inputValueSet = uncurrySet(HTMLInputElement.prototype, 'value');
  const textAreaValueGet = uncurryGet(HTMLTextAreaElement.prototype, 'value');
  const textAreaValueSet = uncurrySet(HTMLTextAreaElement.prototype, 'value');
  const inputReadOnlyGet = uncurryGet(HTMLInputElement.prototype, 'readOnly');
  const inputReadOnlySet = uncurrySet(HTMLInputElement.prototype, 'readOnly');
  const textAreaReadOnlyGet = uncurryGet(HTMLTextAreaElement.prototype, 'readOnly');
  const textAreaReadOnlySet = uncurrySet(HTMLTextAreaElement.prototype, 'readOnly');
  const inputDisabledGet = uncurryGet(HTMLInputElement.prototype, 'disabled');
  const inputDisabledSet = uncurrySet(HTMLInputElement.prototype, 'disabled');
  const textAreaDisabledGet = uncurryGet(HTMLTextAreaElement.prototype, 'disabled');
  const textAreaDisabledSet = uncurrySet(HTMLTextAreaElement.prototype, 'disabled');
  const inputTypePropGet = uncurryGet(HTMLInputElement.prototype, 'type');
  const inputMaxLengthGet = uncurryGet(HTMLInputElement.prototype, 'maxLength');
  const textAreaMaxLengthGet = uncurryGet(HTMLTextAreaElement.prototype, 'maxLength');
  const inputSelStartGet = uncurryGet(HTMLInputElement.prototype, 'selectionStart');
  const inputSelEndGet = uncurryGet(HTMLInputElement.prototype, 'selectionEnd');
  const inputSetSelRange = uncurry(HTMLInputElement.prototype.setSelectionRange);
  const textAreaSelStartGet = uncurryGet(HTMLTextAreaElement.prototype, 'selectionStart');
  const textAreaSelEndGet = uncurryGet(HTMLTextAreaElement.prototype, 'selectionEnd');
  const textAreaSetSelRange = uncurry(HTMLTextAreaElement.prototype.setSelectionRange);

  // MessagePort
  const portPostMessage =
    typeof MessagePort !== 'undefined' ? uncurry(MessagePort.prototype.postMessage) : null;
  const portSetOnMessage =
    typeof MessagePort !== 'undefined' ? uncurrySet(MessagePort.prototype, 'onmessage') : null;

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
  const arrJoin = uncurry(Array.prototype.join);
  const mathMax = Math.max;
  const mathMin = Math.min;

  // Native GlobalEventHandlers on* getters (immune to page getters & <form> DOM clobbering)
  const ON_EVENT_TYPES = ['paste', 'beforeinput', 'keydown', 'keypress', 'keyup', 'contextmenu'];
  const elOnGetters = new MapCtor();
  const docOnGetters = new MapCtor();
  const winOnGetters = new MapCtor();
  for (let i = 0; i < ON_EVENT_TYPES.length; i++) {
    const t = ON_EVENT_TYPES[i];
    const prop = 'on' + t;
    const eg = uncurryGet(HTMLElement.prototype, prop) || uncurryGet(Element.prototype, prop);
    if (eg) mapSet(elOnGetters, t, eg);
    const dg = uncurryGet(Document.prototype, prop);
    if (dg) mapSet(docOnGetters, t, dg);
    const wg = uncurryGet(Window.prototype, prop) || uncurryGet(window, prop);
    if (wg) mapSet(winOnGetters, t, wg);
  }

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

  // Brand-checked type guards (ZERO instanceof!)
  function isHTMLInputElement(el) {
    if (!el || typeof el !== 'object' || !inputValueGet) return false;
    try {
      inputValueGet(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isHTMLTextAreaElement(el) {
    if (!el || typeof el !== 'object' || !textAreaValueGet) return false;
    try {
      textAreaValueGet(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isHTMLElement(el) {
    if (!el || typeof el !== 'object' || !rawGetIsContentEditable) return false;
    try {
      rawGetIsContentEditable(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isElement(el) {
    if (!el || typeof el !== 'object' || !rawGetTagName) return false;
    try {
      rawGetTagName(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isShadowRoot(el) {
    if (!el || typeof el !== 'object' || !rawGetSrActiveElement) return false;
    try {
      rawGetSrActiveElement(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isDocument(el) {
    if (!el || typeof el !== 'object' || !rawGetDocActiveElement) return false;
    try {
      rawGetDocActiveElement(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  // Brand-checked Event.prototype.type getter: returns null for non-Event objects
  function getEventType(e) {
    if (!e || typeof e !== 'object' || !rawGetEventType) return null;
    try {
      return rawGetEventType(e);
    } catch (_) {
      return null;
    }
  }

  function getKey(e) {
    try {
      return rawGetKey ? rawGetKey(e) : '';
    } catch (_) {
      return '';
    }
  }

  function getCode(e) {
    try {
      return rawGetCode ? rawGetCode(e) : '';
    } catch (_) {
      return '';
    }
  }

  function getCtrlKey(e) {
    try {
      return Boolean(rawGetCtrlKey && rawGetCtrlKey(e));
    } catch (_) {
      return false;
    }
  }

  function getMetaKey(e) {
    try {
      return Boolean(rawGetMetaKey && rawGetMetaKey(e));
    } catch (_) {
      return false;
    }
  }

  function getAltKey(e) {
    try {
      return Boolean(rawGetAltKey && rawGetAltKey(e));
    } catch (_) {
      return false;
    }
  }

  function getShiftKey(e) {
    try {
      return Boolean(rawGetShiftKey && rawGetShiftKey(e));
    } catch (_) {
      return false;
    }
  }

  function getKeyCode(e) {
    try {
      return rawGetKeyCode ? rawGetKeyCode(e) : 0;
    } catch (_) {
      return 0;
    }
  }

  function getWhich(e) {
    try {
      return rawGetWhich ? rawGetWhich(e) : 0;
    } catch (_) {
      return 0;
    }
  }

  function getNativeValue(el) {
    if (isHTMLInputElement(el)) return inputValueGet(el);
    if (isHTMLTextAreaElement(el)) return textAreaValueGet(el);
    return '';
  }

  function setNativeValue(el, val) {
    if (isHTMLInputElement(el) && inputValueSet) {
      inputValueSet(el, val);
      return;
    }
    if (isHTMLTextAreaElement(el) && textAreaValueSet) {
      textAreaValueSet(el, val);
    }
  }

  function isReadOnly(el) {
    if (isHTMLInputElement(el) && inputReadOnlyGet) return Boolean(inputReadOnlyGet(el));
    if (isHTMLTextAreaElement(el) && textAreaReadOnlyGet) return Boolean(textAreaReadOnlyGet(el));
    return false;
  }

  function setReadOnly(el, val) {
    if (isHTMLInputElement(el) && inputReadOnlySet) {
      inputReadOnlySet(el, val);
    } else if (isHTMLTextAreaElement(el) && textAreaReadOnlySet) {
      textAreaReadOnlySet(el, val);
    }
    if (!val && isElement(el)) {
      try {
        removeAttribute(el, 'readonly');
      } catch (_) {}
    }
  }

  function isDisabled(el) {
    if (isHTMLInputElement(el) && inputDisabledGet) return Boolean(inputDisabledGet(el));
    if (isHTMLTextAreaElement(el) && textAreaDisabledGet) return Boolean(textAreaDisabledGet(el));
    return false;
  }

  function setDisabled(el, val) {
    if (isHTMLInputElement(el) && inputDisabledSet) {
      inputDisabledSet(el, val);
    } else if (isHTMLTextAreaElement(el) && textAreaDisabledSet) {
      textAreaDisabledSet(el, val);
    }
    if (!val && isElement(el)) {
      try {
        removeAttribute(el, 'disabled');
      } catch (_) {}
    }
  }

  function getInputType(el) {
    try {
      if (isHTMLInputElement(el) && inputTypePropGet) {
        return strToLowerCase(String(inputTypePropGet(el) || 'text'));
      }
    } catch (_) {}
    return 'text';
  }

  function getMaxLength(el) {
    try {
      if (isHTMLInputElement(el) && inputMaxLengthGet) {
        const v = inputMaxLengthGet(el);
        return typeof v === 'number' && v >= 0 ? v : Infinity;
      }
      if (isHTMLTextAreaElement(el) && textAreaMaxLengthGet) {
        const v = textAreaMaxLengthGet(el);
        return typeof v === 'number' && v >= 0 ? v : Infinity;
      }
    } catch (_) {}
    return Infinity;
  }

  function getIsContentEditable(el) {
    try {
      if (isHTMLElement(el) && rawGetIsContentEditable) {
        return Boolean(rawGetIsContentEditable(el));
      }
    } catch (_) {}
    return false;
  }

  function getTagName(el) {
    try {
      if (isElement(el) && rawGetTagName) {
        return String(rawGetTagName(el) || '');
      }
    } catch (_) {}
    return '';
  }

  function getTabIndex(el) {
    try {
      if (isHTMLElement(el) && rawGetTabIndex) {
        return rawGetTabIndex(el);
      }
    } catch (_) {}
    return 0;
  }

  function getShadowRoot(el) {
    try {
      if (isElement(el) && rawGetShadowRoot) {
        return rawGetShadowRoot(el);
      }
    } catch (_) {}
    return null;
  }

  function getIsConnected(node) {
    try {
      return Boolean(node && rawGetIsConnected && rawGetIsConnected(node));
    } catch (_) {
      return false;
    }
  }

  function getTextContent(node) {
    try {
      return node && rawGetTextContent ? String(rawGetTextContent(node) || '') : '';
    } catch (_) {
      return '';
    }
  }

  function getDocElement(doc) {
    try {
      return rawGetDocElement ? rawGetDocElement(doc || document) : null;
    } catch (_) {
      return null;
    }
  }

  function getDocBody(doc) {
    try {
      return rawGetDocBody ? rawGetDocBody(doc || document) : null;
    } catch (_) {
      return null;
    }
  }

  function getDocDesignMode(doc) {
    try {
      return rawGetDocDesignMode ? rawGetDocDesignMode(doc || document) : 'off';
    } catch (_) {
      return 'off';
    }
  }

  function getDocReadyState(doc) {
    try {
      return rawGetDocReadyState ? rawGetDocReadyState(doc || document) : 'complete';
    } catch (_) {
      return 'complete';
    }
  }

  function getActiveElement(root) {
    try {
      const target = root || document;
      if (isShadowRoot(target)) return rawGetSrActiveElement(target);
      if (isDocument(target)) return rawGetDocActiveElement(target);
      return null;
    } catch (_) {
      return null;
    }
  }

  function getSelectionAnchorNode(doc) {
    try {
      const sel = getDocSelection ? getDocSelection(doc || document) : null;
      return sel && rawGetSelectionAnchorNode ? rawGetSelectionAnchorNode(sel) : null;
    } catch (_) {
      return null;
    }
  }

  function getRealInputType(e) {
    if (!e || typeof e !== 'object' || !rawGetInputEventType) return '';
    try {
      return rawGetInputEventType(e) || '';
    } catch (_) {
      return '';
    }
  }

  function readClipboardText(e) {
    try {
      const dt = rawGetClipboardData ? rawGetClipboardData(e) : null;
      return dt ? getData(dt, 'text/plain') || '' : '';
    } catch (_) {
      return '';
    }
  }

  function clipboardHasHtml(e) {
    try {
      let dt = null;
      try {
        dt = rawGetClipboardData ? rawGetClipboardData(e) : null;
      } catch (_) {}
      if (!dt) {
        try {
          dt = rawGetInputDataTransfer ? rawGetInputDataTransfer(e) : null;
        } catch (_) {}
      }
      if (!dt || !getDataTransferTypes) return false;
      const types = getDataTransferTypes(dt);
      if (!types) return false;
      for (let i = 0; i < types.length; i++) {
        if (types[i] === 'text/html') return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  function safeGetSelection(target) {
    try {
      if (isHTMLInputElement(target) && inputSelStartGet && inputSelEndGet) {
        const start = inputSelStartGet(target);
        const end = inputSelEndGet(target);
        if (typeof start === 'number' && typeof end === 'number') {
          return { start, end };
        }
      } else if (isHTMLTextAreaElement(target) && textAreaSelStartGet && textAreaSelEndGet) {
        const start = textAreaSelStartGet(target);
        const end = textAreaSelEndGet(target);
        if (typeof start === 'number' && typeof end === 'number') {
          return { start, end };
        }
      }
    } catch (_) {}
    return { start: null, end: null };
  }

  function safeSetCaret(target, pos) {
    try {
      if (isHTMLInputElement(target) && inputSetSelRange) {
        inputSetSelRange(target, pos, pos);
      } else if (isHTMLTextAreaElement(target) && textAreaSetSelRange) {
        textAreaSetSelRange(target, pos, pos);
      }
    } catch (_) {}
  }

  function getNativeOnHandler(node, eventType) {
    try {
      if (node === window) {
        const g = mapGet(winOnGetters, eventType);
        return g ? Boolean(g(window)) : false;
      }
      if (isDocument(node)) {
        const g = mapGet(docOnGetters, eventType);
        return g ? Boolean(g(node)) : false;
      }
      if (isElement(node)) {
        const g = mapGet(elOnGetters, eventType);
        return g ? Boolean(g(node)) : false;
      }
    } catch (_) {}
    return false;
  }

  return Object.freeze({
    defineProperty,
    getOwnPropertyDescriptor,
    addEventListener,
    removeEventListener,
    dispatchEvent,
    preventDefault,
    stopPropagation,
    stopImmediatePropagation,
    composedPath,
    getEventType,
    returnValueDesc,
    getEventReturnValue,
    setEventReturnValue,
    inputTypeDesc,
    getKey,
    getCode,
    getCtrlKey,
    getMetaKey,
    getAltKey,
    getShiftKey,
    getKeyCode,
    getWhich,
    attachShadow,
    getShadowRoot,
    getAttribute,
    hasAttribute,
    removeAttribute,
    focus,
    execCommand,
    containsNode,
    portPostMessage,
    portSetOnMessage,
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
    arrJoin,
    mathMax,
    mathMin,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    perfNow,
    MessageChannelCtor,
    EventCtor,
    InputEventCtor,
    KeyboardEventCtor,
    PromiseCtor,
    isHTMLInputElement,
    isHTMLTextAreaElement,
    isHTMLElement,
    isElement,
    isShadowRoot,
    isDocument,
    getNativeValue,
    setNativeValue,
    isReadOnly,
    setReadOnly,
    isDisabled,
    setDisabled,
    getInputType,
    getMaxLength,
    getIsContentEditable,
    getTagName,
    getTabIndex,
    getIsConnected,
    getTextContent,
    getDocElement,
    getDocBody,
    getDocDesignMode,
    getDocReadyState,
    getActiveElement,
    getSelectionAnchorNode,
    getRealInputType,
    readClipboardText,
    clipboardHasHtml,
    safeGetSelection,
    safeSetCaret,
    getNativeOnHandler,
  });
}
