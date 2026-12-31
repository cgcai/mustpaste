import { LIMITS } from '../../shared/constants.js';
import { defaultRuleForUrl, normalizeRulePattern } from '../../shared/patterns.js';
import {
  findAllMatchingRules,
  findMatchingRules,
  generateUniqueRuleId,
  normalizeRuleRecord,
} from '../../shared/rule-model.js';
import { originFromUrl } from '../../shared/url-utils.js';

function isValidTabId(id) {
  return Number.isInteger(id) && id >= 0;
}

export function createRuleCrudService({
  rulesStore,
  tabStatsStore,
  scriptRegistrar,
  badgeController,
}) {
  async function syncAndRefresh() {
    await scriptRegistrar.syncRegisteredContentScripts();
    await badgeController.refreshAllBadges();
  }

  async function setGlobalEnabled(msg) {
    const enabled = await rulesStore.setGlobalEnabled(Boolean(msg.enabled));
    await syncAndRefresh();
    return { ok: true, globalEnabled: enabled };
  }

  async function addRule(msg) {
    const normalized = normalizeRulePattern(msg.pattern);
    if (!normalized.ok) {
      return { ok: false, error: normalized.error };
    }
    const note =
      typeof msg.note === 'string' ? msg.note.trim().slice(0, LIMITS.MAX_NOTE_LENGTH) : '';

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
    if (isValidTabId(msg.tabId)) {
      await scriptRegistrar.injectIntoMatchingTab(msg.tabId);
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
          typeof msg.note === 'string'
            ? msg.note.trim().slice(0, LIMITS.MAX_NOTE_LENGTH)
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
    if (isValidTabId(msg.tabId) && outcome.rule.enabled) {
      await scriptRegistrar.injectIntoMatchingTab(msg.tabId);
    }
    await badgeController.refreshAllBadges();
    return { ok: true, rule: outcome.rule };
  }

  async function toggleRule(msg) {
    const nextEnabled = Boolean(msg.enabled);
    const outcome = await rulesStore.mutateRules((rules) => {
      const target = rules.find((r) => r.id === msg.id);
      if (!target) {
        return { changed: false, rules, ok: false, error: 'Rule not found.' };
      }
      if (Boolean(target.enabled) === nextEnabled) {
        return { changed: false, rules, ok: true };
      }
      return {
        changed: true,
        ok: true,
        rules: rules.map((r) =>
          r.id === msg.id ? { ...r, enabled: nextEnabled, updatedAt: Date.now() } : r
        ),
      };
    });

    if (!outcome.ok) {
      return { ok: false, error: outcome.error };
    }

    if (outcome.changed) {
      await scriptRegistrar.syncRegisteredContentScripts();
      if (nextEnabled && isValidTabId(msg.tabId)) {
        await scriptRegistrar.injectIntoMatchingTab(msg.tabId);
      }
      await badgeController.refreshAllBadges();
    }
    return { ok: true };
  }

  async function removeRule(msg) {
    const outcome = await rulesStore.mutateRules((rules) => {
      const next = rules.filter((r) => r.id !== msg.id);
      return {
        changed: next.length !== rules.length,
        rules: next,
      };
    });
    if (outcome.changed) {
      await syncAndRefresh();
    }
    return { ok: true };
  }

  async function enableMatchingForTab(msg) {
    const hasTabId = isValidTabId(msg.tabId);
    const liveTabUrl = hasTabId ? await tabStatsStore.getTabUrl(msg.tabId) : '';
    const claimedUrl = typeof msg.url === 'string' ? msg.url : '';
    // SEC-06 Fix: Reject cross-origin UI-to-background TOCTOU if the tab navigated to a new
    // origin after the Popup rendered so we never silently opt in an unintended site.
    if (liveTabUrl && claimedUrl && originFromUrl(liveTabUrl) !== originFromUrl(claimedUrl)) {
      return {
        ok: false,
        error: 'Tab navigated to a different site. Reopen MustPaste and try again.',
      };
    }
    const targetUrl = liveTabUrl || claimedUrl;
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
    if (hasTabId) {
      await scriptRegistrar.injectIntoMatchingTab(msg.tabId);
    }
    await badgeController.refreshAllBadges();
    return { ok: true };
  }

  async function disableForTab(msg) {
    const hasTabId = isValidTabId(msg.tabId);
    const liveTabUrl = hasTabId ? await tabStatsStore.getTabUrl(msg.tabId) : '';
    const claimedUrl = typeof msg.url === 'string' ? msg.url : '';
    if (liveTabUrl && claimedUrl && originFromUrl(liveTabUrl) !== originFromUrl(claimedUrl)) {
      return {
        ok: false,
        error: 'Tab navigated to a different site. Reopen MustPaste and try again.',
      };
    }
    const targetUrl = liveTabUrl || claimedUrl;
    const outcome = await rulesStore.mutateRules((rules) => {
      const matchingIds = new Set(findMatchingRules(targetUrl, rules).map((r) => r.id));
      if (matchingIds.size === 0) {
        return { changed: false, rules };
      }
      const next = msg.remove
        ? rules.filter((r) => !matchingIds.has(r.id))
        : rules.map((r) =>
            matchingIds.has(r.id) ? { ...r, enabled: false, updatedAt: Date.now() } : r
          );
      return { changed: true, rules: next };
    });
    if (outcome.changed) {
      await syncAndRefresh();
    }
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
    const targetTabId = isValidTabId(msg.tabId) ? msg.tabId : null;
    if (targetTabId !== null) {
      await tabStatsStore.resetTabState(targetTabId);
      await badgeController.updateBadge(targetTabId);
    }
    return { ok: true };
  }

  async function runMigrationsNow(msg) {
    const result = await rulesStore.resetInitForMigration(msg.reason || 'manual');
    await syncAndRefresh();
    return { ok: true, ...result };
  }

  return {
    setGlobalEnabled,
    addRule,
    updateRule,
    toggleRule,
    removeRule,
    enableMatchingForTab,
    disableForTab,
    resetAllRuleStats,
    resetTabStats,
    runMigrationsNow,
  };
}
