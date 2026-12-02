import { markCard, watchForPass } from './scoreboard.js';

export function initSpecialTraps() {
  // T20a: textarea multiline
  const t20a = document.getElementById('t20a');
  t20a.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertFromPaste') e.preventDefault();
  });
  watchForPass(t20a, 'T20a');

  // T20b: email input (selectionStart === null) + length-delta
  const t20b = document.getElementById('t20b');
  let t20bLast = '';
  t20b.addEventListener('input', () => {
    if (t20b.value.length - t20bLast.length > 1) {
      t20b.value = t20bLast;
      return;
    }
    t20bLast = t20b.value;
  });
  watchForPass(t20b, 'T20b');

  // T21: contenteditable + user-select:none + paste/beforeinput/keydown
  const t21 = document.getElementById('t21');
  t21.addEventListener('paste', (e) => e.preventDefault());
  t21.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertFromPaste') e.preventDefault();
  });
  t21.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') e.preventDefault();
  });
  watchForPass(t21, 'T21', () => t21.textContent);

  // T22a: Open Shadow DOM custom element
  if (!customElements.get('mp-open-shadow')) {
    class MpOpenShadow extends HTMLElement {
      constructor() {
        super();
        const root = this.attachShadow({ mode: 'open' });
        root.innerHTML = `
          <style>
            input {
              width: 100%; box-sizing: border-box;
              background: #1e293b; border: 1px solid #334155; border-radius: 7px;
              color: #f8fafc; padding: 8px 10px; font-size: 13px;
              font-family: ui-monospace, monospace;
            }
          </style>
          <input id="t22a-input" type="password" onpaste="return false" placeholder="Open Shadow DOM input" />
        `;
        const input = root.getElementById('t22a-input');
        input.addEventListener('paste', (e) => e.preventDefault());
        input.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') e.preventDefault();
        });
        input.addEventListener('input', () => {
          if (input.value.length > 1) markCard('T22a', 'pass');
        });
      }
    }
    customElements.define('mp-open-shadow', MpOpenShadow);
  }

  // T22b: Closed Shadow DOM custom element
  if (!customElements.get('mp-closed-shadow')) {
    class MpClosedShadow extends HTMLElement {
      #input;
      constructor() {
        super();
        const root = this.attachShadow({ mode: 'closed' });
        root.innerHTML = `
          <style>
            input {
              width: 100%; box-sizing: border-box;
              background: #1e293b; border: 1px solid #334155; border-radius: 7px;
              color: #f8fafc; padding: 8px 10px; font-size: 13px;
              font-family: ui-monospace, monospace;
            }
          </style>
          <input id="t22b-input" type="password" onpaste="return false" placeholder="Closed Shadow DOM input" />
        `;
        this.#input = root.getElementById('t22b-input');
        this.#input.addEventListener('paste', (e) => e.preventDefault());
        this.#input.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') e.preventDefault();
        });
        this.#input.addEventListener('input', () => {
          if (this.#input.value.length > 1) markCard('T22b', 'pass');
        });
      }
      focusInner() {
        this.#input.focus();
      }
      getTestValue() {
        return this.#input.value;
      }
      clearTestValue() {
        this.#input.value = '';
      }
    }
    customElements.define('mp-closed-shadow', MpClosedShadow);
  }

  // T24a: contextmenu blocker
  window.__t24aBlockerRan = false;
  const t24a = document.getElementById('t24a');
  t24a.addEventListener('contextmenu', (e) => {
    window.__t24aBlockerRan = true;
    e.preventDefault();
  });
}
