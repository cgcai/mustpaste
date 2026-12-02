(() => {
  'use strict';

  const SENTINEL = Symbol.for('mustpaste.installed.v1');
  if (window[SENTINEL]) return;
  try {
    Object.defineProperty(window, SENTINEL, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false,
    });
  } catch (_) {
    window[SENTINEL] = true;
  }

  // ---------------------------------------------------------------------------
  // 1. Snapshot native DOM / Event / Prototype APIs at document_start
  //    (Tamper-resistant against page scripts monkey-patching prototypes later)
  // ---------------------------------------------------------------------------
  const origAddEventListener = EventTarget.prototype.addEventListener;
  const origRemoveEventListener = EventTarget.prototype.removeEventListener;
  const origDispatchEvent = EventTarget.prototype.dispatchEvent;
  const origPreventDefault = Event.prototype.preventDefault;
  const origStopPropagation = Event.prototype.stopPropagation;
  const origStopImmediatePropagation = Event.prototype.stopImmediatePropagation;
  const origComposedPath = Event.prototype.composedPath;
  const origReturnValueDesc = Object.getOwnPropertyDescriptor(Event.prototype, 'returnValue');
  const origAttachShadow = Element.prototype.attachShadow;

  const origInputValueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const origTextAreaValueDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  const origInputReadOnlyDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'readOnly');
  const origTextAreaReadOnlyDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'readOnly');
  const origInputDisabledDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'disabled');
  const origTextAreaDisabledDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'disabled');
  const origInputTypeDesc = Object.getOwnPropertyDescriptor(InputEvent.prototype, 'inputType');
  const origClipboardDataDesc = Object.getOwnPropertyDescriptor(ClipboardEvent.prototype, 'clipboardData');
  const origGetData = DataTransfer.prototype.getData;
  const origFocus = HTMLElement.prototype.focus;
  const origExecCommand = Document.prototype.execCommand;
  const origPostMessage = window.postMessage.bind(window);
  const origSetTimeout = window.setTimeout.bind(window);
  const origClearTimeout = window.clearTimeout.bind(window);
  const origQueueMicrotask = window.queueMicrotask.bind(window);
  const OrigMessageChannel = window.MessageChannel;

  // ---------------------------------------------------------------------------
  // 2. State & Bridge Messaging (ISOLATED <-> MAIN)
  // ---------------------------------------------------------------------------
  const state = { enabled: true };

  origAddEventListener.call(window, 'message', (e) => {
    if (e.source !== window || !e.data || typeof e.data !== 'object') return;
    if (e.data.source === 'mustpaste-bridge' && e.data.type === 'SET_CONFIG') {
      state.enabled = Boolean(e.data.enabled);
    }
  }, true);

  function reportUnblocked(technique, target) {
    try {
      origPostMessage(
        {
          source: 'mustpaste-main',
          type: 'PASTE_UNBLOCKED',
          technique: String(technique || 'paste'),
          tag: target && target.tagName ? String(target.tagName) : 'UNKNOWN',
        },
        '*'
      );
    } catch (_) {
      // Ignore postMessage errors in restricted frames
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Closed Shadow DOM Tracking (preserves host.shadowRoot === null for page)
  // ---------------------------------------------------------------------------
  const shadowRootMap = new WeakMap();
  if (origAttachShadow) {
    Element.prototype.attachShadow = function attachShadow(init) {
      const root = origAttachShadow.call(this, init);
      try {
        shadowRootMap.set(this, root);
      } catch (_) {}
      return root;
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Lightweight Listener Telemetry Tracker (transparent pass-through)
  // ---------------------------------------------------------------------------
  const TRACKED_EVENTS = new Set([
    'paste',
    'beforeinput',
    'keydown',
    'keypress',
    'keyup',
    'contextmenu',
  ]);
  const listenerCounts = new WeakMap();

  function adjustListenerCount(target, type, delta) {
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
      adjustListenerCount(this, type, 1);
    }
    return origAddEventListener.call(this, type, listener, options);
  };

  EventTarget.prototype.removeEventListener = function removeEventListener(type, listener, options) {
    if (listener != null && typeof type === 'string') {
      adjustListenerCount(this, type, -1);
    }
    return origRemoveEventListener.call(this, type, listener, options);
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

  // ---------------------------------------------------------------------------
  // 5. Native Property Helpers & Editable Target Detection
  // ---------------------------------------------------------------------------
  const NON_EDITABLE_INPUT_TYPES = new Set([
    'button',
    'submit',
    'reset',
    'checkbox',
    'radio',
    'range',
    'file',
    'color',
    'image',
    'hidden',
  ]);

  function isEditableElement(el) {
    if (!el || typeof el !== 'object') return false;
    if (el instanceof HTMLTextAreaElement) return true;
    if (el instanceof HTMLInputElement) {
      const type = (el.type || 'text').toLowerCase();
      return !NON_EDITABLE_INPUT_TYPES.has(type);
    }
    if (el instanceof HTMLElement && el.isContentEditable) return true;
    return false;
  }

  function getNativeValue(el) {
    if (el instanceof HTMLInputElement && origInputValueDesc && origInputValueDesc.get) {
      return origInputValueDesc.get.call(el);
    }
    if (el instanceof HTMLTextAreaElement && origTextAreaValueDesc && origTextAreaValueDesc.get) {
      return origTextAreaValueDesc.get.call(el);
    }
    return el && typeof el.value === 'string' ? el.value : '';
  }

  function setNativeValue(el, val) {
    if (el instanceof HTMLInputElement && origInputValueDesc && origInputValueDesc.set) {
      origInputValueDesc.set.call(el, val);
      return;
    }
    if (el instanceof HTMLTextAreaElement && origTextAreaValueDesc && origTextAreaValueDesc.set) {
      origTextAreaValueDesc.set.call(el, val);
      return;
    }
    if (el) el.value = val;
  }

  function isReadOnly(el) {
    if (el instanceof HTMLInputElement && origInputReadOnlyDesc && origInputReadOnlyDesc.get) {
      return Boolean(origInputReadOnlyDesc.get.call(el));
    }
    if (el instanceof HTMLTextAreaElement && origTextAreaReadOnlyDesc && origTextAreaReadOnlyDesc.get) {
      return Boolean(origTextAreaReadOnlyDesc.get.call(el));
    }
    return Boolean(el && el.readOnly);
  }

  function setReadOnly(el, val) {
    if (el instanceof HTMLInputElement && origInputReadOnlyDesc && origInputReadOnlyDesc.set) {
      origInputReadOnlyDesc.set.call(el, val);
    } else if (el instanceof HTMLTextAreaElement && origTextAreaReadOnlyDesc && origTextAreaReadOnlyDesc.set) {
      origTextAreaReadOnlyDesc.set.call(el, val);
    }
    if (!val && el && typeof el.removeAttribute === 'function') {
      try { el.removeAttribute('readonly'); } catch (_) {}
    }
  }

  function isDisabled(el) {
    if (el instanceof HTMLInputElement && origInputDisabledDesc && origInputDisabledDesc.get) {
      return Boolean(origInputDisabledDesc.get.call(el));
    }
    if (el instanceof HTMLTextAreaElement && origTextAreaDisabledDesc && origTextAreaDisabledDesc.get) {
      return Boolean(origTextAreaDisabledDesc.get.call(el));
    }
    return Boolean(el && el.disabled);
  }

  function setDisabled(el, val) {
    if (el instanceof HTMLInputElement && origInputDisabledDesc && origInputDisabledDesc.set) {
      origInputDisabledDesc.set.call(el, val);
    } else if (el instanceof HTMLTextAreaElement && origTextAreaDisabledDesc && origTextAreaDisabledDesc.set) {
      origTextAreaDisabledDesc.set.call(el, val);
    }
    if (!val && el && typeof el.removeAttribute === 'function') {
      try { el.removeAttribute('disabled'); } catch (_) {}
    }
  }

  function getDeepActiveElement(root) {
    let cur = (root || document).activeElement;
    let guard = 0;
    while (cur && guard < 20) {
      guard++;
      const sr = cur.shadowRoot || shadowRootMap.get(cur);
      if (sr && sr.activeElement && sr.activeElement !== cur) {
        cur = sr.activeElement;
      } else {
        break;
      }
    }
    return cur;
  }

  function isDeclarativeClosedShadowHost(el) {
    if (!(el instanceof Element)) return false;
    if (el === document.body || el === document.documentElement) return false;
    if (isEditableElement(el)) return false;
    if (el !== document.activeElement) return false;
    return el.tagName.includes('-') || el.tabIndex < 0;
  }

  function getEditableTarget(event, allowShadowHost) {
    let path = [];
    if (event) {
      try {
        path = origComposedPath.call(event) || [];
      } catch (_) {
        path = event.target ? [event.target] : [];
      }
    }

    for (const node of path) {
      if (isEditableElement(node)) return node;
      if (node instanceof Element) {
        const sr = node.shadowRoot || shadowRootMap.get(node);
        if (sr) {
          const inner = getDeepActiveElement(sr);
          if (isEditableElement(inner)) return inner;
        }
      }
    }

    const deepActive = getDeepActiveElement(document);
    if (isEditableElement(deepActive)) return deepActive;

    if (document.designMode === 'on') {
      return document.body || document.documentElement;
    }

    if (allowShadowHost && path.length > 0 && isDeclarativeClosedShadowHost(path[0])) {
      return path[0];
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // 6. Paste Shortcut Detection
  // ---------------------------------------------------------------------------
  function isKeyV(e) {
    return (
      e.code === 'KeyV' ||
      (typeof e.key === 'string' && e.key.toLowerCase() === 'v') ||
      e.keyCode === 86 ||
      e.which === 86
    );
  }

  function isKeyInsert(e) {
    return (
      e.code === 'Insert' ||
      e.key === 'Insert' ||
      e.keyCode === 45 ||
      e.which === 45
    );
  }

  function isPasteShortcut(e) {
    if (!e) return false;
    // Ctrl+V or Ctrl+Shift+V (exclude AltGr where both ctrlKey and altKey are true)
    if (e.ctrlKey && !e.altKey && !e.metaKey && isKeyV(e)) return true;
    // macOS Cmd+V, Cmd+Shift+V, Cmd+Option+Shift+V
    if (e.metaKey && !e.ctrlKey && (!e.altKey || e.shiftKey) && isKeyV(e)) return true;
    // Shift+Insert
    if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && isKeyInsert(e)) return true;
    return false;
  }

  function getRealInputType(e) {
    if (!e || !(e instanceof InputEvent)) return '';
    try {
      return origInputTypeDesc && origInputTypeDesc.get ? origInputTypeDesc.get.call(e) : e.inputType;
    } catch (_) {
      return '';
    }
  }

  function isProtectedPasteEvent(e) {
    if (!e || !e.isTrusted) return false;
    const type = e.type;
    if (type === 'paste') return Boolean(getEditableTarget(e, true));
    if (type === 'beforeinput') {
      const it = getRealInputType(e);
      if (it === 'insertFromPaste' || it === 'insertFromPasteAsQuotation') {
        return Boolean(getEditableTarget(e, true));
      }
      return false;
    }
    if (type === 'keydown' || type === 'keypress') {
      return isPasteShortcut(e) && Boolean(getEditableTarget(e, true));
    }
    if (type === 'contextmenu') {
      return Boolean(getEditableTarget(e, false));
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // 7. Defense-in-Depth Prototype Wrappers
  // ---------------------------------------------------------------------------
  Event.prototype.preventDefault = function preventDefault() {
    if (state.enabled && isProtectedPasteEvent(this)) {
      reportUnblocked('preventDefault-' + this.type, getEditableTarget(this, true));
      return;
    }
    return origPreventDefault.call(this);
  };

  if (origReturnValueDesc && origReturnValueDesc.configurable) {
    Object.defineProperty(Event.prototype, 'returnValue', {
      configurable: true,
      enumerable: origReturnValueDesc.enumerable,
      get() {
        return origReturnValueDesc.get.call(this);
      },
      set(val) {
        if (state.enabled && !val && isProtectedPasteEvent(this)) {
          reportUnblocked('returnValue-' + this.type, getEditableTarget(this, true));
          return;
        }
        return origReturnValueDesc.set.call(this, val);
      },
    });
  }

  if (origInputTypeDesc && origInputTypeDesc.get && origInputTypeDesc.configurable) {
    Object.defineProperty(InputEvent.prototype, 'inputType', {
      configurable: true,
      enumerable: origInputTypeDesc.enumerable,
      get() {
        const real = origInputTypeDesc.get.call(this);
        if (
          state.enabled &&
          (real === 'insertFromPaste' || real === 'insertFromPasteAsQuotation') &&
          getEditableTarget(this, true)
        ) {
          return 'insertText';
        }
        return real;
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 8. Modifier-Trap Recovery & Keyboard Interception (keydown / keypress / keyup)
  // ---------------------------------------------------------------------------
  let modifierSnapshot = null;
  let lastPasteKey = null;

  function isModifierKey(key) {
    return key === 'Control' || key === 'Meta' || key === 'Shift';
  }

  function restoreIfSabotaged(snap) {
    if (!state.enabled || !snap || !snap.el || !snap.el.isConnected) return false;
    const el = snap.el;
    const active = getDeepActiveElement(document);
    const wasBlurred =
      active !== el &&
      (active === null || active === document.body || active === document.documentElement);
    const becameRO = isReadOnly(el);
    const becameDis = isDisabled(el);

    if (becameRO || becameDis || wasBlurred) {
      if (becameRO) setReadOnly(el, false);
      if (becameDis) setDisabled(el, false);
      if (wasBlurred) {
        try { origFocus.call(el); } catch (_) {}
      }
      if (!snap.sabotaged) {
        snap.sabotaged = true;
        reportUnblocked('modifier-trap', el);
      }
      return true;
    }
    return false;
  }

  origAddEventListener.call(window, 'pointerdown', () => {
    modifierSnapshot = null;
  }, true);

  origAddEventListener.call(window, 'mousedown', () => {
    modifierSnapshot = null;
  }, true);

  origAddEventListener.call(window, 'focusin', (e) => {
    if (modifierSnapshot && modifierSnapshot.el) {
      const target = getEditableTarget(e, false);
      if (target && target !== modifierSnapshot.el) {
        modifierSnapshot = null;
      }
    }
  }, true);

  // Capture-phase keydown
  origAddEventListener.call(window, 'keydown', (e) => {
    if (!state.enabled) return;

    if (isModifierKey(e.key)) {
      const el = getEditableTarget(e, false);
      if (el && !isReadOnly(el) && !isDisabled(el)) {
        const snap = { el, ts: performance.now(), sabotaged: false };
        modifierSnapshot = snap;
        origQueueMicrotask(() => {
          if (modifierSnapshot === snap) restoreIfSabotaged(snap);
        });
      }
      return;
    }

    if (isPasteShortcut(e)) {
      if (modifierSnapshot && performance.now() - modifierSnapshot.ts < 5000) {
        restoreIfSabotaged(modifierSnapshot);
      }
      const target =
        getEditableTarget(e, true) ||
        (modifierSnapshot && modifierSnapshot.sabotaged ? modifierSnapshot.el : null);
      if (!target) return;

      const path = origComposedPath.call(e);
      if (hasPageListenerOnPath(path, ['keydown', 'keypress'])) {
        reportUnblocked('keydown-shortcut', target);
      }
      origStopImmediatePropagation.call(e);
      lastPasteKey = { target, ts: performance.now() };
    }
  }, true);

  // Bubble-phase keydown: immediately undo modifier sabotage synchronously before V arrives
  origAddEventListener.call(window, 'keydown', (e) => {
    if (!state.enabled) return;
    if (isModifierKey(e.key) && modifierSnapshot) {
      restoreIfSabotaged(modifierSnapshot);
    }
  }, false);

  // Capture-phase keypress
  origAddEventListener.call(window, 'keypress', (e) => {
    if (!state.enabled) return;
    if (isPasteShortcut(e)) {
      const target = getEditableTarget(e, true);
      if (!target) return;
      const path = origComposedPath.call(e);
      if (hasPageListenerOnPath(path, ['keypress'])) {
        reportUnblocked('keypress-shortcut', target);
      }
      origStopImmediatePropagation.call(e);
    }
  }, true);

  // Capture-phase keyup (stops keyup clearers like `if (ctrl && v) el.value = ''`)
  origAddEventListener.call(window, 'keyup', (e) => {
    if (!state.enabled) return;

    if (
      isPasteShortcut(e) ||
      ((isKeyV(e) || isKeyInsert(e)) && lastPasteKey && performance.now() - lastPasteKey.ts < 800)
    ) {
      const target = getEditableTarget(e, true) || (lastPasteKey && lastPasteKey.target);
      if (target) {
        const path = origComposedPath.call(e);
        if (hasPageListenerOnPath(path, ['keyup'])) {
          reportUnblocked('keyup-clear-guard', target);
        }
        origStopImmediatePropagation.call(e);
      }
      return;
    }

    if (isModifierKey(e.key) && modifierSnapshot) {
      const snap = modifierSnapshot;
      origQueueMicrotask(() => {
        if (modifierSnapshot === snap) modifierSnapshot = null;
      });
    }
  }, true);

  // ---------------------------------------------------------------------------
  // 9. Post-Paste Value-Reversion / Length-Delta Fallback
  // ---------------------------------------------------------------------------
  function yieldTask() {
    return new Promise((resolve) => {
      if (OrigMessageChannel) {
        try {
          const ch = new OrigMessageChannel();
          ch.port1.onmessage = () => resolve();
          ch.port2.postMessage(null);
          return;
        } catch (_) {}
      }
      origSetTimeout(resolve, 0);
    });
  }

  function normalizePastedText(target, rawText) {
    const normalized = String(rawText || '').replace(/\r\n?/g, '\n');
    if (target instanceof HTMLInputElement) {
      return normalized.replace(/\n/g, '');
    }
    return normalized;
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

  async function simulateIncrementalPaste(target, beforeVal, selStart, selEnd, inserted) {
    if (!target || !target.isConnected) return;
    reportUnblocked('value-reversion-fallback', target);

    const currentVal = getNativeValue(target);
    let prefix = '';
    let suffix = '';
    if (typeof selStart === 'number' && typeof selEnd === 'number') {
      prefix = beforeVal.slice(0, selStart);
      suffix = beforeVal.slice(selEnd);
    } else {
      prefix = currentVal === '' ? '' : beforeVal;
      suffix = '';
    }

    // If selection was non-empty and value reverted to beforeVal, delete selected range first
    if (
      typeof selStart === 'number' &&
      typeof selEnd === 'number' &&
      selEnd > selStart &&
      getNativeValue(target) === beforeVal
    ) {
      setNativeValue(target, prefix + suffix);
      safeSetCaret(target, prefix.length);
      origDispatchEvent.call(
        target,
        new InputEvent('input', {
          bubbles: true,
          cancelable: false,
          inputType: 'deleteContentBackward',
        })
      );
      await yieldTask();
    } else if (currentVal === '' && prefix.length > 0) {
      // If site cleared value to '', build from empty so length-delta stays <= 1
      prefix = '';
      suffix = '';
    }

    const maxLen = typeof target.maxLength === 'number' && target.maxLength >= 0 ? target.maxLength : Infinity;
    const chars = Array.from(inserted);
    const perCharLimit = 2000;
    let built = '';

    for (let i = 0; i < Math.min(chars.length, perCharLimit); i++) {
      const ch = chars[i];
      const nextVal = prefix + built + ch + suffix;
      if (nextVal.length > maxLen) break;

      origDispatchEvent.call(
        target,
        new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true })
      );
      origDispatchEvent.call(
        target,
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: ch,
        })
      );
      setNativeValue(target, nextVal);
      const caret = prefix.length + built.length + ch.length;
      safeSetCaret(target, caret);
      origDispatchEvent.call(
        target,
        new InputEvent('input', {
          bubbles: true,
          cancelable: false,
          inputType: 'insertText',
          data: ch,
        })
      );
      origDispatchEvent.call(
        target,
        new KeyboardEvent('keyup', { key: ch, bubbles: true, cancelable: true })
      );
      built += ch;
      await yieldTask();
    }

    if (chars.length > perCharLimit) {
      const rest = chars.slice(perCharLimit).join('');
      const nextVal = (prefix + built + rest + suffix).slice(0, maxLen);
      setNativeValue(target, nextVal);
      origDispatchEvent.call(
        target,
        new InputEvent('input', {
          bubbles: true,
          cancelable: false,
          inputType: 'insertText',
          data: rest,
        })
      );
    }

    origDispatchEvent.call(target, new Event('change', { bubbles: true }));
  }

  async function simulateContentEditablePaste(target, pastedText) {
    if (!target || !target.isConnected) return;
    reportUnblocked('contenteditable-fallback', target);
    try { origFocus.call(target); } catch (_) {}
    const chars = Array.from(pastedText);
    const limit = Math.min(chars.length, 2000);
    for (let i = 0; i < limit; i++) {
      try {
        origExecCommand.call(document, 'insertText', false, chars[i]);
      } catch (_) {
        break;
      }
      await yieldTask();
    }
  }

  const pendingGuards = new WeakMap();

  function cancelPendingGuard(target) {
    const prev = pendingGuards.get(target);
    if (!prev) return;
    prev.cancelled = true;
    for (const id of prev.timers) origClearTimeout(id);
    if (prev.cleanupKey) prev.cleanupKey();
    pendingGuards.delete(target);
  }

  function scheduleReversionGuard(target, snapshot) {
    cancelPendingGuard(target);

    const guard = {
      cancelled: false,
      fallbackRan: false,
      timers: [],
      cleanupKey: null,
    };

    const onUserKey = (ke) => {
      if (ke.isTrusted && !isPasteShortcut(ke) && !isModifierKey(ke.key)) {
        cancelPendingGuard(target);
      }
    };
    origAddEventListener.call(window, 'keydown', onUserKey, true);
    guard.cleanupKey = () => {
      origRemoveEventListener.call(window, 'keydown', onUserKey, true);
    };
    pendingGuards.set(target, guard);

    const check = () => {
      if (guard.cancelled || guard.fallbackRan || !state.enabled || !target.isConnected) return;

      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        const inserted = normalizePastedText(target, snapshot.pastedText);
        if (inserted.length === 0) return;

        if (
          target instanceof HTMLInputElement &&
          (target.type || '').toLowerCase() === 'number' &&
          !/^-?\d*\.?\d*([eE][+-]?\d+)?$/.test(inserted.trim())
        ) {
          return;
        }

        const maxLen = typeof target.maxLength === 'number' && target.maxLength >= 0 ? target.maxLength : Infinity;
        let expectedAfter;
        if (typeof snapshot.selStart === 'number' && typeof snapshot.selEnd === 'number') {
          const prefix = snapshot.beforeVal.slice(0, snapshot.selStart);
          const suffix = snapshot.beforeVal.slice(snapshot.selEnd);
          const avail = Math.max(0, maxLen - (prefix.length + suffix.length));
          expectedAfter = prefix + inserted.slice(0, avail) + suffix;
        } else {
          const avail = Math.max(0, maxLen - snapshot.beforeVal.length);
          expectedAfter = snapshot.beforeVal + inserted.slice(0, avail);
        }

        if (expectedAfter === snapshot.beforeVal) return;

        const currentVal = getNativeValue(target);
        if (currentVal !== expectedAfter && (currentVal === snapshot.beforeVal || currentVal === '')) {
          guard.fallbackRan = true;
          cancelPendingGuard(target);
          simulateIncrementalPaste(
            target,
            snapshot.beforeVal,
            snapshot.selStart,
            snapshot.selEnd,
            inserted
          );
        }
      } else if (target instanceof HTMLElement && target.isContentEditable) {
        if (snapshot.pastedText.length > 0 && target.textContent === snapshot.beforeText) {
          guard.fallbackRan = true;
          cancelPendingGuard(target);
          simulateContentEditablePaste(target, snapshot.pastedText);
        }
      }
    };

    guard.timers.push(origSetTimeout(check, 0));
    guard.timers.push(
      origSetTimeout(() => {
        check();
        cancelPendingGuard(target);
      }, 60)
    );
  }

  // ---------------------------------------------------------------------------
  // 10. Capture-Phase paste, beforeinput, and contextmenu Interception
  // ---------------------------------------------------------------------------
  origAddEventListener.call(window, 'paste', (e) => {
    if (!state.enabled) return;

    const target =
      getEditableTarget(e, true) ||
      (lastPasteKey && performance.now() - lastPasteKey.ts < 250 ? lastPasteKey.target : null);
    if (!target) return;

    let pastedText = '';
    try {
      const dt = origClipboardDataDesc && origClipboardDataDesc.get
        ? origClipboardDataDesc.get.call(e)
        : e.clipboardData;
      if (dt) pastedText = origGetData.call(dt, 'text/plain') || '';
    } catch (_) {}

    const path = origComposedPath.call(e);
    if (hasPageListenerOnPath(path, ['paste'])) {
      reportUnblocked('paste-event', target);
    }

    origStopImmediatePropagation.call(e);

    if (pastedText.length > 0) {
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        const sel = safeGetSelection(target);
        scheduleReversionGuard(target, {
          pastedText,
          beforeVal: getNativeValue(target),
          selStart: sel.start,
          selEnd: sel.end,
        });
      } else if (target instanceof HTMLElement && target.isContentEditable) {
        scheduleReversionGuard(target, {
          pastedText,
          beforeText: target.textContent || '',
        });
      }
    }
  }, true);

  origAddEventListener.call(window, 'beforeinput', (e) => {
    if (!state.enabled) return;
    const realType = getRealInputType(e);
    if (realType !== 'insertFromPaste' && realType !== 'insertFromPasteAsQuotation') return;

    const target = getEditableTarget(e, true);
    if (!target) return;

    const path = origComposedPath.call(e);
    if (hasPageListenerOnPath(path, ['beforeinput'])) {
      reportUnblocked('beforeinput-event', target);
    }
    origStopImmediatePropagation.call(e);
  }, true);

  origAddEventListener.call(window, 'contextmenu', (e) => {
    if (!state.enabled) return;
    const target = getEditableTarget(e, false);
    if (!target) return;

    const path = origComposedPath.call(e);
    if (hasPageListenerOnPath(path, ['contextmenu'])) {
      reportUnblocked('contextmenu-event', target);
    }
    origStopImmediatePropagation.call(e);
  }, true);
})();
