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
      const type = (el.type || 'text').toLowerCase();
      return !NON_EDITABLE_INPUT_TYPES.has(type);
    }
    if (el instanceof HTMLElement && el.isContentEditable) return true;
    return false;
  }

  function getDeepActiveElement(root) {
    let cur = (root || document).activeElement;
    let guard = 0;
    while (cur && guard < 20) {
      guard += 1;
      const sr = cur.shadowRoot || shadowRootMap.get(cur);
      if (sr && sr.activeElement && sr.activeElement !== cur) {
        cur = sr.activeElement;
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
    if (el !== document.activeElement) return false;
    return el.tagName.includes('-') || el.tabIndex < 0;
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
