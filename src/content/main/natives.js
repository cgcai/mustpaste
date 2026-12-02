/**
 * Snapshots native DOM / Event / Prototype APIs & constructors at document_start
 * so page scripts monkey-patching prototypes or clobbering globals cannot tamper
 * with MustPaste or hijack event construction.
 */
export function captureNatives() {
  const addEventListener = EventTarget.prototype.addEventListener;
  const removeEventListener = EventTarget.prototype.removeEventListener;
  const dispatchEvent = EventTarget.prototype.dispatchEvent;
  const preventDefault = Event.prototype.preventDefault;
  const stopPropagation = Event.prototype.stopPropagation;
  const stopImmediatePropagation = Event.prototype.stopImmediatePropagation;
  const composedPath = Event.prototype.composedPath;
  const returnValueDesc = Object.getOwnPropertyDescriptor(Event.prototype, 'returnValue');
  const attachShadow = Element.prototype.attachShadow;
  const getAttribute = Element.prototype.getAttribute;
  const removeAttribute = Element.prototype.removeAttribute;

  const inputValueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const textAreaValueDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  const inputReadOnlyDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'readOnly');
  const textAreaReadOnlyDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'readOnly');
  const inputDisabledDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'disabled');
  const textAreaDisabledDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'disabled');
  const inputTypePropDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'type');
  const isContentEditableDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'isContentEditable');
  const tagNameDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'tagName');
  const docActiveElementDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement');
  const srActiveElementDesc = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement');
  const inputTypeDesc = Object.getOwnPropertyDescriptor(InputEvent.prototype, 'inputType');
  const clipboardDataDesc = Object.getOwnPropertyDescriptor(ClipboardEvent.prototype, 'clipboardData');

  const getData = DataTransfer.prototype.getData;
  const focus = HTMLElement.prototype.focus;
  const execCommand = Document.prototype.execCommand;
  const setTimeout = window.setTimeout.bind(window);
  const clearTimeout = window.clearTimeout.bind(window);
  const queueMicrotask = window.queueMicrotask.bind(window);
  const perfNow =
    window.performance && typeof window.performance.now === 'function'
      ? window.performance.now.bind(window.performance)
      : () => Date.now();

  const MessageChannelCtor = window.MessageChannel;
  const EventCtor = window.Event;
  const InputEventCtor = window.InputEvent;
  const KeyboardEventCtor = window.KeyboardEvent;
  const PromiseCtor = window.Promise;
  const arrayFrom = Array.from;

  function getNativeValue(el) {
    if (el instanceof HTMLInputElement && inputValueDesc && inputValueDesc.get) {
      return inputValueDesc.get.call(el);
    }
    if (el instanceof HTMLTextAreaElement && textAreaValueDesc && textAreaValueDesc.get) {
      return textAreaValueDesc.get.call(el);
    }
    return el && typeof el.value === 'string' ? el.value : '';
  }

  function setNativeValue(el, val) {
    if (el instanceof HTMLInputElement && inputValueDesc && inputValueDesc.set) {
      inputValueDesc.set.call(el, val);
      return;
    }
    if (el instanceof HTMLTextAreaElement && textAreaValueDesc && textAreaValueDesc.set) {
      textAreaValueDesc.set.call(el, val);
      return;
    }
    if (el) el.value = val;
  }

  function isReadOnly(el) {
    if (el instanceof HTMLInputElement && inputReadOnlyDesc && inputReadOnlyDesc.get) {
      return Boolean(inputReadOnlyDesc.get.call(el));
    }
    if (el instanceof HTMLTextAreaElement && textAreaReadOnlyDesc && textAreaReadOnlyDesc.get) {
      return Boolean(textAreaReadOnlyDesc.get.call(el));
    }
    return Boolean(el && el.readOnly);
  }

  function setReadOnly(el, val) {
    if (el instanceof HTMLInputElement && inputReadOnlyDesc && inputReadOnlyDesc.set) {
      inputReadOnlyDesc.set.call(el, val);
    } else if (el instanceof HTMLTextAreaElement && textAreaReadOnlyDesc && textAreaReadOnlyDesc.set) {
      textAreaReadOnlyDesc.set.call(el, val);
    }
    if (!val && el instanceof Element) {
      try {
        removeAttribute.call(el, 'readonly');
      } catch (_) {}
    }
  }

  function isDisabled(el) {
    if (el instanceof HTMLInputElement && inputDisabledDesc && inputDisabledDesc.get) {
      return Boolean(inputDisabledDesc.get.call(el));
    }
    if (el instanceof HTMLTextAreaElement && textAreaDisabledDesc && textAreaDisabledDesc.get) {
      return Boolean(textAreaDisabledDesc.get.call(el));
    }
    return Boolean(el && el.disabled);
  }

  function setDisabled(el, val) {
    if (el instanceof HTMLInputElement && inputDisabledDesc && inputDisabledDesc.set) {
      inputDisabledDesc.set.call(el, val);
    } else if (el instanceof HTMLTextAreaElement && textAreaDisabledDesc && textAreaDisabledDesc.set) {
      textAreaDisabledDesc.set.call(el, val);
    }
    if (!val && el instanceof Element) {
      try {
        removeAttribute.call(el, 'disabled');
      } catch (_) {}
    }
  }

  function getInputType(el) {
    try {
      if (el instanceof HTMLInputElement && inputTypePropDesc && inputTypePropDesc.get) {
        return String(inputTypePropDesc.get.call(el) || 'text').toLowerCase();
      }
    } catch (_) {}
    return 'text';
  }

  function getIsContentEditable(el) {
    try {
      if (el instanceof HTMLElement && isContentEditableDesc && isContentEditableDesc.get) {
        return Boolean(isContentEditableDesc.get.call(el));
      }
    } catch (_) {}
    return false;
  }

  function getTagName(el) {
    try {
      if (el instanceof Element && tagNameDesc && tagNameDesc.get) {
        return String(tagNameDesc.get.call(el) || '');
      }
    } catch (_) {}
    return '';
  }

  function getActiveElement(root) {
    try {
      const target = root || document;
      if (target instanceof ShadowRoot && srActiveElementDesc && srActiveElementDesc.get) {
        return srActiveElementDesc.get.call(target);
      }
      if (target instanceof Document && docActiveElementDesc && docActiveElementDesc.get) {
        return docActiveElementDesc.get.call(target);
      }
      return target.activeElement || null;
    } catch (_) {
      return null;
    }
  }

  function getRealInputType(e) {
    if (!e || !(e instanceof InputEventCtor)) return '';
    try {
      return inputTypeDesc && inputTypeDesc.get ? inputTypeDesc.get.call(e) : e.inputType;
    } catch (_) {
      return '';
    }
  }

  function readClipboardText(e) {
    try {
      const dt =
        clipboardDataDesc && clipboardDataDesc.get
          ? clipboardDataDesc.get.call(e)
          : e.clipboardData;
      return dt ? getData.call(dt, 'text/plain') || '' : '';
    } catch (_) {
      return '';
    }
  }

  function safeGetSelection(target) {
    try {
      if (typeof target.selectionStart === 'number' && typeof target.selectionEnd === 'number') {
        return { start: target.selectionStart, end: target.selectionEnd };
      }
    } catch (_) {}
    return { start: null, end: null };
  }

  function safeSetCaret(target, pos) {
    try {
      if (typeof target.setSelectionRange === 'function') {
        target.setSelectionRange(pos, pos);
      }
    } catch (_) {}
  }

  return Object.freeze({
    addEventListener,
    removeEventListener,
    dispatchEvent,
    preventDefault,
    stopPropagation,
    stopImmediatePropagation,
    composedPath,
    returnValueDesc,
    attachShadow,
    getAttribute,
    removeAttribute,
    inputTypeDesc,
    focus,
    execCommand,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    perfNow,
    MessageChannelCtor,
    EventCtor,
    InputEventCtor,
    KeyboardEventCtor,
    PromiseCtor,
    arrayFrom,
    getNativeValue,
    setNativeValue,
    isReadOnly,
    setReadOnly,
    isDisabled,
    setDisabled,
    getInputType,
    getIsContentEditable,
    getTagName,
    getActiveElement,
    getRealInputType,
    readClipboardText,
    safeGetSelection,
    safeSetCaret,
  });
}
