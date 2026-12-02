(() => {
  'use strict';

  const statusPill = document.getElementById('status-pill');
  const toggleGlobal = document.getElementById('toggle-global');
  const toggleSite = document.getElementById('toggle-site');
  const siteOriginEl = document.getElementById('site-origin');
  const blockedCountEl = document.getElementById('blocked-count');
  const eventLogEl = document.getElementById('event-log');
  const btnReset = document.getElementById('btn-reset');

  const params = new URLSearchParams(window.location.search);
  const queryTabIdRaw = params.get('tabId');
  const queryTabId = queryTabIdRaw !== null && /^\d+$/.test(queryTabIdRaw) ? Number(queryTabIdRaw) : null;

  let currentState = {
    tabId: queryTabId,
    origin: '',
    globalEnabled: true,
    siteDisabled: false,
    enabled: true,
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

  function render(state) {
    currentState = state;
    const isActive = Boolean(state.enabled);

    statusPill.textContent = isActive ? 'Active' : 'Paused';
    statusPill.className = 'pill ' + (isActive ? 'pill-active' : 'pill-paused');

    toggleGlobal.checked = Boolean(state.globalEnabled);

    if (state.origin) {
      siteOriginEl.textContent = state.origin;
      siteOriginEl.title = state.origin;
      toggleSite.disabled = !state.globalEnabled;
      toggleSite.checked = !state.siteDisabled;
    } else {
      siteOriginEl.textContent = 'Unavailable on this page';
      toggleSite.disabled = true;
      toggleSite.checked = false;
    }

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

  toggleGlobal.addEventListener('change', async () => {
    await sendRuntimeMessage({
      type: 'SET_GLOBAL_ENABLED',
      enabled: toggleGlobal.checked,
    });
    await refresh();
  });

  toggleSite.addEventListener('change', async () => {
    if (!currentState.origin) return;
    await sendRuntimeMessage({
      type: 'TOGGLE_SITE_ENABLED',
      origin: currentState.origin,
      enabled: toggleSite.checked,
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
