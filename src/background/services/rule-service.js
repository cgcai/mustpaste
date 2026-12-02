import { ALLOWED_TECHNIQUES, LIMITS, SCHEMA_VERSION } from '../../shared/constants.js';
import { defaultRuleForUrl, normalizeRulePattern } from '../../shared/patterns.js';
import {
  findAllMatchingRules,
  findMatchingRules,
  generateUniqueRuleId,
  normalizeRuleRecord,
  pickCanonicalRuleFields,
  stripDangerousKeys,
} from '../../shared/rule-model.js';
import { getEffectiveUrlForMatching, originFromUrl } from '../../shared/url-utils.js';

const SAFE_TAG_RE = /^[A-Z][A-Z0-9-]{0,24}$/;

function sanitizeTag(raw) {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return SAFE_TAG_RE.test(s) ? s : 'INPUT';
}

function resolveAuthoritativeFrameUrl(msg, sender) {
  const senderUrl = (sender && typeof sender.url === 'string' && sender.url) || '';
  if (
    senderUrl &&
    msg &&
    typeof msg.frameUrl === 'string' &&
    msg.frameUrl &&
    originFromUrl(msg.frameUrl) &&
    originFromUrl(msg.frameUrl) === originFromUrl(senderUrl)
  ) {
    return msg.frameUrl;
  }
  return senderUrl;
}

export function createRuleService({
  rulesStore,
  tabStatsStore,
  scriptRegistrar,
  badgeController,
}) {
  // H3 Security Fix: Per-tab sliding-window rate limiter across ALL frames in a tab
  const tabTelemetryWindows = new Map();
  function allowTabTelemetry(tabId) {
    const key = tabId === null ? '__no_tab__' : String(tabId);
    const now = Date.now();
    let stamps = tabTelemetryWindows.get(key);
    if (!stamps) {
      stamps = [];
      tabTelemetryWindows.set(key, stamps);
    }
    while (stamps.length > 0 && now - stamps[0] > 1000) {
      stamps.shift();
    }
    if (stamps.length >= LIMITS.MAX_TELEMETRY_PER_SEC) {
      return false;
    }
    stamps.push(now);
    if (tabTelemetryWindows.size > 200) {
      for (const [k, arr] of tabTelemetryWindows.entries()) {
        if (arr.length === 0 || now - arr[arr.length - 1] > 5000) {
          tabTelemetryWindows.delete(k);
        }
      }
    }
    return true;
  }

  async function handleFrameReady(msg, sender) {
    const tabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
    // M1 Security Fix: Trust Chrome's authoritative sender.frameId === 0, not msg.isTopFrame
    const isTopFrame = sender.frameId === 0;
    if (isTopFrame && tabId !== null) {
      const url = (sender.tab && sender.tab.url) || sender.url || '';
      const origin = originFromUrl(url);
      await tabStatsStore.resetTabState(tabId, { url, origin });

      if (url) {
        const now = Date.now();
        await rulesStore.mutateRules(
          (rules, settings) => {
            if (!settings.globalEnabled) return { changed: false, rules };
            const matchedIds = new Set(findMatchingRules(url, rules).map((r) => r.id));
            if (matchedIds.size === 0) return { changed: false, rules };
            const next = rules.map((r) =>
              matchedIds.has(r.id)
                ? { ...r, matchCount: r.matchCount + 1, lastMatchedAt: now }
                : r
            );
            return { changed: true, rules: next };
          },
          { syncToCloud: false }
        );
      }

      await badgeController.updateBadge(tabId);
    }
    return { ok: true };
  }

  async function getEffectiveState(msg, sender) {
    const settings = await rulesStore.getSettings();
    const frameUrl = resolveAuthoritativeFrameUrl(msg, sender);
    const senderOrigin = (sender && typeof sender.origin === 'string' && sender.origin) || '';
    const tabUrl = (sender.tab && sender.tab.url) || '';
    const targetUrl = getEffectiveUrlForMatching(frameUrl, tabUrl, senderOrigin);
    const matches = findMatchingRules(targetUrl, settings.rules).length > 0;
    return {
      enabled: settings.globalEnabled && matches,
      globalEnabled: settings.globalEnabled,
    };
  }

  async function handlePasteUnblocked(msg, sender) {
    if (typeof msg.technique !== 'string' || !ALLOWED_TECHNIQUES.has(msg.technique)) {
      return { ok: false, error: 'invalid_technique' };
    }
    const tabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
    if (!allowTabTelemetry(tabId)) {
      return { ok: false, error: 'rate_limited' };
    }
    const safeTag = sanitizeTag(msg.tag);
    const frameUrl = resolveAuthoritativeFrameUrl(msg, sender);
    const senderOrigin = (sender && typeof sender.origin === 'string' && sender.origin) || '';
    const tabUrl = (sender.tab && sender.tab.url) || '';
    const matchUrl = getEffectiveUrlForMatching(frameUrl, tabUrl, senderOrigin);

    if (tabId !== null) {
      await tabStatsStore.recordTabEvent(tabId, {
        url: tabUrl || frameUrl || '',
        frameOrigin: senderOrigin || originFromUrl(frameUrl) || '',
        technique: msg.technique,
        tag: safeTag,
      });
    }

    if (matchUrl) {
      const now = Date.now();
      await rulesStore.mutateRules(
        (rules, settings) => {
          if (!settings.globalEnabled) return { changed: false, rules };
          const matchedIds = new Set(findMatchingRules(matchUrl, rules).map((r) => r.id));
          if (matchedIds.size === 0) return { changed: false, rules };
          const next = rules.map((r) =>
            matchedIds.has(r.id)
              ? {
                  ...r,
                  neutralizedCount: r.neutralizedCount + 1,
                  matchCount: Math.max(1, r.matchCount),
                  lastMatchedAt: r.lastMatchedAt || now,
                  lastNeutralizedAt: now,
                }
              : r
          );
          return { changed: true, rules: next };
        },
        { syncToCloud: false }
      );
    }

    if (tabId !== null) {
      await badgeController.updateBadge(tabId);
    }
    return { ok: true };
  }

  async function getPopupState(msg) {
    const settings = await rulesStore.getSettings();
    let targetTabId =
      typeof msg.tabId === 'number' && !Number.isNaN(msg.tabId) ? msg.tabId : null;
    let url = '';

    if (targetTabId === null) {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs && tabs[0] && typeof tabs[0].id === 'number') {
        targetTabId = tabs[0].id;
        url = tabs[0].url || '';
      }
    } else {
      url = await tabStatsStore.getTabUrl(targetTabId);
    }

    const tabState = await tabStatsStore.getTabState(targetTabId);
    if (!url && tabState && tabState.url) url = tabState.url;

    const suggestedPattern = defaultRuleForUrl(url);
    const matchingRules = findAllMatchingRules(url, settings.rules);
    const enabledMatching = matchingRules.filter((r) => r.enabled);

    return {
      tabId: targetTabId,
      url,
      origin: originFromUrl(url),
      suggestedPattern,
      globalEnabled: settings.globalEnabled,
      totalRuleCount: settings.rules.length,
      matchingRules,
      enabledMatchCount: enabledMatching.length,
      hasCollision: enabledMatching.length > 1,
      active: settings.globalEnabled && enabledMatching.length > 0,
      count: tabState ? tabState.count || 0 : 0,
      events: tabState && Array.isArray(tabState.events) ? tabState.events : [],
    };
  }

  async function getDashboardState() {
    const settings = await rulesStore.getSettings();
    return {
      globalEnabled: settings.globalEnabled,
      rules: settings.rules,
    };
  }

  async function openDashboard() {
    const dashboardUrl = chrome.runtime.getURL('dashboard.html');
    const existingTabs = await chrome.tabs.query({ url: dashboardUrl });
    if (existingTabs && existingTabs[0] && typeof existingTabs[0].id === 'number') {
      await chrome.tabs.update(existingTabs[0].id, { active: true });
      if (typeof existingTabs[0].windowId === 'number') {
        await chrome.windows.update(existingTabs[0].windowId, { focused: true });
      }
    } else {
      await chrome.tabs.create({ url: dashboardUrl });
    }
    return { ok: true };
  }

  async function setGlobalEnabled(msg) {
    const enabled = await rulesStore.setGlobalEnabled(Boolean(msg.enabled));
    await scriptRegistrar.syncRegisteredContentScripts();
    await badgeController.refreshAllBadges();
    return { ok: true, globalEnabled: enabled };
  }

  async function addRule(msg) {
    const normalized = normalizeRulePattern(msg.pattern);
    if (!normalized.ok) {
      return { ok: false, error: normalized.error };
    }
    const note = typeof msg.note === 'string' ? msg.note.trim().slice(0, LIMITS.MAX_NOTE_LENGTH) : '';

    const outcome = await rulesStore.mutateRules((rules) => {
      const existingRule = rules.find((r) => r.pattern === normalized.pattern);
      if (existingRule) {
        if (existingRule.enabled) {
          return {
            changed: false,
            rules,
            ok: false,
            error: `Rule "${normalized.pattern}" already exists.`,
          };
        }
        const reactivated = {
          ...existingRule,
          enabled: true,
          note: note || existingRule.note,
          updatedAt: Date.now(),
        };
        return {
          changed: true,
          rules: rules.map((r) => (r.id === existingRule.id ? reactivated : r)),
          ok: true,
          rule: reactivated,
        };
      }
      if (rules.length >= LIMITS.MAX_RULES) {
        return {
          changed: false,
          rules,
          ok: false,
          error: `Maximum of ${LIMITS.MAX_RULES} rules reached.`,
        };
      }
      const now = Date.now();
      const rule = normalizeRuleRecord({
        id: generateUniqueRuleId(),
        pattern: normalized.pattern,
        enabled: true,
        note,
        createdAt: now,
        updatedAt: now,
      });
      return { changed: true, rules: [...rules, rule], ok: true, rule };
    });

    if (!outcome.ok) {
      return { ok: false, error: outcome.error };
    }

    await scriptRegistrar.syncRegisteredContentScripts();

    if (typeof msg.tabId === 'number' && msg.tabId >= 0) {
      const tabUrl = await tabStatsStore.getTabUrl(msg.tabId);
      if (tabUrl && findMatchingRules(tabUrl, outcome.rules).length > 0) {
        await scriptRegistrar.injectIntoMatchingTab(msg.tabId, tabUrl);
      }
    }

    await badgeController.refreshAllBadges();
    return { ok: true, rule: outcome.rule };
  }

  async function updateRule(msg) {
    const normalized = normalizeRulePattern(msg.pattern);
    if (!normalized.ok) {
      return { ok: false, error: normalized.error };
    }

    const outcome = await rulesStore.mutateRules((rules) => {
      const target = rules.find((r) => r.id === msg.id);
      if (!target) {
        return { changed: false, rules, ok: false, error: 'Rule not found.' };
      }
      const duplicate = rules.find((r) => r.id !== msg.id && r.pattern === normalized.pattern);
      if (duplicate) {
        return {
          changed: false,
          rules,
          ok: false,
          error: `Another rule already uses "${normalized.pattern}".`,
        };
      }
      const updated = {
        ...target,
        pattern: normalized.pattern,
        note:
          msg.note !== undefined
            ? String(msg.note).trim().slice(0, LIMITS.MAX_NOTE_LENGTH)
            : target.note,
        enabled: msg.enabled !== undefined ? Boolean(msg.enabled) : target.enabled,
        updatedAt: Date.now(),
      };
      return {
        changed: true,
        rules: rules.map((r) => (r.id === msg.id ? updated : r)),
        ok: true,
        rule: updated,
      };
    });

    if (!outcome.ok) {
      return { ok: false, error: outcome.error };
    }

    await scriptRegistrar.syncRegisteredContentScripts();

    if (typeof msg.tabId === 'number' && msg.tabId >= 0 && outcome.rule.enabled) {
      const tabUrl = await tabStatsStore.getTabUrl(msg.tabId);
      if (tabUrl && findMatchingRules(tabUrl, outcome.rules).length > 0) {
        await scriptRegistrar.injectIntoMatchingTab(msg.tabId, tabUrl);
      }
    }

    await badgeController.refreshAllBadges();
    return { ok: true, rule: outcome.rule };
  }

  async function toggleRule(msg) {
    const nextEnabled = Boolean(msg.enabled);
    const outcome = await rulesStore.mutateRules((rules) => ({
      changed: true,
      rules: rules.map((r) =>
        r.id === msg.id ? { ...r, enabled: nextEnabled, updatedAt: Date.now() } : r
      ),
    }));

    await scriptRegistrar.syncRegisteredContentScripts();

    if (nextEnabled && typeof msg.tabId === 'number' && msg.tabId >= 0) {
      const tabUrl = await tabStatsStore.getTabUrl(msg.tabId);
      if (tabUrl && findMatchingRules(tabUrl, outcome.rules).length > 0) {
        await scriptRegistrar.injectIntoMatchingTab(msg.tabId, tabUrl);
      }
    }

    await badgeController.refreshAllBadges();
    return { ok: true };
  }

  async function removeRule(msg) {
    await rulesStore.mutateRules((rules) => ({
      changed: true,
      rules: rules.filter((r) => r.id !== msg.id),
    }));
    await scriptRegistrar.syncRegisteredContentScripts();
    await badgeController.refreshAllBadges();
    return { ok: true };
  }

  async function enableMatchingForTab(msg) {
    const liveTabUrl =
      typeof msg.tabId === 'number' && msg.tabId >= 0
        ? await tabStatsStore.getTabUrl(msg.tabId)
        : '';
    const targetUrl = liveTabUrl || String(msg.url || '');
    const outcome = await rulesStore.mutateRules((rules) => {
      const allMatching = findAllMatchingRules(targetUrl, rules);
      if (allMatching.length > 0) {
        const ids = new Set(allMatching.map((r) => r.id));
        return {
          changed: true,
          rules: rules.map((r) =>
            ids.has(r.id) ? { ...r, enabled: true, updatedAt: Date.now() } : r
          ),
          ok: true,
        };
      }
      const suggested = defaultRuleForUrl(targetUrl);
      if (!suggested) return { changed: false, rules, ok: false, error: 'Unsupported URL.' };
      if (rules.length >= LIMITS.MAX_RULES) {
        return {
          changed: false,
          rules,
          ok: false,
          error: `Maximum of ${LIMITS.MAX_RULES} rules reached.`,
        };
      }
      const now = Date.now();
      const rule = normalizeRuleRecord({
        id: generateUniqueRuleId(),
        pattern: suggested,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      });
      return { changed: true, rules: [...rules, rule], ok: true };
    });

    if (!outcome.ok) {
      return { ok: false, error: outcome.error };
    }

    await scriptRegistrar.syncRegisteredContentScripts();
    if (typeof msg.tabId === 'number' && msg.tabId >= 0) {
      await scriptRegistrar.injectIntoMatchingTab(msg.tabId);
    }
    await badgeController.refreshAllBadges();
    return { ok: true };
  }

  async function disableForTab(msg) {
    const targetUrl = String(msg.url || '');
    await rulesStore.mutateRules((rules) => {
      const matchingIds = new Set(findMatchingRules(targetUrl, rules).map((r) => r.id));
      const next = msg.remove
        ? rules.filter((r) => !matchingIds.has(r.id))
        : rules.map((r) =>
            matchingIds.has(r.id) ? { ...r, enabled: false, updatedAt: Date.now() } : r
          );
      return { changed: true, rules: next };
    });
    await scriptRegistrar.syncRegisteredContentScripts();
    await badgeController.refreshAllBadges();
    return { ok: true };
  }

  async function resetAllRuleStats() {
    await rulesStore.mutateRules(
      (rules) => ({
        changed: true,
        rules: rules.map((r) => ({
          ...r,
          neutralizedCount: 0,
          matchCount: 0,
          lastMatchedAt: null,
          lastNeutralizedAt: null,
        })),
      }),
      { syncToCloud: false }
    );
    return { ok: true };
  }

  async function resetTabStats(msg) {
    const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : null;
    if (targetTabId !== null) {
      await tabStatsStore.resetTabState(targetTabId);
      await badgeController.updateBadge(targetTabId);
    }
    return { ok: true };
  }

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
      return { ok: false, error: 'Invalid import file: expected a JSON object with a "rules" array.' };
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
      // M2 Security Fix: Recursively strip dangerous keys and drop ALL arbitrary extra fields on import
      const clean = pickCanonicalRuleFields(stripDangerousKeys(raw));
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

        // Merge mode (non-destructive): never squashes existing rules or stats, never copies arbitrary keys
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

  async function runMigrationsNow(msg) {
    const result = await rulesStore.resetInitForMigration(msg.reason || 'manual');
    await scriptRegistrar.syncRegisteredContentScripts();
    await badgeController.refreshAllBadges();
    return { ok: true, ...result };
  }

  return {
    handleFrameReady,
    getEffectiveState,
    handlePasteUnblocked,
    getPopupState,
    getDashboardState,
    openDashboard,
    setGlobalEnabled,
    addRule,
    updateRule,
    toggleRule,
    removeRule,
    enableMatchingForTab,
    disableForTab,
    resetAllRuleStats,
    resetTabStats,
    exportData,
    importData,
    runMigrationsNow,
  };
}
