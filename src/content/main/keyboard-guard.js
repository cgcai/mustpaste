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
  guardState,
  targetResolver,
  listenerTracker,
  matchers,
  reportUnblocked,
}) {
  const { isKeyV, isKeyInsert, isPasteShortcut } = matchers;
  let modifierSnapshot = null;
  let rightClickSnapshot = null;
  let lastPasteKey = null;
  let pendingPasteModifierKeyup = null;
  let lastTrustedGestureTs = 0;

  function captureSabotageSnapshot(el) {
    const isInput = natives.isHTMLInputElement(el);
    const isTextArea = natives.isHTMLTextAreaElement(el);
    const isCE = natives.isHTMLElement(el) && natives.getIsContentEditable(el);
    const enabledFieldsets = [];
    const nonInertNodes = [];
    let cur = el;
    let depth = 0;
    while (cur && depth < 20) {
      depth += 1;
      if (natives.isHTMLElement(cur) && !natives.isInert(cur)) {
        natives.arrPush(nonInertNodes, cur);
      }
      if (natives.isHTMLFieldSetElement(cur) && !natives.isFieldSetDisabled(cur)) {
        natives.arrPush(enabledFieldsets, cur);
      }
      cur = natives.getParentNode(cur);
    }
    return {
      el,
      ts: natives.perfNow(),
      sabotaged: false,
      isInput,
      isTextArea,
      isCE,
      wasFocused: targetResolver.getDeepActiveElement(document) === el,
      origType: isInput ? natives.getInputType(el) : '',
      origMaxLength: isInput || isTextArea ? natives.getMaxLength(el) : Infinity,
      hadMaxLenAttr: isInput || isTextArea ? natives.hasAttribute(el, 'maxlength') : false,
      origMaxLenAttr: isInput || isTextArea ? natives.getAttribute(el, 'maxlength') : null,
      origCEAttr: isCE ? natives.getAttribute(el, 'contenteditable') : null,
      origUserModify: isCE ? natives.getStyleProp(el, '-webkit-user-modify') : '',
      origDisplay: natives.getStyleProp(el, 'display'),
      origVisibility: natives.getStyleProp(el, 'visibility'),
      origSel: isInput || isTextArea ? natives.safeGetSelection(el) : { start: null, end: null },
      enabledFieldsets,
      nonInertNodes,
    };
  }

  function restoreIfSabotaged(snap, technique) {
    if (!state.enabled || !snap || !snap.el || !natives.getIsConnected(snap.el)) return false;
    const el = snap.el;
    let restored = false;

    // 1. Restore inert on element or ancestors first so focus() and editing work again
    for (let i = 0; i < snap.nonInertNodes.length; i++) {
      const node = snap.nonInertNodes[i];
      if (natives.isInert(node)) {
        natives.setInert(node, false);
        restored = true;
      }
    }

    // 2. Restore disabled ancestor <fieldset>s
    for (let i = 0; i < snap.enabledFieldsets.length; i++) {
      const fs = snap.enabledFieldsets[i];
      if (natives.isFieldSetDisabled(fs)) {
        natives.setFieldSetDisabled(fs, false);
        restored = true;
      }
    }

    // 3. Restore input.type if flipped to a non-editable type (e.g., button / hidden)
    if (snap.isInput && natives.getInputType(el) !== snap.origType) {
      natives.setInputType(el, snap.origType);
      restored = true;
    }

    // 4. Restore readOnly / disabled on input / textarea
    if (natives.isReadOnly(el)) {
      natives.setReadOnly(el, false);
      restored = true;
    }
    if (natives.isDisabled(el)) {
      natives.setDisabled(el, false);
      restored = true;
    }

    // 5. Restore maxLength if shrunk during modifier/right-click trap
    if ((snap.isInput || snap.isTextArea) && natives.getMaxLength(el) < snap.origMaxLength) {
      natives.restoreMaxLength(el, snap.hadMaxLenAttr, snap.origMaxLenAttr);
      restored = true;
    }

    // 6. Restore contenteditable attribute / -webkit-user-modify if disabled
    if (snap.isCE) {
      const curUserModify = natives.getStyleProp(el, '-webkit-user-modify');
      if (curUserModify !== snap.origUserModify && curUserModify === 'read-only') {
        natives.setStyleProp(el, '-webkit-user-modify', snap.origUserModify);
        restored = true;
      }
      if (!natives.getIsContentEditable(el)) {
        try {
          if (snap.origCEAttr !== null) {
            natives.setAttribute(el, 'contenteditable', snap.origCEAttr);
          } else {
            natives.removeAttribute(el, 'contenteditable');
          }
          if (!natives.getIsContentEditable(el)) {
            natives.setAttribute(el, 'contenteditable', 'true');
          }
          restored = true;
        } catch (_) {}
      }
    }

    // 6b. Restore inline display:none / visibility:hidden hiding traps before focusing
    const curDisplay = natives.getStyleProp(el, 'display');
    if (curDisplay === 'none' && snap.origDisplay !== 'none') {
      natives.setStyleProp(el, 'display', snap.origDisplay);
      restored = true;
    }
    const curVisibility = natives.getStyleProp(el, 'visibility');
    if (curVisibility === 'hidden' && snap.origVisibility !== 'hidden') {
      natives.setStyleProp(el, 'visibility', snap.origVisibility);
      restored = true;
    }

    // 7. Restore focus (catches blur() AND decoy button / hidden input focus steals)
    const active = targetResolver.getDeepActiveElement(document);
    if (snap.wasFocused && active !== el) {
      try {
        natives.focus(el);
        if (snap.origSel.start !== null && snap.origSel.end !== null) {
          natives.safeSetSelection(el, snap.origSel.start, snap.origSel.end);
        }
      } catch (_) {}
      restored = true;
    }

    if (restored) {
      if (!snap.sabotaged) {
        snap.sabotaged = true;
        reportUnblocked(technique || 'modifier-trap', el);
      }
      return true;
    }
    return false;
  }

  guardState.getProtectedClipboardTarget = () =>
    (modifierSnapshot && modifierSnapshot.el) ||
    (rightClickSnapshot && rightClickSnapshot.el) ||
    null;

  guardState.getModifierHoldingTarget = () => {
    if (
      modifierSnapshot &&
      modifierSnapshot.el &&
      natives.perfNow() - modifierSnapshot.ts < TIMING.MODIFIER_SNAPSHOT_TTL_MS
    ) {
      return modifierSnapshot.el;
    }
    return null;
  };

  // Capture/bubble right-click sabotage protection & non-right-click snapshot clearing
  function onPointerOrMouseDownCapture(e) {
    if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
    lastTrustedGestureTs = natives.perfNow();
    if (natives.getMouseButton(e) === 2) {
      const target = targetResolver.getEditableTarget(e, false);
      if (target && !natives.isReadOnly(target) && !natives.isDisabled(target)) {
        const snap = captureSabotageSnapshot(target);
        rightClickSnapshot = snap;
        guardState.inRightClick = true;
        natives.queueMicrotask(() => {
          guardState.inRightClick = false;
          if (rightClickSnapshot === snap) restoreIfSabotaged(snap, 'rightclick-guard');
        });
      }
      return;
    }
    modifierSnapshot = null;
    rightClickSnapshot = null;
    pendingPasteModifierKeyup = null;
  }

  function onPointerOrMouseDownBubble(e) {
    if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
    if (natives.getMouseButton(e) === 2 && rightClickSnapshot) {
      guardState.inRightClick = false;
      restoreIfSabotaged(rightClickSnapshot, 'rightclick-guard');
    }
  }

  // Protect clipboard from being wiped synchronously inside editable focus/focusin handlers
  // ONLY when triggered by a recent trusted user pointer/key gesture (prevents gestureless focus() telemetry forgery).
  function hasRecentTrustedGesture() {
    return lastTrustedGestureTs > 0 && natives.perfNow() - lastTrustedGestureTs < 1000;
  }

  function onFocusInCapture(e) {
    if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
    const target = targetResolver.getEditableTarget(e, false);
    if (target && hasRecentTrustedGesture()) {
      guardState.inEditableFocus = true;
      natives.queueMicrotask(() => {
        guardState.inEditableFocus = false;
      });
    }
    // Do NOT clear modifierSnapshot when focus was programmatically stolen during modifier keydown
    if (
      !guardState.inModifierKeydown &&
      modifierSnapshot &&
      modifierSnapshot.el &&
      target &&
      target !== modifierSnapshot.el
    ) {
      // Only clear if modifier snapshot has expired (otherwise active modifier key hold may be under decoy attack)
      if (natives.perfNow() - modifierSnapshot.ts >= TIMING.MODIFIER_SNAPSHOT_TTL_MS) {
        modifierSnapshot = null;
      }
    }
  }

  function onFocusInBubble() {
    guardState.inEditableFocus = false;
  }

  function onFocusCapture(e) {
    if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
    if (hasRecentTrustedGesture() && targetResolver.getEditableTarget(e, false)) {
      guardState.inEditableFocus = true;
      natives.queueMicrotask(() => {
        guardState.inEditableFocus = false;
      });
    }
  }

  // Capture-phase keydown
  function onKeyDownCapture(e) {
    if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
    lastTrustedGestureTs = natives.perfNow();

    const key = natives.getKey(e);
    if (isModifierKey(key)) {
      // Avoid snapshot & microtask churn on OS key-repeat while holding Shift/Ctrl/Meta
      if (natives.getRepeat(e)) return;
      const el = targetResolver.getEditableTarget(e, false);
      if (el && !natives.isReadOnly(el) && !natives.isDisabled(el)) {
        const snap = captureSabotageSnapshot(el);
        modifierSnapshot = snap;
        guardState.inModifierKeydown = true;
        natives.queueMicrotask(() => {
          guardState.inModifierKeydown = false;
          if (modifierSnapshot === snap) restoreIfSabotaged(snap, 'modifier-trap');
        });
      }
      return;
    }

    if (isPasteShortcut(e)) {
      if (
        modifierSnapshot &&
        natives.perfNow() - modifierSnapshot.ts < TIMING.MODIFIER_SNAPSHOT_TTL_MS
      ) {
        restoreIfSabotaged(modifierSnapshot, 'modifier-trap');
      }
      const target =
        targetResolver.getEditableTarget(e, true) ||
        (modifierSnapshot && modifierSnapshot.sabotaged ? modifierSnapshot.el : null);
      if (!target) return;

      // Stop propagation BEFORE telemetry checks to prevent page getter sabotage
      natives.stopImmediatePropagation(e);
      const nowTs = natives.perfNow();
      lastPasteKey = { target, ts: nowTs };
      pendingPasteModifierKeyup = { target, ts: nowTs };

      const path = natives.composedPath(e);
      if (listenerTracker.hasPageListenerOnPath(path, ['keydown', 'keypress'])) {
        reportUnblocked('keydown-shortcut', target);
      }
    } else {
      // Any non-paste, non-modifier keydown (e.g. Ctrl+C, Ctrl+X, Shift+Tab, Ctrl+Enter)
      // ends paste/modifier guard windows immediately so normal shortcuts are untouched.
      if (lastPasteKey) lastPasteKey = null;
      if (modifierSnapshot) modifierSnapshot = null;
      if (pendingPasteModifierKeyup) pendingPasteModifierKeyup = null;
      guardState.inModifierKeydown = false;
      guardState.pasteWindowUntil = 0;
    }
  }

  // Bubble-phase keydown: immediately undo modifier sabotage synchronously before V arrives
  function onKeyDownBubble(e) {
    if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
    if (isModifierKey(natives.getKey(e))) {
      guardState.inModifierKeydown = false;
      if (modifierSnapshot) {
        restoreIfSabotaged(modifierSnapshot, 'modifier-trap');
      }
    }
  }

  // Capture-phase keypress
  function onKeyPressCapture(e) {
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
  }

  // Capture-phase keyup (stops both V/Insert keyup clearers and modifier-release keyup clearers)
  function onKeyUpCapture(e) {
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

    if (isModifierKey(natives.getKey(e))) {
      guardState.inModifierKeydown = false;
      if (
        pendingPasteModifierKeyup &&
        natives.perfNow() - pendingPasteModifierKeyup.ts < TIMING.MODIFIER_SNAPSHOT_TTL_MS
      ) {
        const target =
          targetResolver.getEditableTarget(e, true) || pendingPasteModifierKeyup.target;
        pendingPasteModifierKeyup = null;
        if (target) {
          natives.stopImmediatePropagation(e);
          const path = natives.composedPath(e);
          if (listenerTracker.hasPageListenerOnPath(path, ['keyup'])) {
            reportUnblocked('keyup-clear-guard', target);
          }
        }
      }
      if (modifierSnapshot) {
        const snap = modifierSnapshot;
        natives.queueMicrotask(() => {
          if (modifierSnapshot === snap) modifierSnapshot = null;
        });
      }
    }
  }

  function attachWindowListeners() {
    natives.addEventListener(window, 'pointerdown', onPointerOrMouseDownCapture, true);
    natives.addEventListener(window, 'pointerdown', onPointerOrMouseDownBubble, false);
    natives.addEventListener(window, 'mousedown', onPointerOrMouseDownCapture, true);
    natives.addEventListener(window, 'mousedown', onPointerOrMouseDownBubble, false);
    natives.addEventListener(window, 'focusin', onFocusInCapture, true);
    natives.addEventListener(window, 'focusin', onFocusInBubble, false);
    natives.addEventListener(window, 'focus', onFocusCapture, true);
    natives.addEventListener(window, 'keydown', onKeyDownCapture, true);
    natives.addEventListener(window, 'keydown', onKeyDownBubble, false);
    natives.addEventListener(window, 'keypress', onKeyPressCapture, true);
    natives.addEventListener(window, 'keyup', onKeyUpCapture, true);
  }

  attachWindowListeners();

  return {
    getLastPasteKey: () => lastPasteKey,
    reattachWindowListeners: attachWindowListeners,
    restorePendingRightClick: () => {
      if (rightClickSnapshot) {
        restoreIfSabotaged(rightClickSnapshot, 'rightclick-guard');
      }
    },
    restorePendingModifier: () => {
      if (
        modifierSnapshot &&
        natives.perfNow() - modifierSnapshot.ts < TIMING.MODIFIER_SNAPSHOT_TTL_MS
      ) {
        restoreIfSabotaged(modifierSnapshot, 'modifier-trap');
      }
    },
  };
}
