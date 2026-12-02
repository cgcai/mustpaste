export function installPrototypeGuards({
  natives,
  state,
  targetResolver,
  isPasteShortcut,
  reportUnblocked,
}) {
  function isProtectedPasteEvent(e) {
    if (!e || !e.isTrusted) return false;
    const type = e.type;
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
      reportUnblocked('preventDefault-' + this.type, targetResolver.getEditableTarget(this, true));
      return;
    }
    return natives.preventDefault.call(this);
  };

  if (natives.returnValueDesc && natives.returnValueDesc.configurable) {
    Object.defineProperty(Event.prototype, 'returnValue', {
      configurable: true,
      enumerable: natives.returnValueDesc.enumerable,
      get() {
        return natives.returnValueDesc.get.call(this);
      },
      set(val) {
        if (state.enabled && !val && isProtectedPasteEvent(this)) {
          reportUnblocked('returnValue-' + this.type, targetResolver.getEditableTarget(this, true));
          return;
        }
        return natives.returnValueDesc.set.call(this, val);
      },
    });
  }

  if (natives.inputTypeDesc && natives.inputTypeDesc.get && natives.inputTypeDesc.configurable) {
    Object.defineProperty(InputEvent.prototype, 'inputType', {
      configurable: true,
      enumerable: natives.inputTypeDesc.enumerable,
      get() {
        const real = natives.inputTypeDesc.get.call(this);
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
