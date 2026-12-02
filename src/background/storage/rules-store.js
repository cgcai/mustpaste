import { MAX_BACKUPS, SCHEMA_VERSION, STORAGE_KEYS } from '../../shared/constants.js';
import { normalizeRuleRecord } from '../../shared/rule-model.js';
import { runStorageMigrations } from './migrations.js';
import { writeRulesToSync } from './sync-mirror.js';

export function createRulesStore() {
  let initPromise = null;
  let mutationChain = Promise.resolve();

  function ensureInitialized(reason = 'startup') {
    if (!initPromise) {
      initPromise = runStorageMigrations(reason).catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    return initPromise;
  }

  function resetInitForMigration(reason = 'update') {
    initPromise = runStorageMigrations(reason).catch((err) => {
      initPromise = null;
      throw err;
    });
    return initPromise;
  }

  async function getSettings() {
    await ensureInitialized();
    const data = await chrome.storage.local.get({
      [STORAGE_KEYS.GLOBAL_ENABLED]: true,
      [STORAGE_KEYS.RULES]: [],
    });
    const rawRules = Array.isArray(data[STORAGE_KEYS.RULES]) ? data[STORAGE_KEYS.RULES] : [];
    return {
      globalEnabled:
        data[STORAGE_KEYS.GLOBAL_ENABLED] !== undefined
          ? Boolean(data[STORAGE_KEYS.GLOBAL_ENABLED])
          : true,
      rules: rawRules.map(normalizeRuleRecord),
    };
  }

  async function saveBackupSnapshot(reason, rules, globalEnabled) {
    const data = await chrome.storage.local.get({ [STORAGE_KEYS.BACKUPS]: [] });
    const backups = Array.isArray(data[STORAGE_KEYS.BACKUPS])
      ? data[STORAGE_KEYS.BACKUPS].slice()
      : [];
    backups.unshift({
      fromVersion: SCHEMA_VERSION,
      toVersion: SCHEMA_VERSION,
      reason,
      savedAt: Date.now(),
      data: { globalEnabled, rules },
    });
    await chrome.storage.local.set({
      [STORAGE_KEYS.BACKUPS]: backups.slice(0, MAX_BACKUPS),
    });
  }

  function mutateRules(mutatorFn, { syncToCloud = true, backupBefore = false } = {}) {
    const next = mutationChain.then(async () => {
      const settings = await getSettings();
      const result = await mutatorFn(settings.rules, settings);
      if (result && result.changed) {
        if (backupBefore && settings.rules.length > 0) {
          await saveBackupSnapshot('pre-replace', settings.rules, settings.globalEnabled);
        }
        const normalized = result.rules.map(normalizeRuleRecord);
        const nextGlobal =
          result.globalEnabled !== undefined ? Boolean(result.globalEnabled) : settings.globalEnabled;
        await chrome.storage.local.set({
          [STORAGE_KEYS.SCHEMA_VERSION]: SCHEMA_VERSION,
          [STORAGE_KEYS.GLOBAL_ENABLED]: nextGlobal,
          [STORAGE_KEYS.RULES]: normalized,
        });
        if (syncToCloud) {
          await writeRulesToSync(normalized, nextGlobal);
        }
        return { ...result, rules: normalized, globalEnabled: nextGlobal };
      }
      return result;
    });
    mutationChain = next.catch(() => {});
    return next;
  }

  async function setGlobalEnabled(enabled) {
    const nextEnabled = Boolean(enabled);
    const settings = await getSettings();
    await chrome.storage.local.set({
      [STORAGE_KEYS.SCHEMA_VERSION]: SCHEMA_VERSION,
      [STORAGE_KEYS.GLOBAL_ENABLED]: nextEnabled,
    });
    await writeRulesToSync(settings.rules, nextEnabled);
    return nextEnabled;
  }

  return {
    ensureInitialized,
    resetInitForMigration,
    getSettings,
    mutateRules,
    setGlobalEnabled,
  };
}
