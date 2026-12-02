export function isKeyV(e) {
  return (
    e.code === 'KeyV' ||
    (typeof e.key === 'string' && e.key.toLowerCase() === 'v') ||
    e.keyCode === 86 ||
    e.which === 86
  );
}

export function isKeyInsert(e) {
  return (
    e.code === 'Insert' ||
    e.key === 'Insert' ||
    e.keyCode === 45 ||
    e.which === 45
  );
}

export function isModifierKey(key) {
  return key === 'Control' || key === 'Meta' || key === 'Shift';
}

export function isPasteShortcut(e) {
  if (!e) return false;
  // Ctrl+V or Ctrl+Shift+V (exclude AltGr where both ctrlKey and altKey are true)
  if (e.ctrlKey && !e.altKey && !e.metaKey && isKeyV(e)) return true;
  // macOS Cmd+V, Cmd+Shift+V, Cmd+Option+Shift+V
  if (e.metaKey && !e.ctrlKey && (!e.altKey || e.shiftKey) && isKeyV(e)) return true;
  // Shift+Insert
  if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && isKeyInsert(e)) return true;
  return false;
}

export function createKeyboardGuard({
  natives,
  state,
  targetResolver,
  listenerTracker,
  reportUnblocked,
}) {
  let modifierSnapshot = null;
  let lastPasteKey = null;

  function restoreIfSabotaged(snap) {
    if (!state.enabled || !snap || !snap.el || !snap.el.isConnected) return false;
    const el = snap.el;
    const active = targetResolver.getDeepActiveElement(document);
    const wasBlurred =
      active !== el &&
      (active === null || active === document.body || active === document.documentElement);
    const becameRO = natives.isReadOnly(el);
    const becameDis = natives.isDisabled(el);

    if (becameRO || becameDis || wasBlurred) {
      if (becameRO) natives.setReadOnly(el, false);
      if (becameDis) natives.setDisabled(el, false);
      if (wasBlurred) {
        try {
          natives.focus.call(el);
        } catch (_) {}
      }
      if (!snap.sabotaged) {
        snap.sabotaged = true;
        reportUnblocked('modifier-trap', el);
      }
      return true;
    }
    return false;
  }

  natives.addEventListener.call(window, 'pointerdown', () => {
    modifierSnapshot = null;
  }, true);

  natives.addEventListener.call(window, 'mousedown', () => {
    modifierSnapshot = null;
  }, true);

  natives.addEventListener.call(window, 'focusin', (e) => {
    if (modifierSnapshot && modifierSnapshot.el) {
      const target = targetResolver.getEditableTarget(e, false);
      if (target && target !== modifierSnapshot.el) {
        modifierSnapshot = null;
      }
    }
  }, true);

  // Capture-phase keydown
  natives.addEventListener.call(window, 'keydown', (e) => {
    if (!state.enabled || !e.isTrusted) return;

    if (isModifierKey(e.key)) {
      const el = targetResolver.getEditableTarget(e, false);
      if (el && !natives.isReadOnly(el) && !natives.isDisabled(el)) {
        const snap = { el, ts: natives.perfNow(), sabotaged: false };
        modifierSnapshot = snap;
        natives.queueMicrotask(() => {
          if (modifierSnapshot === snap) restoreIfSabotaged(snap);
        });
      }
      return;
    }

    if (isPasteShortcut(e)) {
      if (modifierSnapshot && natives.perfNow() - modifierSnapshot.ts < 5000) {
        restoreIfSabotaged(modifierSnapshot);
      }
      const target =
        targetResolver.getEditableTarget(e, true) ||
        (modifierSnapshot && modifierSnapshot.sabotaged ? modifierSnapshot.el : null);
      if (!target) return;

      const path = natives.composedPath.call(e);
      if (listenerTracker.hasPageListenerOnPath(path, ['keydown', 'keypress'])) {
        reportUnblocked('keydown-shortcut', target);
      }
      natives.stopImmediatePropagation.call(e);
      lastPasteKey = { target, ts: natives.perfNow() };
    }
  }, true);

  // Bubble-phase keydown: immediately undo modifier sabotage synchronously before V arrives
  natives.addEventListener.call(window, 'keydown', (e) => {
    if (!state.enabled || !e.isTrusted) return;
    if (isModifierKey(e.key) && modifierSnapshot) {
      restoreIfSabotaged(modifierSnapshot);
    }
  }, false);

  // Capture-phase keypress
  natives.addEventListener.call(window, 'keypress', (e) => {
    if (!state.enabled || !e.isTrusted) return;
    if (isPasteShortcut(e)) {
      const target = targetResolver.getEditableTarget(e, true);
      if (!target) return;
      const path = natives.composedPath.call(e);
      if (listenerTracker.hasPageListenerOnPath(path, ['keypress'])) {
        reportUnblocked('keypress-shortcut', target);
      }
      natives.stopImmediatePropagation.call(e);
    }
  }, true);

  // Capture-phase keyup (stops keyup value clearers)
  natives.addEventListener.call(window, 'keyup', (e) => {
    if (!state.enabled || !e.isTrusted) return;

    if (
      isPasteShortcut(e) ||
      ((isKeyV(e) || isKeyInsert(e)) &&
        lastPasteKey &&
        natives.perfNow() - lastPasteKey.ts < 800)
    ) {
      const target =
        targetResolver.getEditableTarget(e, true) || (lastPasteKey && lastPasteKey.target);
      if (target) {
        const path = natives.composedPath.call(e);
        if (listenerTracker.hasPageListenerOnPath(path, ['keyup'])) {
          reportUnblocked('keyup-clear-guard', target);
        }
        natives.stopImmediatePropagation.call(e);
      }
      return;
    }

    if (isModifierKey(e.key) && modifierSnapshot) {
      const snap = modifierSnapshot;
      natives.queueMicrotask(() => {
        if (modifierSnapshot === snap) modifierSnapshot = null;
      });
    }
  }, true);

  return {
    getLastPasteKey: () => lastPasteKey,
  };
}
