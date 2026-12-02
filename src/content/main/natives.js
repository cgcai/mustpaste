/**
 * Snapshots native DOM / Event / Prototype APIs at document_start so page scripts
 * monkey-patching prototypes later cannot tamper with MustPaste.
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

  const inputValueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const textAreaValueDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  const inputReadOnlyDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'readOnly');
  const textAreaReadOnlyDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'readOnly');
  const inputDisabledDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'disabled');
  const textAreaDisabledDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'disabled');
  const inputTypeDesc = Object.getOwnPropertyDescriptor(InputEvent.prototype, 'inputType');
  const clipboardDataDesc = Object.getOwnPropertyDescriptor(ClipboardEvent.prototype, 'clipboardData');

  const getData = DataTransfer.prototype.getData;
  const focus = HTMLElement.prototype.focus;
  const execCommand = Document.prototype.execCommand;
  const postMessage = window.postMessage.bind(window);
  const setTimeout = window.setTimeout.bind(window);
  const clearTimeout = window.clearTimeout.bind(window);
  const queueMicrotask = window.queueMicrotask.bind(window);
  const MessageChannelCtor = window.MessageChannel;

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
    if (!val && el && typeof el.removeAttribute === 'function') {
      try {
        el.removeAttribute('readonly');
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
    if (!val && el && typeof el.removeAttribute === 'function') {
      try {
        el.removeAttribute('disabled');
      } catch (_) {}
    }
  }

  function getRealInputType(e) {
    if (!e || !(e instanceof InputEvent)) return '';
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
    inputTypeDesc,
    focus,
    execCommand,
    postMessage,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    MessageChannelCtor,
    getNativeValue,
    setNativeValue,
    isReadOnly,
    setReadOnly,
    isDisabled,
    setDisabled,
    getRealInputType,
    readClipboardText,
    safeGetSelection,
    safeSetCaret,
  });
}
