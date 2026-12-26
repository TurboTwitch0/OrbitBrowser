import { DOCK_STORAGE, sourceEntry } from './browser-tabs.js';
import { read } from './state.js';
import './orbit-workspace.css';

// Home, notes and Canvas are ordinary DOM pages. Keep them mounted and
// interactive while loading React only for a source pane or the AI dashboard.
export function mountOrbitApp(host, workspace) {
  const legacy = host.querySelector('#app');
  const panels = host.querySelector('#orbit-panels');
  let controller;
  let pending;
  let warming;

  function load() {
    if (!pending) {
      pending = import('./App.jsx').then(module => {
        controller = module.mountOrbitPanels(host, workspace);
        return controller;
      }).catch(() => {
        pending = null;
        panels.replaceChildren();
        legacy.hidden = false;
        if (location.hash.toLowerCase() === '#orbit-dashboard') history.replaceState(null, '', location.pathname + location.search);
        workspace.notify('Could not load the browser tools. Check your connection and reload Orbit.', 'error');
        return null;
      });
    }
    return pending;
  }

  function warmDashboard() {
    if (warming) return;
    warming = Promise.all([import('./App.jsx'), import('./AgentDashboard.jsx')]).catch(() => { warming = null; });
  }

  function dashboard(method, value) {
    if (controller) return controller[method](value);
    warmDashboard();
    if (location.hash.toLowerCase() !== '#orbit-dashboard') {
      history.pushState(null, '', location.pathname + location.search + '#orbit-dashboard');
    }
    legacy.hidden = true;
    panels.innerHTML = '<p class="orbit-turbo-wait" role="status">Opening Turbo AI…</p>';
    // Promise handlers run in call order. Back during a download cancels the open.
    void load().then(api => {
      if (location.hash.toLowerCase() === '#orbit-dashboard') api?.[method](value);
    });
  }

  function open(method, value, spaceId) {
    if (controller) return controller[method](value, spaceId);
    const entries = method === 'openMany' ? value : [value];
    if (!entries.some(sourceEntry)) return false;
    void load().then(api => api?.[method](value, spaceId));
    return true;
  }

  const bridge = {
    legacy,
    show: workflow => dashboard('show', workflow),
    ask: input => dashboard('ask', input),
    open: source => open('open', source),
    openMany: (sources, spaceId) => open('openMany', sources, spaceId),
    sources: () => controller?.sources() ?? [],
    selectSource: (...args) => controller?.selectSource(...args) ?? false,
    manageTabs(command) {
      if (controller) return controller.manageTabs(command);
      void load().then(api => api?.manageTabs(command));
    },
    async related(docs, query, signal) {
      if (signal?.aborted) return [];
      const api = await load();
      return api && !signal?.aborted ? api.related(docs, query, signal) : [];
    },
  };

  window.addEventListener('orbit:show-dashboard', () => bridge.show());
  window.addEventListener('orbit:open-source', event => bridge.open(event.detail));
  window.addEventListener('orbit:ask-dashboard', event => bridge.ask(event.detail));
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || event.isComposing || document.querySelector('dialog[open]')) return;
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'm') {
      event.preventDefault();
      bridge.manageTabs();
    }
  });
  window.addEventListener('hashchange', () => {
    if (!controller && location.hash.toLowerCase() !== '#orbit-dashboard') {
      legacy.hidden = false;
      panels.replaceChildren();
    }
  });

  const connection = navigator.connection;
  if (!connection?.saveData && !/(^|-)2g$/.test(connection?.effectiveType || '')) {
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    const warm = () => { listeners.abort(); warmDashboard(); };
    const onNode = event => {
      if (event.target?.closest?.('#open-turbo-ai, [data-action="turbo-ai"], .today-asks, .hero-turbo-actions')) warm();
    };
    document.addEventListener('pointerover', onNode, options);
    document.addEventListener('focusin', onNode, options);
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') warm();
    }, options);
  }

  const dock = read(DOCK_STORAGE, null);
  if (location.hash.toLowerCase() === '#orbit-dashboard') bridge.show();
  else if (dock?.tabs?.length || dock?.closed?.length || dock?.entries?.length) void load();
  return bridge;
}
