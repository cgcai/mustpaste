import { TIMING } from '../../shared/constants.js';
import { isNumericString, normalizePastedText, sliceCodePoints } from './text-utils.js';

const PER_CHAR_LIMIT = 2000;

export function createReversionGuard({
  natives,
  state,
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

  const pendingGuards = new natives.WeakMapCtor();
  const activeRuns = new natives.WeakMapCtor();

  function cancelActiveRun(target) {
    const run = natives.weakMapGet(activeRuns, target);
    if (!run) return;
    run.cancelled = true;
    if (run.cleanupKey) run.cleanupKey();
    natives.weakMapDelete(activeRuns, target);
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
    natives.addEventListener(window, 'keydown', onUserKey, true);
    run.cleanupKey = () => {
      natives.removeEventListener(window, 'keydown', onUserKey, true);
    };
    natives.weakMapSet(activeRuns, target, run);
    return run;
  }

  function isSelectionInsideTarget(target) {
    const anchor = natives.getSelectionAnchorNode(document);
    if (anchor) {
      if (anchor === target) return true;
      try {
        if (natives.containsNode(target, anchor)) return true;
      } catch (_) {}
      return false;
    }
    const active = natives.getActiveElement(document);
    if (active === target) return true;
    try {
      return Boolean(active && natives.containsNode(target, active));
    } catch (_) {
      return false;
    }
  }

  async function simulateIncrementalPaste(target, beforeVal, selStart, selEnd, inserted) {
    if (!state.enabled || !target || !natives.getIsConnected(target)) return;
    const run = startActiveRun(target);
    reportUnblocked('value-reversion-fallback', target);

    try {
      const isPassword =
        natives.isHTMLInputElement(target) && natives.getInputType(target) === 'password';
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
      } else if (currentVal === '' && prefix.length > 0) {
        prefix = '';
        suffix = '';
      }

      const maxLen = natives.getMaxLength(target);
      const { chars, rest } = sliceCodePoints(inserted, PER_CHAR_LIMIT, natives);
      let built = '';

      for (let i = 0; i < chars.length; i++) {
        if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;
        const ch = chars[i];
        const nextVal = prefix + built + ch + suffix;
        if (nextVal.length > maxLen) break;

        // M3 Security Fix: never broadcast plaintext password chars via bubbling keydown/keyup or InputEvent.data
        if (!isPassword) {
          natives.dispatchEvent(
            target,
            new natives.KeyboardEventCtor('keydown', { key: ch, bubbles: true, cancelable: true })
          );
        }
        natives.dispatchEvent(
          target,
          new natives.InputEventCtor('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: isPassword ? null : ch,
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
            data: isPassword ? null : ch,
          })
        );
        if (!isPassword) {
          natives.dispatchEvent(
            target,
            new natives.KeyboardEventCtor('keyup', { key: ch, bubbles: true, cancelable: true })
          );
        }
        built += ch;
        await yieldTask();
      }

      if (!run.cancelled && state.enabled && natives.getIsConnected(target) && rest.length > 0) {
        const avail = natives.mathMax(0, maxLen - (prefix.length + built.length + suffix.length));
        if (avail > 0) {
          const tail = natives.strSlice(rest, 0, avail);
          const nextVal = prefix + built + tail + suffix;
          natives.setNativeValue(target, nextVal);
          natives.safeSetCaret(target, prefix.length + built.length + tail.length);
          natives.dispatchEvent(
            target,
            new natives.InputEventCtor('input', {
              bubbles: true,
              cancelable: false,
              inputType: 'insertText',
              data: isPassword ? null : tail,
            })
          );
        }
      }

      if (!run.cancelled && state.enabled && natives.getIsConnected(target)) {
        natives.dispatchEvent(target, new natives.EventCtor('change', { bubbles: true }));
      }
    } finally {
      if (natives.weakMapGet(activeRuns, target) === run) {
        cancelActiveRun(target);
      }
    }
  }

  async function simulateContentEditablePaste(target, pastedText) {
    if (!state.enabled || !target || !natives.getIsConnected(target)) return;
    const run = startActiveRun(target);
    reportUnblocked('contenteditable-fallback', target);

    try {
      try {
        natives.focus(target);
      } catch (_) {}
      const { chars, rest } = sliceCodePoints(pastedText, PER_CHAR_LIMIT, natives);
      for (let i = 0; i < chars.length; i++) {
        if (run.cancelled || !state.enabled || !natives.getIsConnected(target)) return;
        // M3 Security Fix: abort immediately if focus/selection drifted out of target
        if (!isSelectionInsideTarget(target)) return;
        try {
          natives.execCommand(document, 'insertText', false, chars[i]);
        } catch (_) {
          break;
        }
        await yieldTask();
      }
      if (
        !run.cancelled &&
        state.enabled &&
        natives.getIsConnected(target) &&
        rest.length > 0 &&
        isSelectionInsideTarget(target)
      ) {
        try {
          natives.execCommand(document, 'insertText', false, rest);
        } catch (_) {}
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
      prev.snapshot.beforeText = '';
    }
    natives.weakMapDelete(pendingGuards, target);
  }

  function scheduleReversionGuard(target, snapshot) {
    cancelPendingGuard(target);
    cancelActiveRun(target);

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
    natives.addEventListener(window, 'keydown', onUserKey, true);
    guard.cleanupKey = () => {
      natives.removeEventListener(window, 'keydown', onUserKey, true);
    };
    natives.weakMapSet(pendingGuards, target, guard);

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
        let expectedAfter;
        if (typeof snapshot.selStart === 'number' && typeof snapshot.selEnd === 'number') {
          const prefix = natives.strSlice(snapshot.beforeVal, 0, snapshot.selStart);
          const suffix = natives.strSlice(snapshot.beforeVal, snapshot.selEnd);
          const avail = natives.mathMax(0, maxLen - (prefix.length + suffix.length));
          expectedAfter = prefix + natives.strSlice(inserted, 0, avail) + suffix;
        } else {
          const avail = natives.mathMax(0, maxLen - snapshot.beforeVal.length);
          expectedAfter = snapshot.beforeVal + natives.strSlice(inserted, 0, avail);
        }

        if (expectedAfter === snapshot.beforeVal) return;

        const currentVal = natives.getNativeValue(target);
        if (
          currentVal !== expectedAfter &&
          (currentVal === snapshot.beforeVal || currentVal === '')
        ) {
          guard.fallbackRan = true;
          const beforeVal = snapshot.beforeVal;
          const selStart = snapshot.selStart;
          const selEnd = snapshot.selEnd;
          cancelPendingGuard(target);
          simulateIncrementalPaste(target, beforeVal, selStart, selEnd, inserted);
        }
      } else if (natives.isHTMLElement(target) && natives.getIsContentEditable(target)) {
        if (
          snapshot.pastedText.length > 0 &&
          natives.getTextContent(target) === snapshot.beforeText
        ) {
          guard.fallbackRan = true;
          const textToInsert = snapshot.pastedText;
          cancelPendingGuard(target);
          simulateContentEditablePaste(target, textToInsert);
        }
      }
    };

    natives.arrPush(guard.timers, natives.setTimeout(check, 0));
    natives.arrPush(
      guard.timers,
      natives.setTimeout(() => {
        check();
        cancelPendingGuard(target);
      }, TIMING.REVERSION_CHECK_DELAY_MS)
    );
  }

  return { scheduleReversionGuard };
}
