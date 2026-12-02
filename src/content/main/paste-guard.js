export function installPasteGuards({
  natives,
  state,
  targetResolver,
  listenerTracker,
  keyboardGuard,
  reversionGuard,
  reportUnblocked,
}) {
  natives.addEventListener.call(
    window,
    'paste',
    (e) => {
      if (!state.enabled || !e.isTrusted) return;

      const lastPasteKey = keyboardGuard.getLastPasteKey();
      const target =
        targetResolver.getEditableTarget(e, true) ||
        (lastPasteKey && natives.perfNow() - lastPasteKey.ts < 250 ? lastPasteKey.target : null);
      if (!target) return;

      const pastedText = natives.readClipboardText(e);
      const path = natives.composedPath.call(e);
      if (listenerTracker.hasPageListenerOnPath(path, ['paste'])) {
        reportUnblocked('paste-event', target);
      }

      natives.stopImmediatePropagation.call(e);

      if (pastedText.length > 0) {
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
          const sel = natives.safeGetSelection(target);
          reversionGuard.scheduleReversionGuard(target, {
            pastedText,
            beforeVal: natives.getNativeValue(target),
            selStart: sel.start,
            selEnd: sel.end,
          });
        } else if (target instanceof HTMLElement && natives.getIsContentEditable(target)) {
          // XSS Defense: because stopImmediatePropagation bypasses any site-side
          // paste HTML sanitizer (e.g. DOMPurify), cancel Blink's raw text/html paste
          // and insert ONLY plain text via insertText so malicious clipboard HTML
          // can never be parsed into the DOM.
          const beforeText = target.textContent || '';
          natives.preventDefault.call(e);
          try {
            natives.execCommand.call(document, 'insertText', false, pastedText);
          } catch (_) {}
          reversionGuard.scheduleReversionGuard(target, {
            pastedText,
            beforeText,
          });
        }
      }
    },
    true
  );

  natives.addEventListener.call(
    window,
    'beforeinput',
    (e) => {
      if (!state.enabled || !e.isTrusted) return;
      const realType = natives.getRealInputType(e);
      if (realType !== 'insertFromPaste' && realType !== 'insertFromPasteAsQuotation') return;

      const target = targetResolver.getEditableTarget(e, true);
      if (!target) return;

      const path = natives.composedPath.call(e);
      if (listenerTracker.hasPageListenerOnPath(path, ['beforeinput'])) {
        reportUnblocked('beforeinput-event', target);
      }
      natives.stopImmediatePropagation.call(e);
    },
    true
  );

  natives.addEventListener.call(
    window,
    'contextmenu',
    (e) => {
      if (!state.enabled || !e.isTrusted) return;
      const target = targetResolver.getEditableTarget(e, false);
      if (!target) return;

      const path = natives.composedPath.call(e);
      if (listenerTracker.hasPageListenerOnPath(path, ['contextmenu'])) {
        reportUnblocked('contextmenu-event', target);
      }
      natives.stopImmediatePropagation.call(e);
    },
    true
  );
}
