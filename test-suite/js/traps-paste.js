import { watchForPass } from './scoreboard.js';

export function initPasteTraps() {
  // T01 & T02 use inline HTML attributes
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
  window.addEventListener(
    'paste',
    (e) => {
      if (e.target && e.target.id === 't05') e.preventDefault();
    },
    true
  );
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

  // T09: Dynamically inserted input + focus re-attach + MutationObserver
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

  // T10: Async setTimeout clear on paste
  const t10 = document.getElementById('t10');
  t10.addEventListener('paste', () => {
    setTimeout(() => {
      t10.value = '';
    }, 0);
  });
  watchForPass(t10, 'T10');
}
