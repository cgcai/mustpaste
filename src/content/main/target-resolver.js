const NON_EDITABLE_INPUT_TYPES = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'range',
  'file',
  'color',
  'image',
  'hidden',
]);

export function createTargetResolver(natives) {
  // Private WeakMap preserves host.shadowRoot === null for closed shadow roots
  const shadowRootMap = new natives.WeakMapCtor();
  if (natives.attachShadow) {
    Element.prototype.attachShadow = function attachShadow(init) {
      const root = natives.attachShadow(this, init);
      try {
        natives.weakMapSet(shadowRootMap, this, root);
      } catch (_) {}
      return root;
    };
  }

  function isEditableElement(el) {
    if (!el || typeof el !== 'object') return false;
    if (natives.isHTMLTextAreaElement(el)) return true;
    if (natives.isHTMLInputElement(el)) {
      return !natives.setHas(NON_EDITABLE_INPUT_TYPES, natives.getInputType(el));
    }
    if (natives.isHTMLElement(el) && natives.getIsContentEditable(el)) return true;
    return false;
  }

  function getDeepActiveElement(root) {
    let cur = natives.getActiveElement(root || document);
    let guard = 0;
    while (cur && guard < 20) {
      guard += 1;
      const sr = natives.getShadowRoot(cur) || natives.weakMapGet(shadowRootMap, cur);
      const next = sr ? natives.getActiveElement(sr) : null;
      if (next && next !== cur) {
        cur = next;
      } else {
        break;
      }
    }
    return cur;
  }

  function isDeclarativeClosedShadowHost(el) {
    if (!natives.isElement(el)) return false;
    if (el === natives.getDocBody(document) || el === natives.getDocElement(document)) return false;
    if (isEditableElement(el)) return false;
    if (el !== natives.getActiveElement(document)) return false;
    return natives.strIncludes(natives.getTagName(el), '-') || natives.getTabIndex(el) < 0;
  }

  function getEditableTarget(event, allowShadowHost) {
    let path = [];
    if (event) {
      try {
        path = natives.composedPath(event) || [];
      } catch (_) {
        // Brand-check failed (non-Event object): never fall back to untrusted event.target
        return null;
      }
    }

    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      if (isEditableElement(node)) return node;
      if (natives.isElement(node)) {
        const sr = natives.getShadowRoot(node) || natives.weakMapGet(shadowRootMap, node);
        if (sr) {
          const inner = getDeepActiveElement(sr);
          if (isEditableElement(inner)) return inner;
        }
      }
    }

    const deepActive = getDeepActiveElement(document);
    if (isEditableElement(deepActive)) return deepActive;

    if (natives.getDocDesignMode(document) === 'on') {
      return natives.getDocBody(document) || natives.getDocElement(document);
    }

    if (allowShadowHost && path.length > 0 && isDeclarativeClosedShadowHost(path[0])) {
      return path[0];
    }

    return null;
  }

  return {
    isEditableElement,
    getDeepActiveElement,
    getEditableTarget,
  };
}
