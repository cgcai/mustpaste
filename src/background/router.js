import { MSG } from '../shared/constants.js';

export function createMessageRouter(ruleService, rulesStore) {
  const handlers = {
    [MSG.FRAME_READY]: (msg, sender) => ruleService.handleFrameReady(msg, sender),
    [MSG.GET_EFFECTIVE_STATE]: (msg, sender) => ruleService.getEffectiveState(msg, sender),
    [MSG.PASTE_UNBLOCKED]: (msg, sender) => ruleService.handlePasteUnblocked(msg, sender),
    [MSG.GET_POPUP_STATE]: (msg) => ruleService.getPopupState(msg),
    [MSG.GET_DASHBOARD_STATE]: () => ruleService.getDashboardState(),
    [MSG.OPEN_DASHBOARD]: () => ruleService.openDashboard(),
    [MSG.SET_GLOBAL_ENABLED]: (msg) => ruleService.setGlobalEnabled(msg),
    [MSG.ADD_RULE]: (msg) => ruleService.addRule(msg),
    [MSG.UPDATE_RULE]: (msg) => ruleService.updateRule(msg),
    [MSG.TOGGLE_RULE]: (msg) => ruleService.toggleRule(msg),
    [MSG.REMOVE_RULE]: (msg) => ruleService.removeRule(msg),
    [MSG.ENABLE_MATCHING_FOR_TAB]: (msg) => ruleService.enableMatchingForTab(msg),
    [MSG.DISABLE_FOR_TAB]: (msg) => ruleService.disableForTab(msg),
    [MSG.RESET_ALL_RULE_STATS]: () => ruleService.resetAllRuleStats(),
    [MSG.RESET_TAB_STATS]: (msg) => ruleService.resetTabStats(msg),
    [MSG.EXPORT_DATA]: () => ruleService.exportData(),
    [MSG.IMPORT_DATA]: (msg) => ruleService.importData(msg),
    [MSG.RUN_MIGRATIONS]: (msg) => ruleService.runMigrationsNow(msg),
  };

  return function handleMessage(msg, sender, sendResponse) {
    if (!msg || typeof msg !== 'object') return false;
    const handler = handlers[msg.type];
    if (!handler) {
      sendResponse({ ok: false, error: 'unknown_message' });
      return false;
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
