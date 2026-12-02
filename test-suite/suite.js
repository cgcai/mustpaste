(() => {
  'use strict';

  // Configure cross-origin iframe URL from ?crossPort=XXXX (default 8766)
  const params = new URLSearchParams(window.location.search);
  const crossPort = params.get('crossPort') || '8766';
  const crossFrame = document.getElementById('frame-cross-origin');
  if (crossFrame) {
    crossFrame.src = `http://127.0.0.1:${crossPort}/cross-origin-frame.html`;
  }

  // Scoreboard helper
  function updateScoreboard() {
    const cards = document.querySelectorAll('.card[data-test]');
    let passed = 0;
    cards.forEach((card) => {
      if (card.dataset.status === 'pass') passed++;
    });
    const passedEl = document.getElementById('score-passed');
    const totalEl = document.getElementById('score-total');
    if (passedEl) passedEl.textContent = String(passed);
    if (totalEl) totalEl.textContent = String(cards.length);
  }

  function markCard(testId, status) {
    const card = document.querySelector(`.card[data-test="${testId}"]`);
    if (!card) return;
    card.dataset.status = status;
    const badge = card.querySelector('.badge');
    if (badge) {
      badge.className = 'badge badge-' + status;
      badge.textContent = status === 'pass' ? 'Pass' : status === 'blocked' ? 'Blocked' : 'Ready';
    }
    updateScoreboard();
  }

  // Track input value changes to update interactive badges
  function watchForPass(el, testId, getter) {
    const read = getter || (() => el.value);
    const handler = () => {
      const val = read();
      if (val && val.length > 1) markCard(testId, 'pass');
      else markCard(testId, 'ready');
    };
    el.addEventListener('input', handler);
    el.addEventListener('change', handler);
  }

  // Clipboard helper buttons
  const clipSource = document.getElementById('clipboard-source');
  document.getElementById('btn-copy-token')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(clipSource.value);
    } catch (_) {
      clipSource.select();
      document.execCommand('copy');
    }
  });

  document.getElementById('btn-reset-all')?.addEventListener('click', () => {
    window.location.reload();
  });

  // ---------------------------------------------------------------------------
  // Group A: paste Event Blocking
  // ---------------------------------------------------------------------------
  // T01 & T02 use inline attributes in HTML
  watchForPass(document.getElementById('t01'), 'T01');
  watchForPass(document.getElementById('t02'), 'T02');

  // T03: IDL property el.onpaste = () => false
  const t03 = document.getElementById('t03');
  t03.onpaste = () => false;
  watchForPass(t03, 'T03');

  // T04: addEventListener('paste') bubble
  const t04 = document.getElementById('t04');
  t04.addEventListener('paste', (e) => e.preventDefault());
  watchForPass(t04, 'T04');

  // T05: window capture-phase paste blocker
  const t05 = document.getElementById('t05');
  window.addEventListener('paste', (e) => {
    if (e.target && e.target.id === 't05') e.preventDefault();
  }, true);
  watchForPass(t05, 'T05');

  // T06: legacy e.returnValue = false
  const t06 = document.getElementById('t06');
  t06.addEventListener('paste', (e) => {
    e.returnValue = false;
  });
  watchForPass(t06, 'T06');

  // T07: EventListener object { handleEvent(e) }
  const t07 = document.getElementById('t07');
  t07.addEventListener('paste', {
    handleEvent(e) {
      e.preventDefault();
    },
  });
  watchForPass(t07, 'T07');

  // T08: Delegated document listener
  const t08 = document.getElementById('t08');
  document.addEventListener('paste', (e) => {
    if (e.target && e.target.classList && e.target.classList.contains('t08-block')) {
      e.preventDefault();
    }
  });
  watchForPass(t08, 'T08');

  // T09: Dynamically inserted input + focus attachment + MutationObserver re-enforcing onpaste
  const t09Slot = document.getElementById('t09-slot');
  const t09 = document.createElement('input');
  t09.id = 't09';
  t09.type = 'text';
  t09.placeholder = 'Dynamic input (Ctrl+V)';
  t09.setAttribute('onpaste', 'return false');
  t09.addEventListener('focus', () => {
    t09.setAttribute('onpaste', 'return false');
    t09.onpaste = () => false;
  });
  t09Slot.appendChild(t09);
  const t09Observer = new MutationObserver(() => {
    if (t09.getAttribute('onpaste') !== 'return false') {
      t09.setAttribute('onpaste', 'return false');
    }
  });
  t09Observer.observe(t09, { attributes: true, attributeFilter: ['onpaste'] });
  watchForPass(t09, 'T09');

  // T10: Async setTimeout clear on paste (does NOT call preventDefault)
  const t10 = document.getElementById('t10');
  t10.addEventListener('paste', () => {
    setTimeout(() => {
      t10.value = '';
    }, 0);
  });
  watchForPass(t10, 'T10');

  // ---------------------------------------------------------------------------
  // Group B: Keyboard Event Blocking
  // ---------------------------------------------------------------------------
  // T11: keydown Ctrl+V / Cmd+V preventDefault
  const t11 = document.getElementById('t11');
  t11.addEventListener('keydown', (e) => {
    if (
      (e.ctrlKey || e.metaKey) &&
      (e.key.toLowerCase() === 'v' || e.code === 'KeyV' || e.keyCode === 86)
    ) {
      e.preventDefault();
    }
  });
  watchForPass(t11, 'T11');

  // T12: inline onkeydown in HTML
  watchForPass(document.getElementById('t12'), 'T12');

  // T13: keydown Shift+Insert blocker
  const t13 = document.getElementById('t13');
  t13.addEventListener('keydown', (e) => {
    if (e.shiftKey && (e.key === 'Insert' || e.code === 'Insert' || e.keyCode === 45)) {
      e.preventDefault();
    }
  });
  watchForPass(t13, 'T13');

  // T14: keyup Ctrl+V value clearer
  const t14 = document.getElementById('t14');
  t14.addEventListener('keyup', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'v' || e.code === 'KeyV')) {
      t14.value = '';
    }
  });
  watchForPass(t14, 'T14');

  // T15: Modifier-key readOnly + blur trap
  const t15 = document.getElementById('t15');
  t15.addEventListener('keydown', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      t15.readOnly = true;
      t15.blur();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      t15.readOnly = false;
    }
  });
  watchForPass(t15, 'T15');

  // ---------------------------------------------------------------------------
  // Group C: beforeinput & input Heuristic Blocking
  // ---------------------------------------------------------------------------
  // T16: beforeinput insertFromPaste
  const t16 = document.getElementById('t16');
  t16.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromPasteAsQuotation') {
      e.preventDefault();
    }
  });
  watchForPass(t16, 'T16');

  // T17: input event checking e.inputType === 'insertFromPaste'
  const t17 = document.getElementById('t17');
  let t17Last = '';
  t17.addEventListener('input', (e) => {
    if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromPasteAsQuotation') {
      t17.value = t17Last;
      return;
    }
    t17Last = t17.value;
  });
  watchForPass(t17, 'T17');

  // T18: input length-delta > 1 reversion
  const t18 = document.getElementById('t18');
  let t18Last = '';
  t18.addEventListener('input', () => {
    if (t18.value.length - t18Last.length > 1) {
      t18.value = t18Last;
      return;
    }
    t18Last = t18.value;
  });
  watchForPass(t18, 'T18');

  // T19: Simulated React-18 async controlled input with length-delta rejection
  const t19 = document.getElementById('t19');
  const t19Mirror = document.getElementById('t19-state-mirror');
  window.__t19State = '';
  let t19Pending = false;
  t19.addEventListener('input', () => {
    const candidate = t19.value;
    if (t19Pending) return;
    t19Pending = true;
    queueMicrotask(() => {
      t19Pending = false;
      if (candidate.length - window.__t19State.length > 1) {
        // Reject paste & re-render DOM from controlled state
        t19.value = window.__t19State;
      } else {
        window.__t19State = candidate;
        t19.value = window.__t19State;
      }
      t19Mirror.textContent = window.__t19State || '(empty)';
      if (window.__t19State.length > 1) markCard('T19', 'pass');
    });
  });

  // ---------------------------------------------------------------------------
  // Group D: Special Inputs, ContentEditable, Shadow DOM, ContextMenu
  // ---------------------------------------------------------------------------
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

  // T22b: Closed Shadow DOM custom element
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

  // T24a: contextmenu blocker
  const t24a = document.getElementById('t24a');
  t24a.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------------------------------------------------------------------------
  // Group E: Regression & Non-Interference Fixtures
  // ---------------------------------------------------------------------------
  // R02: Custom Ctrl+S shortcut
  window.__ctrlSCount = 0;
  const r02Mirror = document.getElementById('r02-ctrls-mirror');
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      window.__ctrlSCount++;
      r02Mirror.textContent = String(window.__ctrlSCount);
    }
  });

  // R03: Phone number formatter (must NOT be clobbered by fallback!)
  const r03 = document.getElementById('r03-phone-mask');
  r03.addEventListener('input', () => {
    const digits = r03.value.replace(/\D/g, '').slice(0, 10);
    if (digits.length === 10) {
      r03.value = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    } else if (digits.length > 6) {
      r03.value = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    } else if (digits.length > 3) {
      r03.value = `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
    } else {
      r03.value = digits;
    }
  });

  // R04: Form events (input, change, submit)
  window.__r04Events = [];
  window.__r04SubmittedValue = null;
  const r04Form = document.getElementById('r04-form');
  const r04Input = document.getElementById('r04-input');
  r04Input.addEventListener('input', () => window.__r04Events.push('input'));
  r04Input.addEventListener('change', () => window.__r04Events.push('change'));
  r04Form.addEventListener('submit', (e) => {
    e.preventDefault();
    window.__r04Events.push('submit');
    window.__r04SubmittedValue = r04Input.value;
  });

  // R06: Global non-form paste listener (must still fire when document.body is focused)
  window.__r06GlobalPasteText = null;
  const r06Mirror = document.getElementById('r06-global-mirror');
  document.addEventListener('paste', (e) => {
    if (document.activeElement === document.body || document.activeElement === document.documentElement) {
      const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
      window.__r06GlobalPasteText = text;
      r06Mirror.textContent = text || '(empty)';
    }
  });

  updateScoreboard();
})();
