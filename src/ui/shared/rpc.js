import { MSG } from '../../shared/constants.js';

export function sendRuntimeMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (resp) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(resp || null);
    });
  });
}

export async function openDashboard() {
  const dashboardUrl = chrome.runtime.getURL('dashboard.html');
  try {
    if (chrome.runtime && typeof chrome.runtime.openOptionsPage === 'function') {
      await chrome.runtime.openOptionsPage();
      return;
    }
  } catch (_) {}

  try {
    const existingTabs = await chrome.tabs.query({ url: dashboardUrl });
    if (existingTabs && existingTabs[0] && typeof existingTabs[0].id === 'number') {
      await chrome.tabs.update(existingTabs[0].id, { active: true });
      if (typeof existingTabs[0].windowId === 'number') {
        await chrome.windows.update(existingTabs[0].windowId, { focused: true });
      }
      return;
    }
  } catch (_) {}

  try {
    await chrome.tabs.create({ url: dashboardUrl });
  } catch (_) {
    sendRuntimeMessage({ type: MSG.OPEN_DASHBOARD });
  }
}
