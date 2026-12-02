import { updateScoreboard } from './scoreboard.js';
import { initPasteTraps } from './traps-paste.js';
import { initKeyboardTraps } from './traps-keyboard.js';
import { initInputTraps } from './traps-input.js';
import { initSpecialTraps } from './traps-special.js';
import { initRegressions } from './regressions.js';

// Configure cross-origin iframe URL from ?crossPort=XXXX (default 8766)
const params = new URLSearchParams(window.location.search);
const crossPort = params.get('crossPort') || '8766';
const crossFrame = document.getElementById('frame-cross-origin');
if (crossFrame) {
  crossFrame.src = `http://127.0.0.1:${crossPort}/cross-origin-frame.html`;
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

initPasteTraps();
initKeyboardTraps();
initInputTraps();
initSpecialTraps();
initRegressions();
updateScoreboard();
