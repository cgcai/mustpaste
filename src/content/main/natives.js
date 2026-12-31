import { capturePrimitives } from './primitives.js';

/**
 * Snapshots and pre-uncurries DOM / Event / WebIDL APIs on top of capturePrimitives()
 * at document_start, providing WebIDL brand-checked type guards (zero instanceof,
 * zero dynamic .call() lookups).
 */
export function captureNatives() {
  const p = capturePrimitives();
  const {
    uncurry,
    getDesc,
    uncurryGet,
    uncurrySet,
    mapSet,
    mapGet,
    strToLowerCase,
    strIncludes,
    getComputedStyle,
  } = p;

  // EventTarget & Event
  const addEventListener = uncurry(EventTarget.prototype.addEventListener);
  const removeEventListener = uncurry(EventTarget.prototype.removeEventListener);
  const dispatchEvent = uncurry(EventTarget.prototype.dispatchEvent);
  const preventDefault = uncurry(Event.prototype.preventDefault);
  const stopPropagation = uncurry(Event.prototype.stopPropagation);
  const stopImmediatePropagation = uncurry(Event.prototype.stopImmediatePropagation);
  const composedPath = uncurry(Event.prototype.composedPath);
  const rawGetEventType = uncurryGet(Event.prototype, 'type');
  const returnValueDesc = getDesc(Event.prototype, 'returnValue');
  const getEventReturnValue = returnValueDesc && returnValueDesc.get ? uncurry(returnValueDesc.get) : null;
  const setEventReturnValue = returnValueDesc && returnValueDesc.set ? uncurry(returnValueDesc.set) : null;
  const inputTypeDesc = getDesc(InputEvent.prototype, 'inputType');
  const rawGetInputEventType = inputTypeDesc && inputTypeDesc.get ? uncurry(inputTypeDesc.get) : null;
  const inputDataDesc = getDesc(InputEvent.prototype, 'data');
  const rawGetInputData = inputDataDesc && inputDataDesc.get ? uncurry(inputDataDesc.get) : null;
  const rawGetClipboardData = uncurryGet(ClipboardEvent.prototype, 'clipboardData');
  const rawGetInputDataTransfer = uncurryGet(InputEvent.prototype, 'dataTransfer');

  // KeyboardEvent & UIEvent
  const rawGetKey = uncurryGet(KeyboardEvent.prototype, 'key');
  const rawGetCode = uncurryGet(KeyboardEvent.prototype, 'code');
  const rawGetCtrlKey = uncurryGet(KeyboardEvent.prototype, 'ctrlKey');
  const rawGetMetaKey = uncurryGet(KeyboardEvent.prototype, 'metaKey');
  const rawGetAltKey = uncurryGet(KeyboardEvent.prototype, 'altKey');
  const rawGetShiftKey = uncurryGet(KeyboardEvent.prototype, 'shiftKey');
  const rawGetRepeat = uncurryGet(KeyboardEvent.prototype, 'repeat');
  const rawGetKeyCode = uncurryGet(KeyboardEvent.prototype, 'keyCode');
  const rawGetWhich = uncurryGet(UIEvent.prototype, 'which');
  const rawGetMouseButton =
    typeof MouseEvent !== 'undefined' ? uncurryGet(MouseEvent.prototype, 'button') : null;

  // DataTransfer & Clipboard
  const getDataTransferTypes = uncurryGet(DataTransfer.prototype, 'types');
  const getData = uncurry(DataTransfer.prototype.getData);
  const clipboardWriteText =
    typeof Clipboard !== 'undefined' ? uncurry(Clipboard.prototype.writeText) : null;
  const clipboardWrite =
    typeof Clipboard !== 'undefined' ? uncurry(Clipboard.prototype.write) : null;

  // Element, HTMLElement, Node, Document, ShadowRoot, Selection, CSSStyleDeclaration
  const attachShadow = uncurry(Element.prototype.attachShadow);
  const rawGetShadowRoot = uncurryGet(Element.prototype, 'shadowRoot');
  const getAttribute = uncurry(Element.prototype.getAttribute);
  const setAttribute = uncurry(Element.prototype.setAttribute);
  const hasAttribute = uncurry(Element.prototype.hasAttribute);
  const removeAttribute = uncurry(Element.prototype.removeAttribute);
  const rawGetTagName = uncurryGet(Element.prototype, 'tagName');
  const rawGetTabIndex = uncurryGet(HTMLElement.prototype, 'tabIndex');
  const rawGetIsContentEditable = uncurryGet(HTMLElement.prototype, 'isContentEditable');
  const htmlInertGet = uncurryGet(HTMLElement.prototype, 'inert');
  const htmlInertSet = uncurrySet(HTMLElement.prototype, 'inert');
  const rawGetStyle = uncurryGet(HTMLElement.prototype, 'style');
  const styleGetPropertyValue =
    typeof CSSStyleDeclaration !== 'undefined'
      ? uncurry(CSSStyleDeclaration.prototype.getPropertyValue)
      : null;
  const styleSetProperty =
    typeof CSSStyleDeclaration !== 'undefined'
      ? uncurry(CSSStyleDeclaration.prototype.setProperty)
      : null;
  const styleRemoveProperty =
    typeof CSSStyleDeclaration !== 'undefined'
      ? uncurry(CSSStyleDeclaration.prototype.removeProperty)
      : null;
  const focus = uncurry(HTMLElement.prototype.focus);
  const rawGetNodeType = uncurryGet(Node.prototype, 'nodeType');
  const rawGetIsConnected = uncurryGet(Node.prototype, 'isConnected');
  const rawGetParentNode = uncurryGet(Node.prototype, 'parentNode');
  const rawGetRootNode = uncurry(Node.prototype.getRootNode);
  const rawGetTextContent = uncurryGet(Node.prototype, 'textContent');
  const containsNode = uncurry(Node.prototype.contains);
  const rawGetDocElement = uncurryGet(Document.prototype, 'documentElement');
  const rawGetDocBody = uncurryGet(Document.prototype, 'body');
  const rawGetDocDesignMode = uncurryGet(Document.prototype, 'designMode');
  const rawGetDocReadyState = uncurryGet(Document.prototype, 'readyState');
  const rawGetDocActiveElement = uncurryGet(Document.prototype, 'activeElement');
  const getDocSelection = uncurry(Document.prototype.getSelection);
  const getSrSelection =
    typeof ShadowRoot !== 'undefined' && typeof ShadowRoot.prototype.getSelection === 'function'
      ? uncurry(ShadowRoot.prototype.getSelection)
      : null;
  const rawGetSelectionAnchorNode =
    typeof Selection !== 'undefined' ? uncurryGet(Selection.prototype, 'anchorNode') : null;
  const selectionToString =
    typeof Selection !== 'undefined' ? uncurry(Selection.prototype.toString) : null;
  const selectionSelectAllChildren =
    typeof Selection !== 'undefined' ? uncurry(Selection.prototype.selectAllChildren) : null;
  const selectionCollapseToEnd =
    typeof Selection !== 'undefined' ? uncurry(Selection.prototype.collapseToEnd) : null;
  const rawGetSrActiveElement = uncurryGet(ShadowRoot.prototype, 'activeElement');
  const execCommand = uncurry(Document.prototype.execCommand);
  const docOpen = uncurry(Document.prototype.open);

  // Input & TextArea descriptors
  const inputValueGet = uncurryGet(HTMLInputElement.prototype, 'value');
  const inputValueSet = uncurrySet(HTMLInputElement.prototype, 'value');
  const inputDefaultValueGet = uncurryGet(HTMLInputElement.prototype, 'defaultValue');
  const textAreaValueGet = uncurryGet(HTMLTextAreaElement.prototype, 'value');
  const textAreaValueSet = uncurrySet(HTMLTextAreaElement.prototype, 'value');
  const textAreaDefaultValueGet = uncurryGet(HTMLTextAreaElement.prototype, 'defaultValue');
  const inputReadOnlyGet = uncurryGet(HTMLInputElement.prototype, 'readOnly');
  const inputReadOnlySet = uncurrySet(HTMLInputElement.prototype, 'readOnly');
  const textAreaReadOnlyGet = uncurryGet(HTMLTextAreaElement.prototype, 'readOnly');
  const textAreaReadOnlySet = uncurrySet(HTMLTextAreaElement.prototype, 'readOnly');
  const inputDisabledGet = uncurryGet(HTMLInputElement.prototype, 'disabled');
  const inputDisabledSet = uncurrySet(HTMLInputElement.prototype, 'disabled');
  const textAreaDisabledGet = uncurryGet(HTMLTextAreaElement.prototype, 'disabled');
  const textAreaDisabledSet = uncurrySet(HTMLTextAreaElement.prototype, 'disabled');
  const inputTypePropGet = uncurryGet(HTMLInputElement.prototype, 'type');
  const inputTypePropSet = uncurrySet(HTMLInputElement.prototype, 'type');
  const inputMaxLengthGet = uncurryGet(HTMLInputElement.prototype, 'maxLength');
  const inputMaxLengthSet = uncurrySet(HTMLInputElement.prototype, 'maxLength');
  const textAreaMaxLengthGet = uncurryGet(HTMLTextAreaElement.prototype, 'maxLength');
  const textAreaMaxLengthSet = uncurrySet(HTMLTextAreaElement.prototype, 'maxLength');
  const fieldsetDisabledGet =
    typeof HTMLFieldSetElement !== 'undefined'
      ? uncurryGet(HTMLFieldSetElement.prototype, 'disabled')
      : null;
  const fieldsetDisabledSet =
    typeof HTMLFieldSetElement !== 'undefined'
      ? uncurrySet(HTMLFieldSetElement.prototype, 'disabled')
      : null;
  const inputSelStartGet = uncurryGet(HTMLInputElement.prototype, 'selectionStart');
  const inputSelEndGet = uncurryGet(HTMLInputElement.prototype, 'selectionEnd');
  const inputSetSelRange = uncurry(HTMLInputElement.prototype.setSelectionRange);
  const textAreaSelStartGet = uncurryGet(HTMLTextAreaElement.prototype, 'selectionStart');
  const textAreaSelEndGet = uncurryGet(HTMLTextAreaElement.prototype, 'selectionEnd');
  const textAreaSetSelRange = uncurry(HTMLTextAreaElement.prototype.setSelectionRange);

  // Native GlobalEventHandlers on* getters (immune to page getters & <form> DOM clobbering)
  const ON_EVENT_TYPES = ['paste', 'beforeinput', 'keydown', 'keypress', 'keyup', 'contextmenu'];
  const elOnGetters = new p.MapCtor();
  const docOnGetters = new p.MapCtor();
  const winOnGetters = new p.MapCtor();
  for (let i = 0; i < ON_EVENT_TYPES.length; i++) {
    const t = ON_EVENT_TYPES[i];
    const prop = 'on' + t;
    const eg = uncurryGet(HTMLElement.prototype, prop) || uncurryGet(Element.prototype, prop);
    if (eg) mapSet(elOnGetters, t, eg);
    const dg = uncurryGet(Document.prototype, prop);
    if (dg) mapSet(docOnGetters, t, dg);
    const wg = uncurryGet(Window.prototype, prop) || uncurryGet(window, prop);
    if (wg) mapSet(winOnGetters, t, wg);
  }

  // Zero-throw fast-path WebIDL brand-checked type guards (ZERO instanceof, ZERO value copies)
  function getNodeType(node) {
    if (!node || typeof node !== 'object' || node === window || !rawGetNodeType) return 0;
    try {
      return rawGetNodeType(node);
    } catch (_) {
      return 0;
    }
  }

  function isHTMLInputElement(el) {
    if (getNodeType(el) !== 1 || !rawGetTagName || !inputReadOnlyGet) return false;
    try {
      const tag = rawGetTagName(el);
      if (tag !== 'INPUT' && tag !== 'input') return false;
      inputReadOnlyGet(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isHTMLTextAreaElement(el) {
    if (getNodeType(el) !== 1 || !rawGetTagName || !textAreaReadOnlyGet) return false;
    try {
      const tag = rawGetTagName(el);
      if (tag !== 'TEXTAREA' && tag !== 'textarea') return false;
      textAreaReadOnlyGet(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isHTMLFieldSetElement(el) {
    if (getNodeType(el) !== 1 || !rawGetTagName || !fieldsetDisabledGet) return false;
    try {
      const tag = rawGetTagName(el);
      if (tag !== 'FIELDSET' && tag !== 'fieldset') return false;
      fieldsetDisabledGet(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isHTMLElement(el) {
    if (getNodeType(el) !== 1 || !rawGetIsContentEditable) return false;
    try {
      rawGetIsContentEditable(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isElement(el) {
    return getNodeType(el) === 1;
  }

  function isShadowRoot(el) {
    if (getNodeType(el) !== 11 || !rawGetSrActiveElement) return false;
    try {
      rawGetSrActiveElement(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isDocument(el) {
    if (getNodeType(el) !== 9 || !rawGetDocActiveElement) return false;
    try {
      rawGetDocActiveElement(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function getEventType(e) {
    if (!e || typeof e !== 'object' || !rawGetEventType) return null;
    try {
      return rawGetEventType(e);
    } catch (_) {
      return null;
    }
  }

  function getKey(e) {
    try {
      return rawGetKey ? rawGetKey(e) : '';
    } catch (_) {
      return '';
    }
  }

  function getCode(e) {
    try {
      return rawGetCode ? rawGetCode(e) : '';
    } catch (_) {
      return '';
    }
  }

  function getCtrlKey(e) {
    try {
      return Boolean(rawGetCtrlKey && rawGetCtrlKey(e));
    } catch (_) {
      return false;
    }
  }

  function getMetaKey(e) {
    try {
      return Boolean(rawGetMetaKey && rawGetMetaKey(e));
    } catch (_) {
      return false;
    }
  }

  function getAltKey(e) {
    try {
      return Boolean(rawGetAltKey && rawGetAltKey(e));
    } catch (_) {
      return false;
    }
  }

  function getShiftKey(e) {
    try {
      return Boolean(rawGetShiftKey && rawGetShiftKey(e));
    } catch (_) {
      return false;
    }
  }

  function getRepeat(e) {
    try {
      return Boolean(rawGetRepeat && rawGetRepeat(e));
    } catch (_) {
      return false;
    }
  }

  function getInputData(e) {
    if (!e || typeof e !== 'object' || !rawGetInputData) return null;
    try {
      return rawGetInputData(e);
    } catch (_) {
      return null;
    }
  }

  function getKeyCode(e) {
    try {
      return rawGetKeyCode ? rawGetKeyCode(e) : 0;
    } catch (_) {
      return 0;
    }
  }

  function getWhich(e) {
    try {
      return rawGetWhich ? rawGetWhich(e) : 0;
    } catch (_) {
      return 0;
    }
  }

  function getMouseButton(e) {
    try {
      return rawGetMouseButton ? rawGetMouseButton(e) : -1;
    } catch (_) {
      return -1;
    }
  }

  function getNativeValue(el) {
    if (isHTMLInputElement(el)) return inputValueGet(el);
    if (isHTMLTextAreaElement(el)) return textAreaValueGet(el);
    return '';
  }

  function getDefaultValue(el) {
    try {
      if (isHTMLInputElement(el) && inputDefaultValueGet) return String(inputDefaultValueGet(el) || '');
      if (isHTMLTextAreaElement(el) && textAreaDefaultValueGet) {
        return String(textAreaDefaultValueGet(el) || '');
      }
    } catch (_) {}
    return '';
  }

  function setNativeValue(el, val) {
    if (isHTMLInputElement(el) && inputValueSet) {
      inputValueSet(el, val);
      return;
    }
    if (isHTMLTextAreaElement(el) && textAreaValueSet) {
      textAreaValueSet(el, val);
    }
  }

  function isReadOnly(el) {
    if (isHTMLInputElement(el) && inputReadOnlyGet) return Boolean(inputReadOnlyGet(el));
    if (isHTMLTextAreaElement(el) && textAreaReadOnlyGet) return Boolean(textAreaReadOnlyGet(el));
    return false;
  }

  function setReadOnly(el, val) {
    if (isHTMLInputElement(el) && inputReadOnlySet) {
      inputReadOnlySet(el, val);
    } else if (isHTMLTextAreaElement(el) && textAreaReadOnlySet) {
      textAreaReadOnlySet(el, val);
    }
    if (!val && isElement(el)) {
      try {
        removeAttribute(el, 'readonly');
      } catch (_) {}
    }
  }

  function isDisabled(el) {
    if (isHTMLInputElement(el) && inputDisabledGet) return Boolean(inputDisabledGet(el));
    if (isHTMLTextAreaElement(el) && textAreaDisabledGet) return Boolean(textAreaDisabledGet(el));
    return false;
  }

  function setDisabled(el, val) {
    if (isHTMLInputElement(el) && inputDisabledSet) {
      inputDisabledSet(el, val);
    } else if (isHTMLTextAreaElement(el) && textAreaDisabledSet) {
      textAreaDisabledSet(el, val);
    }
    if (!val && isElement(el)) {
      try {
        removeAttribute(el, 'disabled');
      } catch (_) {}
    }
  }

  function getInputType(el) {
    try {
      if (isHTMLInputElement(el) && inputTypePropGet) {
        return strToLowerCase(String(inputTypePropGet(el) || 'text'));
      }
    } catch (_) {}
    return 'text';
  }

  function isTextSecurityMask(val) {
    return val === 'disc' || val === 'circle' || val === 'square';
  }

  /**
   * Identifies secret-bearing inputs (<input type="password">, CSS -webkit-text-security masked
   * PIN/SSN fields, and password/CVV autocomplete fields) so plaintext characters are never
   * broadcast via bubbling KeyboardEvents or InputEvent.data.
   */
  function isSensitiveInput(el) {
    try {
      if (!isHTMLInputElement(el)) return false;
      if (getInputType(el) === 'password') return true;
      const acRaw = getAttribute ? getAttribute(el, 'autocomplete') : null;
      if (typeof acRaw === 'string' && acRaw.length > 0) {
        const ac = strToLowerCase(acRaw);
        if (
          strIncludes(ac, 'current-password') ||
          strIncludes(ac, 'new-password') ||
          strIncludes(ac, 'cc-csc')
        ) {
          return true;
        }
      }
      const inlineMask = strToLowerCase(getStyleProp(el, '-webkit-text-security'));
      if (isTextSecurityMask(inlineMask)) return true;
      if (getComputedStyle && styleGetPropertyValue) {
        const cs = getComputedStyle(el);
        if (cs) {
          const compMask = strToLowerCase(
            String(styleGetPropertyValue(cs, '-webkit-text-security') || '')
          );
          if (isTextSecurityMask(compMask)) return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function setInputType(el, val) {
    try {
      if (isHTMLInputElement(el) && inputTypePropSet) {
        inputTypePropSet(el, val);
      }
    } catch (_) {}
  }

  function getMaxLength(el) {
    try {
      if (isHTMLInputElement(el) && inputMaxLengthGet) {
        const v = inputMaxLengthGet(el);
        return typeof v === 'number' && v >= 0 ? v : Infinity;
      }
      if (isHTMLTextAreaElement(el) && textAreaMaxLengthGet) {
        const v = textAreaMaxLengthGet(el);
        return typeof v === 'number' && v >= 0 ? v : Infinity;
      }
    } catch (_) {}
    return Infinity;
  }

  function restoreMaxLength(el, hadAttr, attrVal) {
    try {
      if (!isElement(el)) return;
      if (!hadAttr) {
        removeAttribute(el, 'maxlength');
      } else if (attrVal !== null) {
        setAttribute(el, 'maxlength', attrVal);
      } else if (isHTMLInputElement(el) && inputMaxLengthSet) {
        inputMaxLengthSet(el, -1);
      } else if (isHTMLTextAreaElement(el) && textAreaMaxLengthSet) {
        textAreaMaxLengthSet(el, -1);
      }
    } catch (_) {}
  }

  function isFieldSetDisabled(el) {
    try {
      return isHTMLFieldSetElement(el) && Boolean(fieldsetDisabledGet(el));
    } catch (_) {
      return false;
    }
  }

  function setFieldSetDisabled(el, val) {
    try {
      if (isHTMLFieldSetElement(el) && fieldsetDisabledSet) {
        fieldsetDisabledSet(el, val);
        if (!val) removeAttribute(el, 'disabled');
      }
    } catch (_) {}
  }

  function isInert(el) {
    try {
      return isHTMLElement(el) && htmlInertGet ? Boolean(htmlInertGet(el)) : false;
    } catch (_) {
      return false;
    }
  }

  function setInert(el, val) {
    try {
      if (isHTMLElement(el) && htmlInertSet) {
        htmlInertSet(el, val);
        if (!val) removeAttribute(el, 'inert');
      }
    } catch (_) {}
  }

  function getParentNode(node) {
    try {
      return node && rawGetParentNode ? rawGetParentNode(node) : null;
    } catch (_) {
      return null;
    }
  }

  function getRootNode(node) {
    try {
      return node && rawGetRootNode ? rawGetRootNode(node) : null;
    } catch (_) {
      return null;
    }
  }

  function getStyleProp(el, prop) {
    try {
      if (isHTMLElement(el) && rawGetStyle && styleGetPropertyValue) {
        const st = rawGetStyle(el);
        return st ? String(styleGetPropertyValue(st, prop) || '') : '';
      }
    } catch (_) {}
    return '';
  }

  function setStyleProp(el, prop, val) {
    try {
      if (isHTMLElement(el) && rawGetStyle) {
        const st = rawGetStyle(el);
        if (!st) return;
        if (!val && styleRemoveProperty) {
          styleRemoveProperty(st, prop);
        } else if (styleSetProperty) {
          styleSetProperty(st, prop, val);
        }
      }
    } catch (_) {}
  }

  function getIsContentEditable(el) {
    try {
      if (isHTMLElement(el) && rawGetIsContentEditable) {
        return Boolean(rawGetIsContentEditable(el));
      }
    } catch (_) {}
    return false;
  }

  function getTagName(el) {
    try {
      if (isElement(el) && rawGetTagName) {
        return String(rawGetTagName(el) || '');
      }
    } catch (_) {}
    return '';
  }

  function getTabIndex(el) {
    try {
      if (isHTMLElement(el) && rawGetTabIndex) {
        return rawGetTabIndex(el);
      }
    } catch (_) {}
    return 0;
  }

  function getShadowRoot(el) {
    try {
      if (isElement(el) && rawGetShadowRoot) {
        return rawGetShadowRoot(el);
      }
    } catch (_) {}
    return null;
  }

  function getIsConnected(node) {
    try {
      return Boolean(node && rawGetIsConnected && rawGetIsConnected(node));
    } catch (_) {
      return false;
    }
  }

  function getTextContent(node) {
    try {
      return node && rawGetTextContent ? String(rawGetTextContent(node) || '') : '';
    } catch (_) {
      return '';
    }
  }

  function getDocElement(doc) {
    try {
      return rawGetDocElement ? rawGetDocElement(doc || document) : null;
    } catch (_) {
      return null;
    }
  }

  function getDocBody(doc) {
    try {
      return rawGetDocBody ? rawGetDocBody(doc || document) : null;
    } catch (_) {
      return null;
    }
  }

  function getDocDesignMode(doc) {
    try {
      return rawGetDocDesignMode ? rawGetDocDesignMode(doc || document) : 'off';
    } catch (_) {
      return 'off';
    }
  }

  function getDocReadyState(doc) {
    try {
      return rawGetDocReadyState ? rawGetDocReadyState(doc || document) : 'complete';
    } catch (_) {
      return 'complete';
    }
  }

  function getActiveElement(root) {
    try {
      const target = root || document;
      if (isShadowRoot(target)) return rawGetSrActiveElement(target);
      if (isDocument(target)) return rawGetDocActiveElement(target);
      return null;
    } catch (_) {
      return null;
    }
  }

  function getSelectionAnchorNode(root) {
    try {
      const target = root || document;
      let sel = null;
      if (isShadowRoot(target)) {
        sel = getSrSelection ? getSrSelection(target) : null;
      } else if (isDocument(target)) {
        sel = getDocSelection ? getDocSelection(target) : null;
      }
      return sel && rawGetSelectionAnchorNode ? rawGetSelectionAnchorNode(sel) : null;
    } catch (_) {
      return null;
    }
  }

  function getSelectionText(doc) {
    try {
      const sel = getDocSelection ? getDocSelection(doc || document) : null;
      return sel && selectionToString ? String(selectionToString(sel) || '') : '';
    } catch (_) {
      return '';
    }
  }

  function collapseSelectionToEnd(target) {
    try {
      if (!target || !selectionSelectAllChildren || !selectionCollapseToEnd) return;
      const root = getRootNode(target);
      let sel = null;
      if (isShadowRoot(root) && getSrSelection) {
        sel = getSrSelection(root);
      }
      if (!sel && getDocSelection) {
        sel = getDocSelection(document);
      }
      if (sel) {
        selectionSelectAllChildren(sel, target);
        selectionCollapseToEnd(sel);
      }
    } catch (_) {}
  }

  function getRealInputType(e) {
    if (!e || typeof e !== 'object' || !rawGetInputEventType) return '';
    try {
      return rawGetInputEventType(e) || '';
    } catch (_) {
      return '';
    }
  }

  function readClipboardText(e) {
    try {
      const dt = rawGetClipboardData ? rawGetClipboardData(e) : null;
      return dt ? getData(dt, 'text/plain') || '' : '';
    } catch (_) {
      return '';
    }
  }

  function clipboardHasHtml(e) {
    try {
      let dt = null;
      try {
        dt = rawGetClipboardData ? rawGetClipboardData(e) : null;
      } catch (_) {}
      if (!dt) {
        try {
          dt = rawGetInputDataTransfer ? rawGetInputDataTransfer(e) : null;
        } catch (_) {}
      }
      if (!dt || !getDataTransferTypes) return false;
      const types = getDataTransferTypes(dt);
      if (!types) return false;
      for (let i = 0; i < types.length; i++) {
        if (types[i] === 'text/html') return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  function safeGetSelection(target) {
    try {
      if (isHTMLInputElement(target) && inputSelStartGet && inputSelEndGet) {
        const start = inputSelStartGet(target);
        const end = inputSelEndGet(target);
        if (typeof start === 'number' && typeof end === 'number') {
          return { start, end };
        }
      } else if (isHTMLTextAreaElement(target) && textAreaSelStartGet && textAreaSelEndGet) {
        const start = textAreaSelStartGet(target);
        const end = textAreaSelEndGet(target);
        if (typeof start === 'number' && typeof end === 'number') {
          return { start, end };
        }
      }
    } catch (_) {}
    return { start: null, end: null };
  }

  function safeSetSelection(target, start, end) {
    try {
      if (typeof start !== 'number' || typeof end !== 'number') return;
      if (isHTMLInputElement(target) && inputSetSelRange) {
        inputSetSelRange(target, start, end);
      } else if (isHTMLTextAreaElement(target) && textAreaSetSelRange) {
        textAreaSetSelRange(target, start, end);
      }
    } catch (_) {}
  }

  function safeSetCaret(target, pos) {
    safeSetSelection(target, pos, pos);
  }

  function getNativeOnHandler(node, eventType) {
    try {
      if (node === window) {
        const g = mapGet(winOnGetters, eventType);
        return g ? Boolean(g(window)) : false;
      }
      if (isDocument(node)) {
        const g = mapGet(docOnGetters, eventType);
        return g ? Boolean(g(node)) : false;
      }
      if (isElement(node)) {
        const g = mapGet(elOnGetters, eventType);
        return g ? Boolean(g(node)) : false;
      }
    } catch (_) {}
    return false;
  }

  return Object.freeze({
    ...p,
    addEventListener,
    removeEventListener,
    dispatchEvent,
    preventDefault,
    stopPropagation,
    stopImmediatePropagation,
    composedPath,
    getEventType,
    returnValueDesc,
    getEventReturnValue,
    setEventReturnValue,
    inputTypeDesc,
    rawGetInputEventType,
    inputDataDesc,
    rawGetInputData,
    getInputData,
    getKey,
    getCode,
    getCtrlKey,
    getMetaKey,
    getAltKey,
    getShiftKey,
    getRepeat,
    getKeyCode,
    getWhich,
    getMouseButton,
    clipboardWriteText,
    clipboardWrite,
    attachShadow,
    getShadowRoot,
    getAttribute,
    setAttribute,
    hasAttribute,
    removeAttribute,
    focus,
    execCommand,
    docOpen,
    containsNode,
    isHTMLInputElement,
    isHTMLTextAreaElement,
    isHTMLFieldSetElement,
    isHTMLElement,
    isElement,
    isShadowRoot,
    isDocument,
    getNativeValue,
    getDefaultValue,
    setNativeValue,
    isReadOnly,
    setReadOnly,
    isDisabled,
    setDisabled,
    isFieldSetDisabled,
    setFieldSetDisabled,
    isInert,
    setInert,
    getParentNode,
    getRootNode,
    getStyleProp,
    setStyleProp,
    getInputType,
    isSensitiveInput,
    setInputType,
    getMaxLength,
    restoreMaxLength,
    getIsContentEditable,
    getTagName,
    getTabIndex,
    getIsConnected,
    getTextContent,
    getDocElement,
    getDocBody,
    getDocDesignMode,
    getDocReadyState,
    getActiveElement,
    getSelectionAnchorNode,
    getSelectionText,
    collapseSelectionToEnd,
    getRealInputType,
    readClipboardText,
    clipboardHasHtml,
    safeGetSelection,
    safeSetSelection,
    safeSetCaret,
    getNativeOnHandler,
  });
}
