import { MSG } from '../../shared/constants.js';
import { focusOrOpenDashboardTab } from '../../shared/dashboard-nav.js';

export function sendRuntimeMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (resp) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message || 'Extension communication failed.' });
        return;
      }
      resolve(resp || null);
    });
  });
}

export async function openDashboard() {
  try {
    if (chrome.runtime && typeof chrome.runtime.openOptionsPage === 'function') {
      await chrome.runtime.openOptionsPage();
      return;
    }
  } catch (_) {}

  try {
    await focusOrOpenDashboardTab();
  } catch (_) {
    await sendRuntimeMessage({ type: MSG.OPEN_DASHBOARD });
  }
}
