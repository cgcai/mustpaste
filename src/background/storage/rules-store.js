import { MAX_BACKUPS, SCHEMA_VERSION, STORAGE_KEYS } from '../../shared/constants.js';
import { normalizeRuleRecord } from '../../shared/rule-model.js';
import { runStorageMigrations } from './migrations.js';
import { writeRulesToSync } from './sync-mirror.js';

function rulesEqualSnapshot(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const r1 = a[i];
    const r2 = b[i];
    if (!r1 || !r2) return false;
    if (
      r1.id !== r2.id ||
      r1.pattern !== r2.pattern ||
      Boolean(r1.enabled) !== Boolean(r2.enabled) ||
      r1.note !== r2.note ||
      r1.updatedAt !== r2.updatedAt ||
      r1.neutralizedCount !== r2.neutralizedCount ||
      r1.matchCount !== r2.matchCount ||
      r1.lastMatchedAt !== r2.lastMatchedAt ||
      r1.lastNeutralizedAt !== r2.lastNeutralizedAt
    ) {
      return false;
    }
  }
  return true;
}

export function createRulesStore() {
  let initialized = false;
  let coldInitPromise = null;
  let mutationChain = Promise.resolve();
  let cachedSettings = null;

  function invalidateCache() {
    cachedSettings = null;
  }

  /**
   * Returns true iff a chrome.storage.onChanged payload matches our own in-memory
   * cachedSettings snapshot (so self-writes don't thrash the cache or double-sync,
   * while any external storage write immediately invalidates and re-syncs).
   */
  function matchesCachedState(changes) {
    if (!cachedSettings || !changes) return false;
    const globalChange = changes[STORAGE_KEYS.GLOBAL_ENABLED];
    const rulesChange = changes[STORAGE_KEYS.RULES];
    if (globalChange && Boolean(globalChange.newValue) !== cachedSettings.globalEnabled) {
      return false;
    }
    if (rulesChange && !rulesEqualSnapshot(rulesChange.newValue, cachedSettings.rules)) {
      return false;
    }
    return Boolean(globalChange || rulesChange);
  }

  // Unlocked helpers — ONLY call directly from inside mutationChain or after ensureInitialized().
  // Never await mutationChain or coldInitPromise here, making AB-BA deadlocks impossible.
  async function runInitUnlocked(reason) {
    cachedSettings = null;
    const res = await runStorageMigrations(reason);
    initialized = true;
    cachedSettings = { globalEnabled: res.globalEnabled, rules: res.rules };
    return res;
  }

  async function ensureInitializedUnlocked(reason = 'startup') {
    if (!initialized) {
      await runInitUnlocked(reason);
    }
  }

  async function readSettingsUnlocked() {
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

  function ensureInitialized(reason = 'startup') {
    if (initialized) {
      return Promise.resolve();
    }
    if (!coldInitPromise) {
      const next = mutationChain.then(() => ensureInitializedUnlocked(reason));
      mutationChain = next.catch(() => {});
      coldInitPromise = next.catch((err) => {
        coldInitPromise = null;
        throw err;
      });
    }
    return coldInitPromise;
  }

  /**
   * Serializes explicit migration runs onto mutationChain so they can never race
   * with in-flight rule mutations or global toggle writes.
   */
  function resetInitForMigration(reason = 'update') {
    const next = mutationChain.then(() => runInitUnlocked(reason));
    mutationChain = next.catch(() => {});
    return next;
  }

  async function getSettings() {
    await ensureInitialized();
    return readSettingsUnlocked();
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
      await ensureInitializedUnlocked();
      const settings = await readSettingsUnlocked();
      const result = await mutatorFn(settings.rules, settings);
      if (result && result.changed) {
        if (backupBefore && settings.rules.length > 0) {
          await saveBackupSnapshot('pre-replace', settings.rules, settings.globalEnabled);
        }
        const normalized = result.rules.map(normalizeRuleRecord);
        const nextGlobal =
          result.globalEnabled !== undefined ? Boolean(result.globalEnabled) : settings.globalEnabled;
        cachedSettings = { globalEnabled: nextGlobal, rules: normalized };
        try {
          await chrome.storage.local.set({
            [STORAGE_KEYS.SCHEMA_VERSION]: SCHEMA_VERSION,
            [STORAGE_KEYS.GLOBAL_ENABLED]: nextGlobal,
            [STORAGE_KEYS.RULES]: normalized,
          });
        } catch (err) {
          cachedSettings = null;
          throw err;
        }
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
      await ensureInitializedUnlocked();
      const settings = await readSettingsUnlocked();
      cachedSettings = { globalEnabled: nextEnabled, rules: settings.rules };
      try {
        await chrome.storage.local.set({
          [STORAGE_KEYS.SCHEMA_VERSION]: SCHEMA_VERSION,
          [STORAGE_KEYS.GLOBAL_ENABLED]: nextEnabled,
        });
      } catch (err) {
        cachedSettings = null;
        throw err;
      }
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
    matchesCachedState,
    getSettings,
    mutateRules,
    setGlobalEnabled,
  };
}
