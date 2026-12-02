export function installPrototypeGuards({
  natives,
  state,
  targetResolver,
  isPasteShortcut,
  reportUnblocked,
}) {
  function isProtectedPasteEvent(e) {
    // WebIDL brand check: returns null for fake plain objects and Object.create(realEvent)
    const type = natives.getEventType(e);
    if (!type || e.isTrusted !== true) return false;
    if (type === 'paste') return Boolean(targetResolver.getEditableTarget(e, true));
    if (type === 'beforeinput') {
      const it = natives.getRealInputType(e);
      if (it === 'insertFromPaste' || it === 'insertFromPasteAsQuotation') {
        return Boolean(targetResolver.getEditableTarget(e, true));
      }
      return false;
    }
    if (type === 'keydown' || type === 'keypress') {
      return isPasteShortcut(e) && Boolean(targetResolver.getEditableTarget(e, true));
    }
    if (type === 'contextmenu') {
      return Boolean(targetResolver.getEditableTarget(e, false));
    }
    return false;
  }

  Event.prototype.preventDefault = function preventDefault() {
    if (state.enabled && isProtectedPasteEvent(this)) {
      const type = natives.getEventType(this);
      reportUnblocked('preventDefault-' + type, targetResolver.getEditableTarget(this, true));
      return;
    }
    return natives.preventDefault(this);
  };

  if (natives.returnValueDesc && natives.returnValueDesc.configurable) {
    natives.defineProperty(Event.prototype, 'returnValue', {
      configurable: true,
      enumerable: natives.returnValueDesc.enumerable,
      get() {
        return natives.getEventReturnValue(this);
      },
      set(val) {
        if (state.enabled && !val && isProtectedPasteEvent(this)) {
          const type = natives.getEventType(this);
          reportUnblocked('returnValue-' + type, targetResolver.getEditableTarget(this, true));
          return;
        }
        return natives.setEventReturnValue(this, val);
      },
    });
  }

  if (natives.inputTypeDesc && natives.inputTypeDesc.get && natives.inputTypeDesc.configurable) {
    natives.defineProperty(InputEvent.prototype, 'inputType', {
      configurable: true,
      enumerable: natives.inputTypeDesc.enumerable,
      get() {
        const real = natives.getRealInputType(this);
        if (
          state.enabled &&
          (real === 'insertFromPaste' || real === 'insertFromPasteAsQuotation') &&
          targetResolver.getEditableTarget(this, true)
        ) {
          return 'insertText';
        }
        return real;
      },
    });
  }
}
