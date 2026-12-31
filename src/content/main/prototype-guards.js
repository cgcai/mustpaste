import { HANDSHAKE_EVENT } from '../../shared/constants.js';
import { sliceCodePoints } from './text-utils.js';

export function installPrototypeGuards({
  natives,
  state,
  guardState,
  targetResolver,
  isPasteShortcut,
  reportUnblocked,
  reattachWindowListeners,
}) {
  function isPasteTextInputEvent(e) {
    if (guardState.inSyntheticCeInsert) return true;
    return (
      e.isTrusted === true &&
      Boolean(guardState.pasteTarget) &&
      natives.perfNow() < guardState.pasteWindowUntil
    );
  }

  function getProtectedPasteInfo(e) {
    // WebIDL brand check: returns null for fake plain objects and Object.create(realEvent)
    const type = natives.getEventType(e);
    if (!type) return null;
    if (type === 'textInput') {
      if (!isPasteTextInputEvent(e)) return null;
      const target = targetResolver.getEditableTarget(e, true) || guardState.pasteTarget;
      return target ? { type, target } : null;
    }
    if (e.isTrusted !== true) return null;
    if (type === 'paste') {
      const target = targetResolver.getEditableTarget(e, true);
      return target ? { type, target } : null;
    }
    if (type === 'beforeinput') {
      const it = natives.getRealInputType(e);
      if (it === 'insertFromPaste' || it === 'insertFromPasteAsQuotation') {
        const target = targetResolver.getEditableTarget(e, true);
        return target ? { type, target } : null;
      }
      return null;
    }
    if (type === 'keydown' || type === 'keypress') {
      if (!isPasteShortcut(e)) return null;
      const target = targetResolver.getEditableTarget(e, true);
      return target ? { type, target } : null;
    }
    if (type === 'contextmenu') {
      const target = targetResolver.getEditableTarget(e, false);
      return target ? { type, target } : null;
    }
    if (type === 'mousedown' && natives.getMouseButton(e) === 2) {
      const target = targetResolver.getEditableTarget(e, false);
      return target ? { type, target } : null;
    }
    return null;
  }

  Event.prototype.preventDefault = function preventDefault() {
    if (guardState.handshakeOpen && natives.getEventType(this) === HANDSHAKE_EVENT) {
      return;
    }
    if (state.enabled) {
      const info = getProtectedPasteInfo(this);
      if (info) {
        reportUnblocked('preventDefault-' + info.type, info.target);
        return;
      }
    }
    return natives.preventDefault(this);
  };

  Event.prototype.stopImmediatePropagation = function stopImmediatePropagation() {
    if (guardState.handshakeOpen && natives.getEventType(this) === HANDSHAKE_EVENT) {
      return;
    }
    return natives.stopImmediatePropagation(this);
  };

  Event.prototype.stopPropagation = function stopPropagation() {
    if (guardState.handshakeOpen && natives.getEventType(this) === HANDSHAKE_EVENT) {
      return;
    }
    return natives.stopPropagation(this);
  };

  if (natives.returnValueDesc && natives.returnValueDesc.configurable) {
    natives.defineProperty(Event.prototype, 'returnValue', {
      configurable: true,
      enumerable: natives.returnValueDesc.enumerable,
      get() {
        return natives.getEventReturnValue(this);
      },
      set(val) {
        if (guardState.handshakeOpen && !val && natives.getEventType(this) === HANDSHAKE_EVENT) {
          return;
        }
        if (state.enabled && !val) {
          const info = getProtectedPasteInfo(this);
          if (info) {
            reportUnblocked('returnValue-' + info.type, info.target);
            return;
          }
        }
        return natives.setEventReturnValue(this, val);
      },
    });
  }

  if (
    natives.inputTypeDesc &&
    natives.inputTypeDesc.get &&
    natives.inputTypeDesc.configurable &&
    natives.rawGetInputEventType
  ) {
    natives.defineProperty(InputEvent.prototype, 'inputType', {
      configurable: true,
      enumerable: natives.inputTypeDesc.enumerable,
      get() {
        // Call raw pre-uncurried WebIDL getter directly so invalid receivers still throw TypeError
        const real = natives.rawGetInputEventType(this);
        if (
          state.enabled &&
          this.isTrusted === true &&
          (real === 'insertFromPaste' || real === 'insertFromPasteAsQuotation') &&
          targetResolver.getEditableTarget(this, true)
        ) {
          return 'insertText';
        }
        return real;
      },
    });
  }

  if (
    natives.inputDataDesc &&
    natives.inputDataDesc.get &&
    natives.inputDataDesc.configurable &&
    natives.rawGetInputData &&
    natives.rawGetInputEventType
  ) {
    natives.defineProperty(InputEvent.prototype, 'data', {
      configurable: true,
      enumerable: natives.inputDataDesc.enumerable,
      get() {
        // Call raw pre-uncurried WebIDL getter directly so invalid receivers still throw TypeError
        const realData = natives.rawGetInputData(this);
        // Redact 128-bit handshake nonce from pre-registered page listeners during live dynamic injection
        if (guardState.handshakeOpen && natives.getEventType(this) === HANDSHAKE_EVENT) {
          return null;
        }
        if (state.enabled && this.isTrusted === true) {
          const realType = natives.getRealInputType(this);
          if (realType === 'insertFromPaste' || realType === 'insertFromPasteAsQuotation') {
            const target = targetResolver.getEditableTarget(this, true);
            if (target) {
              if (guardState.pasteWasSensitive || natives.isSensitiveInput(target)) {
                return null;
              }
              if (typeof realData === 'string' && realData.length > 1) {
                return sliceCodePoints(realData, 1, natives).chars[0] || '';
              }
              if (
                realData === null &&
                target === guardState.pasteTarget &&
                guardState.lastPastedFirstChar &&
                natives.perfNow() < guardState.pasteWindowUntil
              ) {
                return guardState.lastPastedFirstChar;
              }
            }
          }
        }
        return realData;
      },
    });
  }

  function getClipboardProtectionTarget() {
    if (!state.enabled) return null;
    if (guardState.inModifierKeydown || guardState.inEditableFocus || guardState.inRightClick) {
      return (
        guardState.getProtectedClipboardTarget() ||
        targetResolver.getDeepActiveElement(document)
      );
    }
    if (guardState.pasteWindowUntil > 0 && natives.perfNow() < guardState.pasteWindowUntil) {
      return guardState.pasteTarget;
    }
    return guardState.getModifierHoldingTarget();
  }

  if (typeof Clipboard !== 'undefined' && natives.clipboardWriteText) {
    Clipboard.prototype.writeText = function writeText(data) {
      if (natives.nativeClipboard && this === natives.nativeClipboard) {
        const protectedTarget = getClipboardProtectionTarget();
        if (protectedTarget) {
          reportUnblocked('clipboard-wipe-guard', protectedTarget);
          return natives.promiseResolve(undefined);
        }
      }
      return natives.clipboardWriteText(this, data);
    };
  }

  if (typeof Clipboard !== 'undefined' && natives.clipboardWrite) {
    Clipboard.prototype.write = function write(data) {
      if (natives.nativeClipboard && this === natives.nativeClipboard) {
        const protectedTarget = getClipboardProtectionTarget();
        if (protectedTarget) {
          reportUnblocked('clipboard-wipe-guard', protectedTarget);
          return natives.promiseResolve(undefined);
        }
      }
      return natives.clipboardWrite(this, data);
    };
  }

  if (natives.execCommand) {
    Document.prototype.execCommand = function execCommand(commandId, showUI, value) {
      if (natives.isDocument(this) && typeof commandId === 'string') {
        const cmd = natives.strToLowerCase(commandId);
        if (cmd === 'copy' || cmd === 'cut') {
          const protectedTarget = getClipboardProtectionTarget();
          if (protectedTarget) {
            reportUnblocked('clipboard-wipe-guard', protectedTarget);
            return false;
          }
        }
      }
      return natives.execCommand(this, commandId, showUI, value);
    };
  }

  if (natives.docOpen && typeof reattachWindowListeners === 'function') {
    Document.prototype.open = function open(a, b, c) {
      const res =
        arguments.length === 0
          ? natives.docOpen(this)
          : arguments.length === 1
            ? natives.docOpen(this, a)
            : arguments.length === 2
              ? natives.docOpen(this, a, b)
              : natives.docOpen(this, a, b, c);
      if (this === document) {
        try {
          reattachWindowListeners();
        } catch (_) {}
      }
      return res;
    };
  }
}
