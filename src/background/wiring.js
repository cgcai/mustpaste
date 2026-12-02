import { createRulesStore } from './storage/rules-store.js';
import { createTabStatsStore } from './storage/tab-stats-store.js';
import { createScriptRegistrar } from './scripting/script-registrar.js';
import { createBadgeController } from './ui/badge-controller.js';
import { createRuleService } from './services/rule-service.js';
import { createMessageRouter } from './router.js';

export function createRouterMessageHandler() {
  const rulesStore = createRulesStore();
  const tabStatsStore = createTabStatsStore();
  const scriptRegistrar = createScriptRegistrar(rulesStore);
  const badgeController = createBadgeController(rulesStore, tabStatsStore);
  const ruleService = createRuleService({
    rulesStore,
    tabStatsStore,
    scriptRegistrar,
    badgeController,
  });
  const handleMessage = createMessageRouter(ruleService, rulesStore);

  return {
    rulesStore,
    tabStatsStore,
    scriptRegistrar,
    badgeController,
    ruleService,
    handleMessage,
  };
}
