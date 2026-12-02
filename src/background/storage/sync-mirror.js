import { LIMITS, SCHEMA_VERSION, STORAGE_KEYS } from '../../shared/constants.js';
import { normalizeRuleRecord } from '../../shared/rule-model.js';

function clampChunkCount(val) {
  return Math.min(LIMITS.MAX_SYNC_ITEMS, Math.floor(Math.max(0, Number(val) || 0)));
}

// Stay well below Chrome's 8,192-byte per-item chrome.storage.sync quota
const MAX_CHUNK_BYTES = 5500;

function toCompactSyncRule(rule) {
  const norm = normalizeRuleRecord(rule);
  return {
    id: norm.id,
    pattern: norm.pattern,
    enabled: norm.enabled,
    note: norm.note,
    createdAt: norm.createdAt,
    updatedAt: norm.updatedAt,
  };
}

function chunkRules(compactRules) {
  const chunks = [];
  let current = [];
  let currentBytes = 2; // "[]"

  for (const rule of compactRules) {
    const serialized = JSON.stringify(rule);
    const size = serialized.length + 1;
    if (current.length > 0 && currentBytes + size > MAX_CHUNK_BYTES) {
      chunks.push(current);
      current = [rule];
      currentBytes = 2 + size;
    } else {
      current.push(rule);
      currentBytes += size;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * Mirrors compact rule definitions (omitting high-frequency telemetry counters)
 * into chrome.storage.sync so rules survive reinstalls and local storage wipes.
 */
export async function writeRulesToSync(rules, globalEnabled) {
  if (!chrome.storage || !chrome.storage.sync) return;
  try {
    const compact = (Array.isArray(rules) ? rules : []).map(toCompactSyncRule);
    const chunks = chunkRules(compact);
    const prevMetaWrap = await chrome.storage.sync.get([STORAGE_KEYS.SYNC_META]);
    const prevMeta = prevMetaWrap[STORAGE_KEYS.SYNC_META];
    const prevCount = prevMeta ? clampChunkCount(prevMeta.chunkCount) : 0;

    const toSet = {
      [STORAGE_KEYS.SYNC_META]: {
        schemaVersion: SCHEMA_VERSION,
        chunkCount: chunks.length,
        globalEnabled: Boolean(globalEnabled),
        updatedAt: Date.now(),
      },
    };
    chunks.forEach((chunk, idx) => {
      toSet[`${STORAGE_KEYS.SYNC_CHUNK_PREFIX}${idx}`] = chunk;
    });

    await chrome.storage.sync.set(toSet);

    if (prevCount > chunks.length) {
      const staleKeys = [];
      for (let i = chunks.length; i < prevCount; i++) {
        staleKeys.push(`${STORAGE_KEYS.SYNC_CHUNK_PREFIX}${i}`);
      }
      await chrome.storage.sync.remove(staleKeys);
    }
  } catch (_) {
    // Sync may be disabled or over quota; never fail local persistence
  }
}

export async function readRulesFromSync() {
  if (!chrome.storage || !chrome.storage.sync) {
    return { hasData: false, rules: [] };
  }
  try {
    const metaWrap = await chrome.storage.sync.get([STORAGE_KEYS.SYNC_META]);
    const meta = metaWrap[STORAGE_KEYS.SYNC_META];
    if (!meta || typeof meta !== 'object') {
      return { hasData: false, rules: [] };
    }
    const count = clampChunkCount(meta.chunkCount);
    if (count === 0) {
      return {
        hasData: true,
        globalEnabled: meta.globalEnabled !== undefined ? Boolean(meta.globalEnabled) : true,
        rules: [],
      };
    }

    const keys = [];
    for (let i = 0; i < count; i++) {
      keys.push(`${STORAGE_KEYS.SYNC_CHUNK_PREFIX}${i}`);
    }
    const chunkData = await chrome.storage.sync.get(keys);
    const combined = [];
    for (const key of keys) {
      const chunk = chunkData[key];
      if (Array.isArray(chunk)) {
        for (const item of chunk) {
          if (item && typeof item.pattern === 'string' && item.pattern.trim()) {
            combined.push(normalizeRuleRecord(item));
          }
        }
      }
    }
    return {
      hasData: true,
      globalEnabled: meta.globalEnabled !== undefined ? Boolean(meta.globalEnabled) : true,
      rules: combined,
    };
  } catch (_) {
    return { hasData: false, rules: [] };
  }
}
