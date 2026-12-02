import { watchForPass } from './scoreboard.js';

export function initKeyboardTraps() {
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
}
