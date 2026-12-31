import { LIMITS, MAX_BACKUPS, SCHEMA_VERSION, STORAGE_KEYS } from '../../shared/constants.js';
import { normalizeRulePattern } from '../../shared/patterns.js';
import { normalizeRuleRecord } from '../../shared/rule-model.js';
import { readRulesFromSync, writeRulesToSync } from './sync-mirror.js';

function getManifestVersion() {
  try {
    return chrome.runtime.getManifest().version || '0.0.0';
  } catch (_) {
    return '0.0.0';
  }
}

function extractRawRules(rawRules) {
  if (Array.isArray(rawRules)) return rawRules;
  if (rawRules && typeof rawRules === 'object') {
    return Object.values(rawRules);
  }
  return [];
}

/**
 * Normalizes and deduplicates rules non-destructively:
 * - Preserves unknown extra fields on each rule
 * - Generates guaranteed-unique IDs when missing
 * - Merges exact normalized pattern duplicates instead of losing stats/notes
 */
function upgradeAndDedupeRules(rawList) {
  const byPattern = new Map();
  const seenIds = new Set();

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rawPattern = typeof item.pattern === 'string' ? item.pattern : '';
    const normPat = normalizeRulePattern(rawPattern);
    if (!normPat.ok) continue;

    let normalized = normalizeRuleRecord({ ...item, pattern: normPat.pattern });
    if (seenIds.has(normalized.id)) {
      normalized = normalizeRuleRecord({ ...normalized, id: '' });
    }

    const existing = byPattern.get(normalized.pattern);
    if (existing) {
      byPattern.set(normalized.pattern, {
        ...normalized,
        ...existing,
        enabled: existing.enabled || normalized.enabled,
        note: existing.note || normalized.note,
        createdAt: Math.min(existing.createdAt, normalized.createdAt),
        updatedAt: Math.max(existing.updatedAt, normalized.updatedAt),
        neutralizedCount: Math.max(existing.neutralizedCount, normalized.neutralizedCount),
        matchCount: Math.max(existing.matchCount, normalized.matchCount),
        lastMatchedAt:
          Math.max(existing.lastMatchedAt || 0, normalized.lastMatchedAt || 0) || null,
        lastNeutralizedAt:
          Math.max(existing.lastNeutralizedAt || 0, normalized.lastNeutralizedAt || 0) || null,
      });
    } else {
      if (byPattern.size >= LIMITS.MAX_RULES) continue;
      seenIds.add(normalized.id);
      byPattern.set(normalized.pattern, normalized);
    }
  }

  return Array.from(byPattern.values());
}

/**
 * Monotonic, non-destructive storage migration pipeline.
 * - Hot-path fast return on normal MV3 service worker wake-ups (skips backup & sync I/O)
 * - Never wipes existing rules on update
 * - Saves rolling pre-migration snapshots under `storageBackups`
 * - Automatically rehydrates rules from `chrome.storage.sync` when local storage is empty/wiped
 */
export async function runStorageMigrations(reason = 'startup') {
  const manifestVersion = getManifestVersion();
  const header = await chrome.storage.local.get([
    STORAGE_KEYS.SCHEMA_VERSION,
    STORAGE_KEYS.GLOBAL_ENABLED,
    STORAGE_KEYS.RULES,
    STORAGE_KEYS.LAST_EXT_VERSION,
  ]);
  const currentVersion = Number(header[STORAGE_KEYS.SCHEMA_VERSION]) || 0;

  // Hot-path fast return for normal service worker wake-ups on up-to-date storage
  if (
    reason === 'startup' &&
    currentVersion >= SCHEMA_VERSION &&
    header[STORAGE_KEYS.LAST_EXT_VERSION] === manifestVersion &&
    header[STORAGE_KEYS.GLOBAL_ENABLED] !== undefined &&
    Array.isArray(header[STORAGE_KEYS.RULES])
  ) {
    return {
      schemaVersion: currentVersion,
      globalEnabled: Boolean(header[STORAGE_KEYS.GLOBAL_ENABLED]),
      rules: header[STORAGE_KEYS.RULES].map(normalizeRuleRecord),
      rehydratedFromSync: false,
    };
  }

  const raw = await chrome.storage.local.get(null);

  let globalEnabled =
    raw[STORAGE_KEYS.GLOBAL_ENABLED] !== undefined
      ? Boolean(raw[STORAGE_KEYS.GLOBAL_ENABLED])
      : true;

  let rules;
  let rehydratedFromSync = false;

  if (raw[STORAGE_KEYS.RULES] === undefined) {
    // Fresh install or wiped local storage: attempt rehydration from chrome.storage.sync
    const synced = await readRulesFromSync();
    if (synced.hasData && synced.rules.length > 0) {
      rules = upgradeAndDedupeRules(synced.rules);
      if (raw[STORAGE_KEYS.GLOBAL_ENABLED] === undefined && synced.globalEnabled !== undefined) {
        globalEnabled = synced.globalEnabled;
      }
      rehydratedFromSync = true;
    } else {
      rules = [];
    }
  } else {
    rules = upgradeAndDedupeRules(extractRawRules(raw[STORAGE_KEYS.RULES]));
  }

  const existingBackups = Array.isArray(raw[STORAGE_KEYS.BACKUPS])
    ? raw[STORAGE_KEYS.BACKUPS].slice()
    : [];

  const hadLegacyData =
    raw[STORAGE_KEYS.RULES] !== undefined ||
    raw.disabledOrigins !== undefined ||
    raw[STORAGE_KEYS.GLOBAL_ENABLED] !== undefined;

  if (currentVersion < SCHEMA_VERSION && hadLegacyData) {
    existingBackups.unshift({
      fromVersion: currentVersion,
      toVersion: SCHEMA_VERSION,
      reason,
      savedAt: Date.now(),
      data: {
        globalEnabled: raw[STORAGE_KEYS.GLOBAL_ENABLED],
        rules: raw[STORAGE_KEYS.RULES],
        disabledOrigins: raw.disabledOrigins,
      },
    });
  }

  const trimmedBackups = existingBackups.slice(0, MAX_BACKUPS);

  const needsWrite =
    currentVersion < SCHEMA_VERSION ||
    !Array.isArray(raw[STORAGE_KEYS.RULES]) ||
    raw[STORAGE_KEYS.GLOBAL_ENABLED] === undefined ||
    raw[STORAGE_KEYS.LAST_EXT_VERSION] !== manifestVersion ||
    rehydratedFromSync;

  if (needsWrite) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.SCHEMA_VERSION]: SCHEMA_VERSION,
      [STORAGE_KEYS.GLOBAL_ENABLED]: globalEnabled,
      [STORAGE_KEYS.RULES]: rules,
      [STORAGE_KEYS.BACKUPS]: trimmedBackups,
      [STORAGE_KEYS.LAST_EXT_VERSION]: manifestVersion,
      [STORAGE_KEYS.MIGRATED_AT]: Date.now(),
    });
  }

  if (rules.length > 0 && !rehydratedFromSync) {
    const synced = await readRulesFromSync();
    if (!synced.hasData || synced.rules.length === 0) {
      await writeRulesToSync(rules, globalEnabled);
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    globalEnabled,
    rules,
    rehydratedFromSync,
  };
}
