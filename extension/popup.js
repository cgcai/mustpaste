(() => {
  'use strict';

  const { getRuleUsageStatus, formatRelativeTime } = self.MustPasteRules;

  const statusPill = document.getElementById('status-pill');
  const btnOpenDashboard = document.getElementById('btn-open-dashboard');
  const siteOriginEl = document.getElementById('site-origin');
  const siteMatchEl = document.getElementById('site-match-status');
  const btnSiteAction = document.getElementById('btn-site-action');
  const matchingCountEl = document.getElementById('matching-count');
  const collisionPill = document.getElementById('collision-pill');
  const matchingRulesListEl = document.getElementById('matching-rules-list');
  const btnManageAll = document.getElementById('btn-manage-all');
  const toggleGlobal = document.getElementById('toggle-global');
  const blockedCountEl = document.getElementById('blocked-count');
  const eventLogEl = document.getElementById('event-log');
  const btnReset = document.getElementById('btn-reset');

  const params = new URLSearchParams(window.location.search);
  const queryTabIdRaw = params.get('tabId');
  const queryTabId =
    queryTabIdRaw !== null && /^\d+$/.test(queryTabIdRaw) ? Number(queryTabIdRaw) : null;

  let editingRuleId = null;

  let currentState = {
    tabId: queryTabId,
    url: '',
    origin: '',
    suggestedPattern: null,
    globalEnabled: true,
    totalRuleCount: 0,
    matchingRules: [],
    enabledMatchCount: 0,
    hasCollision: false,
    active: false,
    count: 0,
    events: [],
  };

  function sendRuntimeMessage(payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (resp) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(resp || null);
      });
    });
  }

  function usageLabel(rule) {
    const status = getRuleUsageStatus(rule);
    if (status === 'used') {
      return {
        cls: 'usage-chip usage-used',
        text: `${rule.neutralizedCount} neutralized`,
        title: `Last neutralized: ${formatRelativeTime(rule.lastNeutralizedAt)}`,
      };
    }
    if (status === 'matched') {
      return {
        cls: 'usage-chip usage-matched',
        text: `Matched (${rule.matchCount}×)`,
        title: `Last matched: ${formatRelativeTime(rule.lastMatchedAt)}`,
      };
    }
    return {
      cls: 'usage-chip usage-unused',
      text: 'Unused',
      title: 'Never matched a page yet',
    };
  }

  function renderMatchingRules(rules) {
    matchingRulesListEl.innerHTML = '';

    if (!rules || rules.length === 0) {
      const li = document.createElement('li');
      li.className = 'rule-empty';
      li.textContent = 'No rules match this site. MustPaste is not injected.';
      matchingRulesListEl.appendChild(li);
      return;
    }

    for (const rule of rules) {
      const li = document.createElement('li');
      li.className = 'rule-item ' + (rule.enabled ? 'rule-active' : 'rule-disabled');
      li.dataset.ruleId = rule.id;

      const mainRow = document.createElement('div');
      mainRow.className = 'rule-main-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'rule-toggle';
      cb.checked = Boolean(rule.enabled);
      cb.title = rule.enabled ? 'Disable rule' : 'Enable rule';
      cb.addEventListener('change', async () => {
        await sendRuntimeMessage({
          type: 'TOGGLE_RULE',
          id: rule.id,
          enabled: cb.checked,
          tabId: currentState.tabId,
        });
        await refresh();
      });

      const textCol = document.createElement('div');
      textCol.className = 'rule-text-col';

      const pat = document.createElement('span');
      pat.className = 'rule-pattern';
      pat.textContent = rule.pattern;
      pat.title = rule.pattern;

      const metaRow = document.createElement('div');
      metaRow.className = 'rule-meta-row';
      const usage = usageLabel(rule);
      const chip = document.createElement('span');
      chip.className = usage.cls;
      chip.textContent = usage.text;
      chip.title = usage.title;
      metaRow.appendChild(chip);

      textCol.appendChild(pat);
      textCol.appendChild(metaRow);

      const actions = document.createElement('div');
      actions.className = 'rule-actions';

      const btnEdit = document.createElement('button');
      btnEdit.type = 'button';
      btnEdit.className = 'rule-edit';
      btnEdit.textContent = 'Edit';
      btnEdit.title = 'Edit rule pattern';
      btnEdit.addEventListener('click', () => {
        editingRuleId = editingRuleId === rule.id ? null : rule.id;
        renderMatchingRules(currentState.matchingRules);
      });

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'rule-delete';
      btnDelete.textContent = '×';
      btnDelete.title = 'Delete rule';
      btnDelete.addEventListener('click', async () => {
        if (editingRuleId === rule.id) editingRuleId = null;
        await sendRuntimeMessage({ type: 'REMOVE_RULE', id: rule.id });
        await refresh();
      });

      actions.appendChild(btnEdit);
      actions.appendChild(btnDelete);

      mainRow.appendChild(cb);
      mainRow.appendChild(textCol);
      mainRow.appendChild(actions);
      li.appendChild(mainRow);

      if (editingRuleId === rule.id) {
        const editForm = document.createElement('form');
        editForm.className = 'rule-edit-form';
        editForm.noValidate = true;

        const editRow = document.createElement('div');
        editRow.className = 'rule-edit-row';

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'rule-edit-input';
        input.value = rule.pattern;
        input.spellcheck = false;

        const btnSave = document.createElement('button');
        btnSave.type = 'submit';
        btnSave.className = 'rule-edit-save';
        btnSave.textContent = 'Save';

        const btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'rule-edit-cancel';
        btnCancel.textContent = 'Cancel';
        btnCancel.addEventListener('click', () => {
          editingRuleId = null;
          renderMatchingRules(currentState.matchingRules);
        });

        const errEl = document.createElement('div');
        errEl.className = 'rule-edit-error';
        errEl.hidden = true;

        editForm.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          errEl.hidden = true;
          const res = await sendRuntimeMessage({
            type: 'UPDATE_RULE',
            id: rule.id,
            pattern: input.value,
            tabId: currentState.tabId,
          });
          if (!res || !res.ok) {
            errEl.textContent = (res && res.error) || 'Invalid pattern.';
            errEl.hidden = false;
            return;
          }
          editingRuleId = null;
          await refresh();
        });

        editRow.appendChild(input);
        editRow.appendChild(btnSave);
        editRow.appendChild(btnCancel);
        editForm.appendChild(editRow);
        editForm.appendChild(errEl);
        li.appendChild(editForm);
      }

      matchingRulesListEl.appendChild(li);
    }
  }

  function render(state) {
    currentState = state;
    const matching = Array.isArray(state.matchingRules) ? state.matchingRules : [];
    const enabledCount = Number(state.enabledMatchCount) || 0;
    const disabledCount = matching.length - enabledCount;

    if (!state.globalEnabled) {
      statusPill.textContent = 'Paused';
      statusPill.className = 'pill pill-paused';
    } else if (enabledCount > 0) {
      statusPill.textContent = 'Active';
      statusPill.className = 'pill pill-active';
    } else {
      statusPill.textContent = 'Inactive';
      statusPill.className = 'pill pill-inactive';
    }

    if (state.origin) {
      siteOriginEl.textContent = state.origin;
      siteOriginEl.title = state.url || state.origin;
    } else {
      siteOriginEl.textContent = 'Unsupported page';
      siteOriginEl.title = state.url || '';
    }

    if (!state.suggestedPattern) {
      siteMatchEl.textContent = 'Chrome restricts extensions on this page';
      siteMatchEl.className = 'site-match';
      btnSiteAction.textContent = 'Unavailable on this page';
      btnSiteAction.className = 'btn-site btn-site-disable';
      btnSiteAction.disabled = true;
    } else if (enabledCount > 1) {
      siteMatchEl.textContent = state.globalEnabled
        ? `Protected by ${enabledCount} overlapping rules`
        : `${enabledCount} overlapping rules match (paused globally)`;
      siteMatchEl.className = 'site-match collision';
      btnSiteAction.textContent = 'Disable for this site';
      btnSiteAction.className = 'btn-site btn-site-disable';
      btnSiteAction.disabled = false;
    } else if (enabledCount === 1) {
      siteMatchEl.textContent = state.globalEnabled
        ? 'Protected by 1 active rule'
        : '1 rule matches (paused globally)';
      siteMatchEl.className = 'site-match matched';
      btnSiteAction.textContent = 'Disable for this site';
      btnSiteAction.className = 'btn-site btn-site-disable';
      btnSiteAction.disabled = false;
    } else if (disabledCount > 0) {
      siteMatchEl.textContent = `${disabledCount} disabled rule${disabledCount > 1 ? 's' : ''} match — script not injected`;
      siteMatchEl.className = 'site-match';
      btnSiteAction.textContent = 'Enable matching rule';
      btnSiteAction.className = 'btn-site btn-site-enable';
      btnSiteAction.disabled = false;
    } else {
      siteMatchEl.textContent = 'No rules match — script not injected';
      siteMatchEl.className = 'site-match';
      btnSiteAction.textContent = `+ Enable for this site (${state.suggestedPattern})`;
      btnSiteAction.className = 'btn-site btn-site-enable';
      btnSiteAction.disabled = false;
    }

    matchingCountEl.textContent = String(matching.length);
    if (enabledCount > 1) {
      collisionPill.textContent = `${enabledCount} overlapping`;
      collisionPill.hidden = false;
    } else {
      collisionPill.hidden = true;
    }

    renderMatchingRules(matching);

    const total = Number(state.totalRuleCount) || 0;
    if (total === 0) {
      btnManageAll.textContent = 'Open Rules Dashboard →';
    } else if (total === 1) {
      btnManageAll.textContent = 'Manage 1 rule in Dashboard →';
    } else {
      btnManageAll.textContent = `Manage all ${total} rules in Dashboard →`;
    }

    toggleGlobal.checked = Boolean(state.globalEnabled);
    blockedCountEl.textContent = String(state.count || 0);

    eventLogEl.innerHTML = '';
    const events = Array.isArray(state.events) ? state.events : [];
    if (events.length === 0) {
      const li = document.createElement('li');
      li.className = 'event-empty';
      li.textContent = 'No paste-blocking attempts detected on this tab yet.';
      eventLogEl.appendChild(li);
    } else {
      for (const ev of events) {
        const li = document.createElement('li');
        li.className = 'event-item';

        const tech = document.createElement('span');
        tech.className = 'event-tech';
        tech.textContent = ev.technique || 'paste';

        const tag = document.createElement('span');
        tag.className = 'event-tag';
        tag.textContent = `<${String(ev.tag || 'input').toLowerCase()}>`;

        li.appendChild(tech);
        li.appendChild(tag);
        eventLogEl.appendChild(li);
      }
    }
  }

  async function refresh() {
    const resp = await sendRuntimeMessage({
      type: 'GET_POPUP_STATE',
      tabId: queryTabId,
    });
    if (resp) render(resp);
  }

  async function openDashboard() {
    const dashboardUrl = chrome.runtime.getURL('dashboard.html');
    try {
      if (chrome.runtime && typeof chrome.runtime.openOptionsPage === 'function') {
        await chrome.runtime.openOptionsPage();
        return;
      }
    } catch (_) {}
    try {
      const existingTabs = await chrome.tabs.query({ url: dashboardUrl });
      if (existingTabs && existingTabs[0] && typeof existingTabs[0].id === 'number') {
        await chrome.tabs.update(existingTabs[0].id, { active: true });
        if (typeof existingTabs[0].windowId === 'number') {
          await chrome.windows.update(existingTabs[0].windowId, { focused: true });
        }
        return;
      }
    } catch (_) {}
    try {
      await chrome.tabs.create({ url: dashboardUrl });
    } catch (_) {
      sendRuntimeMessage({ type: 'OPEN_DASHBOARD' });
    }
  }

  btnOpenDashboard.addEventListener('click', openDashboard);
  btnManageAll.addEventListener('click', openDashboard);

  btnSiteAction.addEventListener('click', async () => {
    if (currentState.enabledMatchCount > 0) {
      await sendRuntimeMessage({
        type: 'DISABLE_FOR_TAB',
        url: currentState.url,
        remove: false,
      });
    } else if (currentState.matchingRules && currentState.matchingRules.length > 0) {
      await sendRuntimeMessage({
        type: 'ENABLE_MATCHING_FOR_TAB',
        url: currentState.url,
        tabId: currentState.tabId,
      });
    } else if (currentState.suggestedPattern) {
      await sendRuntimeMessage({
        type: 'ADD_RULE',
        pattern: currentState.suggestedPattern,
        tabId: currentState.tabId,
      });
    }
    await refresh();
  });

  toggleGlobal.addEventListener('change', async () => {
    await sendRuntimeMessage({
      type: 'SET_GLOBAL_ENABLED',
      enabled: toggleGlobal.checked,
    });
    await refresh();
  });

  btnReset.addEventListener('click', async () => {
    await sendRuntimeMessage({
      type: 'RESET_TAB_STATS',
      tabId: currentState.tabId,
    });
    await refresh();
  });

  refresh();
})();
