import { objectFromStorage, save } from './state.js';

const activityKey = 'orbit.recent-tabs.v1';
// Fall back to this tab only if the browser cannot persist recent activity.
// Construct each future save from disk so blocked visits cannot leak later.
let temporaryRecent;
const positionsKey = 'orbit.workspace-positions.v1';
const panels = ['#workspace', '.orbit-page', '.sidebar-scroll', '.orbit-answer-note textarea', '[data-page-field="journal-body"]',
  '.library-reader', '.turbo-messages', '.turbo-thread-list'];

export function markRecent(spaceId, tabId) {
  if (!spaceId || !tabId || tabId === 'today' || tabId === 'turboagents') return;
  const recent = objectFromStorage(activityKey);
  const previous = Array.isArray(recent[spaceId]) ? recent[spaceId] : [];
  if (previous[0] === tabId) return;
  recent[spaceId] = [tabId, ...previous.filter(id => id !== tabId)].slice(0, 24);
  if (save(activityKey, recent)) temporaryRecent = undefined;
  else {
    temporaryRecent ??= recent;
    const prior = Array.isArray(temporaryRecent[spaceId]) ? temporaryRecent[spaceId] : [];
    temporaryRecent[spaceId] = [tabId, ...prior.filter(id => id !== tabId)].slice(0, 24);
  }
}

export function quickAccess(space, webTabs = []) {
  const recent = temporaryRecent || objectFromStorage(activityKey);
  const ids = Array.isArray(recent[space.id]) ? recent[space.id] : [];
  const available = [...space.tabs, ...webTabs.filter(tab => tab.spaceId === space.id)]
    .filter(tab => tab.category !== 'dashboard' && tab.id !== 'turboagents');
  const ordered = ids.map(id => available.find(tab => tab.id === id)).filter(Boolean);
  const rest = available.filter(tab => !ordered.includes(tab));
  const picks = [...new Set([...ordered, ...rest])].slice(0, 3);
  return { picks, latest: ordered[0] };
}

export function offset(value) {
  return Number.isFinite(value) && value >= 0 ? Math.min(value, 1e7) : 0;
}

// A split-pane transition and a web font can change scrollHeight after mount.
// Stop restoring on user input, even if the layout is still settling.
export function restorePosition(panel, value, { observe = panel } = {}) {
  if (!panel || !offset(value)) return () => {};
  const events = new AbortController();
  let timer;
  const apply = () => {
    // A closed phone drawer has no layout. Start the restoration window
    // on first reveal. Leaving this view disconnects the observer too.
    if (!panel.clientHeight) return;
    timer ??= setTimeout(stop, 750);
    if (Math.abs(panel.scrollTop - value) > 1) panel.scrollTop = offset(value);
  };
  const observer = new ResizeObserver(apply);
  const stop = () => {
    observer.disconnect();
    events.abort();
    clearTimeout(timer);
  };
  for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    panel.addEventListener(name, stop, { signal: events.signal, passive: true });
  }
  observer.observe(observe);
  if (observe !== panel) observer.observe(panel);
  apply();
  return stop;
}

// Only store offsets of known Orbit-owned panels. A web page's DOM, form
// values and scroll events never enter the workspace snapshot.
export function trackWorkspace(app) {
  const items = objectFromStorage(positionsKey);
  let currentKey;
  let active = [];
  let timer;
  const readOffsets = () => {
    const result = {};
    for (const selector of panels) {
      const node = app.querySelector(selector);
      if (node?.clientHeight) result[selector] = offset(node.scrollTop);
    }
    return result;
  };
  function capture() {
    if (!currentKey) return {};
    if (!app.hidden) {
      const data = { ...items[currentKey], ...readOffsets() };
      delete items[currentKey];
      items[currentKey] = data;
    }
    return items[currentKey] || {};
  }
  function flush() {
    clearTimeout(timer);
    capture();
    save(positionsKey, Object.fromEntries(Object.entries(items).slice(-60)));
  }
  app.addEventListener('scroll', event => {
    if (app.hidden || !event.target.matches?.(panels.join(','))) return;
    clearTimeout(timer);
    timer = setTimeout(flush, 120);
  }, { capture: true, passive: true });
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  function release() {
    for (const stop of active) stop();
    active = [];
  }
  return {
    capture,
    release,
    leave() {
      if (currentKey) flush();
      release();
    },
    enter(key, snapshot) {
      currentKey = key;
      if (snapshot && typeof snapshot === 'object') items[key] = snapshot;
      const data = items[key] || {};
      for (const selector of panels) {
        const panel = app.querySelector(selector);
        if (panel && offset(data[selector])) {
          active.push(restorePosition(panel, data[selector], { observe: panel.firstElementChild || panel }));
        }
      }
    },
  };
}
