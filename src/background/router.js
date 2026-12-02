import { MSG } from '../shared/constants.js';

export function createMessageRouter(ruleService, rulesStore) {
  // L1 Security Fix: Use Map (never plain object prototype lookup) so messages like
  // { type: 'toString' } or { type: 'constructor' } cannot match Object.prototype.
  const CONTENT_HANDLERS = new Map([
    [MSG.FRAME_READY, (msg, sender) => ruleService.handleFrameReady(msg, sender)],
    [MSG.GET_EFFECTIVE_STATE, (msg, sender) => ruleService.getEffectiveState(msg, sender)],
    [MSG.PASTE_UNBLOCKED, (msg, sender) => ruleService.handlePasteUnblocked(msg, sender)],
  ]);

  const UI_HANDLERS = new Map([
    [MSG.GET_POPUP_STATE, (msg) => ruleService.getPopupState(msg)],
    [MSG.GET_DASHBOARD_STATE, () => ruleService.getDashboardState()],
    [MSG.OPEN_DASHBOARD, () => ruleService.openDashboard()],
    [MSG.SET_GLOBAL_ENABLED, (msg) => ruleService.setGlobalEnabled(msg)],
    [MSG.ADD_RULE, (msg) => ruleService.addRule(msg)],
    [MSG.UPDATE_RULE, (msg) => ruleService.updateRule(msg)],
    [MSG.TOGGLE_RULE, (msg) => ruleService.toggleRule(msg)],
    [MSG.REMOVE_RULE, (msg) => ruleService.removeRule(msg)],
    [MSG.ENABLE_MATCHING_FOR_TAB, (msg) => ruleService.enableMatchingForTab(msg)],
    [MSG.DISABLE_FOR_TAB, (msg) => ruleService.disableForTab(msg)],
    [MSG.RESET_ALL_RULE_STATS, () => ruleService.resetAllRuleStats()],
    [MSG.RESET_TAB_STATS, (msg) => ruleService.resetTabStats(msg)],
    [MSG.EXPORT_DATA, () => ruleService.exportData()],
    [MSG.IMPORT_DATA, (msg) => ruleService.importData(msg)],
    [MSG.RUN_MIGRATIONS, (msg) => ruleService.runMigrationsNow(msg)],
  ]);

  function isExtensionUiSender(sender) {
    if (!sender || sender.id !== chrome.runtime.id) return false;
    const extOriginPrefix = chrome.runtime.getURL('');
    return typeof sender.url === 'string' && sender.url.startsWith(extOriginPrefix);
  }

  return function handleMessage(msg, sender, sendResponse) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      sendResponse({ ok: false, error: 'unknown_message' });
      return false;
    }
    if (!sender || sender.id !== chrome.runtime.id) {
      sendResponse({ ok: false, error: 'unauthorized' });
      return false;
    }

    let handler = CONTENT_HANDLERS.get(msg.type);
    if (!handler) {
      handler = UI_HANDLERS.get(msg.type);
      if (!handler) {
        sendResponse({ ok: false, error: 'unknown_message' });
        return false;
      }
      if (!isExtensionUiSender(sender)) {
        sendResponse({ ok: false, error: 'unauthorized' });
        return false;
      }
    }

    (async () => {
      await rulesStore.ensureInitialized();
      const result = await handler(msg, sender);
      sendResponse(result);
    })().catch((err) => {
      sendResponse({ ok: false, error: String(err) });
    });

    return true;
  };
}
