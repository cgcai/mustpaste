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
  const shadowRootMap = new WeakMap();
  if (natives.attachShadow) {
    Element.prototype.attachShadow = function attachShadow(init) {
      const root = natives.attachShadow.call(this, init);
      try {
        shadowRootMap.set(this, root);
      } catch (_) {}
      return root;
    };
  }

  function isEditableElement(el) {
    if (!el || typeof el !== 'object') return false;
    if (el instanceof HTMLTextAreaElement) return true;
    if (el instanceof HTMLInputElement) {
      return !NON_EDITABLE_INPUT_TYPES.has(natives.getInputType(el));
    }
    if (el instanceof HTMLElement && natives.getIsContentEditable(el)) return true;
    return false;
  }

  function getDeepActiveElement(root) {
    let cur = natives.getActiveElement(root || document);
    let guard = 0;
    while (cur && guard < 20) {
      guard += 1;
      const sr = cur.shadowRoot || shadowRootMap.get(cur);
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
    if (!(el instanceof Element)) return false;
    if (el === document.body || el === document.documentElement) return false;
    if (isEditableElement(el)) return false;
    if (el !== natives.getActiveElement(document)) return false;
    return natives.getTagName(el).includes('-') || el.tabIndex < 0;
  }

  function getEditableTarget(event, allowShadowHost) {
    let path = [];
    if (event) {
      try {
        path = natives.composedPath.call(event) || [];
      } catch (_) {
        path = event.target ? [event.target] : [];
      }
    }

    for (const node of path) {
      if (isEditableElement(node)) return node;
      if (node instanceof Element) {
        const sr = node.shadowRoot || shadowRootMap.get(node);
        if (sr) {
          const inner = getDeepActiveElement(sr);
          if (isEditableElement(inner)) return inner;
        }
      }
    }

    const deepActive = getDeepActiveElement(document);
    if (isEditableElement(deepActive)) return deepActive;

    if (document.designMode === 'on') {
      return document.body || document.documentElement;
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
