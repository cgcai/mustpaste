/**
 * Focuses an existing Rules Dashboard tab if open, otherwise opens a new one.
 * Shared between UI RPC helpers and the background UI state service.
 * @returns {Promise<void>}
 */
export async function focusOrOpenDashboardTab() {
  const dashboardUrl = chrome.runtime.getURL('dashboard.html');
  const existingTabs = await chrome.tabs.query({ url: dashboardUrl });
  if (existingTabs && existingTabs[0] && typeof existingTabs[0].id === 'number') {
    await chrome.tabs.update(existingTabs[0].id, { active: true });
    if (typeof existingTabs[0].windowId === 'number') {
      await chrome.windows.update(existingTabs[0].windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url: dashboardUrl });
}
