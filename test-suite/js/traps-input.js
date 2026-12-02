import { markCard, watchForPass } from './scoreboard.js';

export function initInputTraps() {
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
        t19.value = window.__t19State;
      } else {
        window.__t19State = candidate;
        t19.value = window.__t19State;
      }
      t19Mirror.textContent = window.__t19State || '(empty)';
      if (window.__t19State.length > 1) markCard('T19', 'pass');
    });
  });
}
