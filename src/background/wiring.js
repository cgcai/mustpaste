import { createRulesStore } from './storage/rules-store.js';
import { createTabStatsStore } from './storage/tab-stats-store.js';
import { createScriptRegistrar } from './scripting/script-registrar.js';
import { createBadgeController } from './ui/badge-controller.js';
import { createTelemetryService } from './services/telemetry-service.js';
import { createRuleCrudService } from './services/rule-crud-service.js';
import { createImportExportService } from './services/import-export-service.js';
import { createUiStateService } from './services/ui-state-service.js';
import { createMessageRouter } from './router.js';

export function createRouterMessageHandler() {
  const rulesStore = createRulesStore();
  const tabStatsStore = createTabStatsStore();
  const scriptRegistrar = createScriptRegistrar(rulesStore);
  const badgeController = createBadgeController(rulesStore, tabStatsStore);

  const telemetryService = createTelemetryService({
    rulesStore,
    tabStatsStore,
    badgeController,
  });
  const ruleCrudService = createRuleCrudService({
    rulesStore,
    tabStatsStore,
    scriptRegistrar,
    badgeController,
  });
  const importExportService = createImportExportService({
    rulesStore,
    scriptRegistrar,
    badgeController,
  });
  const uiStateService = createUiStateService({
    rulesStore,
    tabStatsStore,
  });

  const handleMessage = createMessageRouter(
    {
      telemetryService,
      ruleCrudService,
      importExportService,
      uiStateService,
    },
    rulesStore
  );

  return {
    rulesStore,
    tabStatsStore,
    scriptRegistrar,
    badgeController,
    telemetryService,
    handleMessage,
  };
}
