import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  const [open, setOpen] = useState(group.tabs.length <= 6 || group.tabIds.includes(activeId));
  const [color, setColor] = useState(group.color);
  useEffect(() => { setColor(group.color); }, [group.color]);
  useEffect(() => { setName(group.name); }, [group.name]);
  function commitName() {
    const next = name.trim().slice(0, 60);
    if (next && next !== group.name) { if (!actions.renameGroup(group.id, next)) setName(group.name); }
    else setName(group.name);
  }
  return <section className="orbit-tabs-group" data-group={group.id} aria-label={'Group ' + group.name}
    onDragOver={event => { if (event.dataTransfer.types.includes('text/orbit-tab')) event.preventDefault(); }}
    onDrop={event => {
      const tabId = event.dataTransfer.getData('text/orbit-tab');
      if (tabId) { event.preventDefault(); actions.assignGroup(tabId, group.id); }
    }}>
    <header className="orbit-tabs-group-head">
      <input type="color" value={color} aria-label={'Color for ' + group.name}
        onChange={event => setColor(event.target.value)}
        onBlur={() => { if (color !== group.color && !actions.colorGroup(group.id, color)) setColor(group.color); }} />
      <input className="orbit-tabs-group-name" value={name} maxLength={60} aria-label={'Group name: ' + group.name}
        onChange={event => setName(event.target.value)} onBlur={commitName}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
      <span className="orbit-tabs-count">{group.tabs.length}</span>
      <button type="button" className="orbit-tabs-link" onClick={() => setOpen(value => !value)} aria-expanded={open}>
        {open ? 'Hide' : 'Show'}
      </button>
      <button type="button" className="orbit-tabs-link orbit-tabs-danger" onClick={() => ask({
        title: 'Close ' + group.tabs.length + (group.tabs.length === 1 ? ' tab in “' : ' tabs in “') + group.name + '”?',
        lines: group.tabs.map(tab => tabTitle(tab)),
        note: 'A restore point keeps the full group. Recently closed keeps the last ten tabs.',
        confirmLabel: 'Close group',
        run: () => actions.closeTabs(group.tabs.map(tab => tab.id), 'Close group ' + group.name),
      })}>Close group</button>
    </header>
    {open && <ul className="orbit-tabs-list">
      {group.tabs.map(tab => <TabRow key={tab.id} tab={tab} tabs={tabs} pageBytes={pageBytes[tab.id]} activeId={activeId}
        groupDefs={groupDefs} actions={actions} ask={ask} />)}
    </ul>}
  </section>;
}

function TabRow({ tab, tabs, pageBytes, activeId, groupDefs, actions, ask }) {
  const [preview, setPreview] = useState(false);
  const entry = currentSource(tab);
  const memory = memoryEstimate(tab, pageBytes);
  const title = tabTitle(tab);
  const position = tabs.findIndex(item => item.id === tab.id);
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
      <button type="button" className="orbit-tabs-link" aria-label={(preview ? 'Hide details for ' : 'Details for ') + title} aria-expanded={preview} onClick={() => setPreview(value => !value)}>
        {preview ? 'Hide' : 'Details'}
      </button>
      <button type="button" className="orbit-tabs-link orbit-tabs-danger" aria-label={'Close ' + title} onClick={() => ask({
        title: 'Close this tab?', lines: [title, tabUrlOf(tab)],
        note: 'A restore point keeps this tab and its history.', confirmLabel: 'Close tab', run: () => actions.closeTabs([tab.id], 'Close tab'),
      })}>×</button>
    </div>
    {preview && <div className="orbit-tabs-preview">
      <p className="orbit-tabs-preview-url">{tabUrlOf(tab)}</p>
      <dl>
        <div><dt>Space</dt><dd>{spaceName(tab.spaceId)}</dd></div>
        <div><dt>Group</dt><dd>{groupDefs?.[tab.group]?.name || 'Automatic by topic'}</dd></div>
        <div><dt>History</dt><dd>{tab.entries.length} {tab.entries.length === 1 ? 'page' : 'pages'} in this tab</dd></div>
        <div><dt>Reader text</dt><dd>{memory.measured ? formatBytes(memory.bytes) : memory.state === 'suspended' ? 'Suspended' : 'Not measured'}</dd></div>
      </dl>
      <p className="orbit-tabs-preview-note">{memory.note}</p>
      {entry?.excerpt && <p className="orbit-tabs-preview-excerpt">{entry.excerpt.slice(0, 220)}{entry.excerpt.length > 220 ? '…' : ''}</p>}
      <div className="orbit-tabs-preview-actions">
        <label>Group
          <select aria-label="Group" value={tab.group || ''} onChange={event => actions.assignGroup(tab.id, event.target.value || null)}>
            <option value="">Automatic by topic</option>
            {groupOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>Space
          <select aria-label="Space" value={tab.spaceId} onChange={event => actions.moveSpace([tab.id], event.target.value)}>
            {['home', 'study', 'workshop'].map(id => <option key={id} value={id}>{spaceName(id)}</option>)}
          </select>
        </label>
        <button type="button" disabled={position === 0} aria-label={'Move ' + title + ' earlier in tab strip'}
          onClick={() => actions.reorder(tab.id, tabs[position - 1].id)}>Move earlier</button>
        <button type="button" disabled={position === tabs.length - 1} aria-label={'Move ' + title + ' later in tab strip'}
          onClick={() => actions.reorder(tab.id, tabs[position + 2]?.id)}>Move later</button>
        {tab.suspended
          ? <button type="button" onClick={() => actions.resume(tab.id)}>Reload tab</button>
          : memory.measured && <button type="button" onClick={() => actions.suspend([tab.id])} disabled={active || tab.pinned}>Release Reader text</button>}
      </div>
    </div>}
  </li>;
}

const countTabs = size => size + (size === 1 ? ' tab' : ' tabs');
const tabLabel = tab => tabTitle(tab) + ' · ' + spaceName(tab.spaceId);
const sectionFor = command => ({
  manager: 'tabs', sessions: 'sessions', session: 'sessions', closed: 'closed',
  'restore-session': 'sessions', snapshot: 'sessions', cleanup: 'cleanup', duplicates: 'cleanup',
}[command?.action] || 'tabs');

function Confirmation({ request, dismiss }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={ref} className="orbit-tabs-confirm" role="alertdialog" aria-labelledby="orbit-tabs-confirm-title"
    aria-describedby="orbit-tabs-confirm-note" onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}>
    <div>
      <h3 id="orbit-tabs-confirm-title">{request.title}</h3>
      {request.lines?.length > 0 && <ul>{request.lines.map((line, index) => <li key={index}>{line}</li>)}</ul>}
      <p id="orbit-tabs-confirm-note">{request.note}</p>
      <div className="orbit-tabs-inline-actions">
        <button type="button" onClick={dismiss}>Cancel</button>
        <button type="button" className="orbit-tabs-danger" onClick={() => { dismiss(); request.run(); }}>{request.confirmLabel || 'Confirm'}</button>
      </div>
    </div>
  </dialog>;
}

function Cleanup({ tabs, activeId, actions, cleanup, ask }) {
  const duplicates = findDuplicates(tabs, activeId);
  const rows = cleanup.filter(item => item.kind !== 'review');
  const names = ids => tabs.filter(tab => ids.includes(tab.id)).map(tabLabel);
  return <>
    <h3>Cleanup</h3>
    {rows.length ? <ul className="orbit-tabs-cleanup">{rows.map(item => <li key={item.id}>
      <div><strong>{item.title}</strong><p>{item.detail}</p></div>
      <button type="button" className={item.destructive ? 'orbit-tabs-danger' : ''} onClick={() => {
        if (item.kind === 'organize') { actions.organizeFromTabs(); return; }
        if (item.destructive) ask({ title: item.title + '?', lines: names(item.tabIds),
          note: 'A recovery copy keeps the selected tabs and their history.', confirmLabel: 'Close ' + countTabs(item.tabIds.length),
          run: () => actions.closeTabs(item.tabIds, item.title) });
        else actions.suspend(item.tabIds);
      }}>{item.kind === 'organize' ? 'Group by topic' : item.destructive ? 'Preview close' : 'Release text'}</button>
    </li>)}</ul> : <p className="orbit-tabs-muted">No automatic cleanup suggestions.</p>}
    <h3>Duplicates</h3>
    {duplicates.length ? <ul className="orbit-tabs-cleanup">{duplicates.map(item => <li key={item.key}>
      <div><strong>{item.kind === 'exact' ? 'Same address' : 'Similar pages · review individually'}</strong>
        {tabs.filter(tab => item.tabIds.includes(tab.id)).map(tab => <div key={tab.id} className="orbit-tabs-match">
          <button type="button" className="orbit-tabs-link" onClick={() => actions.select(tab.id)}>{tabLabel(tab)}</button>
          <small>{tab.id === activeId ? 'Active' : tab.pinned ? 'Pinned' : tab.id === item.keep && item.kind === 'exact' ? 'Keep' : ''}</small>
          <p className="orbit-tabs-preview-url">{tabUrlOf(tab)}</p>
        </div>)}
      </div>
      {item.kind === 'exact' && item.duplicateIds.length > 0 && <button type="button" onClick={() => ask({
        title: 'Close ' + countTabs(item.duplicateIds.length) + ' with the same address?',
        lines: names(item.duplicateIds), note: 'Active and pinned copies stay open. A restore point is saved first.',
        confirmLabel: 'Close duplicates', run: () => actions.closeTabs(item.duplicateIds, 'Close duplicates'),
      })}>Review copies</button>}
    </li>)}</ul> : <p className="orbit-tabs-empty">No duplicate tabs found.</p>}
  </>;
}

function Sessions({ tabs, manager, actions, ask }) {
  const [name, setName] = useState('');
  function remove(title, data, action) {
    ask({ title: 'Delete ' + title + '?', lines: data.tabs.map(tabLabel),
      note: 'This removes the saved copy from this device. Open tabs stay unchanged.',
      confirmLabel: 'Delete saved copy', run: () => action(data.id) });
  }
  function replace(item) {
    const session = Boolean(item.name);
    ask({ title: session ? 'Replace the open tabs with “' + item.name + '”?' : 'Replace the open tabs with this snapshot?',
      lines: item.tabs.map(tabLabel),
      note: 'A restore point keeps the current tabs and their history. Unsaved website forms will be lost.',
      confirmLabel: 'Replace and restore', run: () => session ? actions.restoreSession(item.id, { replace: true }) : actions.restoreSnapshot(item.id) });
  }
  return <>
    <h3>Named sessions</h3>
    <form className="orbit-tabs-toolbar" onSubmit={event => {
      event.preventDefault();
      if (tabs.length && actions.saveSession(name)) setName('');
    }}>
      <input value={name} maxLength={80} placeholder="Session name" aria-label="Session name"
        onChange={event => setName(event.target.value)} />
      <button type="submit" className="orbit-tabs-primary" disabled={!tabs.length}>Save {countTabs(tabs.length)}</button>
    </form>
    <p className="orbit-tabs-muted">Sessions keep the address, history, reading position and group of each tab. Save pages in Reader to keep article text offline.</p>
    {manager.sessions.length ? <ul className="orbit-tabs-sessions">{manager.sessions.map(session => <li key={session.id}>
      <div><strong>{session.name}</strong><small>{when(session.createdAt)} · {countTabs(session.tabs.length)}</small>
        <p>{session.tabs.slice(0, 3).map(tabTitle).join(' · ')}{session.tabs.length > 3 ? ' …' : ''}</p></div>
      <div className="orbit-tabs-inline-actions">
        {session.tabs.length <= MAX_TABS - tabs.length && <button type="button" onClick={() => actions.restoreSession(session.id, { replace: false })}>Open</button>}
        {!!tabs.length && <button type="button" onClick={() => replace(session)}>Replace tabs</button>}
        <button type="button" className="orbit-tabs-danger" onClick={() => remove('“' + session.name + '”', session, actions.deleteSession)}>Delete</button>
      </div>
    </li>)}</ul> : <p className="orbit-tabs-empty">No saved sessions yet.</p>}

    <h3>Snapshots</h3>
    <p className="orbit-tabs-muted">Keep up to 12 copies of all open tabs. Restoring a snapshot replaces the current set.</p>
    <div className="orbit-tabs-toolbar"><button type="button" disabled={!tabs.length} onClick={() => actions.snapshot('Manual snapshot')}>Save snapshot</button></div>
    {manager.snapshots.length ? <ul className="orbit-tabs-sessions">{manager.snapshots.map(snapshot => <li key={snapshot.id}>
      <div><strong>{snapshot.reason || 'Snapshot'}</strong><small>{when(snapshot.at)} · {countTabs(snapshot.tabs.length)}</small>
        <p>{snapshot.tabs.slice(0, 3).map(tabTitle).join(' · ')}</p></div>
      <div className="orbit-tabs-inline-actions">
        <button type="button" onClick={() => replace(snapshot)}>Restore</button>
        <button type="button" className="orbit-tabs-danger" onClick={() => remove('this snapshot', snapshot, actions.deleteSnapshot)}>Delete</button>
      </div>
    </li>)}</ul> : <p className="orbit-tabs-empty">No snapshots saved yet.</p>}

    <h3>Restore points</h3>
    <p className="orbit-tabs-muted">The manager keeps the last 40 sets of tabs closed or replaced here.</p>
    {manager.restorePoints.length ? <ul className="orbit-tabs-sessions">{manager.restorePoints.slice().reverse().map(point => <li key={point.id}>
      <div><strong>{point.label}</strong><small>{when(point.at)} · {countTabs(point.tabs.length)}</small>
        <p>{point.tabs.slice(0, 3).map(tabTitle).join(' · ')}</p></div>
      <div className="orbit-tabs-inline-actions">
        <button type="button" onClick={() => actions.restorePoint(point.id)}>Reopen these tabs</button>
        <button type="button" className="orbit-tabs-danger" onClick={() => remove('this restore point', point, actions.deletePoint)}>Delete</button>
      </div>
    </li>)}</ul> : <p className="orbit-tabs-empty">No restore points yet.</p>}
  </>;
}

export function TabManager({ dock, manager, pageBytes, actions, undoLabel, notice, initialCommand }) {
  const initial = useMemo(() => parseTabCommand(initialCommand), [initialCommand]);
  const [section, setSection] = useState(() => sectionFor(initial));
  const [question, setQuestion] = useState(initialCommand || '');
  const [command, setCommand] = useState(initial);
  const [confirm, setConfirm] = useState(null);
  const [closedQuery, setClosedQuery] = useState('');
  const [newGroup, setNewGroup] = useState('');
  const dialog = useRef(null);
  const scroller = useRef(null);
  const tabs = dock.tabs;
  const groups = useMemo(() => groupTabs(tabs, manager.groups), [tabs, manager.groups]);
  const memory = useMemo(() => memorySummary(tabs, pageBytes), [tabs, pageBytes]);
  const cleanup = useMemo(() => cleanupPlan(tabs, { pageBytesById: pageBytes, activeId: dock.activeId }), [tabs, pageBytes, dock.activeId]);
  const preview = useMemo(() => command && previewTabCommand(command, {
    tabs, groups: manager.groups, sessions: manager.sessions, activeId: dock.activeId, pageBytesById: pageBytes,
  }), [command, tabs, manager, dock.activeId, pageBytes]);
  const closed = dock.closed.map((item, index) => ({ ...item, index })).reverse();
  const closedWords = closedQuery.trim().toLowerCase();
  const closedMatches = closed.filter(item =>
    [item.entry.title, item.entry.url, item.spaceId].some(value => value.toLowerCase().includes(closedWords)));
  const emptyGroups = Object.entries(manager.groups).filter(([id]) => !groups.some(group => group.id === id));

  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    node.querySelector('.orbit-tabs-close').focus({ preventScroll: true });
    return () => node.close();
  }, []);
  useLayoutEffect(() => { scroller.current.scrollTop = 0; }, [section, command]);

  function runCommand(event) {
    event.preventDefault();
    const parsed = parseTabCommand(question);
    setCommand(parsed || { action: 'unknown' });
    if (parsed) setSection(sectionFor(parsed));
  }

  function applyPreview() {
    if (!preview?.ok) return;
    const ids = preview.tabIds;
    let ok = false;
    switch (command.action) {
      case 'organize': ok = actions.organize(preview.assignments, preview.groups); break;
      case 'session': ok = actions.saveSession(preview.name); break;
      case 'restore-session': actions.restoreSession(preview.sessionId, { replace: false }); break;
      case 'move-space': ok = actions.moveSpace(ids, command.spaceId); break;
      case 'snapshot': ok = actions.snapshot('From a command'); break;
      case 'close-duplicates':
      case 'close-all':
        setConfirm({ title: preview.summary, lines: tabs.filter(tab => ids.includes(tab.id)).map(tabLabel),
          note: 'A restore point keeps the selected tabs. Unsaved website forms will be lost.',
          confirmLabel: 'Confirm and close', run: () => {
            if (actions.closeTabs(ids, 'Close tabs')) { setCommand(null); setQuestion(''); }
          } });
        return;
      case 'suspend': ok = actions.suspend(ids); break;
    }
    if (ok) { setCommand(null); setQuestion(''); }
  }

  return <dialog className="orbit-tabs-dialog" ref={dialog} aria-labelledby="orbit-tabs-title"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => {
      event.preventDefault();
      if (event.target === dialog.current && !confirm) actions.closeManager();
    }}>
    <header className="orbit-tabs-head">
      <div>
        <h2 id="orbit-tabs-title">Tab manager</h2>
        <p>{countTabs(tabs.length)} · {groups.length} {groups.length === 1 ? 'group' : 'groups'}
          {memory.measured ? ' · ' + formatBytes(memory.bytes) + ' of Reader text' : ''}</p>
      </div>
      <div className="orbit-tabs-head-actions">
        {undoLabel && <button type="button" className="orbit-tabs-undo" title={'Undo ' + undoLabel} onClick={() => { actions.undo(); setCommand(null); }}>Undo</button>}
        <button type="button" className="orbit-tabs-close" aria-label="Close tab manager" onClick={actions.closeManager}>×</button>
      </div>
    </header>
    {notice && <p className="orbit-tabs-message" role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    <div ref={scroller} className="orbit-tabs-scroll">
      <div className="orbit-tabs-command">
        <form onSubmit={runCommand}>
          <input id="orbit-tabs-question" aria-label="Ask the tab manager" value={question} maxLength={200}
            placeholder="Try “Organize my tabs”" autoComplete="off"
            onChange={event => { setQuestion(event.target.value); setCommand(null); }} />
          <button type="submit" disabled={!question.trim()}>Preview</button>
        </form>
        {preview && (preview.summary || preview.text) && <div className="orbit-tabs-preview-result" role="status" data-ok={preview.ok}>
          <p>{preview.summary || preview.text}</p>
          {preview.action === 'find' && preview.items.length > 0 && <ul>
            {preview.items.map(item => <li key={item.tabId}>
              <button type="button" className="orbit-tabs-link" onClick={() => actions.select(item.tabId)}>{item.title}</button> · {item.topic}
            </li>)}
          </ul>}
          {preview.ok && !preview.readOnly && <>
            {preview.tabIds?.length > 0 && <ul>{tabs.filter(tab => preview.tabIds.includes(tab.id)).map(tab =>
              <li key={tab.id}>{tabLabel(tab)}</li>)}</ul>}
            <div className="orbit-tabs-preview-confirm">
              <button type="button" onClick={applyPreview}>{preview.destructive ? 'Review close' : 'Apply'}</button>
              <button type="button" onClick={() => setCommand(null)}>Cancel</button>
            </div>
          </>}
        </div>}
      </div>
      <nav className="orbit-tabs-sections" aria-label="Tab manager sections">
        {SECTIONS.map(([id, label]) => <button type="button" key={id} aria-pressed={section === id}
          onClick={() => { setSection(id); setCommand(null); }}>
          {label}{id === 'closed' && closed.length ? ' · ' + closed.length : id === 'sessions' && manager.sessions.length ? ' · ' + manager.sessions.length : ''}
        </button>)}
      </nav>
      <div className="orbit-tabs-body">
        {section === 'tabs' && <>
          <div className="orbit-tabs-toolbar">
            <button type="button" className="orbit-tabs-primary" disabled={!tabs.some(tab => !tab.group || !manager.groups[tab.group])}
              onClick={() => { setQuestion('Organize my tabs'); setCommand(parseTabCommand('Organize my tabs')); }}>Group by topic</button>
            <form onSubmit={event => { event.preventDefault(); const name = newGroup.trim(); if (name && actions.createGroup(name)) setNewGroup(''); }}>
              <input value={newGroup} maxLength={60} placeholder="New group name" aria-label="New group name" onChange={event => setNewGroup(event.target.value)} />
              <button type="submit" disabled={!newGroup.trim()}>Add group</button>
            </form>
            {closed.length > 0 && <button type="button" onClick={() => actions.reopenLast()}>Reopen last closed</button>}
          </div>
          {emptyGroups.length > 0 && <div className="orbit-tabs-empty-groups">
            <span>Assign a group in Details</span>
            {emptyGroups.map(([id, value]) => <span key={id} className="orbit-tabs-empty-group"><i style={{ background: value.color }} />{value.name}
              <button type="button" onClick={() => actions.deleteGroup(id)} aria-label={'Delete group ' + value.name}>×</button></span>)}
          </div>}
          {groups.length ? <div className="orbit-tabs-groups">{groups.map(group => <GroupCard key={group.id} group={group} tabs={tabs} pageBytes={pageBytes}
            activeId={dock.activeId} groupDefs={manager.groups} actions={actions} ask={setConfirm} />)}</div>
            : <p className="orbit-tabs-empty">No open tabs. Open a source from a search or an answer to start a session.</p>}
        </>}
        {section === 'cleanup' && <Cleanup tabs={tabs} activeId={dock.activeId} actions={actions} cleanup={cleanup} ask={setConfirm} />}
        {section === 'sessions' && <Sessions tabs={tabs} manager={manager} actions={actions} ask={setConfirm} />}
        {section === 'closed' && <>
          <h3>Recently closed</h3>
          <div className="orbit-tabs-toolbar">
            <input type="search" value={closedQuery} placeholder="Search by title, address or space" aria-label="Search recently closed tabs"
              onChange={event => setClosedQuery(event.target.value)} />
          </div>
          <p className="orbit-tabs-muted" role="status">{countTabs(closedMatches.length)} found in the last ten closed tabs.</p>
          {closedMatches.length ? <ul className="orbit-tabs-sessions">{closedMatches.map(item => <li key={item.index}>
            <div><strong>{item.entry.title}</strong><small>{when(item.closedAt)} · {spaceName(item.spaceId)} · {item.entries.length} visits</small>
              <p className="orbit-tabs-preview-url">{item.entry.url}</p></div>
            <button type="button" onClick={() => actions.reopenClosed(item.index)}>Reopen</button>
          </li>)}</ul> : <p className="orbit-tabs-empty">{closedQuery ? 'No matching tab.' : 'No recently closed tabs.'}</p>}
        </>}
      </div>
    </div>
    {confirm && <Confirmation request={confirm} dismiss={() => setConfirm(null)} />}
  </dialog>;
}
