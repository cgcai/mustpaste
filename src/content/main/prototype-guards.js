export function installPrototypeGuards({
  natives,
  state,
  targetResolver,
  isPasteShortcut,
  reportUnblocked,
}) {
  function getProtectedPasteInfo(e) {
    // WebIDL brand check: returns null for fake plain objects and Object.create(realEvent)
    const type = natives.getEventType(e);
    if (!type || e.isTrusted !== true) return null;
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
    return null;
  }

  Event.prototype.preventDefault = function preventDefault() {
    if (state.enabled) {
      const info = getProtectedPasteInfo(this);
      if (info) {
        reportUnblocked('preventDefault-' + info.type, info.target);
        return;
      }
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
