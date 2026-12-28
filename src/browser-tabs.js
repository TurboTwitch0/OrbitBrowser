import { publicAddress } from './state.js';
import { searchDetails } from './search-request.js';

export const DOCK_STORAGE = 'orbit.source-browser.v1';
export const RESUME_STORAGE = 'orbit.resume.v1';
const MAX_HISTORY = 24;
const MAX_CLOSED = 10;
export const MAX_TABS = 20;
const id = () => crypto.randomUUID();

export function sourceEntry(value) {
  const data = typeof value === 'string' ? { url: value } : value;
  const url = publicAddress(data?.url);
  if (!url || url.origin === globalThis.location?.origin) return null;
  if (data.search === true) {
    const search = searchDetails(data);
    return search && { url: url.href, title: search.query.slice(0, 180), search: true, excerpt: '',
      ...(data.deferred === true ? { deferred: true } : {}) };
  }
  const mode = data.view?.mode;
  const top = data.view?.scrollTop;
  const view = (mode === 'reader' || mode === 'web' || (mode === 'excerpt' && data.excerpt))
    ? { mode, scrollTop: Number.isFinite(top) ? Math.min(1e7, Math.max(top, 0)) : 0 } : null;
  return {
    url: url.href,
    title: typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 180) : url.hostname,
    excerpt: typeof data.excerpt === 'string' ? data.excerpt.trim().slice(0, 1600) : '',
    ...(data.direct === true ? { direct: true } : {}),
    ...(view ? { view } : {}),
  };
}

export function currentSource(tab) {
  return tab?.entries?.[tab.index];
}

// One representation for live tabs, recent closures, sessions and snapshots.
// A trim or a rejected URL before the current visit must not change the page.
export function sourceHistory(item) {
  if (!Array.isArray(item?.entries)) return null;
  const valid = [];
  let current = -1;
  for (let index = 0; index < item.entries.length; index++) {
    const entry = sourceEntry(item.entries[index]);
    if (!entry) continue;
    if (item.index === index) current = valid.length;
    valid.push(entry);
  }
  if (!valid.length) return null;
  if (current < 0) current = valid.length - 1;
  const offset = Math.min(current, Math.max(0, valid.length - MAX_HISTORY));
  const group = typeof item.group === 'string' && !['__proto__', 'prototype', 'constructor'].includes(item.group)
    ? item.group.slice(0, 90) : '';
  return {
    entries: valid.slice(offset, offset + MAX_HISTORY), index: current - offset,
    spaceId: ['home', 'study', 'workshop', 'research'].includes(item.spaceId) ? item.spaceId : 'home',
    pinned: item.pinned === true,
    ...(group ? { group } : {}),
    ...(item.suspended === true ? { suspended: true } : {}),
    ...(Number.isFinite(item.usedAt) && item.usedAt > 0 ? { usedAt: item.usedAt } : {}),
  };
}

function closedVisit(item) {
  const visit = sourceHistory(item) || sourceHistory({ ...item, entries: [item?.entry] });
  if (!visit) return null;
  return { ...visit, entry: currentSource(visit), closedAt: Number.isFinite(item.closedAt) ? item.closedAt : 0 };
}

export function activateSource(dock, activeId, now = Date.now()) {
  if (!dock.tabs.some(tab => tab.id === activeId)) return dock;
  const tabs = dock.tabs.map(tab => {
    if (tab.id !== activeId) return tab;
    const { suspended, ...active } = tab;
    return { ...active, usedAt: now };
  });
  return { ...dock, tabs, activeId, visible: true };
}

export function restoreDock(saved) {
  // Earlier versions kept a single history directly on the dock.
  const list = Array.isArray(saved?.tabs) ? saved.tabs : [saved];
  const tabs = [];
  for (const item of list) {
    const visit = sourceHistory(item);
    if (!visit) continue;
    const validId = typeof item.id === 'string' && /^[\da-f-]{36}$/i.test(item.id) && !tabs.some(t => t.id === item.id);
    tabs.push({ id: validId ? item.id : id(), ...visit });
    if (tabs.length >= MAX_TABS) break;
  }
  const closed = (Array.isArray(saved?.closed) ? saved.closed : []).slice(-MAX_CLOSED).map(closedVisit).filter(Boolean);
  const active = tabs.find(tab => tab.id === saved?.activeId) ?? tabs[0];
  if (active) delete active.suspended;
  return {
    tabs,
    activeId: active?.id,
    visible: Boolean(tabs.length && saved?.visible === true),
    left: saved?.left === true, expanded: saved?.expanded === true,
    width: Number.isFinite(saved?.width) ? Math.min(66, Math.max(28, saved.width)) : 46,
    closed,
  };
}

function replaceCurrent(tab, entry) {
  const entries = [...tab.entries];
  entries[tab.index] = entry;
  return { ...tab, entries };
}

export function addSourceTabs(dock, sources, spaceId) {
  const tabs = [...dock.tabs];
  let first;
  let skipped = 0;
  for (const source of sources) {
    const entry = sourceEntry(source);
    if (!entry) continue;
    let tab = tabs.find(tab => currentSource(tab).url === entry.url && tab.spaceId === spaceId);
    if (!tab) {
      if (tabs.length >= MAX_TABS) {
        skipped++;
        continue;
      }
      tab = { id: id(), spaceId, entries: [entry], index: 0, pinned: false };
      tabs.push(tab);
    } else if (entry.view || entry.search && (!currentSource(tab).search || (currentSource(tab).deferred && !entry.deferred))) {
      // An offline reading must open in Reader, even when its tab was in Web view.
      const index = tabs.indexOf(tab);
      tab = replaceCurrent(tab, entry);
      tabs[index] = tab;
    }
    first ??= tab;
  }
  const state = first ? activateSource({ ...dock, tabs }, first.id) : dock;
  return { state, skipped };
}

export function navigateSource(dock, value) {
  const entry = sourceEntry(value);
  if (!entry) return dock;
  const tabs = dock.tabs.map(tab => {
    if (tab.id !== dock.activeId) return tab;
    const current = currentSource(tab);
    if (current.url === entry.url && current.search === entry.search) {
      // An explicit retry authorizes this visit without adding another Back step.
      if (current.deferred && !entry.deferred) return replaceCurrent(tab, entry);
      return tab;
    }
    const entries = [...tab.entries.slice(0, tab.index + 1), entry].slice(-MAX_HISTORY);
    return { ...tab, usedAt: Date.now(), entries, index: entries.length - 1 };
  });
  return { ...dock, tabs };
}

export function duplicateSourceTab(dock, tabId) {
  const index = dock.tabs.findIndex(tab => tab.id === tabId);
  if (index < 0 || dock.tabs.length >= MAX_TABS) return dock;
  const original = dock.tabs[index];
  const copy = { id: id(), spaceId: original.spaceId, index: original.index, pinned: false, group: original.group || '',
    entries: original.entries.map(entry => ({ ...entry, ...(entry.view ? { view: { ...entry.view } } : {}) })) };
  const tabs = [...dock.tabs.slice(0, index + 1), copy, ...dock.tabs.slice(index + 1)];
  return activateSource({ ...dock, tabs }, copy.id);
}

export function togglePinSourceTab(dock, tabId) {
  if (!dock.tabs.some(tab => tab.id === tabId)) return dock;
  return { ...dock, tabs: dock.tabs.map(tab => tab.id === tabId ? { ...tab, pinned: !tab.pinned } : tab) };
}

export function closeSourceTab(dock, tabId) {
  const index = dock.tabs.findIndex(tab => tab.id === tabId);
  if (index < 0) return dock;
  const tab = dock.tabs[index];
  const visit = closedVisit({ ...tab, closedAt: Date.now() });
  const tabs = dock.tabs.filter(tab => tab.id !== tabId);
  const activeId = dock.activeId === tabId ? (tabs[index] ?? tabs.at(-1))?.id : dock.activeId;
  const closed = visit ? [...(dock.closed || []), visit].slice(-MAX_CLOSED) : (dock.closed || []);
  const next = { ...dock, tabs, activeId, visible: dock.visible && Boolean(tabs.length), closed };
  if (activeId && activeId !== dock.activeId) return { ...activateSource(next, activeId), visible: next.visible };
  return next;
}

// "at" counts from the end of the closed list, so 0 reopens the most recent.
export function reopenClosedSourceTab(dock, at = 0) {
  const closed = Array.isArray(dock.closed) ? dock.closed : [];
  if (!Number.isInteger(at) || at < 0 || at >= closed.length || dock.tabs.length >= MAX_TABS) return dock;
  const index = closed.length - 1 - at;
  const visit = closedVisit(closed[index]);
  const remaining = closed.filter((_, i) => i !== index);
  if (!visit) return { ...dock, closed: remaining };
  const { entry, closedAt, ...history } = visit;
  const tab = { id: id(), ...history };
  return activateSource({ ...dock, tabs: [...dock.tabs, tab], closed: remaining }, tab.id);
}
