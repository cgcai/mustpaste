const PER_CHAR_LIMIT = 2000;

function normalizePastedText(target, rawText) {
  const normalized = String(rawText || '').replace(/\r\n?/g, '\n');
  if (target instanceof HTMLInputElement) {
    return normalized.replace(/\n/g, '');
  }
  return normalized;
}

export function createReversionGuard({
  natives,
  state,
  isPasteShortcut,
  isModifierKey,
  reportUnblocked,
}) {
  function yieldTask() {
    return new Promise((resolve) => {
      if (natives.MessageChannelCtor) {
        try {
          const ch = new natives.MessageChannelCtor();
          ch.port1.onmessage = () => resolve();
          ch.port2.postMessage(null);
          return;
        } catch (_) {}
      }
      natives.setTimeout(resolve, 0);
    });
  }

  async function simulateIncrementalPaste(target, beforeVal, selStart, selEnd, inserted) {
    if (!target || !target.isConnected) return;
    reportUnblocked('value-reversion-fallback', target);

    const currentVal = natives.getNativeValue(target);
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
      natives.getNativeValue(target) === beforeVal
    ) {
      natives.setNativeValue(target, prefix + suffix);
      natives.safeSetCaret(target, prefix.length);
      natives.dispatchEvent.call(
        target,
        new InputEvent('input', {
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

    const maxLen =
      typeof target.maxLength === 'number' && target.maxLength >= 0
        ? target.maxLength
        : Infinity;
    const chars = Array.from(inserted);
    let built = '';

    for (let i = 0; i < Math.min(chars.length, PER_CHAR_LIMIT); i++) {
      const ch = chars[i];
      const nextVal = prefix + built + ch + suffix;
      if (nextVal.length > maxLen) break;

      natives.dispatchEvent.call(
        target,
        new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true })
      );
      natives.dispatchEvent.call(
        target,
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: ch,
        })
      );
      natives.setNativeValue(target, nextVal);
      natives.safeSetCaret(target, prefix.length + built.length + ch.length);
      natives.dispatchEvent.call(
        target,
        new InputEvent('input', {
          bubbles: true,
          cancelable: false,
          inputType: 'insertText',
          data: ch,
        })
      );
      natives.dispatchEvent.call(
        target,
        new KeyboardEvent('keyup', { key: ch, bubbles: true, cancelable: true })
      );
      built += ch;
      await yieldTask();
    }

    if (chars.length > PER_CHAR_LIMIT) {
      const rest = chars.slice(PER_CHAR_LIMIT).join('');
      const nextVal = (prefix + built + rest + suffix).slice(0, maxLen);
      natives.setNativeValue(target, nextVal);
      natives.dispatchEvent.call(
        target,
        new InputEvent('input', {
          bubbles: true,
          cancelable: false,
          inputType: 'insertText',
          data: rest,
        })
      );
    }

    natives.dispatchEvent.call(target, new Event('change', { bubbles: true }));
  }

  async function simulateContentEditablePaste(target, pastedText) {
    if (!target || !target.isConnected) return;
    reportUnblocked('contenteditable-fallback', target);
    try {
      natives.focus.call(target);
    } catch (_) {}
    const chars = Array.from(pastedText);
    const limit = Math.min(chars.length, PER_CHAR_LIMIT);
    for (let i = 0; i < limit; i++) {
      try {
        natives.execCommand.call(document, 'insertText', false, chars[i]);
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
    for (const id of prev.timers) natives.clearTimeout(id);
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
    natives.addEventListener.call(window, 'keydown', onUserKey, true);
    guard.cleanupKey = () => {
      natives.removeEventListener.call(window, 'keydown', onUserKey, true);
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

        const maxLen =
          typeof target.maxLength === 'number' && target.maxLength >= 0
            ? target.maxLength
            : Infinity;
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

        const currentVal = natives.getNativeValue(target);
        if (
          currentVal !== expectedAfter &&
          (currentVal === snapshot.beforeVal || currentVal === '')
        ) {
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

    guard.timers.push(natives.setTimeout(check, 0));
    guard.timers.push(
      natives.setTimeout(() => {
        check();
        cancelPendingGuard(target);
      }, 60)
    );
  }

  return { scheduleReversionGuard };
}
