import { TIMING } from '../../shared/constants.js';

export function isModifierKey(key) {
  return key === 'Control' || key === 'Meta' || key === 'Shift';
}

export function createShortcutMatchers(natives) {
  function isKeyV(e) {
    const code = natives.getCode(e);
    if (code === 'KeyV') return true;
    const key = natives.getKey(e);
    if (typeof key === 'string' && natives.strToLowerCase(key) === 'v') return true;
    return natives.getKeyCode(e) === 86 || natives.getWhich(e) === 86;
  }

  function isKeyInsert(e) {
    const code = natives.getCode(e);
    if (code === 'Insert') return true;
    if (natives.getKey(e) === 'Insert') return true;
    return natives.getKeyCode(e) === 45 || natives.getWhich(e) === 45;
  }

  function isPasteShortcut(e) {
    if (!e) return false;
    const ctrl = natives.getCtrlKey(e);
    const alt = natives.getAltKey(e);
    const meta = natives.getMetaKey(e);
    const shift = natives.getShiftKey(e);
    // Ctrl+V or Ctrl+Shift+V (exclude AltGr where both ctrlKey and altKey are true)
    if (ctrl && !alt && !meta && isKeyV(e)) return true;
    // macOS Cmd+V, Cmd+Shift+V, Cmd+Option+Shift+V
    if (meta && !ctrl && (!alt || shift) && isKeyV(e)) return true;
    // Shift+Insert
    if (shift && !ctrl && !alt && !meta && isKeyInsert(e)) return true;
    return false;
  }

  return { isKeyV, isKeyInsert, isPasteShortcut };
}

export function createKeyboardGuard({
  natives,
  state,
  targetResolver,
  listenerTracker,
  matchers,
  reportUnblocked,
}) {
  const { isKeyV, isKeyInsert, isPasteShortcut } = matchers;
  let modifierSnapshot = null;
  let lastPasteKey = null;

  function restoreIfSabotaged(snap) {
    if (!state.enabled || !snap || !snap.el || !natives.getIsConnected(snap.el)) return false;
    const el = snap.el;
    const active = targetResolver.getDeepActiveElement(document);
    const wasBlurred =
      active !== el &&
      (active === null || active === natives.getDocBody(document) || active === natives.getDocElement(document));
    const becameRO = natives.isReadOnly(el);
    const becameDis = natives.isDisabled(el);

    if (becameRO || becameDis || wasBlurred) {
      if (becameRO) natives.setReadOnly(el, false);
      if (becameDis) natives.setDisabled(el, false);
      if (wasBlurred) {
        try {
          natives.focus(el);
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

  natives.addEventListener(
    window,
    'pointerdown',
    () => {
      modifierSnapshot = null;
    },
    true
  );

  natives.addEventListener(
    window,
    'mousedown',
    () => {
      modifierSnapshot = null;
    },
    true
  );

  natives.addEventListener(
    window,
    'focusin',
    (e) => {
      if (modifierSnapshot && modifierSnapshot.el) {
        const target = targetResolver.getEditableTarget(e, false);
        if (target && target !== modifierSnapshot.el) {
          modifierSnapshot = null;
        }
      }
    },
    true
  );

  // Capture-phase keydown
  natives.addEventListener(
    window,
    'keydown',
    (e) => {
      if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;

      const key = natives.getKey(e);
      if (isModifierKey(key)) {
        // Avoid snapshot & microtask churn on OS key-repeat while holding Shift/Ctrl/Meta
        if (natives.getRepeat(e)) return;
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
        if (modifierSnapshot && natives.perfNow() - modifierSnapshot.ts < TIMING.MODIFIER_SNAPSHOT_TTL_MS) {
          restoreIfSabotaged(modifierSnapshot);
        }
        const target =
          targetResolver.getEditableTarget(e, true) ||
          (modifierSnapshot && modifierSnapshot.sabotaged ? modifierSnapshot.el : null);
        if (!target) return;

        // Stop propagation BEFORE telemetry checks to prevent page getter sabotage
        natives.stopImmediatePropagation(e);
        lastPasteKey = { target, ts: natives.perfNow() };

        const path = natives.composedPath(e);
        if (listenerTracker.hasPageListenerOnPath(path, ['keydown', 'keypress'])) {
          reportUnblocked('keydown-shortcut', target);
        }
      } else {
        // Any non-paste, non-modifier keydown (e.g. Shift+A, Shift+Tab, Ctrl+Enter)
        // ends both the paste keyup guard window and any active modifier snapshot.
        if (lastPasteKey) lastPasteKey = null;
        if (modifierSnapshot) modifierSnapshot = null;
      }
    },
    true
  );

  // Bubble-phase keydown: immediately undo modifier sabotage synchronously before V arrives
  natives.addEventListener(
    window,
    'keydown',
    (e) => {
      if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
      if (isModifierKey(natives.getKey(e)) && modifierSnapshot) {
        restoreIfSabotaged(modifierSnapshot);
      }
    },
    false
  );

  // Capture-phase keypress
  natives.addEventListener(
    window,
    'keypress',
    (e) => {
      if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
      if (isPasteShortcut(e)) {
        const target = targetResolver.getEditableTarget(e, true);
        if (!target) return;
        natives.stopImmediatePropagation(e);
        const path = natives.composedPath(e);
        if (listenerTracker.hasPageListenerOnPath(path, ['keypress'])) {
          reportUnblocked('keypress-shortcut', target);
        }
      }
    },
    true
  );

  // Capture-phase keyup (stops keyup value clearers)
  natives.addEventListener(
    window,
    'keyup',
    (e) => {
      if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;

      if (
        isPasteShortcut(e) ||
        ((isKeyV(e) || isKeyInsert(e)) &&
          lastPasteKey &&
          natives.perfNow() - lastPasteKey.ts < TIMING.KEYUP_GUARD_TTL_MS)
      ) {
        const target =
          targetResolver.getEditableTarget(e, true) || (lastPasteKey && lastPasteKey.target);
        lastPasteKey = null;
        if (target) {
          natives.stopImmediatePropagation(e);
          const path = natives.composedPath(e);
          if (listenerTracker.hasPageListenerOnPath(path, ['keyup'])) {
            reportUnblocked('keyup-clear-guard', target);
          }
        }
        return;
      }

      if (isModifierKey(natives.getKey(e)) && modifierSnapshot) {
        const snap = modifierSnapshot;
        natives.queueMicrotask(() => {
          if (modifierSnapshot === snap) modifierSnapshot = null;
        });
      }
    },
    true
  );

  return {
    getLastPasteKey: () => lastPasteKey,
  };
}
