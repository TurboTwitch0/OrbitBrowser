import React, { useMemo, useRef, useState } from 'react';
import { TabManager } from './TabManager.jsx';
import {
  DOCK_STORAGE, MAX_TABS, activateSource, closeSourceTab, currentSource, reopenClosedSourceTab,
} from './browser-tabs.js';
import {
  GROUP_COLORS, MANAGER_STORAGE, MAX_SESSIONS, MAX_SNAPSHOTS, createSession, groupTabs, newId,
  normalizeManager, planOrganize, restoreSessionTabs, suspendTabs, takeSnapshot, withRestorePoint, withSnapshot,
} from './tab-manager.js';
import { sourceRecord, sourceWarning } from './source-storage.js';
import { canPersist } from './privacy.js';
import { hasCredentials } from './private-input.js';

function readerBytes(tabs, pages) {
  const sizes = {};
  const encoder = new TextEncoder();
  for (const tab of tabs) {
    const cached = pages.get(tab.id);
    if (!cached || cached.url !== currentSource(tab).url || !Array.isArray(cached.page?.paragraphs)) continue;
    sizes[tab.id] = cached.page.paragraphs.reduce((sum, line) => sum + encoder.encode(line).byteLength, 0);
  }
  return sizes;
}

// A saved session may have diverged from a group that still exists. Preserve
// both names and colors instead of relabelling the user's current tabs.
function mergeGroups(groups, saved, tabs) {
  const next = { ...groups };
  const remap = new Map();
  for (const [id, value] of Object.entries(saved || {})) {
    if (next[id] && (value.name !== next[id].name || value.color !== next[id].color)) {
      remap.set(id, newId('group-'));
    }
    next[remap.get(id) || id] = value;
  }
  return { groups: next, tabs: tabs.map(tab => remap.has(tab.group) ? { ...tab, group: remap.get(tab.group) } : tab) };
}

export default function TabManagerPanel({ dock, currentDock, command, pages, dockState, onCommit, onSelect, onClose }) {
  const [store] = useState(() => sourceRecord(MANAGER_STORAGE, normalizeManager));
  const [manager, setManager] = useState(store.load);
  const [notice, setNotice] = useState(null);
  const [undo, setUndo] = useState(null);
  const model = useRef(manager);
  const sizes = useMemo(() => readerBytes(dock.tabs, pages), [dock.tabs, pages]);

  function fail(text) {
    setNotice({ text, error: true });
    return false;
  }

  function apply(label, next, data = model.current, options = {}) {
    const before = model.current;
    const status = dockState() !== 'current' ? dockState() : store.state();
    if (status !== 'current') return fail(sourceWarning(status));
    if (!canPersist(MANAGER_STORAGE) || !canPersist(DOCK_STORAGE)) return fail(sourceWarning('disabled'));
    const saved = data === before ? { ok: true } : store.save(data);
    if (!saved.ok) return fail(sourceWarning(saved.error));
    const previous = currentDock();
    if (next) {
      const written = onCommit(next);
      if (!written.ok) {
        const rollback = saved.rollback?.();
        if (rollback?.error) return fail('Tabs stayed open. Reopen the manager to check the saved recovery copy.');
        return fail(sourceWarning(written.error));
      }
    }
    setUndo(options.noUndo ? null : { manager: before, dock: next && previous, label });
    model.current = data;
    setManager(data);
    setNotice({ text: options.success || label + ' saved.' });
    return true;
  }

  function changeTabs(label, transform, data, options) {
    const current = currentDock();
    return apply(label, { ...current, tabs: current.tabs.map(transform) }, data, options);
  }

  function updateGroup(id, patch) {
    const before = model.current;
    const group = groupTabs(currentDock().tabs, before.groups).find(item => item.id === id);
    if (!group) return false;
    if (patch.name && hasCredentials(patch.name)) return fail('Remove sensitive information from the group name.');
    const definition = { name: group.name, color: group.color, kind: group.kind, ...patch };
    return changeTabs('Group details', tab => group.tabIds.includes(tab.id) ? { ...tab, group: id } : tab,
      { ...before, groups: { ...before.groups, [id]: definition } });
  }

  function reopenClosed(index) {
    const current = currentDock();
    if (!current.closed.length) return fail('There are no recently closed tabs.');
    const next = reopenClosedSourceTab(current, current.closed.length - 1 - index);
    if (next === current) return fail('Close a source tab to make room before reopening.');
    if (apply('Reopen tab', next)) onClose();
  }

  function restore(field, id, replace) {
    const before = model.current;
    const saved = before[field].find(item => item.id === id);
    if (!saved) return fail('That session is no longer available.');
    const current = currentDock();
    const room = MAX_TABS - (replace ? 0 : current.tabs.length);
    const restored = restoreSessionTabs(saved, { limit: room });
    if (restored.skipped || !restored.tabs.length) return fail('The complete set will not fit. Free space for ' + saved.tabs.length + ' tabs and try again.');
    const merged = mergeGroups(before.groups, saved.groups, restored.tabs);
    const tabs = [...(replace ? [] : current.tabs), ...merged.tabs];
    const next = activateSource({ ...current, tabs }, restored.activeId);
    let data = { ...before, groups: merged.groups };
    if (replace && current.tabs.length) {
      data = withRestorePoint(data, { ...current, groups: before.groups, label: 'Before restoring tabs', reason: 'replace' });
    }
    if (apply('Restore tabs', next, data)) onClose();
  }

  function remove(field, id, label) {
    const before = model.current;
    return apply(label, null, { ...before, [field]: before[field].filter(item => item.id !== id) }, { success: label + '.' });
  }

  const actions = {
    closeManager: onClose,
    select(id) {
      if (onSelect(id)) onClose();
    },
    renameGroup: (id, name) => updateGroup(id, { name }),
    colorGroup: (id, color) => updateGroup(id, { color }),
    createGroup(name) {
      const before = model.current;
      if (!name || hasCredentials(name)) return fail('Use a group name without sensitive information.');
      const color = GROUP_COLORS[Object.keys(before.groups).length % GROUP_COLORS.length];
      const groups = { ...before.groups, [newId('group-')]: { name, color, kind: 'custom' } };
      return apply('New group', null, { ...before, groups });
    },
    deleteGroup(id) {
      const before = model.current;
      const groups = { ...before.groups };
      delete groups[id];
      return changeTabs('Remove group', tab => tab.group === id ? { ...tab, group: '' } : tab,
        { ...before, groups }, { success: 'Group removed. Its tabs remain open.' });
    },
    assignGroup(tabId, group) {
      const before = model.current;
      let data = before;
      if (group && !Object.hasOwn(before.groups, group)) {
        const target = groupTabs(dock.tabs, before.groups).find(item => item.id === group);
        if (!target) return fail('Choose an existing group.');
        data = { ...before, groups: { ...before.groups, [group]: { name: target.name, color: target.color, kind: target.kind } } };
      }
      return changeTabs('Tab group', tab => tab.id === tabId ? { ...tab, group: group || '' } : tab, data);
    },
    organize(assignments, groups) {
      const assigned = new Map(assignments.map(tab => [tab.id, tab.group]));
      return changeTabs('Topic groups', tab => assigned.has(tab.id) ? { ...tab, group: assigned.get(tab.id) } : tab,
        { ...model.current, groups });
    },
    organizeFromTabs() {
      const plan = planOrganize(currentDock().tabs, model.current.groups);
      if (!plan.assigned) return fail('No ungrouped tabs remain.');
      return actions.organize(plan.tabs, plan.groups);
    },
    reorder(id, before) {
      const current = currentDock();
      const item = current.tabs.find(tab => tab.id === id);
      if (!item || id === before) return;
      const tabs = current.tabs.filter(tab => tab.id !== id);
      const index = before ? tabs.findIndex(tab => tab.id === before) : tabs.length;
      if (index < 0) return;
      tabs.splice(index, 0, item);
      return apply('Tab order', { ...current, tabs });
    },
    closeTabs(ids, label) {
      const current = currentDock();
      const tabs = current.tabs.filter(tab => ids.includes(tab.id));
      if (tabs.length !== ids.length || !tabs.length) return fail('The selected tabs changed. Preview the action again.');
      const data = withRestorePoint(model.current, { tabs, activeId: current.activeId, label, reason: 'close' });
      const next = ids.reduce(closeSourceTab, current);
      return apply(label, next, data, { success: 'Closed ' + tabs.length + (tabs.length === 1 ? ' tab.' : ' tabs.') + ' Restore point saved.' });
    },
    suspend(ids) {
      const current = currentDock();
      const eligible = ids.filter(id => sizes[id] > 0);
      if (!eligible.length) return fail('Those tabs do not hold any Reader text.');
      const tabs = suspendTabs(current.tabs, eligible, current.activeId);
      return apply('Release Reader text', { ...current, tabs }, model.current, { noUndo: true, success: 'Reader text released. Select a tab to load the page again.' });
    },
    moveSpace(ids, spaceId) {
      if (!['home', 'study', 'workshop'].includes(spaceId)) return fail('Choose a workspace.');
      return changeTabs('Tab space', tab => ids.includes(tab.id) ? { ...tab, spaceId } : tab);
    },
    resume: id => actions.select(id),
    saveSession(name) {
      const before = model.current;
      if (before.sessions.length >= MAX_SESSIONS) return fail('You have 20 sessions. Delete one before saving another.');
      if (hasCredentials(name)) return fail('Remove sensitive information from the session name.');
      const current = currentDock();
      if (!current.tabs.length) return fail('There are no source tabs to save.');
      const session = createSession({ ...current, groups: before.groups, name });
      return apply('Session', null, { ...before, sessions: [session, ...before.sessions] },
        { success: 'Saved “' + session.name + '” on this device.' });
    },
    restoreSession: (id, { replace }) => restore('sessions', id, replace),
    restorePoint: id => restore('restorePoints', id, false),
    restoreSnapshot: id => restore('snapshots', id, true),
    deleteSession: id => remove('sessions', id, 'Session deleted'),
    deleteSnapshot: id => remove('snapshots', id, 'Snapshot deleted'),
    deletePoint: id => remove('restorePoints', id, 'Restore point deleted'),
    snapshot(reason) {
      const before = model.current;
      if (before.snapshots.length >= MAX_SNAPSHOTS) return fail('You have 12 snapshots. Delete one before saving another.');
      if (!currentDock().tabs.length) return fail('Open a tab before saving a snapshot.');
      return apply('Snapshot', null, withSnapshot(before, takeSnapshot({ ...currentDock(), groups: before.groups, reason })));
    },
    undo() {
      if (undo) return apply('Undo', undo.dock, undo.manager, { noUndo: true, success: 'Last change undone.' });
    },
    reopenLast: () => reopenClosed(currentDock().closed.length - 1),
    reopenClosed,
  };

  return <TabManager dock={dock} manager={manager} initialCommand={command} actions={actions} pageBytes={sizes}
    undoLabel={undo?.label} notice={notice} />;
}
