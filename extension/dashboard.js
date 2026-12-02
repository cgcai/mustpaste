(() => {
  'use strict';

  const {
    normalizeRulePattern,
    urlMatchesPattern,
    getRuleUsageStatus,
    formatRelativeTime,
  } = self.MustPasteRules;

  const globalStatusEl = document.getElementById('dash-global-status');
  const toggleGlobalEl = document.getElementById('dash-toggle-global');

  const kpiTotalEl = document.getElementById('kpi-total');
  const kpiEnabledSubEl = document.getElementById('kpi-enabled-sub');
  const kpiNeutralizedEl = document.getElementById('kpi-neutralized');
  const kpiUsedEl = document.getElementById('kpi-used');
  const kpiUnusedEl = document.getElementById('kpi-unused');

  const addForm = document.getElementById('dash-add-form');
  const ruleInput = document.getElementById('dash-rule-input');
  const noteInput = document.getElementById('dash-note-input');
  const rulePreviewEl = document.getElementById('dash-rule-preview');
  const ruleErrorEl = document.getElementById('dash-rule-error');

  const searchInput = document.getElementById('dash-search');
  const statusFilter = document.getElementById('dash-filter-status');
  const usageFilter = document.getElementById('dash-filter-usage');
  const sortSelect = document.getElementById('dash-sort');
  const urlTesterInput = document.getElementById('dash-url-tester');
  const urlTesterSummaryEl = document.getElementById('dash-url-tester-summary');
  const showingCountEl = document.getElementById('dash-showing-count');
  const btnResetStats = document.getElementById('dash-btn-reset-stats');
  const rulesBody = document.getElementById('dash-rules-body');

  let state = {
    globalEnabled: true,
    rules: [],
  };
  let editingId = null;
  let editErrorMsg = '';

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

  function showAddError(msg) {
    if (!msg) {
      ruleErrorEl.hidden = true;
      ruleErrorEl.textContent = '';
    } else {
      ruleErrorEl.hidden = false;
      ruleErrorEl.textContent = msg;
    }
  }

  function updateRulePreview() {
    const raw = ruleInput.value.trim();
    if (!raw) {
      rulePreviewEl.hidden = true;
      rulePreviewEl.textContent = '';
      return;
    }
    const res = normalizeRulePattern(raw);
    if (res.ok) {
      rulePreviewEl.hidden = false;
      rulePreviewEl.textContent = `Normalized: ${res.pattern}`;
    } else {
      rulePreviewEl.hidden = true;
      rulePreviewEl.textContent = '';
    }
  }

  function getLastUsedTimestamp(rule) {
    return Math.max(Number(rule.lastNeutralizedAt) || 0, Number(rule.lastMatchedAt) || 0);
  }

  function getFilteredAndSortedRules() {
    const q = searchInput.value.trim().toLowerCase();
    const stFilter = statusFilter.value;
    const usFilter = usageFilter.value;
    const sortBy = sortSelect.value;

    const filtered = state.rules.filter((rule) => {
      if (stFilter === 'enabled' && !rule.enabled) return false;
      if (stFilter === 'disabled' && rule.enabled) return false;

      const usage = getRuleUsageStatus(rule);
      if (usFilter !== 'all' && usage !== usFilter) return false;

      if (q) {
        const hay = `${rule.pattern} ${rule.note || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      switch (sortBy) {
        case 'neutralized_desc':
          return b.neutralizedCount - a.neutralizedCount || a.pattern.localeCompare(b.pattern);
        case 'neutralized_asc':
          return a.neutralizedCount - b.neutralizedCount || a.pattern.localeCompare(b.pattern);
        case 'last_used_desc':
          return getLastUsedTimestamp(b) - getLastUsedTimestamp(a) || b.neutralizedCount - a.neutralizedCount;
        case 'created_desc':
          return b.createdAt - a.createdAt;
        case 'created_asc':
          return a.createdAt - b.createdAt;
        case 'pattern_asc':
          return a.pattern.localeCompare(b.pattern);
        case 'pattern_desc':
          return b.pattern.localeCompare(a.pattern);
        default:
          return 0;
      }
    });

    return filtered;
  }

  function evaluateUrlTester() {
    const rawUrl = urlTesterInput.value.trim();
    if (!rawUrl) {
      urlTesterSummaryEl.hidden = true;
      return { active: false, matchedIds: new Set(), enabledMatchCount: 0 };
    }

    let testUrl = rawUrl;
    if (!/^[a-z]+:\/\//i.test(testUrl)) {
      testUrl = 'https://' + testUrl;
    }

    const matched = state.rules.filter((r) => urlMatchesPattern(testUrl, r.pattern));
    const enabledMatched = matched.filter((r) => r.enabled);
    const matchedIds = new Set(matched.map((r) => r.id));

    urlTesterSummaryEl.hidden = false;
    if (enabledMatched.length > 1) {
      urlTesterSummaryEl.className = 'tester-summary has-collision';
      urlTesterSummaryEl.textContent = `${enabledMatched.length} enabled rules match (collision)`;
    } else if (enabledMatched.length === 1) {
      urlTesterSummaryEl.className = 'tester-summary has-match';
      urlTesterSummaryEl.textContent = '1 enabled rule matches';
    } else if (matched.length > 0) {
      urlTesterSummaryEl.className = 'tester-summary';
      urlTesterSummaryEl.textContent = `${matched.length} disabled rule${matched.length > 1 ? 's' : ''} match (not injected)`;
    } else {
      urlTesterSummaryEl.className = 'tester-summary';
      urlTesterSummaryEl.textContent = 'No rules match — script will not inject';
    }

    return {
      active: true,
      matchedIds,
      enabledMatchCount: enabledMatched.length,
    };
  }

  function renderKpis() {
    const total = state.rules.length;
    const enabled = state.rules.filter((r) => r.enabled).length;
    const disabled = total - enabled;
    const totalNeutralized = state.rules.reduce((acc, r) => acc + (r.neutralizedCount || 0), 0);
    const used = state.rules.filter((r) => getRuleUsageStatus(r) === 'used').length;
    const unused = state.rules.filter((r) => getRuleUsageStatus(r) === 'unused').length;

    kpiTotalEl.textContent = String(total);
    kpiEnabledSubEl.textContent = `${enabled} enabled · ${disabled} disabled`;
    kpiNeutralizedEl.textContent = String(totalNeutralized);
    kpiUsedEl.textContent = String(used);
    kpiUnusedEl.textContent = String(unused);

    toggleGlobalEl.checked = Boolean(state.globalEnabled);
    globalStatusEl.textContent = state.globalEnabled ? 'Protection Active' : 'All Rules Paused';
    globalStatusEl.className =
      'global-status ' + (state.globalEnabled ? 'status-active' : 'status-paused');
  }

  function renderTable() {
    const tester = evaluateUrlTester();
    const visible = getFilteredAndSortedRules();

    showingCountEl.textContent = `Showing ${visible.length} of ${state.rules.length} rule${state.rules.length === 1 ? '' : 's'}`;
    rulesBody.innerHTML = '';

    if (visible.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent =
        state.rules.length === 0
          ? 'No rules configured yet. Add a domain or URL pattern above to opt in.'
          : 'No rules match your current search/filter criteria.';
      tr.appendChild(td);
      rulesBody.appendChild(tr);
      return;
    }

    for (const rule of visible) {
      const tr = document.createElement('tr');
      tr.dataset.ruleId = rule.id;

      const isUrlMatch = tester.active && tester.matchedIds.has(rule.id);
      const isCollision = isUrlMatch && rule.enabled && tester.enabledMatchCount > 1;
      if (!rule.enabled) tr.classList.add('row-disabled');
      if (isCollision) {
        tr.classList.add('row-url-match', 'row-url-collision');
      } else if (isUrlMatch) {
        tr.classList.add('row-url-match');
      }

      // Col 1: Enabled toggle
      const tdOn = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'dash-rule-toggle';
      cb.checked = Boolean(rule.enabled);
      cb.title = rule.enabled ? 'Disable rule' : 'Enable rule';
      cb.addEventListener('change', async () => {
        await sendRuntimeMessage({
          type: 'TOGGLE_RULE',
          id: rule.id,
          enabled: cb.checked,
        });
        await refresh();
      });
      tdOn.appendChild(cb);
      tr.appendChild(tdOn);

      // Col 2: Pattern & Note (or inline editor)
      const tdPat = document.createElement('td');
      const isEditing = editingId === rule.id;
      let editPatternInput = null;
      let editNoteInput = null;

      if (isEditing) {
        const wrap = document.createElement('div');
        wrap.className = 'edit-inputs';

        editPatternInput = document.createElement('input');
        editPatternInput.type = 'text';
        editPatternInput.className = 'input input-mono dash-edit-pattern';
        editPatternInput.value = rule.pattern;
        editPatternInput.spellcheck = false;

        editNoteInput = document.createElement('input');
        editNoteInput.type = 'text';
        editNoteInput.className = 'input dash-edit-note';
        editNoteInput.value = rule.note || '';
        editNoteInput.placeholder = 'Optional note';

        wrap.appendChild(editPatternInput);
        wrap.appendChild(editNoteInput);

        if (editErrorMsg) {
          const errDiv = document.createElement('div');
          errDiv.className = 'dash-edit-error';
          errDiv.textContent = editErrorMsg;
          wrap.appendChild(errDiv);
        }

        tdPat.appendChild(wrap);
      } else {
        const cell = document.createElement('div');
        cell.className = 'pattern-cell';

        const line = document.createElement('div');
        line.className = 'pattern-line';

        const patSpan = document.createElement('span');
        patSpan.className = 'dash-rule-pattern';
        patSpan.textContent = rule.pattern;
        line.appendChild(patSpan);

        if (isUrlMatch) {
          const badge = document.createElement('span');
          badge.className =
            'match-badge ' + (isCollision ? 'match-badge-collision' : 'match-badge-ok');
          badge.textContent = isCollision ? 'Collision' : 'Matches URL';
          line.appendChild(badge);
        }

        cell.appendChild(line);

        if (rule.note) {
          const noteSpan = document.createElement('span');
          noteSpan.className = 'dash-rule-note';
          noteSpan.textContent = rule.note;
          cell.appendChild(noteSpan);
        }

        tdPat.appendChild(cell);
      }
      tr.appendChild(tdPat);

      // Col 3: Usage badge
      const tdUsage = document.createElement('td');
      const usageStatus = getRuleUsageStatus(rule);
      const pill = document.createElement('span');
      if (usageStatus === 'used') {
        pill.className = 'usage-pill usage-pill-used';
        pill.textContent = 'Used';
      } else if (usageStatus === 'matched') {
        pill.className = 'usage-pill usage-pill-matched';
        pill.textContent = 'Matched';
      } else {
        pill.className = 'usage-pill usage-pill-unused';
        pill.textContent = 'Unused';
      }
      tdUsage.appendChild(pill);
      tr.appendChild(tdUsage);

      // Col 4: Attempts Neutralized + visits
      const tdCount = document.createElement('td');
      const num = document.createElement('div');
      num.className =
        'dash-rule-neutralized' + (rule.neutralizedCount > 0 ? ' has-hits' : '');
      num.textContent = String(rule.neutralizedCount || 0);
      const visits = document.createElement('div');
      visits.className = 'dash-rule-visits';
      visits.textContent = `${rule.matchCount || 0} visit${rule.matchCount === 1 ? '' : 's'}`;
      tdCount.appendChild(num);
      tdCount.appendChild(visits);
      tr.appendChild(tdCount);

      // Col 5: Last Used
      const tdLast = document.createElement('td');
      const lastTs = getLastUsedTimestamp(rule);
      const lastSpan = document.createElement('span');
      lastSpan.className = 'last-used';
      lastSpan.textContent = formatRelativeTime(lastTs || null);
      if (lastTs) {
        try {
          lastSpan.title = new Date(lastTs).toLocaleString();
        } catch (_) {}
      }
      tdLast.appendChild(lastSpan);
      tr.appendChild(tdLast);

      // Col 6: Actions
      const tdActions = document.createElement('td');
      const group = document.createElement('div');
      group.className = 'actions-group';

      if (isEditing) {
        const btnSave = document.createElement('button');
        btnSave.type = 'button';
        btnSave.className = 'btn-row btn-row-save dash-btn-save';
        btnSave.textContent = 'Save';
        btnSave.addEventListener('click', async () => {
          const res = await sendRuntimeMessage({
            type: 'UPDATE_RULE',
            id: rule.id,
            pattern: editPatternInput.value,
            note: editNoteInput.value,
          });
          if (!res || !res.ok) {
            editErrorMsg = (res && res.error) || 'Failed to update rule.';
            renderTable();
            return;
          }
          editingId = null;
          editErrorMsg = '';
          await refresh();
        });

        const btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'btn-row dash-btn-cancel';
        btnCancel.textContent = 'Cancel';
        btnCancel.addEventListener('click', () => {
          editingId = null;
          editErrorMsg = '';
          renderTable();
        });

        group.appendChild(btnSave);
        group.appendChild(btnCancel);
      } else {
        const btnEdit = document.createElement('button');
        btnEdit.type = 'button';
        btnEdit.className = 'btn-row dash-btn-edit';
        btnEdit.textContent = 'Edit';
        btnEdit.addEventListener('click', () => {
          editingId = rule.id;
          editErrorMsg = '';
          renderTable();
        });

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn-row btn-row-danger dash-btn-delete';
        btnDel.textContent = 'Delete';
        btnDel.addEventListener('click', async () => {
          await sendRuntimeMessage({ type: 'REMOVE_RULE', id: rule.id });
          await refresh();
        });

        group.appendChild(btnEdit);
        group.appendChild(btnDel);
      }

      tdActions.appendChild(group);
      tr.appendChild(tdActions);
      rulesBody.appendChild(tr);
    }
  }

  function renderAll() {
    renderKpis();
    renderTable();
  }

  async function refresh() {
    const resp = await sendRuntimeMessage({ type: 'GET_DASHBOARD_STATE' });
    if (resp) {
      state = {
        globalEnabled: Boolean(resp.globalEnabled),
        rules: Array.isArray(resp.rules) ? resp.rules : [],
      };
      renderAll();
    }
  }

  ruleInput.addEventListener('input', () => {
    showAddError('');
    updateRulePreview();
  });

  addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAddError('');
    const res = await sendRuntimeMessage({
      type: 'ADD_RULE',
      pattern: ruleInput.value,
      note: noteInput.value,
    });
    if (!res || !res.ok) {
      showAddError((res && res.error) || 'Failed to add rule.');
      return;
    }
    ruleInput.value = '';
    noteInput.value = '';
    updateRulePreview();
    await refresh();
  });

  toggleGlobalEl.addEventListener('change', async () => {
    await sendRuntimeMessage({
      type: 'SET_GLOBAL_ENABLED',
      enabled: toggleGlobalEl.checked,
    });
    await refresh();
  });

  searchInput.addEventListener('input', renderTable);
  statusFilter.addEventListener('change', renderTable);
  usageFilter.addEventListener('change', renderTable);
  sortSelect.addEventListener('change', renderTable);
  urlTesterInput.addEventListener('input', renderTable);

  btnResetStats.addEventListener('click', async () => {
    await sendRuntimeMessage({ type: 'RESET_ALL_RULE_STATS' });
    await refresh();
  });

  // Live updates when rules or usage stats change in another tab or the popup
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.rules || changes.globalEnabled)) {
      if (!editingId) {
        refresh();
      }
    }
  });

  refresh();
})();
