import { TIMING } from '../../shared/constants.js';
import { sliceCodePoints } from './text-utils.js';

export function installPasteGuards({
  natives,
  state,
  guardState,
  targetResolver,
  listenerTracker,
  keyboardGuard,
  reversionGuard,
  reportUnblocked,
}) {
  let pasteWindowTimer = null;

  function onPasteCapture(e) {
    if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;

    keyboardGuard.restorePendingModifier();
    keyboardGuard.restorePendingRightClick();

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

    const isInput = natives.isHTMLInputElement(target);
    const isTextArea = natives.isHTMLTextAreaElement(target);
    // Snapshot secret-field status BEFORE any page input listener can downgrade type='text'
    const isSensitive = natives.isSensitiveInput(target);

    // Mark active paste window for legacy textInput guard, InputEvent.data consistency & clipboard-wipe guard
    guardState.pasteTarget = target;
    guardState.pasteWasSensitive = isSensitive;
    guardState.pasteWindowUntil = natives.perfNow() + 60;
    guardState.lastPastedFirstChar =
      !isSensitive && pastedText.length > 0
        ? sliceCodePoints(pastedText, 1, natives).chars[0] || ''
        : '';
    if (pasteWindowTimer !== null) natives.clearTimeout(pasteWindowTimer);
    pasteWindowTimer = natives.setTimeout(() => {
      pasteWindowTimer = null;
      guardState.pasteTarget = null;
      guardState.pasteWasSensitive = false;
      guardState.pasteWindowUntil = 0;
      guardState.lastPastedFirstChar = '';
    }, 65);

    if (listenerTracker.hasPageListenerOnPath(path, ['paste'])) {
      reportUnblocked('paste-event', target);
    }

    if (isInput || isTextArea) {
      if (pastedText.length > 0) {
        const sel = natives.safeGetSelection(target);
        reversionGuard.scheduleReversionGuard(target, {
          pastedText,
          beforeVal: natives.getNativeValue(target),
          defaultVal: natives.getDefaultValue(target),
          selStart: sel.start,
          selEnd: sel.end,
          wasSensitive: isSensitive,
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
      const origCEAttr = isContentEditable ? natives.getAttribute(target, 'contenteditable') : null;
      const origUserModify = isContentEditable
        ? natives.getStyleProp(target, '-webkit-user-modify')
        : '';
      natives.preventDefault(e);
      if (pastedText.length > 0) {
        guardState.inSyntheticCeInsert = true;
        try {
          natives.execCommand(document, 'insertText', false, pastedText);
        } catch (_) {
        } finally {
          guardState.inSyntheticCeInsert = false;
        }
        if (isContentEditable && selectedText !== pastedText) {
          reversionGuard.scheduleReversionGuard(target, {
            pastedText,
            beforeText,
            isContentEditable: true,
            origCEAttr,
            origUserModify,
          });
        }
      }
    }
  }

  function onBeforeInputCapture(e) {
    if (!state.enabled || !natives.getEventType(e)) return;
    if (guardState.inSyntheticCeInsert) {
      const target = targetResolver.getEditableTarget(e, true) || guardState.pasteTarget;
      if (target) {
        natives.stopImmediatePropagation(e);
      }
      return;
    }
    if (e.isTrusted !== true) return;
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
  }

  // Guard legacy Blink textInput (TextEvent) fired during paste or synthetic contenteditable insert
  function onTextInputCapture(e) {
    if (!state.enabled || !natives.getEventType(e)) return;
    const isActivePaste =
      e.isTrusted === true &&
      Boolean(guardState.pasteTarget) &&
      natives.perfNow() < guardState.pasteWindowUntil;
    if (!isActivePaste && !guardState.inSyntheticCeInsert) return;

    const target = targetResolver.getEditableTarget(e, true) || guardState.pasteTarget;
    if (!target) return;

    const path = natives.composedPath(e);
    natives.stopImmediatePropagation(e);

    if (listenerTracker.hasPageListenerOnPath(path, ['textInput'])) {
      reportUnblocked('textinput-event', target);
    }
  }

  function onContextMenuCapture(e) {
    if (!state.enabled || !natives.getEventType(e) || e.isTrusted !== true) return;
    keyboardGuard.restorePendingRightClick();
    const target = targetResolver.getEditableTarget(e, false);
    if (!target) return;

    const path = natives.composedPath(e);
    natives.stopImmediatePropagation(e);

    if (listenerTracker.hasPageListenerOnPath(path, ['contextmenu'])) {
      reportUnblocked('contextmenu-event', target);
    }
  }

  function attachWindowListeners() {
    natives.addEventListener(window, 'paste', onPasteCapture, true);
    natives.addEventListener(window, 'beforeinput', onBeforeInputCapture, true);
    natives.addEventListener(window, 'textInput', onTextInputCapture, true);
    natives.addEventListener(window, 'contextmenu', onContextMenuCapture, true);
  }

  attachWindowListeners();

  return { reattachWindowListeners: attachWindowListeners };
}
