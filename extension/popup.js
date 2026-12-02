(() => {
  'use strict';

  const statusPill = document.getElementById('status-pill');
  const siteOriginEl = document.getElementById('site-origin');
  const siteMatchEl = document.getElementById('site-match-status');
  const btnSiteAction = document.getElementById('btn-site-action');
  const ruleCountEl = document.getElementById('rule-count');
  const addRuleForm = document.getElementById('add-rule-form');
  const ruleInput = document.getElementById('rule-input');
  const ruleErrorEl = document.getElementById('rule-error');
  const rulesListEl = document.getElementById('rules-list');
  const toggleGlobal = document.getElementById('toggle-global');
  const blockedCountEl = document.getElementById('blocked-count');
  const eventLogEl = document.getElementById('event-log');
  const btnReset = document.getElementById('btn-reset');

  const params = new URLSearchParams(window.location.search);
  const queryTabIdRaw = params.get('tabId');
  const queryTabId =
    queryTabIdRaw !== null && /^\d+$/.test(queryTabIdRaw) ? Number(queryTabIdRaw) : null;

  let currentState = {
    tabId: queryTabId,
    url: '',
    origin: '',
    suggestedPattern: null,
    globalEnabled: true,
    rules: [],
    matchingRuleIds: [],
    matchingPatterns: [],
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

  function showError(msg) {
    if (!msg) {
      ruleErrorEl.hidden = true;
      ruleErrorEl.textContent = '';
    } else {
      ruleErrorEl.hidden = false;
      ruleErrorEl.textContent = msg;
    }
  }

  function render(state) {
    currentState = state;
    const matchedIds = new Set(state.matchingRuleIds || []);
    const isMatched = matchedIds.size > 0;

    if (!state.globalEnabled) {
      statusPill.textContent = 'Paused';
      statusPill.className = 'pill pill-paused';
    } else if (isMatched) {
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
    } else if (isMatched) {
      const firstPat = (state.matchingPatterns && state.matchingPatterns[0]) || '';
      siteMatchEl.textContent = state.globalEnabled
        ? `Matched by ${firstPat}`
        : `Matched by ${firstPat} (paused globally)`;
      siteMatchEl.className = 'site-match matched';
      btnSiteAction.textContent = 'Disable for this site';
      btnSiteAction.className = 'btn-site btn-site-disable';
      btnSiteAction.disabled = false;
    } else {
      siteMatchEl.textContent = 'No rule matches — script not injected';
      siteMatchEl.className = 'site-match';
      btnSiteAction.textContent = `+ Enable for this site (${state.suggestedPattern})`;
      btnSiteAction.className = 'btn-site btn-site-enable';
      btnSiteAction.disabled = false;
    }

    const rules = Array.isArray(state.rules) ? state.rules : [];
    ruleCountEl.textContent = String(rules.length);

    rulesListEl.innerHTML = '';
    if (rules.length === 0) {
      const li = document.createElement('li');
      li.className = 'rule-empty';
      li.textContent =
        'No rules yet. MustPaste stays completely inactive until you add a site or pattern.';
      rulesListEl.appendChild(li);
    } else {
      for (const rule of rules) {
        const li = document.createElement('li');
        li.className =
          'rule-item' +
          (matchedIds.has(rule.id) ? ' rule-matched' : '') +
          (!rule.enabled ? ' rule-disabled' : '');
        li.dataset.ruleId = rule.id;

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

        const pat = document.createElement('span');
        pat.className = 'rule-pattern';
        pat.textContent = rule.pattern;
        pat.title = rule.pattern;

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'rule-delete';
        del.textContent = '×';
        del.title = 'Delete rule';
        del.addEventListener('click', async () => {
          await sendRuntimeMessage({
            type: 'REMOVE_RULE',
            id: rule.id,
          });
          await refresh();
        });

        li.appendChild(cb);
        li.appendChild(pat);
        li.appendChild(del);
        rulesListEl.appendChild(li);
      }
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

  btnSiteAction.addEventListener('click', async () => {
    showError('');
    const isMatched = (currentState.matchingRuleIds || []).length > 0;
    if (isMatched) {
      await sendRuntimeMessage({
        type: 'DISABLE_FOR_TAB',
        url: currentState.url,
        remove: false,
      });
    } else if (currentState.suggestedPattern) {
      const res = await sendRuntimeMessage({
        type: 'ADD_RULE',
        pattern: currentState.suggestedPattern,
        tabId: currentState.tabId,
      });
      if (res && !res.ok && res.error) {
        showError(res.error);
      }
    }
    await refresh();
  });

  addRuleForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const raw = ruleInput.value.trim();
    const res = await sendRuntimeMessage({
      type: 'ADD_RULE',
      pattern: raw,
      tabId: currentState.tabId,
    });
    if (!res || !res.ok) {
      showError((res && res.error) || 'Failed to add rule.');
      return;
    }
    ruleInput.value = '';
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
