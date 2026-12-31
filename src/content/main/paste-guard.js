import { TIMING } from '../../shared/constants.js';

export function installPasteGuards({
  natives,
  state,
  targetResolver,
  listenerTracker,
  keyboardGuard,
  reversionGuard,
  reportUnblocked,
}) {
  natives.addEventListener(
    window,
    'paste',
    (e) => {
      if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;

      const lastPasteKey = keyboardGuard.getLastPasteKey();
      const target =
        targetResolver.getEditableTarget(e, true) ||
        (lastPasteKey && natives.perfNow() - lastPasteKey.ts < TIMING.PASTE_KEY_TTL_MS
          ? lastPasteKey.target
          : null);
      if (!target) return;

      const pastedText = natives.readClipboardText(e);
      const path = natives.composedPath(e);

      // Stop propagation BEFORE telemetry checks to prevent page getter sabotage
      natives.stopImmediatePropagation(e);

      if (listenerTracker.hasPageListenerOnPath(path, ['paste'])) {
        reportUnblocked('paste-event', target);
      }

      const isInput = natives.isHTMLInputElement(target);
      const isTextArea = natives.isHTMLTextAreaElement(target);

      if (isInput || isTextArea) {
        if (pastedText.length > 0) {
          const sel = natives.safeGetSelection(target);
          reversionGuard.scheduleReversionGuard(target, {
            pastedText,
            beforeVal: natives.getNativeValue(target),
            selStart: sel.start,
            selEnd: sel.end,
          });
        }
      } else {
        // XSS Defense (H2): For ALL non-input/non-textarea targets (contenteditable,
        // designMode, or declarative closed shadow hosts), UNCONDITIONALLY cancel
        // Blink's default paste even when text/plain is empty (e.g. HTML-only clipboard
        // payloads) so raw text/html is NEVER parsed into the DOM after site sanitizers
        // were bypassed by stopImmediatePropagation().
        const isContentEditable = natives.isHTMLElement(target) && natives.getIsContentEditable(target);
        const beforeText = isContentEditable ? natives.getTextContent(target) : '';
        const selectedText = isContentEditable ? natives.getSelectionText(document) : '';
        natives.preventDefault(e);
        if (pastedText.length > 0) {
          try {
            natives.execCommand(document, 'insertText', false, pastedText);
          } catch (_) {}
          if (isContentEditable && selectedText !== pastedText) {
            reversionGuard.scheduleReversionGuard(target, {
              pastedText,
              beforeText,
            });
          }
        }
      }
    },
    true
  );

  natives.addEventListener(
    window,
    'beforeinput',
    (e) => {
      if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
      const realType = natives.getRealInputType(e);
      if (realType !== 'insertFromPaste' && realType !== 'insertFromPasteAsQuotation') return;

      const target = targetResolver.getEditableTarget(e, true);
      if (!target) return;

      const path = natives.composedPath(e);
      natives.stopImmediatePropagation(e);

      if (listenerTracker.hasPageListenerOnPath(path, ['beforeinput'])) {
        reportUnblocked('beforeinput-event', target);
      }

      // Defense-in-depth: if insertFromPaste arrives directly on non-input target with HTML data
      if (
        !natives.isHTMLInputElement(target) &&
        !natives.isHTMLTextAreaElement(target) &&
        natives.clipboardHasHtml(e)
      ) {
        natives.preventDefault(e);
      }
    },
    true
  );

  natives.addEventListener(
    window,
    'contextmenu',
    (e) => {
      if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
      const target = targetResolver.getEditableTarget(e, false);
      if (!target) return;

      const path = natives.composedPath(e);
      natives.stopImmediatePropagation(e);

      if (listenerTracker.hasPageListenerOnPath(path, ['contextmenu'])) {
        reportUnblocked('contextmenu-event', target);
      }
    },
    true
  );
}
