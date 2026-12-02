import { MAX_BACKUPS, SCHEMA_VERSION, STORAGE_KEYS } from '../../shared/constants.js';
import { normalizeRuleRecord } from '../../shared/rule-model.js';
import { runStorageMigrations } from './migrations.js';
import { writeRulesToSync } from './sync-mirror.js';

export function createRulesStore() {
  let initPromise = null;
  let mutationChain = Promise.resolve();
  let cachedSettings = null;

  function invalidateCache() {
    cachedSettings = null;
  }

  function ensureInitialized(reason = 'startup') {
    if (!initPromise) {
      initPromise = runStorageMigrations(reason)
        .then((res) => {
          cachedSettings = null;
          return res;
        })
        .catch((err) => {
          initPromise = null;
          throw err;
        });
    }
    return initPromise;
  }

  function resetInitForMigration(reason = 'update') {
    cachedSettings = null;
    initPromise = runStorageMigrations(reason)
      .then((res) => {
        cachedSettings = null;
        return res;
      })
      .catch((err) => {
        initPromise = null;
        throw err;
      });
    return initPromise;
  }

  async function getSettings() {
    await ensureInitialized();
    if (cachedSettings) {
      return cachedSettings;
    }
    const data = await chrome.storage.local.get({
      [STORAGE_KEYS.GLOBAL_ENABLED]: true,
      [STORAGE_KEYS.RULES]: [],
    });
    const rawRules = Array.isArray(data[STORAGE_KEYS.RULES]) ? data[STORAGE_KEYS.RULES] : [];
    const settings = {
      globalEnabled:
        data[STORAGE_KEYS.GLOBAL_ENABLED] !== undefined
          ? Boolean(data[STORAGE_KEYS.GLOBAL_ENABLED])
          : true,
      rules: rawRules.map(normalizeRuleRecord),
    };
    cachedSettings = settings;
    return settings;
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
        cachedSettings = { globalEnabled: nextGlobal, rules: normalized };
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

  function setGlobalEnabled(enabled) {
    const nextEnabled = Boolean(enabled);
    const next = mutationChain.then(async () => {
      const settings = await getSettings();
      await chrome.storage.local.set({
        [STORAGE_KEYS.SCHEMA_VERSION]: SCHEMA_VERSION,
        [STORAGE_KEYS.GLOBAL_ENABLED]: nextEnabled,
      });
      cachedSettings = { globalEnabled: nextEnabled, rules: settings.rules };
      await writeRulesToSync(settings.rules, nextEnabled);
      return nextEnabled;
    });
    mutationChain = next.catch(() => {});
    return next;
  }

  return {
    ensureInitialized,
    resetInitForMigration,
    invalidateCache,
    getSettings,
    mutateRules,
    setGlobalEnabled,
  };
}
