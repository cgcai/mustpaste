import { LIMITS, MSG, STORAGE_KEYS, TIMING } from '../../shared/constants.js';
import { normalizeRulePattern } from '../../shared/patterns.js';
import { sendRuntimeMessage } from '../shared/rpc.js';
import { createKpiView } from './kpi-view.js';
import { evaluateUrlCollisions, filterAndSortRules } from './rule-query.js';
import { createRulesTableView } from './rules-table-view.js';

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
const btnExport = document.getElementById('dash-btn-export');
const btnImport = document.getElementById('dash-btn-import');
const importFileInput = document.getElementById('dash-import-file');
const importModeSelect = document.getElementById('dash-import-mode');
const ioStatusEl = document.getElementById('dash-io-status');
const toggleGlobalEl = document.getElementById('dash-toggle-global');

const kpiView = createKpiView({
  kpiTotal: document.getElementById('kpi-total'),
  kpiEnabledSub: document.getElementById('kpi-enabled-sub'),
  kpiNeutralized: document.getElementById('kpi-neutralized'),
  kpiUsed: document.getElementById('kpi-used'),
  kpiUnused: document.getElementById('kpi-unused'),
  toggleGlobal: toggleGlobalEl,
  globalStatus: document.getElementById('dash-global-status'),
});

let state = {
  globalEnabled: true,
  rules: [],
};

const tableView = createRulesTableView(document.getElementById('dash-rules-body'), {
  onToggle: async (id, enabled) => {
    const res = await sendRuntimeMessage({ type: MSG.TOGGLE_RULE, id, enabled });
    if (!res || res.ok === false) {
      showIoStatus((res && res.error) || 'Failed to toggle rule.', true);
    }
    await refresh();
  },
  onSaveEdit: async (id, pattern, note) =>
    sendRuntimeMessage({ type: MSG.UPDATE_RULE, id, pattern, note }),
  onAfterSave: async () => refresh(),
  onDelete: async (id) => {
    const res = await sendRuntimeMessage({ type: MSG.REMOVE_RULE, id });
    if (!res || res.ok === false) {
      showIoStatus((res && res.error) || 'Failed to delete rule.', true);
    }
    await refresh();
  },
  onRequestRender: () => renderTable(),
});

function showAddError(msg) {
  if (!msg) {
    ruleErrorEl.hidden = true;
    ruleErrorEl.textContent = '';
  } else {
    ruleErrorEl.hidden = false;
    ruleErrorEl.textContent = msg;
  }
}

function showIoStatus(msg, isError = false) {
  if (!msg) {
    ioStatusEl.hidden = true;
    ioStatusEl.textContent = '';
    return;
  }
  ioStatusEl.hidden = false;
  ioStatusEl.className = isError ? 'io-status io-error' : 'io-status';
  ioStatusEl.textContent = msg;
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
    const hadPort = /:(\d+)(?:\/|$)/.test(raw);
    rulePreviewEl.textContent = hadPort
      ? `Normalized: ${res.pattern} (matches all ports on this host)`
      : `Normalized: ${res.pattern}`;
  } else {
    rulePreviewEl.hidden = true;
    rulePreviewEl.textContent = '';
  }
}

function renderTesterSummary(tester) {
  if (!tester.active) {
    urlTesterSummaryEl.hidden = true;
    return;
  }
  urlTesterSummaryEl.hidden = false;
  if (tester.enabledMatchCount > 1) {
    urlTesterSummaryEl.className = 'tester-summary has-collision';
    urlTesterSummaryEl.textContent = `${tester.enabledMatchCount} enabled rules match (collision)`;
  } else if (tester.enabledMatchCount === 1) {
    urlTesterSummaryEl.className = 'tester-summary has-match';
    urlTesterSummaryEl.textContent = '1 enabled rule matches';
  } else if (tester.totalMatchCount > 0) {
    urlTesterSummaryEl.className = 'tester-summary';
    urlTesterSummaryEl.textContent = `${tester.totalMatchCount} disabled rule${tester.totalMatchCount > 1 ? 's' : ''} match (not injected)`;
  } else {
    urlTesterSummaryEl.className = 'tester-summary';
    urlTesterSummaryEl.textContent = 'No rules match — script will not inject';
  }
}

function renderTable() {
  const tester = evaluateUrlCollisions(state.rules, urlTesterInput.value);
  renderTesterSummary(tester);

  const visible = filterAndSortRules(state.rules, {
    search: searchInput.value,
    status: statusFilter.value,
    usage: usageFilter.value,
    sortBy: sortSelect.value,
  });

  showingCountEl.textContent = `Showing ${visible.length} of ${state.rules.length} rule${state.rules.length === 1 ? '' : 's'}`;
  tableView.render({
    visibleRules: visible,
    totalRuleCount: state.rules.length,
    tester,
  });
}

function renderAll() {
  kpiView.render(state);
  renderTable();
}

let refreshInFlight = null;
let refreshQueued = false;

async function doRefresh() {
  const resp = await sendRuntimeMessage({ type: MSG.GET_DASHBOARD_STATE });
  if (!resp || resp.ok === false) {
    showIoStatus((resp && resp.error) || 'Failed to load rules from extension storage.', true);
    return;
  }
  state = {
    globalEnabled: Boolean(resp.globalEnabled),
    rules: Array.isArray(resp.rules) ? resp.rules : [],
  };
  renderAll();
}

function refresh() {
  if (refreshInFlight) {
    refreshQueued = true;
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    do {
      refreshQueued = false;
      await doRefresh();
    } while (refreshQueued);
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

ruleInput.addEventListener('input', () => {
  showAddError('');
  updateRulePreview();
});

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  showAddError('');
  const res = await sendRuntimeMessage({
    type: MSG.ADD_RULE,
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
  const res = await sendRuntimeMessage({
    type: MSG.SET_GLOBAL_ENABLED,
    enabled: toggleGlobalEl.checked,
  });
  if (!res || res.ok === false) {
    showIoStatus((res && res.error) || 'Failed to update global switch.', true);
  }
  await refresh();
});

searchInput.addEventListener('input', renderTable);
statusFilter.addEventListener('change', renderTable);
usageFilter.addEventListener('change', renderTable);
sortSelect.addEventListener('change', renderTable);
urlTesterInput.addEventListener('input', renderTable);

btnResetStats.addEventListener('click', async () => {
  const res = await sendRuntimeMessage({ type: MSG.RESET_ALL_RULE_STATS });
  if (!res || res.ok === false) {
    showIoStatus((res && res.error) || 'Failed to reset usage stats.', true);
  }
  await refresh();
});

btnExport.addEventListener('click', async () => {
  showIoStatus('');
  const res = await sendRuntimeMessage({ type: MSG.EXPORT_DATA });
  if (!res || !res.ok || !res.payload) {
    showIoStatus('Failed to export rules.', true);
    return;
  }
  const json = JSON.stringify(res.payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mustpaste-rules-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), TIMING.BLOB_REVOKE_DELAY_MS);
  showIoStatus(`Exported ${res.payload.rules.length} rule(s) to JSON.`);
});

btnImport.addEventListener('click', () => {
  importFileInput.value = '';
  importFileInput.click();
});

importFileInput.addEventListener('change', async () => {
  const file = importFileInput.files && importFileInput.files[0];
  if (!file) return;
  showIoStatus('');
  if (file.size > LIMITS.MAX_IMPORT_FILE_BYTES) {
    showIoStatus(
      `Import file is too large (max ${Math.floor(LIMITS.MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB).`,
      true
    );
    return;
  }
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const mode = importModeSelect.value === 'replace' ? 'replace' : 'merge';
    const res = await sendRuntimeMessage({
      type: MSG.IMPORT_DATA,
      payload: parsed,
      mode,
    });
    if (!res || !res.ok) {
      showIoStatus((res && res.error) || 'Failed to import rules.', true);
      return;
    }
    showIoStatus(
      `Imported (${res.mode}): ${res.added} added, ${res.updated} merged, ${res.skipped} skipped (${res.total} total).`
    );
    await refresh();
  } catch (err) {
    showIoStatus(`Invalid JSON file: ${err.message || err}`, true);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (
    area === 'local' &&
    (changes[STORAGE_KEYS.RULES] || changes[STORAGE_KEYS.GLOBAL_ENABLED])
  ) {
    if (!tableView.isEditing()) {
      refresh();
    }
  }
});

refresh();
