import { TIMING } from '../../shared/constants.js';
import { isNumericString, normalizePastedText, sliceCodePoints } from './text-utils.js';

const PER_CHAR_LIMIT = 2000;
const DEBOUNCE_PACED_MAX_CHARS = 64;
const CADENCE_BACKOFF_STEPS_MS = [20, 40, 80];
const MAX_RETRIES_PER_CHAR = 3;

export function createReversionGuard({
  natives,
  state,
  guardState,
  targetResolver,
  isPasteShortcut,
  isModifierKey,
  reportUnblocked,
}) {
  // Reuse a single lazy MessageChannel with a FIFO queue (avoids leaking per-char MessagePorts)
  let yieldChannel = null;
  const yieldQueue = [];

  function yieldTask() {
    return new natives.PromiseCtor((resolve) => {
      if (natives.MessageChannelCtor && natives.portPostMessage && natives.portSetOnMessage) {
        try {
          if (!yieldChannel) {
            const ch = new natives.MessageChannelCtor();
            natives.portSetOnMessage(ch.port1, () => {
              const fn = natives.arrShift(yieldQueue);
              if (fn) fn();
            });
            yieldChannel = ch;
          }
          natives.arrPush(yieldQueue, resolve);
          try {
            natives.portPostMessage(yieldChannel.port2, null);
            return;
          } catch (_) {
            natives.arrPop(yieldQueue);
            yieldChannel = null;
          }
        } catch (_) {
          yieldChannel = null;
        }
      }
      natives.setTimeout(resolve, 0);
    });
  }

  function waitDelay(ms) {
    if (ms <= 0) return yieldTask();
    return new natives.PromiseCtor((resolve) => {
      natives.setTimeout(resolve, ms);
    });
  }

  const pendingGuards = new natives.WeakMapCtor();
  const activeRuns = new natives.WeakMapCtor();
  const trackedTargets = new natives.SetCtor();

  function isPointerEventOutsideTarget(pe, target) {
    if (!natives.getEventType(pe) || pe.isTrusted !== true) return false;
    try {
      const path = natives.composedPath(pe) || [];
      for (let i = 0; i < path.length; i++) {
        const node = path[i];
        if (node === target) return false;
        if (natives.isElement(target) && natives.isElement(node)) {
          try {
            if (natives.containsNode(target, node)) return false;
          } catch (_) {}
        }
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function untrackIfIdle(target) {
    if (!natives.weakMapGet(pendingGuards, target) && !natives.weakMapGet(activeRuns, target)) {
      natives.setDelete(trackedTargets, target);
    }
  }

  function cancelActiveRun(target) {
    const run = natives.weakMapGet(activeRuns, target);
    if (!run) return;
    run.cancelled = true;
    if (run.cleanupKey) run.cleanupKey();
    natives.weakMapDelete(activeRuns, target);
    untrackIfIdle(target);
  }

  function startActiveRun(target) {
    cancelActiveRun(target);
    const run = { cancelled: false, cleanupKey: null };
    const onUserKey = (ke) => {
      if (
        natives.getEventType(ke) &&
        ke.isTrusted === true &&
        !isPasteShortcut(ke) &&
        !isModifierKey(natives.getKey(ke))
      ) {
        cancelActiveRun(target);
      }
    };
    const onOutsidePointer = (pe) => {
      if (isPointerEventOutsideTarget(pe, target)) {
        cancelActiveRun(target);
      }
    };
    natives.addEventListener(window, 'keydown', onUserKey, true);
    natives.addEventListener(window, 'pointerdown', onOutsidePointer, true);
    natives.addEventListener(window, 'mousedown', onOutsidePointer, true);
    run.cleanupKey = () => {
      natives.removeEventListener(window, 'keydown', onUserKey, true);
      natives.removeEventListener(window, 'pointerdown', onOutsidePointer, true);
      natives.removeEventListener(window, 'mousedown', onOutsidePointer, true);
    };
    natives.weakMapSet(activeRuns, target, run);
    natives.setAdd(trackedTargets, target);
    return run;
  }

  function restoreContentEditableIfDisabled(target, origCEAttr, origUserModify) {
    if (!natives.isHTMLElement(target)) return;
    const curUm = natives.getStyleProp(target, '-webkit-user-modify');
    if (curUm === 'read-only' && curUm !== origUserModify) {
      natives.setStyleProp(target, '-webkit-user-modify', origUserModify || '');
    }
    if (!natives.getIsContentEditable(target)) {
      try {
        if (origCEAttr !== null && origCEAttr !== undefined) {
          natives.setAttribute(target, 'contenteditable', origCEAttr);
        } else {
          natives.removeAttribute(target, 'contenteditable');
        }
        if (!natives.getIsContentEditable(target)) {
          natives.setAttribute(target, 'contenteditable', 'true');
        }
      } catch (_) {}
    }
  }

  function isSelectionInsideTarget(target) {
    const root = natives.getRootNode(target);
    if (natives.isShadowRoot(root)) {
      const srAnchor = natives.getSelectionAnchorNode(root);
      if (srAnchor) {
        if (srAnchor === target) return true;
        try {
          if (natives.containsNode(target, srAnchor)) return true;
        } catch (_) {}
        return false;
      }
      const deepActive = targetResolver.getDeepActiveElement(document);
      if (deepActive === target) return true;
      try {
        return Boolean(deepActive && natives.containsNode(target, deepActive));
      } catch (_) {
        return false;
      }
    }

    const anchor = natives.getSelectionAnchorNode(document);
    if (anchor) {
      if (anchor === target) return true;
      try {
        if (natives.containsNode(target, anchor)) return true;
      } catch (_) {}
      return false;
    }
    const deepActive = targetResolver.getDeepActiveElement(document);
    if (deepActive === target) return true;
    try {
      return Boolean(deepActive && natives.containsNode(target, deepActive));
    } catch (_) {
      return false;
    }
  }

  function nextCadenceDelay(currentDelayMs) {
    for (let i = 0; i < CADENCE_BACKOFF_STEPS_MS.length; i++) {
      if (CADENCE_BACKOFF_STEPS_MS[i] > currentDelayMs) {
        return CADENCE_BACKOFF_STEPS_MS[i];
      }
    }
    return CADENCE_BACKOFF_STEPS_MS[CADENCE_BACKOFF_STEPS_MS.length - 1];
  }

  async function simulateIncrementalPaste(
    target,
    beforeVal,
    selStart,
    selEnd,
    inserted,
    startCharIndex = 0,
    initialBuilt = '',
    initialCadenceDelayMs = 0,
    delayedRevertElapsedMs = 0,
    wasSensitive = false
  ) {
    if (!state.enabled || !target || !natives.getIsConnected(target)) return;
    const run = startActiveRun(target);
    if (initialCadenceDelayMs === 0) {
      reportUnblocked('value-reversion-fallback', target);
    }

    try {
      // Re-check sensitivity dynamically on every emit AND honor paste-time snapshot so
      // hostile page JS flipping inp.type = 'text' on input can NEVER downgrade password hygiene.
      const isTargetSensitive = () =>
        Boolean(wasSensitive) || natives.isSensitiveInput(target);
      const currentVal = natives.getNativeValue(target);
      let prefix = '';
      let suffix = '';
      if (typeof selStart === 'number' && typeof selEnd === 'number') {
        prefix = natives.strSlice(beforeVal, 0, selStart);
        suffix = natives.strSlice(beforeVal, selEnd);
      } else {
        prefix = currentVal === '' ? '' : beforeVal;
        suffix = '';
      }

      // If selection was non-empty and value reverted to beforeVal, delete selected range first
      if (
        startCharIndex === 0 &&
        typeof selStart === 'number' &&
        typeof selEnd === 'number' &&
        selEnd > selStart &&
        natives.getNativeValue(target) === beforeVal
      ) {
        natives.setNativeValue(target, prefix + suffix);
        natives.safeSetCaret(target, prefix.length);
        natives.dispatchEvent(
          target,
          new natives.InputEventCtor('input', {
            bubbles: true,
            cancelable: false,
            inputType: 'deleteContentBackward',
          })
        );
        await yieldTask();
      } else if (startCharIndex === 0 && currentVal === '' && prefix.length > 0) {
        prefix = '';
        suffix = '';
      } else if (
        startCharIndex === 0 &&
        currentVal !== beforeVal &&
        prefix.length > currentVal.length
      ) {
        // E.g. form.reset() reset value to a shorter defaultValue: grow prefix incrementally
        // so length-delta validators accept rebuilding the user's pre-existing prefix.
        const prefixChars = sliceCodePoints(prefix, PER_CHAR_LIMIT, natives).chars;
        let rebuiltPrefix = '';
        for (let pIdx = 0; pIdx < prefixChars.length; pIdx++) {
          if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;
          rebuiltPrefix += prefixChars[pIdx];
          if (rebuiltPrefix.length > currentVal.length) {
            const sensitiveNow = isTargetSensitive();
            natives.setNativeValue(target, rebuiltPrefix + suffix);
            natives.safeSetCaret(target, rebuiltPrefix.length);
            natives.dispatchEvent(
              target,
              new natives.InputEventCtor('input', {
                bubbles: true,
                cancelable: false,
                inputType: 'insertText',
                data: sensitiveNow ? null : prefixChars[pIdx],
              })
            );
            await yieldTask();
          }
        }
      }

      const maxLen = natives.getMaxLength(target);
      const { chars, rest } = sliceCodePoints(inserted, PER_CHAR_LIMIT, natives);
      let built = initialBuilt;
      let cadenceDelayMs = initialCadenceDelayMs;
      let anyCharAccepted = startCharIndex > 0;

      for (let i = startCharIndex; i < chars.length; i++) {
        if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;
        const ch = chars[i];
        const nextVal = prefix + built + ch + suffix;
        if (nextVal.length > maxLen) break;

        let accepted = false;
        let retries = 0;

        while (!accepted && retries <= MAX_RETRIES_PER_CHAR) {
          if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;
          if (natives.isReadOnly(target)) natives.setReadOnly(target, false);
          if (natives.isDisabled(target)) natives.setDisabled(target, false);

          const beforeStepVal = natives.getNativeValue(target);
          const sensitiveNow = isTargetSensitive();

          // M3 / SEC-05 Fix: never broadcast plaintext secret chars via bubbling keydown/keyup or InputEvent.data.
          // For password/masked inputs, dispatch a non-bubbling, zero-plaintext 'Unidentified' key event directly on target.
          natives.dispatchEvent(
            target,
            new natives.KeyboardEventCtor('keydown', {
              key: sensitiveNow ? 'Unidentified' : ch,
              bubbles: !sensitiveNow,
              cancelable: true,
            })
          );
          natives.dispatchEvent(
            target,
            new natives.InputEventCtor('beforeinput', {
              bubbles: true,
              cancelable: true,
              inputType: 'insertText',
              data: sensitiveNow ? null : ch,
            })
          );
          natives.setNativeValue(target, nextVal);
          natives.safeSetCaret(target, prefix.length + built.length + ch.length);
          natives.dispatchEvent(
            target,
            new natives.InputEventCtor('input', {
              bubbles: true,
              cancelable: false,
              inputType: 'insertText',
              data: sensitiveNow ? null : ch,
            })
          );
          natives.dispatchEvent(
            target,
            new natives.KeyboardEventCtor('keyup', {
              key: sensitiveNow ? 'Unidentified' : ch,
              bubbles: !sensitiveNow,
              cancelable: true,
            })
          );

          await yieldTask();
          if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;

          const afterStepVal = natives.getNativeValue(target);
          if (afterStepVal !== beforeStepVal) {
            accepted = true;
            anyCharAccepted = true;
            break;
          }

          // Character was reverted! Only adapt cadence when a previous char succeeded
          // (classic inter-keystroke speed gate) or on first retry for cooldowns.
          if (!anyCharAccepted && retries >= 1) break;
          retries += 1;
          if (retries > MAX_RETRIES_PER_CHAR) break;
          cadenceDelayMs = nextCadenceDelay(cadenceDelayMs);
          await waitDelay(cadenceDelayMs);
        }

        if (accepted) {
          built += ch;
        }
        if (cadenceDelayMs > 0 && i + 1 < chars.length) {
          await waitDelay(cadenceDelayMs);
        }
      }

      if (!run.cancelled && state.enabled && natives.getIsConnected(target) && rest.length > 0) {
        const avail = natives.mathMax(0, maxLen - (prefix.length + built.length + suffix.length));
        if (avail > 0) {
          const tail = natives.strSlice(rest, 0, avail);
          const nextVal = prefix + built + tail + suffix;
          const sensitiveNow = isTargetSensitive();
          natives.setNativeValue(target, nextVal);
          natives.safeSetCaret(target, prefix.length + built.length + tail.length);
          natives.dispatchEvent(
            target,
            new natives.InputEventCtor('input', {
              bubbles: true,
              cancelable: false,
              inputType: 'insertText',
              data: sensitiveNow ? null : tail,
            })
          );
        }
      }

      if (!run.cancelled && state.enabled && natives.getIsConnected(target)) {
        natives.dispatchEvent(target, new natives.EventCtor('change', { bubbles: true }));
      }

      // If this fallback was triggered by a delayed/debounced validator (e.g., 150ms debounce or
      // multi-rAF accumulator), verify once after the validator window whether our fast burst was
      // reverted as a single batch; if so, replay once at the measured per-step debounce pace.
      if (
        !run.cancelled &&
        state.enabled &&
        natives.getIsConnected(target) &&
        initialCadenceDelayMs === 0 &&
        delayedRevertElapsedMs >= 40 &&
        chars.length <= DEBOUNCE_PACED_MAX_CHARS &&
        rest.length === 0
      ) {
        const verifyWaitMs = natives.mathMin(360, natives.mathCeil(delayedRevertElapsedMs) + 45);
        await waitDelay(verifyWaitMs);
        if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;
        const postVal = natives.getNativeValue(target);
        const expectedNow = prefix + built + suffix;
        if (postVal !== expectedNow && (postVal === beforeVal || postVal === '')) {
          const pacedStepMs = natives.mathMin(
            220,
            natives.mathMax(95, natives.mathCeil(delayedRevertElapsedMs) + 15)
          );
          if (natives.weakMapGet(activeRuns, target) === run) {
            cancelActiveRun(target);
          }
          await simulateIncrementalPaste(
            target,
            beforeVal,
            selStart,
            selEnd,
            inserted,
            0,
            '',
            pacedStepMs,
            0,
            wasSensitive
          );
          return;
        }
      }
    } finally {
      if (natives.weakMapGet(activeRuns, target) === run) {
        cancelActiveRun(target);
      }
    }
  }

  async function simulateContentEditablePaste(
    target,
    pastedText,
    origCEAttr = null,
    origUserModify = ''
  ) {
    if (!state.enabled || !target || !natives.getIsConnected(target)) return;
    const run = startActiveRun(target);
    reportUnblocked('contenteditable-fallback', target);

    try {
      restoreContentEditableIfDisabled(target, origCEAttr, origUserModify);
      try {
        natives.focus(target);
      } catch (_) {}
      const { chars, rest } = sliceCodePoints(pastedText, PER_CHAR_LIMIT, natives);
      let cadenceDelayMs = 0;

      for (let i = 0; i < chars.length; i++) {
        if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;
        restoreContentEditableIfDisabled(target, origCEAttr, origUserModify);
        // M3 Security Fix: abort immediately if focus/selection drifted out of target
        if (!isSelectionInsideTarget(target)) return;

        let accepted = false;
        let retries = 0;

        while (!accepted && retries <= MAX_RETRIES_PER_CHAR) {
          if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;
          restoreContentEditableIfDisabled(target, origCEAttr, origUserModify);
          if (!isSelectionInsideTarget(target)) return;

          const beforeStepText = natives.getTextContent(target);
          guardState.inSyntheticCeInsert = true;
          try {
            natives.execCommand(document, 'insertText', false, chars[i]);
          } catch (_) {
            guardState.inSyntheticCeInsert = false;
            return;
          }
          guardState.inSyntheticCeInsert = false;

          await yieldTask();
          if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;

          const afterStepText = natives.getTextContent(target);
          if (afterStepText !== beforeStepText) {
            accepted = true;
            break;
          }

          retries += 1;
          if (retries > MAX_RETRIES_PER_CHAR) break;
          // Overwriting textContent resets caret to offset 0; restore caret to end before retry
          natives.collapseSelectionToEnd(target);
          cadenceDelayMs = nextCadenceDelay(cadenceDelayMs);
          await waitDelay(cadenceDelayMs);
        }

        if (cadenceDelayMs > 0 && i + 1 < chars.length) {
          await waitDelay(cadenceDelayMs);
        }
      }
      if (
        !run.cancelled &&
        state.enabled &&
        natives.getIsConnected(target) &&
        rest.length > 0 &&
        isSelectionInsideTarget(target)
      ) {
        restoreContentEditableIfDisabled(target, origCEAttr, origUserModify);
        guardState.inSyntheticCeInsert = true;
        try {
          natives.execCommand(document, 'insertText', false, rest);
        } catch (_) {
        } finally {
          guardState.inSyntheticCeInsert = false;
        }
      }
    } finally {
      if (natives.weakMapGet(activeRuns, target) === run) {
        cancelActiveRun(target);
      }
    }
  }

  function cancelPendingGuard(target) {
    const prev = natives.weakMapGet(pendingGuards, target);
    if (!prev) return;
    prev.cancelled = true;
    for (let i = 0; i < prev.timers.length; i++) {
      natives.clearTimeout(prev.timers[i]);
    }
    if (prev.cleanupKey) prev.cleanupKey();
    // Clear sensitive pasted text from closure memory immediately
    if (prev.snapshot) {
      prev.snapshot.pastedText = '';
      prev.snapshot.beforeVal = '';
      prev.snapshot.defaultVal = '';
      prev.snapshot.beforeText = '';
    }
    natives.weakMapDelete(pendingGuards, target);
    untrackIfIdle(target);
  }

  function cancelAll() {
    const items = [];
    if (natives.setForEach) {
      natives.setForEach(trackedTargets, (t) => {
        natives.arrPush(items, t);
      });
    }
    for (let i = 0; i < items.length; i++) {
      cancelPendingGuard(items[i]);
      cancelActiveRun(items[i]);
    }
    if (natives.setClear) {
      natives.setClear(trackedTargets);
    }
  }

  natives.addEventListener(window, 'pagehide', cancelAll, true);

  function scheduleReversionGuard(target, snapshot) {
    cancelPendingGuard(target);
    cancelActiveRun(target);

    const pasteTs = natives.perfNow();
    const guard = {
      cancelled: false,
      fallbackRan: false,
      timers: [],
      cleanupKey: null,
      snapshot,
    };

    const onUserKey = (ke) => {
      if (
        natives.getEventType(ke) &&
        ke.isTrusted === true &&
        !isPasteShortcut(ke) &&
        !isModifierKey(natives.getKey(ke))
      ) {
        cancelPendingGuard(target);
      }
    };
    const onOutsidePointer = (pe) => {
      if (isPointerEventOutsideTarget(pe, target)) {
        cancelPendingGuard(target);
      }
    };
    natives.addEventListener(window, 'keydown', onUserKey, true);
    natives.addEventListener(window, 'pointerdown', onOutsidePointer, true);
    natives.addEventListener(window, 'mousedown', onOutsidePointer, true);
    guard.cleanupKey = () => {
      natives.removeEventListener(window, 'keydown', onUserKey, true);
      natives.removeEventListener(window, 'pointerdown', onOutsidePointer, true);
      natives.removeEventListener(window, 'mousedown', onOutsidePointer, true);
    };
    natives.weakMapSet(pendingGuards, target, guard);
    natives.setAdd(trackedTargets, target);

    const check = () => {
      if (guard.cancelled || guard.fallbackRan || !state.enabled || !natives.getIsConnected(target)) {
        return;
      }

      if (natives.isHTMLInputElement(target) || natives.isHTMLTextAreaElement(target)) {
        const inserted = normalizePastedText(
          natives.isHTMLInputElement(target),
          snapshot.pastedText,
          natives
        );
        if (inserted.length === 0) return;

        if (
          natives.isHTMLInputElement(target) &&
          natives.getInputType(target) === 'number' &&
          !isNumericString(inserted, natives)
        ) {
          return;
        }

        const maxLen = natives.getMaxLength(target);
        let prefix = '';
        let suffix = '';
        let expectedAfter;
        if (typeof snapshot.selStart === 'number' && typeof snapshot.selEnd === 'number') {
          prefix = natives.strSlice(snapshot.beforeVal, 0, snapshot.selStart);
          suffix = natives.strSlice(snapshot.beforeVal, snapshot.selEnd);
          const avail = natives.mathMax(0, maxLen - (prefix.length + suffix.length));
          expectedAfter = prefix + natives.strSlice(inserted, 0, avail) + suffix;
        } else {
          prefix = snapshot.beforeVal;
          const avail = natives.mathMax(0, maxLen - snapshot.beforeVal.length);
          expectedAfter = snapshot.beforeVal + natives.strSlice(inserted, 0, avail);
        }

        if (expectedAfter === snapshot.beforeVal) return;

        const currentVal = natives.getNativeValue(target);
        if (currentVal === expectedAfter) return;

        const revertedOrReset =
          currentVal === snapshot.beforeVal ||
          currentVal === '' ||
          (natives.strTrim(currentVal) === '' && natives.strTrim(inserted) !== '') ||
          (typeof snapshot.defaultVal === 'string' &&
            currentVal === snapshot.defaultVal &&
            snapshot.defaultVal !== expectedAfter);

        // Detect 1-char truncation anti-paste trap (when >=2 chars were expected to fit)
        let truncatedFirstChar = '';
        if (!revertedOrReset && expectedAfter.length - snapshot.beforeVal.length >= 2) {
          const firstCp = sliceCodePoints(inserted, 1, natives).chars[0] || '';
          if (
            firstCp.length > 0 &&
            (currentVal === prefix + firstCp + suffix || currentVal === prefix + firstCp)
          ) {
            truncatedFirstChar = firstCp;
          }
        }

        if (revertedOrReset || truncatedFirstChar.length > 0) {
          guard.fallbackRan = true;
          const elapsedMs = natives.perfNow() - pasteTs;
          const beforeVal = snapshot.beforeVal;
          const selStart = snapshot.selStart;
          const selEnd = snapshot.selEnd;
          const wasSensitive = Boolean(snapshot.wasSensitive);
          const startIdx = truncatedFirstChar.length > 0 ? 1 : 0;
          cancelPendingGuard(target);
          simulateIncrementalPaste(
            target,
            beforeVal,
            selStart,
            selEnd,
            inserted,
            startIdx,
            truncatedFirstChar,
            0,
            elapsedMs,
            wasSensitive
          );
        }
      } else if (
        (snapshot.isContentEditable || natives.getIsContentEditable(target)) &&
        natives.isHTMLElement(target)
      ) {
        if (snapshot.pastedText.length === 0) return;
        const curText = natives.getTextContent(target);
        const wasCleared = curText === '' && snapshot.beforeText.length > 0;
        const wasReverted = curText === snapshot.beforeText;
        let truncatedFirstCp = '';
        if (!wasCleared && !wasReverted && snapshot.pastedText.length >= 2) {
          const firstCp = sliceCodePoints(snapshot.pastedText, 1, natives).chars[0] || '';
          if (firstCp.length > 0 && curText === snapshot.beforeText + firstCp) {
            truncatedFirstCp = firstCp;
          }
        }

        if (wasReverted || wasCleared || truncatedFirstCp.length > 0) {
          guard.fallbackRan = true;
          let textToInsert = snapshot.pastedText;
          if (wasCleared) {
            textToInsert = snapshot.beforeText + snapshot.pastedText;
          } else if (truncatedFirstCp.length > 0) {
            textToInsert = natives.strSlice(snapshot.pastedText, truncatedFirstCp.length);
          }
          const origCEAttr = snapshot.origCEAttr;
          const origUserModify = snapshot.origUserModify;
          cancelPendingGuard(target);
          simulateContentEditablePaste(target, textToInsert, origCEAttr, origUserModify);
        }
      }
    };

    natives.arrPush(guard.timers, natives.setTimeout(check, 0));
    natives.arrPush(guard.timers, natives.setTimeout(check, TIMING.REVERSION_CHECK_DELAY_MS));
    natives.arrPush(guard.timers, natives.setTimeout(check, 105));
    natives.arrPush(guard.timers, natives.setTimeout(check, TIMING.REVERSION_CHECK_MID_MS));
    natives.arrPush(
      guard.timers,
      natives.setTimeout(() => {
        check();
        cancelPendingGuard(target);
      }, TIMING.REVERSION_CHECK_LONG_MS)
    );
  }

  return { scheduleReversionGuard, cancelAll };
}
