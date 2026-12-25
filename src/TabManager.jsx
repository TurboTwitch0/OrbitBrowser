import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_TABS, currentSource } from './browser-tabs.js';
import {
  cleanupPlan, findDuplicates, formatBytes, groupTabs, memoryEstimate, memorySummary,
  parseTabCommand, previewTabCommand, tabTitle, tabUrlOf,
} from './tab-manager.js';
import './tab-manager.css';

const SECTIONS = [['tabs', 'Tabs'], ['cleanup', 'Cleanup'], ['sessions', 'Sessions'], ['closed', 'Recently closed']];

function hostOf(tab) {
  try { return new URL(tabUrlOf(tab)).hostname.replace(/^www\./, ''); } catch { return 'No address'; }
}

function when(value) {
  if (!Number.isFinite(value) || !value) return 'Unknown time';
  const date = new Date(value);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return (sameDay ? 'Today' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) + ' · ' +
    date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

const spaceName = id => id ? id[0].toUpperCase() + id.slice(1) : 'Home';

function GroupCard({ group, tabs, pageBytes, activeId, groupDefs, actions, ask }) {
  const [name, setName] = useState(group.name);
  const [open, setOpen] = useState(group.tabs.length <= 6);
  useEffect(() => { setName(group.name); }, [group.name]);
  const savedColor = groupDefs?.[group.id]?.color || group.color;
  function commitName() {
    const next = name.trim().slice(0, 60);
    if (next && next !== group.name) actions.renameGroup(group.id, next);
    else setName(group.name);
  }
  return <section className="orbit-tabs-group" data-group={group.id} aria-label={'Group ' + group.name}
    onDragOver={event => { if (event.dataTransfer.types.includes('text/orbit-tab')) event.preventDefault(); }}
    onDrop={event => {
      const tabId = event.dataTransfer.getData('text/orbit-tab');
      if (tabId) { event.preventDefault(); actions.assignGroup(tabId, group.id); }
    }}>
    <header className="orbit-tabs-group-head">
      <input type="color" value={savedColor} aria-label={'Color for ' + group.name}
        onChange={event => actions.colorGroup(group.id, event.target.value)} />
      <input className="orbit-tabs-group-name" value={name} maxLength={60} aria-label={'Group name: ' + group.name}
        onChange={event => setName(event.target.value)} onBlur={commitName}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commitName(); event.currentTarget.blur(); } }} />
      <span className="orbit-tabs-count">{group.tabs.length}</span>
      <button type="button" className="orbit-tabs-link" onClick={() => setOpen(value => !value)} aria-expanded={open}>
        {open ? 'Hide' : 'Show'}
      </button>
      <button type="button" className="orbit-tabs-link orbit-tabs-danger" onClick={() => ask({
        title: 'Close ' + group.tabs.length + ' tabs in “' + group.name + '”?',
        lines: group.tabs.map(tab => tabTitle(tab)),
        note: 'The tabs move to Recently closed. A restore point is saved first.',
        confirmLabel: 'Close ' + group.tabs.length + ' tabs',
        run: () => actions.closeTabs(group.tabs.map(tab => tab.id), 'Close group ' + group.name),
      })}>Close group</button>
    </header>
    {open && <ul className="orbit-tabs-list">
      {group.tabs.map(tab => <TabRow key={tab.id} tab={tab} pageBytes={pageBytes[tab.id]} activeId={activeId}
        groupDefs={groupDefs} actions={actions} ask={ask} />)}
    </ul>}
  </section>;
}

function TabRow({ tab, pageBytes, activeId, groupDefs, actions, ask }) {
  const [preview, setPreview] = useState(false);
  const entry = currentSource(tab);
  const memory = memoryEstimate(tab, pageBytes);
  const title = tabTitle(tab);
  const active = tab.id === activeId;
  const groupOptions = Object.entries(groupDefs || {}).map(([id, value]) => [id, value.name]);
  return <li className="orbit-tabs-row" data-active={active} data-suspended={tab.suspended === true}
    draggable onDragStart={event => { event.dataTransfer.setData('text/orbit-tab', tab.id); event.dataTransfer.effectAllowed = 'move'; }}
    onDragOver={event => { if (event.dataTransfer.types.includes('text/orbit-tab')) event.preventDefault(); }}
    onDrop={event => {
      const moved = event.dataTransfer.getData('text/orbit-tab');
      if (!moved || moved === tab.id) return;
      event.preventDefault();
      event.stopPropagation();
      actions.reorder(moved, tab.id);
    }}>
    <div className="orbit-tabs-row-main">
      <span className="orbit-tabs-drag" aria-hidden="true">⠿</span>
      <button type="button" className="orbit-tabs-open" onClick={() => actions.select(tab.id)} title={tabUrlOf(tab)}>
        <strong>{title}</strong><small>{hostOf(tab)} · {spaceName(tab.spaceId)}{tab.pinned ? ' · Pinned' : ''}{tab.suspended ? ' · Suspended' : ''}</small>
      </button>
      <button type="button" className="orbit-tabs-link" aria-expanded={preview} onClick={() => setPreview(value => !value)}>
        {preview ? 'Close preview' : 'Preview'}
      </button>
      <button type="button" className="orbit-tabs-link" onClick={() => actions.suspend([tab.id])} disabled={tab.suspended || active || tab.pinned}
        title={active ? 'The active tab stays loaded' : tab.pinned ? 'Pinned tabs stay loaded' : ''}>{tab.suspended ? 'Suspended' : 'Suspend'}</button>
      <button type="button" className="orbit-tabs-link orbit-tabs-danger" aria-label={'Close ' + title} onClick={() => actions.closeTabs([tab.id], 'Close tab')}>×</button>
    </div>
    {preview && <div className="orbit-tabs-preview">
      <p className="orbit-tabs-preview-url">{tabUrlOf(tab)}</p>
      <dl>
        <div><dt>Space</dt><dd>{spaceName(tab.spaceId)}</dd></div>
        <div><dt>Group</dt><dd>{groupDefs?.[tab.group]?.name || 'Automatic by topic'}</dd></div>
        <div><dt>History</dt><dd>{tab.entries.length} {tab.entries.length === 1 ? 'page' : 'pages'} in this tab</dd></div>
        <div><dt>Memory</dt><dd>{memory.measured ? formatBytes(memory.bytes) : memory.state === 'suspended' ? 'Suspended' : 'Not measured'}</dd></div>
      </dl>
      <p className="orbit-tabs-preview-note">{memory.note}</p>
      {entry?.excerpt && <p className="orbit-tabs-preview-excerpt">{entry.excerpt.slice(0, 220)}{entry.excerpt.length > 220 ? '…' : ''}</p>}
      <div className="orbit-tabs-preview-actions">
        <label>Group
          <select value={tab.group || ''} onChange={event => actions.assignGroup(tab.id, event.target.value || null)}>
            <option value="">Automatic by topic</option>
            {groupOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>Space
          <select value={tab.spaceId} onChange={event => actions.moveSpace([tab.id], event.target.value)}>
            {['home', 'study', 'workshop', 'research'].map(id => <option key={id} value={id}>{spaceName(id)}</option>)}
          </select>
        </label>
        {tab.suspended
          ? <button type="button" onClick={() => actions.resume(tab.id)}>Resume tab</button>
          : <button type="button" onClick={() => actions.suspend([tab.id])} disabled={active || tab.pinned}>Suspend tab</button>}
        <button type="button" className="orbit-tabs-danger" onClick={() => ask({
          title: 'Close this tab?', lines: [title, tabUrlOf(tab)],
          note: 'It moves to Recently closed. A restore point is saved first.',
          confirmLabel: 'Close tab', run: () => actions.closeTabs([tab.id], 'Close tab'),
        })}>Close tab</button>
      </div>
    </div>}
  </li>;
}

export function TabManager({ open, dock, manager, pageBytes = {}, actions, undoLabel = '' }) {
  const [section, setSection] = useState('tabs');
  const [question, setQuestion] = useState('');
  const [preview, setPreview] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [sessionName, setSessionName] = useState('');
  const [closedQuery, setClosedQuery] = useState('');
  const [newGroup, setNewGroup] = useState('');
  const dialog = useRef(null);
  const tabs = dock.tabs;
  const groups = useMemo(() => groupTabs(tabs, manager.groups), [tabs, manager.groups]);
  const memory = useMemo(() => memorySummary(tabs, pageBytes), [tabs, pageBytes]);
  const cleanup = useMemo(() => cleanupPlan(tabs, { pageBytesById: pageBytes, activeId: dock.activeId }), [tabs, pageBytes, dock.activeId]);

  useEffect(() => {
    if (!open) return;
    const node = dialog.current;
    node?.querySelector('.orbit-tabs-close')?.focus({ preventScroll: true });
    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (confirm) setConfirm(null);
      else if (preview) setPreview(null);
      else actions.closeManager();
    };
    node?.addEventListener('keydown', onKey);
    return () => node?.removeEventListener('keydown', onKey);
  }, [open, confirm, preview, actions]);

  if (!open) return null;
  const ask = request => setConfirm(request);
  const closed = [...(dock.closed || [])].map((item, index) => ({ ...item, index })).reverse();
  const closedWords = closedQuery.trim().toLowerCase();
  const closedMatches = closedWords ? closed.filter(item =>
    (item.entry?.title || '').toLowerCase().includes(closedWords) || (item.entry?.url || '').toLowerCase().includes(closedWords)
    || (item.spaceId || '').includes(closedWords)) : closed;

  function runCommand() {
    const parsed = parseTabCommand(question);
    if (!parsed) { setPreview({ ok: false, text: 'That is not a tab command. Try “Organize my tabs”, “Show duplicate tabs”, “Find websites related to biology” or “Restore yesterday’s study session”.' }); return; }
    const result = previewTabCommand(parsed, { tabs, groups: manager.groups, sessions: manager.sessions, activeId: dock.activeId });
    setPreview({ ...result, command: parsed });
    if (result.ok && parsed.action === 'duplicates') setSection('cleanup');
    if (result.ok && parsed.action === 'find') setSection('tabs');
  }

  function applyPreview() {
    if (!preview?.ok) return;
    const command = preview.command;
    switch (command.action) {
      case 'organize':
        actions.organize(preview.assignments, preview.groups);
        break;
      case 'session':
        actions.saveSession(preview.name);
        break;
      case 'restore-session':
        actions.restoreSession(preview.sessionId, { replace: false });
        break;
      case 'move-space':
        actions.moveSpace(preview.tabIds, command.spaceId);
        break;
      case 'snapshot':
        actions.snapshot('From a command');
        break;
      case 'close-duplicates':
      case 'close-all':
        setConfirm({ title: preview.summary, lines: preview.titles || preview.tabIds.map(id => tabTitle(tabs.find(tab => tab.id === id) || {})),
          note: 'The tabs move to Recently closed. A restore point is saved first.',
          confirmLabel: 'Confirm and close', run: () => actions.closeTabs(preview.tabIds, 'From a command') });
        break;
      case 'suspend':
        actions.suspend(preview.tabIds, command.topic);
        break;
      case 'cleanup':
        setSection('cleanup');
        break;
      case 'closed':
        setSection('closed');
        break;
      default:
        break;
    }
    if (!['close-duplicates', 'close-all'].includes(command.action)) setPreview(null);
  }

  return <div className="orbit-tabs-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) actions.closeManager(); }}>
    <section ref={dialog} className="orbit-tabs-dialog" role="dialog" aria-modal="true" aria-labelledby="orbit-tabs-title">
      <header className="orbit-tabs-head">
        <div>
          <h2 id="orbit-tabs-title">Tab manager</h2>
          <p>{tabs.length} open {tabs.length === 1 ? 'tab' : 'tabs'} · {groups.length} {groups.length === 1 ? 'group' : 'groups'} · page text in memory {formatBytes(memory.bytes)} in {memory.measured} {memory.measured === 1 ? 'tab' : 'tabs'}
            {memory.unmeasured ? ' · ' + memory.unmeasured + ' not measured' : ''}{memory.suspended ? ' · ' + memory.suspended + ' suspended' : ''}</p>
        </div>
        <div className="orbit-tabs-head-actions">
          {undoLabel && <button type="button" className="orbit-tabs-undo" onClick={() => actions.undo()}>Undo: {undoLabel}</button>}
          <button type="button" className="orbit-tabs-snapshot" onClick={() => actions.snapshot('Manual snapshot')}>Save snapshot</button>
          <button type="button" className="orbit-tabs-close" aria-label="Close tab manager" onClick={() => actions.closeManager()}>×</button>
        </div>
      </header>

      <div className="orbit-tabs-command">
        <label htmlFor="orbit-tabs-question">Ask the tab manager</label>
        <div>
          <input id="orbit-tabs-question" value={question} maxLength={200} placeholder="Organize my research tabs"
            onChange={event => setQuestion(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); runCommand(); } }} />
          <button type="button" onClick={runCommand}>Preview</button>
        </div>
        <p>Try “Show duplicate tabs”, “Find websites related to biology”, “Create a workspace from these tabs” or “Restore yesterday’s study session”.</p>
        {preview && <div className="orbit-tabs-preview-result" role="status" data-ok={preview.ok}>
          <p>{preview.summary || preview.text}</p>
          {preview.ok && preview.action === 'duplicates' && preview.pairs?.length > 0 && <ul>
            {preview.pairs.map(pair => <li key={pair.key}>{pair.keepTitle} — {pair.kind === 'exact' ? pair.duplicateTitles.length + ' more ' + (pair.duplicateTitles.length === 1 ? 'copy' : 'copies') : 'same title on the same site'}</li>)}
          </ul>}
          {preview.ok && preview.action === 'find' && preview.items?.length > 0 && <ul>
            {preview.items.slice(0, 8).map(item => <li key={item.tabId}>
              <button type="button" className="orbit-tabs-link" onClick={() => { actions.select(item.tabId); actions.closeManager(); }}>{item.title}</button> · {item.topic}
            </li>)}
          </ul>}
          {preview.ok && preview.action === 'cleanup' && <ul>{preview.recommendations.map(item => <li key={item.id}>{item.title}</li>)}</ul>}
          {preview.ok && preview.action === 'restore-session' && <p>Saved session: {preview.sessionName} · {preview.tabCount} tabs.</p>}
          {preview.ok && !preview.readOnly && <div className="orbit-tabs-preview-confirm">
            <button type="button" onClick={() => { applyPreview(); setQuestion(''); }}>{preview.destructive ? 'Preview and confirm' : 'Apply'}</button>
            <button type="button" onClick={() => setPreview(null)}>Cancel</button>
          </div>}
        </div>}
      </div>

      <nav className="orbit-tabs-sections" aria-label="Tab manager sections">
        {SECTIONS.map(([id, label]) => <button type="button" key={id} aria-pressed={section === id} onClick={() => setSection(id)}>
          {label}{id === 'cleanup' ? ' · ' + cleanup.length : id === 'closed' ? ' · ' + closed.length : id === 'sessions' ? ' · ' + manager.sessions.length : ''}
        </button>)}
      </nav>

      <div className="orbit-tabs-body">
        {section === 'tabs' && <>
          <div className="orbit-tabs-toolbar">
            <button type="button" className="orbit-tabs-primary" onClick={() => actions.organizeFromTabs()}>Group tabs by topic</button>
            <form onSubmit={event => { event.preventDefault(); const name = newGroup.trim(); if (!name) return; actions.createGroup(name); setNewGroup(''); }}>
              <input value={newGroup} maxLength={60} placeholder="New empty group" aria-label="New group name" onChange={event => setNewGroup(event.target.value)} />
              <button type="submit">Add group</button>
            </form>
            <button type="button" onClick={() => actions.reopenLast()}>Reopen last closed</button>
          </div>
          {Object.entries(manager.groups).filter(([id]) => !groups.some(group => group.id === id)).length > 0 && <div className="orbit-tabs-empty-groups">
            <span>Empty groups</span>
            {Object.entries(manager.groups).filter(([id]) => !groups.some(group => group.id === id)).map(([id, value]) =>
              <span key={id} className="orbit-tabs-empty-group"><i style={{ background: value.color }} />{value.name}
                <button type="button" onClick={() => actions.deleteGroup(id)} aria-label={'Delete group ' + value.name}>×</button></span>)}
          </div>}
          {groups.length ? <div className="orbit-tabs-groups">{groups.map(group => <GroupCard key={group.id} group={group} pageBytes={pageBytes}
            activeId={dock.activeId} groupDefs={manager.groups} actions={actions} ask={ask} />)}</div>
            : <p className="orbit-tabs-empty">No open tabs. Open a source from a search or an answer to start a session.</p>}
        </>}

        {section === 'cleanup' && <>
          <h3>Cleanup recommendations</h3>
          <p className="orbit-tabs-muted">Each suggestion lists the tabs it changes. Nothing closes until you confirm.</p>
          {cleanup.length ? <ul className="orbit-tabs-cleanup">{cleanup.map(item => <li key={item.id}>
            <div><strong>{item.title}</strong><p>{item.detail}</p><small>{item.tabIds.length} {item.tabIds.length === 1 ? 'tab' : 'tabs'}{item.destructive ? ' · closes tabs' : ' · does not close tabs'}</small></div>
            <button type="button" className={item.destructive ? 'orbit-tabs-danger' : ''} onClick={() => {
              if (item.kind === 'organize') { actions.organizeFromTabs(); return; }
              if (item.kind === 'review') { setSection('tabs'); return; }
              if (item.destructive) ask({ title: item.title + '?', lines: item.tabIds.map(id => tabTitle(tabs.find(tab => tab.id === id) || {})),
                note: 'The tabs move to Recently closed. A restore point is saved first.', confirmLabel: 'Close ' + item.tabIds.length + ' tabs',
                run: () => actions.closeTabs(item.tabIds, item.title) });
              else actions.suspend(item.tabIds, item.title);
            }}>{item.kind === 'organize' ? 'Group them' : item.kind === 'review' ? 'Review' : item.destructive ? 'Preview close' : 'Suspend'}</button>
          </li>)}</ul> : <p className="orbit-tabs-empty">Nothing to clean up right now.</p>}
          <h3>Duplicates</h3>
          {findDuplicates(tabs).length ? <ul className="orbit-tabs-cleanup">{findDuplicates(tabs).map(item => <li key={item.key}>
            <div><strong>{tabTitle(tabs.find(tab => tab.id === item.keep) || {})}</strong>
              <p>{item.kind === 'exact' ? 'The same address is open ' + (item.tabIds.length) + ' times.' : 'Possible duplicate: same title and site, different address.'}</p>
              <small>Keep the first copy. {item.duplicateIds.length} {item.duplicateIds.length === 1 ? 'tab' : 'tabs'} would close.</small></div>
            {item.kind === 'exact' && <button type="button" onClick={() => ask({
              title: 'Close ' + item.duplicateIds.length + ' duplicate ' + (item.duplicateIds.length === 1 ? 'copy' : 'copies') + '?',
              lines: item.duplicateIds.map(id => tabTitle(tabs.find(tab => tab.id === id) || {})),
              note: 'Keep “' + tabTitle(tabs.find(tab => tab.id === item.keep) || {}) + '”. A restore point is saved first.',
              confirmLabel: 'Close duplicates', run: () => actions.closeTabs(item.duplicateIds, 'Close duplicate tabs'),
            })}>Preview close</button>}
          </li>)}</ul> : <p className="orbit-tabs-empty">No duplicate tabs found.</p>}
        </>}

        {section === 'sessions' && <>
          <h3>Named browsing sessions</h3>
          <form className="orbit-tabs-toolbar" onSubmit={event => { event.preventDefault(); if (!tabs.length) return; actions.saveSession(sessionName); setSessionName(''); }}>
            <input value={sessionName} maxLength={80} placeholder={'Name this workspace, for example “Biology revision”'} aria-label="Session name"
              onChange={event => setSessionName(event.target.value)} />
            <button type="submit" className="orbit-tabs-primary" disabled={!tabs.length}>Save {tabs.length} tabs as a workspace</button>
          </form>
          {manager.sessions.length ? <ul className="orbit-tabs-sessions">{manager.sessions.map(session => <li key={session.id}>
            <div><strong>{session.name}</strong><small>{when(session.createdAt)} · {session.tabs.length} tabs{session.spaceId ? ' · ' + spaceName(session.spaceId) : ''}</small>
              <p>{session.tabs.slice(0, 3).flatMap(tab => tab.entries.slice(0, 1).map(entry => entry.title)).join(' · ')}{session.tabs.length > 3 ? ' …' : ''}</p></div>
            <div className="orbit-tabs-inline-actions">
              <button type="button" onClick={() => {
                const replace = session.tabs.length > MAX_TABS - tabs.length;
                if (!replace) { actions.restoreSession(session.id, { replace: false }); return; }
                ask({ title: 'Open “' + session.name + '” and replace the current tabs?',
                  lines: session.tabs.slice(0, 8).flatMap(tab => tab.entries.slice(0, 1).map(entry => entry.title)),
                  note: 'The session has ' + session.tabs.length + ' tabs and only ' + Math.max(0, MAX_TABS - tabs.length) + ' places are free. Current tabs close first and a restore point keeps them.',
                  confirmLabel: 'Replace and restore', run: () => actions.restoreSession(session.id, { replace: true }) });
              }}>Restore</button>
              <button type="button" className="orbit-tabs-danger" onClick={() => actions.deleteSession(session.id)}>Delete</button>
            </div>
          </li>)}</ul> : <p className="orbit-tabs-empty">No saved sessions yet.</p>}

          <h3>Snapshots</h3>
          <p className="orbit-tabs-muted">A snapshot keeps every tab as it was. Orbit also saves one before a bulk close or a restore.</p>
          {manager.snapshots.length ? <ul className="orbit-tabs-sessions">{manager.snapshots.map(snapshot => <li key={snapshot.id}>
            <div><strong>{snapshot.reason || 'Snapshot'}</strong><small>{when(snapshot.at)} · {snapshot.tabs.length} tabs</small></div>
            <div className="orbit-tabs-inline-actions">
              <button type="button" onClick={() => ask({ title: 'Replace the open tabs with this snapshot?',
                lines: snapshot.tabs.slice(0, 8).flatMap(tab => tab.entries.slice(0, 1).map(entry => entry.title)),
                note: snapshot.tabs.length + ' tabs will open. Current tabs close first and a restore point keeps them. This discards the current tab list.',
                confirmLabel: 'Restore snapshot', run: () => actions.restoreSnapshot(snapshot.id) })}>Restore</button>
              <button type="button" className="orbit-tabs-danger" onClick={() => actions.deleteSnapshot(snapshot.id)}>Delete</button>
            </div>
          </li>)}</ul> : <p className="orbit-tabs-empty">No snapshots saved yet.</p>}

          <h3>Restore points</h3>
          <p className="orbit-tabs-muted">Saved automatically when tabs close.</p>
          {manager.restorePoints.length ? <ul className="orbit-tabs-sessions">{manager.restorePoints.slice().reverse().map(point => <li key={point.id}>
            <div><strong>{point.label}</strong><small>{when(point.at)} · {point.tabs.length} tabs</small></div>
            <button type="button" onClick={() => actions.restorePoint(point.id)}>Reopen these tabs</button>
          </li>)}</ul> : <p className="orbit-tabs-empty">No restore points yet.</p>}
        </>}

        {section === 'closed' && <>
          <h3>Recently closed</h3>
          <div className="orbit-tabs-toolbar">
            <input type="search" value={closedQuery} placeholder="Search closed tabs by title, address or space" aria-label="Search recently closed tabs"
              onChange={event => setClosedQuery(event.target.value)} />
          </div>
          <p className="orbit-tabs-muted" role="status">{closedMatches.length} {closedMatches.length === 1 ? 'closed tab' : 'closed tabs'} found{closedQuery ? ' for “' + closedQuery + '”' : ''}.</p>
          {closedMatches.length ? <ul className="orbit-tabs-sessions">{closedMatches.map(item => <li key={item.index}>
            <div><strong>{item.entry.title}</strong><small>{when(item.closedAt)} · {spaceName(item.spaceId)}</small>
              <p className="orbit-tabs-preview-url">{item.entry.url}</p></div>
            <button type="button" onClick={() => actions.reopenClosed(item.index)}>Reopen</button>
          </li>)}</ul> : <p className="orbit-tabs-empty">No closed tab matches that search.</p>}
        </>}
      </div>

      {confirm && <div className="orbit-tabs-confirm" role="alertdialog" aria-modal="true" aria-labelledby="orbit-tabs-confirm-title">
        <div>
          <h3 id="orbit-tabs-confirm-title">{confirm.title}</h3>
          {confirm.lines?.length > 0 && <ul>{confirm.lines.slice(0, 12).map((line, index) => <li key={index}>{line}</li>)}
            {confirm.lines.length > 12 && <li>and {confirm.lines.length - 12} more</li>}</ul>}
          <p>{confirm.note}</p>
          <div className="orbit-tabs-inline-actions">
            <button type="button" className="orbit-tabs-danger" onClick={() => { const run = confirm.run; setConfirm(null); run(); }}>{confirm.confirmLabel || 'Confirm'}</button>
            <button type="button" onClick={() => setConfirm(null)}>Cancel</button>
          </div>
        </div>
      </div>}
    </section>
  </div>;
}

export default TabManager;
