import { LIMITS, SCHEMA_VERSION, STORAGE_KEYS } from '../../shared/constants.js';
import { normalizeRulePattern } from '../../shared/patterns.js';
import {
  normalizeRuleRecord,
  pickCanonicalRuleFields,
  stripDangerousKeys,
} from '../../shared/rule-model.js';

function clampChunkCount(val) {
  return Math.min(LIMITS.MAX_SYNC_ITEMS, Math.floor(Math.max(0, Number(val) || 0)));
}

// Stay safely below Chrome's 8,192-byte per-item and 102,400-byte total chrome.storage.sync quotas
const MAX_CHUNK_UTF8_BYTES = 7000;
const MAX_TOTAL_SYNC_UTF8_BYTES = 92000;
const MAX_CHUNK_KEY_OVERHEAD_BYTES = 24;
const utf8Encoder = new TextEncoder();

export function utf8ByteLength(str) {
  return utf8Encoder.encode(str).byteLength;
}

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

export function chunkRulesForSync(compactRules, maxChunkBytes = MAX_CHUNK_UTF8_BYTES) {
  const chunks = [];
  let current = [];
  let currentBytes = MAX_CHUNK_KEY_OVERHEAD_BYTES + 2; // key + "[]"

  for (const rule of compactRules) {
    const serialized = JSON.stringify(rule);
    const size = utf8ByteLength(serialized) + 1; // + comma
    if (current.length > 0 && currentBytes + size > maxChunkBytes) {
      chunks.push(current);
      current = [rule];
      currentBytes = MAX_CHUNK_KEY_OVERHEAD_BYTES + 2 + size;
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
    const chunks = chunkRulesForSync(compact);

    if (chunks.length >= LIMITS.MAX_SYNC_ITEMS) {
      return;
    }

    const metaObj = {
      schemaVersion: SCHEMA_VERSION,
      chunkCount: chunks.length,
      globalEnabled: Boolean(globalEnabled),
      updatedAt: Date.now(),
    };
    const toSet = { [STORAGE_KEYS.SYNC_META]: metaObj };
    let totalBytes = utf8ByteLength(STORAGE_KEYS.SYNC_META) + utf8ByteLength(JSON.stringify(metaObj));

    for (let idx = 0; idx < chunks.length; idx++) {
      const key = `${STORAGE_KEYS.SYNC_CHUNK_PREFIX}${idx}`;
      const chunkBytes = utf8ByteLength(key) + utf8ByteLength(JSON.stringify(chunks[idx]));
      totalBytes += chunkBytes;
      if (totalBytes > MAX_TOTAL_SYNC_UTF8_BYTES) {
        // Exceeds Chrome's 100 KB total sync quota; keep local storage authoritative without partial sync writes
        return;
      }
      toSet[key] = chunks[idx];
    }

    const prevMetaWrap = await chrome.storage.sync.get([STORAGE_KEYS.SYNC_META]);
    const prevMeta = prevMetaWrap[STORAGE_KEYS.SYNC_META];
    const prevCount = prevMeta ? clampChunkCount(prevMeta.chunkCount) : 0;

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
      if (!Array.isArray(chunk)) continue;
      for (const item of chunk) {
        if (combined.length >= LIMITS.MAX_RULES) break;
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        if (typeof item.pattern !== 'string' || !item.pattern.trim()) continue;
        const clean = stripDangerousKeys(pickCanonicalRuleFields(item));
        const normPat = normalizeRulePattern(clean.pattern);
        if (!normPat.ok) continue;
        combined.push(normalizeRuleRecord({ ...clean, pattern: normPat.pattern }));
      }
      if (combined.length >= LIMITS.MAX_RULES) break;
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
