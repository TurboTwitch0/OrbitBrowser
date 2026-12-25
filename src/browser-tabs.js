import { publicAddress } from './state.js';

export const DOCK_STORAGE = 'orbit.source-browser.v1';
export const RESUME_STORAGE = 'orbit.resume.v1';
const MAX_HISTORY = 24;
export const MAX_TABS = 20;
const id = () => crypto.randomUUID();

export function sourceEntry(value) {
  const data = typeof value === 'string' ? { url: value } : value;
  const url = publicAddress(data?.url);
  if (!url || url.origin === globalThis.location?.origin) return null;
  const mode = data.view?.mode;
  const top = data.view?.scrollTop;
  const view = (mode === 'reader' || mode === 'web' || (mode === 'excerpt' && data.excerpt))
    ? { mode, scrollTop: Number.isFinite(top) ? Math.min(1e7, Math.max(top, 0)) : 0 } : null;
  return {
    url: url.href,
    title: typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 180) : url.hostname,
    excerpt: typeof data.excerpt === 'string' ? data.excerpt.trim().slice(0, 1600) : '',
    ...(view ? { view } : {}),
  };
}

export function currentSource(tab) {
  return tab?.entries[tab.index];
}

export function restoreDock(saved) {
  // Earlier versions kept a single history directly on the dock.
  const list = Array.isArray(saved?.tabs) ? saved.tabs : [saved];
  const tabs = [];
  for (const item of list.slice(0, MAX_TABS)) {
    if (!Array.isArray(item?.entries)) continue;
    const valid = item.entries.map(sourceEntry).map((entry, at) => ({ entry, at })).filter(item => item.entry);
    // A trimmed history must keep pointing at the entry it held before the trim.
    const current = Number.isInteger(item.index) ? valid.findIndex(entry => entry.at === item.index) : -1;
    const offset = Math.max(0, valid.length - MAX_HISTORY);
    const entries = valid.slice(offset).map(item => item.entry);
    if (!entries.length) continue;
    const index = current >= offset ? current - offset : entries.length - 1;
    const validId = typeof item.id === 'string' && /^[\da-f-]{36}$/i.test(item.id) && !tabs.some(t => t.id === item.id);
    const spaceId = ['home', 'study', 'workshop', 'research'].includes(item.spaceId) ? item.spaceId : 'home';
    tabs.push({ id: validId ? item.id : id(), entries, index, spaceId, pinned: item.pinned === true,
      ...(typeof item.group === 'string' && item.group ? { group: item.group.slice(0, 80) } : {}),
      ...(item.suspended === true ? { suspended: true } : {}),
      ...(Number.isFinite(item.usedAt) && item.usedAt > 0 ? { usedAt: item.usedAt } : {}) });
  }
  const closed = [];
  for (const item of (Array.isArray(saved?.closed) ? saved.closed : []).slice(-10)) {
    const entry = sourceEntry(item?.entry);
    if (!entry) continue;
    closed.push({
      entry,
      spaceId: ['home', 'study', 'workshop', 'research'].includes(item?.spaceId) ? item.spaceId : 'home',
      pinned: item?.pinned === true,
      group: typeof item?.group === 'string' ? item.group.slice(0, 80) : '',
      closedAt: Number.isFinite(item?.closedAt) ? item.closedAt : 0,
    });
  }
  return {
    tabs,
    activeId: tabs.find(tab => tab.id === saved?.activeId)?.id ?? tabs[0]?.id,
    visible: Boolean(tabs.length && saved?.visible === true),
    left: saved?.left === true, expanded: saved?.expanded === true,
    width: Number.isFinite(saved?.width) ? Math.min(66, Math.max(28, saved.width)) : 46,
    closed,
  };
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
    } else if (entry.view) {
      // An offline reading must open in Reader, even when its tab was in Web view.
      const index = tabs.indexOf(tab);
      const entries = [...tab.entries];
      entries[tab.index] = entry;
      tab = { ...tab, entries };
      tabs[index] = tab;
    }
    first ??= tab;
  }
  const state = first ? { ...dock, visible: true, activeId: first.id, tabs } : dock;
  return { state, skipped };
}

export function navigateSource(dock, value) {
  const entry = sourceEntry(value);
  if (!entry) return dock;
  const tabs = dock.tabs.map(tab => {
    if (tab.id !== dock.activeId || currentSource(tab).url === entry.url) return tab;
    const entries = [...tab.entries.slice(0, tab.index + 1), entry].slice(-MAX_HISTORY);
    return { ...tab, entries, index: entries.length - 1 };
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
  return { ...dock, tabs, activeId: copy.id, visible: true };
}

export function togglePinSourceTab(dock, tabId) {
  if (!dock.tabs.some(tab => tab.id === tabId)) return dock;
  return { ...dock, tabs: dock.tabs.map(tab => tab.id === tabId ? { ...tab, pinned: !tab.pinned } : tab) };
}

export function closeSourceTab(dock, tabId) {
  const index = dock.tabs.findIndex(tab => tab.id === tabId);
  if (index < 0) return dock;
  const tab = dock.tabs[index];
  const entry = sourceEntry(currentSource(tab));
  const tabs = dock.tabs.filter(tab => tab.id !== tabId);
  const activeId = dock.activeId === tabId ? (tabs[index] ?? tabs.at(-1))?.id : dock.activeId;
  const closed = entry
    ? [...(dock.closed || []), { entry, spaceId: tab.spaceId, pinned: tab.pinned === true, group: tab.group || '', closedAt: Date.now() }].slice(-60)
    : (dock.closed || []);
  return { ...dock, tabs, activeId, visible: dock.visible && Boolean(tabs.length), closed };
}

// `at` counts from the end of the closed list, so 0 reopens the most recent.
export function reopenClosedSourceTab(dock, at = 0) {
  const closed = Array.isArray(dock.closed) ? dock.closed : [];
  if (!closed.length || dock.tabs.length >= MAX_TABS) return dock;
  const index = closed.length - 1 - Math.max(0, Math.min(at, closed.length - 1));
  const item = closed[index];
  const entry = sourceEntry(item?.entry);
  if (!entry) return { ...dock, closed: closed.filter((_, i) => i !== index) };
  const spaceId = ['home', 'study', 'workshop', 'research'].includes(item?.spaceId) ? item.spaceId : 'home';
  const tab = { id: id(), spaceId, entries: [entry], index: 0, pinned: item?.pinned === true, group: item?.group || '' };
  const tabs = [...dock.tabs, tab];
  return { ...dock, tabs, activeId: tab.id, visible: true, closed: closed.filter((_, i) => i !== index) };
}
