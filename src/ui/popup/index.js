import { MSG } from '../../shared/constants.js';
import { el } from '../shared/dom.js';
import { openDashboard, sendRuntimeMessage } from '../shared/rpc.js';
import { createMatchingRulesView } from './matching-rules-view.js';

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
const popupErrorEl = document.getElementById('popup-error');

function showPopupError(msg) {
  if (!popupErrorEl) return;
  if (!msg) {
    popupErrorEl.hidden = true;
    popupErrorEl.textContent = '';
  } else {
    popupErrorEl.hidden = false;
    popupErrorEl.textContent = String(msg);
  }
}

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
  totalRuleCount: 0,
  matchingRules: [],
  enabledMatchCount: 0,
  hasCollision: false,
  active: false,
  count: 0,
  events: [],
};

const matchingRulesView = createMatchingRulesView(matchingRulesListEl, {
  onToggle: async (id, enabled) => {
    showPopupError('');
    const res = await sendRuntimeMessage({
      type: MSG.TOGGLE_RULE,
      id,
      enabled,
      tabId: currentState.tabId,
    });
    if (!res || res.ok === false) {
      showPopupError((res && res.error) || 'Failed to toggle rule.');
    }
    await refresh();
  },
  onDelete: async (id) => {
    showPopupError('');
    const res = await sendRuntimeMessage({ type: MSG.REMOVE_RULE, id });
    if (!res || res.ok === false) {
      showPopupError((res && res.error) || 'Failed to delete rule.');
    }
    await refresh();
  },
  onSaveEdit: async (id, pattern) =>
    sendRuntimeMessage({
      type: MSG.UPDATE_RULE,
      id,
      pattern,
      tabId: currentState.tabId,
    }),
  onAfterSave: async () => refresh(),
});

function renderEventLog(events) {
  eventLogEl.innerHTML = '';
  if (!events || events.length === 0) {
    eventLogEl.appendChild(
      el('li', {
        className: 'event-empty',
        textContent: 'No paste-blocking attempts detected on this tab yet.',
      })
    );
    return;
  }
  for (const ev of events) {
    eventLogEl.appendChild(
      el('li', { className: 'event-item' }, [
        el('span', { className: 'event-tech', textContent: ev.technique || 'paste' }),
        el('span', {
          className: 'event-tag',
          textContent: `<${String(ev.tag || 'input').toLowerCase()}>`,
        }),
      ])
    );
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

  siteOriginEl.textContent = state.origin || 'Unsupported page';
  siteOriginEl.title = state.url || state.origin || '';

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

  matchingRulesView.render(matching);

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
  renderEventLog(state.events);
}

async function refresh() {
  const resp = await sendRuntimeMessage({
    type: MSG.GET_POPUP_STATE,
    tabId: queryTabId,
  });
  if (!resp || resp.ok === false) {
    showPopupError((resp && resp.error) || 'Could not load extension state.');
    return;
  }
  render(resp);
}

btnOpenDashboard.addEventListener('click', openDashboard);
btnManageAll.addEventListener('click', openDashboard);

let siteActionBusy = false;

btnSiteAction.addEventListener('click', async () => {
  if (siteActionBusy) return;
  siteActionBusy = true;
  btnSiteAction.disabled = true;
  showPopupError('');
  try {
    let res = null;
    if (currentState.enabledMatchCount > 0) {
      res = await sendRuntimeMessage({
        type: MSG.DISABLE_FOR_TAB,
        tabId: currentState.tabId,
        url: currentState.url,
        remove: false,
      });
    } else if (currentState.matchingRules && currentState.matchingRules.length > 0) {
      res = await sendRuntimeMessage({
        type: MSG.ENABLE_MATCHING_FOR_TAB,
        url: currentState.url,
        tabId: currentState.tabId,
      });
    } else if (currentState.suggestedPattern) {
      res = await sendRuntimeMessage({
        type: MSG.ADD_RULE,
        pattern: currentState.suggestedPattern,
        tabId: currentState.tabId,
      });
    }
    if (res && res.ok === false) {
      showPopupError(res.error || 'Failed to update site rule.');
    }
    await refresh();
  } finally {
    siteActionBusy = false;
    btnSiteAction.disabled = !currentState.suggestedPattern;
  }
});

toggleGlobal.addEventListener('change', async () => {
  showPopupError('');
  const res = await sendRuntimeMessage({
    type: MSG.SET_GLOBAL_ENABLED,
    enabled: toggleGlobal.checked,
  });
  if (!res || res.ok === false) {
    showPopupError((res && res.error) || 'Failed to update global switch.');
  }
  await refresh();
});

btnReset.addEventListener('click', async () => {
  showPopupError('');
  const res = await sendRuntimeMessage({
    type: MSG.RESET_TAB_STATS,
    tabId: currentState.tabId,
  });
  if (!res || res.ok === false) {
    showPopupError((res && res.error) || 'Failed to reset tab stats.');
  }
  await refresh();
});

refresh();
