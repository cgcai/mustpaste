import { MSG } from '../shared/constants.js';

export function createMessageRouter(
  { telemetryService, ruleCrudService, importExportService, uiStateService },
  rulesStore
) {
  // Use Map (never plain object prototype lookup) so messages like { type: 'toString' }
  // cannot match Object.prototype.
  const CONTENT_HANDLERS = new Map([
    [MSG.FRAME_READY, (msg, sender) => telemetryService.handleFrameReady(msg, sender)],
    [MSG.GET_EFFECTIVE_STATE, (msg, sender) => telemetryService.getEffectiveState(msg, sender)],
    [MSG.PASTE_UNBLOCKED, (msg, sender) => telemetryService.handlePasteUnblocked(msg, sender)],
  ]);

  const UI_HANDLERS = new Map([
    [MSG.GET_POPUP_STATE, (msg) => uiStateService.getPopupState(msg)],
    [MSG.GET_DASHBOARD_STATE, () => uiStateService.getDashboardState()],
    [MSG.OPEN_DASHBOARD, () => uiStateService.openDashboard()],
    [MSG.SET_GLOBAL_ENABLED, (msg) => ruleCrudService.setGlobalEnabled(msg)],
    [MSG.ADD_RULE, (msg) => ruleCrudService.addRule(msg)],
    [MSG.UPDATE_RULE, (msg) => ruleCrudService.updateRule(msg)],
    [MSG.TOGGLE_RULE, (msg) => ruleCrudService.toggleRule(msg)],
    [MSG.REMOVE_RULE, (msg) => ruleCrudService.removeRule(msg)],
    [MSG.ENABLE_MATCHING_FOR_TAB, (msg) => ruleCrudService.enableMatchingForTab(msg)],
    [MSG.DISABLE_FOR_TAB, (msg) => ruleCrudService.disableForTab(msg)],
    [MSG.RESET_ALL_RULE_STATS, () => ruleCrudService.resetAllRuleStats()],
    [MSG.RESET_TAB_STATS, (msg) => ruleCrudService.resetTabStats(msg)],
    [MSG.EXPORT_DATA, () => importExportService.exportData()],
    [MSG.IMPORT_DATA, (msg) => importExportService.importData(msg)],
    [MSG.RUN_MIGRATIONS, (msg) => ruleCrudService.runMigrationsNow(msg)],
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
      sendResponse({ ok: false, error: String(err && err.message ? err.message : err) });
    });

    return true;
  };
}
