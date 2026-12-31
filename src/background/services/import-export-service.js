import { LIMITS, SCHEMA_VERSION } from '../../shared/constants.js';
import { normalizeRulePattern } from '../../shared/patterns.js';
import {
  generateUniqueRuleId,
  normalizeRuleRecord,
  pickCanonicalRuleFields,
  stripDangerousKeys,
} from '../../shared/rule-model.js';

export function createImportExportService({ rulesStore, scriptRegistrar, badgeController }) {
  async function exportData() {
    const settings = await rulesStore.getSettings();
    return {
      ok: true,
      payload: {
        app: 'MustPaste',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        globalEnabled: settings.globalEnabled,
        rules: settings.rules,
      },
    };
  }

  async function importData(msg) {
    const payload = msg.payload;
    const mode = msg.mode === 'replace' ? 'replace' : 'merge';

    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.rules)) {
      return {
        ok: false,
        error: 'Invalid import file: expected a JSON object with a "rules" array.',
      };
    }
    if (payload.rules.length > LIMITS.MAX_RULES) {
      return {
        ok: false,
        error: `Import exceeds maximum of ${LIMITS.MAX_RULES} rules.`,
      };
    }

    let skipped = 0;
    const validIncoming = [];
    for (const raw of payload.rules) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.pattern !== 'string') {
        skipped += 1;
        continue;
      }
      // Allowlist canonical fields in O(1) before recursive key stripping to ignore bloat keys
      const clean = stripDangerousKeys(pickCanonicalRuleFields(raw));
      const normPat = normalizeRulePattern(clean.pattern);
      if (!normPat.ok) {
        skipped += 1;
        continue;
      }
      validIncoming.push(normalizeRuleRecord({ ...clean, pattern: normPat.pattern }));
    }

    if (validIncoming.length === 0 && payload.rules.length > 0) {
      return { ok: false, error: 'No valid rules found in import file.' };
    }

    let added = 0;
    let updated = 0;

    const outcome = await rulesStore.mutateRules(
      (existingRules, settings) => {
        if (mode === 'replace') {
          const deduped = new Map();
          const usedIds = new Set();
          for (const inc of validIncoming) {
            let entry = inc;
            if (usedIds.has(entry.id)) {
              entry = normalizeRuleRecord({ ...entry, id: generateUniqueRuleId() });
            }
            usedIds.add(entry.id);
            deduped.set(entry.pattern, entry);
          }
          const next = Array.from(deduped.values());
          added = next.length;
          return {
            changed: true,
            rules: next,
            globalEnabled:
              payload.globalEnabled !== undefined
                ? Boolean(payload.globalEnabled)
                : settings.globalEnabled,
          };
        }

        const byPattern = new Map(existingRules.map((r) => [r.pattern, r]));
        const usedIds = new Set(existingRules.map((r) => r.id));

        for (const inc of validIncoming) {
          const prev = byPattern.get(inc.pattern);
          if (prev) {
            byPattern.set(inc.pattern, {
              ...prev,
              note: inc.note || prev.note,
              neutralizedCount: Math.max(prev.neutralizedCount, inc.neutralizedCount),
              matchCount: Math.max(prev.matchCount, inc.matchCount),
              lastMatchedAt: Math.max(prev.lastMatchedAt || 0, inc.lastMatchedAt || 0) || null,
              lastNeutralizedAt:
                Math.max(prev.lastNeutralizedAt || 0, inc.lastNeutralizedAt || 0) || null,
              updatedAt: Date.now(),
            });
            updated += 1;
          } else {
            if (byPattern.size >= LIMITS.MAX_RULES) {
              skipped += 1;
              continue;
            }
            let toInsert = inc;
            if (usedIds.has(toInsert.id)) {
              toInsert = normalizeRuleRecord({ ...toInsert, id: generateUniqueRuleId() });
            }
            usedIds.add(toInsert.id);
            byPattern.set(toInsert.pattern, toInsert);
            added += 1;
          }
        }

        return {
          changed: true,
          rules: Array.from(byPattern.values()),
        };
      },
      { syncToCloud: true, backupBefore: mode === 'replace' }
    );

    await scriptRegistrar.syncRegisteredContentScripts();
    await badgeController.refreshAllBadges();

    return {
      ok: true,
      mode,
      added,
      updated,
      skipped,
      total: outcome.rules.length,
    };
  }

  return {
    exportData,
    importData,
  };
}
