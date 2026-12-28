import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { RemoteView } from './RemoteView.jsx';
import { resultSources } from './WebResults.jsx';
import { browsingEnabled } from './web-search.js';
import { DOCK_STORAGE, MAX_TABS, RESUME_STORAGE, activateSource, addSourceTabs, closeSourceTab, currentSource, duplicateSourceTab, navigateSource, reopenClosedSourceTab, restoreDock, sourceEntry, togglePinSourceTab } from './browser-tabs.js';
import { read, save } from './state.js';
import { getReaderPage } from './online.js';
import { sourceRecord, sourceWarning } from './source-storage.js';

// Remember when the search was submitted without web access. Reopening
// that history entry later must not silently send the text to an index.
function submittedVisit(value) {
  return value?.search === true && (navigator.onLine === false || !browsingEnabled())
    ? { ...value, deferred: true } : value;
}

// Keep the separate chunk and render as soon as it resolves. Suspending a
// second time after the panel import delayed even a preloaded composer.
function DashboardPanel(props) {
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    let mounted = true;
    // Await the whole Vite import. A rejection handler passed to .then()
    // can be bundled inside the CSS preload and miss a failed stylesheet.
    async function openPanel() {
      try {
        const panel = await import('./AgentDashboard.jsx');
        if (mounted) setLoaded(panel);
      } catch (error) {
        if (mounted) setLoaded({ error });
      }
    }
    void openPanel();
    return () => { mounted = false; };
  }, []);
  if (loaded?.error) throw loaded.error;
  if (!loaded) return props.active ? <p className="orbit-turbo-wait" role="status">Opening Turbo AI…</p> : null;
  const { AgentDashboard } = loaded;
  return <AgentDashboard {...props} />;
}

// Two toolbars, an input and a readable transcript cannot fit in half a
// landscape phone screen. Keep both sessions and show one at a time.
const singlePaneQuery = '(max-width: 740px) and (max-height: 600px)';
const chatRoutes = new Set(['#turbo-ai', '#turboagents', '#turbo-search', '#orbit-dashboard']);

class DashboardBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFailure(); }
  render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.active) return null;
    return <div className="orbit-turbo-wait">
      <p role="alert">Turbo AI couldn’t load. Check your connection and reload Orbit to try again.</p>
      <button type="button" className="utility-button" onClick={this.props.onWorkspace}>Back to workspace</button>
    </div>;
  }
}

export function App({ workspace, bridge, split, legacy }) {
  const [dashboard, setDashboardState] = useState(() => location.hash.toLowerCase() === '#orbit-dashboard');
  const [dashboardMounted, setDashboardMounted] = useState(dashboard);
  const setDashboard = useCallback(value => {
    setDashboardState(value);
    if (value) setDashboardMounted(true);
  }, []);
  // Calls to the dashboard handle wait here until its chunk has loaded.
  const pendingCalls = useRef([]);
  const readyWaiters = useRef([]);
  const skipPending = useRef(false);
  const [dockStore] = useState(() => sourceRecord(DOCK_STORAGE, restoreDock));
  const [dock, renderDock] = useState(dockStore.load);
  const dockRef = useRef(dock);
  const dirty = useRef(false);
  const warned = useRef('');
  const [manager, showManager] = useState(null);
  const openManager = useCallback(async (command = '') => {
    try {
      const { default: Panel } = await import('./TabManagerPanel.jsx');
      showManager({ Panel, command });
    } catch {
      workspace.notify('Tab manager could not load. Reconnect to update Orbit and retry.', 'error');
    }
  }, [workspace]);
  const pages = useRef(new Map());
  const views = useRef(new WeakMap());
  const [savedCheckpoint] = useState(() => read(RESUME_STORAGE, null));
  const checkpoint = useRef(savedCheckpoint);
  const writeTimer = useRef(null);
  const [retained, keepFrame] = useState(false);
  const [passage, setPassage] = useState(null);
  const [readerRequest, setReaderRequest] = useState(0);
  const [resuming, setResuming] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [stacked, setStacked] = useState(() => matchMedia('(max-width: 740px)').matches);
  const [compactPane, setSinglePane] = useState(() => matchMedia(singlePaneQuery).matches);
  const activeTab = dock.tabs.find(tab => tab.id === dock.activeId);
  // Keep search and the pages reached from it at full height on a phone.
  const singlePane = compactPane || Boolean(stacked && activeTab?.entries.some((entry, index) =>
    index <= activeTab.index && (entry.search || entry.direct)));
  const outer = useRef(split);
  const dashboardFailed = useRef(false);
  useLayoutEffect(() => {
    legacy.hidden = dashboard;
    split.dataset.single = String(singlePane);
    const primary = split.querySelector('.orbit-split-primary');
    primary.inert = singlePane && dock.visible;
    split.dataset.dock = String(dock.visible);
    split.dataset.left = String(dock.left);
    split.dataset.dragging = String(dragging);
    split.dataset.resuming = String(resuming);
    split.style.setProperty('--orbit-dock-size', (dock.expanded ? 66 : dock.width) + '%');
  }, [dashboard, dock.visible, dock.left, dock.expanded, dock.width, dragging, resuming, split, legacy, singlePane]);
  const pointer = useRef(null);
  const dashboardRef = useRef(null);
  const hasSession = Boolean(dock.tabs.length && !dock.visible);
  useLayoutEffect(() => {
    if (singlePane && dock.visible && !split.querySelector('.orbit-split-remote').contains(document.activeElement)) {
      split.querySelector('.orbit-remote-return')?.focus({ preventScroll: true });
    }
  }, [singlePane, dock.visible, split]);

  // A history entry keeps its view in memory until the dock is saved or copied.
  function withViews(state) {
    return { ...state, tabs: state.tabs.map(tab => ({ ...tab, entries: tab.entries.map(entry => {
      const view = views.current.get(entry);
      return view ? { ...entry, view } : entry;
    }) })) };
  }

  // Offsets are associated with the individual history entry, including two
  // visits to the same URL. Reader content is never persisted to this store.
  const flush = useCallback(() => {
    clearTimeout(writeTimer.current);
    if (!dirty.current) return;
    const result = dockStore.save(withViews(dockRef.current));
    if (result.ok) {
      dirty.current = false;
      warned.current = '';
    } else if (warned.current !== result.error) {
      warned.current = result.error;
      if (result.error !== 'disabled') workspace.notify('Tab changes are only in this window. ' + sourceWarning(result.error), 'error');
    }
  }, [dockStore, workspace]);

  function restorePage(id, entry) {
    const cached = pages.current.get(id);
    const view = views.current.get(entry) || entry.view;
    if (!view) return null;
    return { ...view, url: entry.url, page: cached?.url === entry.url ? cached.page : null };
  }

  // A lookup can finish after the user has changed tabs. Always apply its result to the current dock.
  const setDock = useCallback(update => {
    const next = update(dockRef.current);
    if (dockRef.current === next) return;
    dirty.current = true;
    dockRef.current = next;
    renderDock(next);
  }, []);

  // Manager changes are committed before they become visible. An unavailable
  // recovery copy must never be followed by a destructive tab operation.
  function commitDock(next) {
    const result = dockStore.save(next);
    if (!result.ok) return result;
    clearTimeout(writeTimer.current);
    dirty.current = false;
    dockRef.current = next;
    const kept = new Set(next.tabs.filter(tab => !tab.suspended).map(tab => tab.id));
    for (const id of pages.current.keys()) if (!kept.has(id)) pages.current.delete(id);
    setPassage(null);
    renderDock(next);
    return result;
  }

  const pauseBrowser = useCallback(() => {
    if (!dockRef.current.visible) return;
    // Resume only the source here. Restoring an older workspace checkpoint
    // would overwrite the chat the user just selected.
    checkpoint.current = null;
    save(RESUME_STORAGE, null);
    keepFrame(Boolean(split.querySelector('.orbit-remote-frame[data-loaded=true]')));
    setDock(current => ({ ...current, visible: false }));
  }, [setDock, split]);

  function sources() {
    const current = dockRef.current;
    return current.tabs.map(tab => {
      const source = currentSource(tab);
      const cached = pages.current.get(tab.id);
      const page = cached?.url === source.url ? cached.page : null;
      return { ...source, id: tab.id, sourceId: tab.id, spaceId: tab.spaceId, category: 'web',
        active: current.visible && tab.id === current.activeId, paragraphs: page?.paragraphs };
    });
  }

  function snapshot() {
    const context = workspace.snapshot();
    const webTabs = sources();
    const page = webTabs.find(tab => tab.active);
    if (page?.search) {
      const tab = dockRef.current.tabs.find(tab => tab.id === page.id);
      return { ...context, webTabs, page: { ...page, results: resultSources(currentSource(tab)) } };
    }
    return { ...context, webTabs, page };
  }

  function openMany(values, spaceId = workspace.activeSpace().id) {
    const { state, skipped } = addSourceTabs(dockRef.current, values.map(submittedVisit), spaceId);
    if (skipped) workspace.notify('Close a source tab to make room for more pages.', 'error');
    if (state === dockRef.current) return false;
    setDock(() => state);
    return true;
  }

  function openSource(value) {
    if (!sourceEntry(value)) return false;
    const active = dockRef.current.tabs.find(tab => tab.id === dockRef.current.activeId);
    const previous = currentSource(active);
    if (value.search === true && previous?.search && value.url === previous.url && dockRef.current.visible) {
      if (previous.deferred) return navigate(value);
      // Remounting retries an empty or failed search. A successful visit
      // retains its results and position without a duplicate request.
      setReaderRequest(count => count + 1);
      return true;
    }
    // Consecutive searches belong to the same history. Keep pinned tabs and
    // open sites intact, and switch to existing results if already open.
    if (value.search === true && previous?.search && dockRef.current.visible && !active.pinned &&
        active.spaceId === workspace.activeSpace().id && !dockRef.current.tabs.some(tab =>
          tab.spaceId === active.spaceId && currentSource(tab).url === value.url)) {
      return navigate(value);
    }
    if (!openMany([value])) return false;
    const { activeId, tabs } = dockRef.current;
    const entry = currentSource(tabs.find(tab => tab.id === activeId));
    // An explicit request for a saved reading must replace even a live page
    // at the very same URL. Leave ordinary tab switches and forms alone.
    const samePassageView = value.quote && !value.saved && activeId === active?.id &&
      previous?.url === entry?.url && previous?.view?.mode === 'reader';
    if (value.view?.mode === 'reader' && !samePassageView) {
      pages.current.delete(activeId);
      setReaderRequest(count => count + 1);
    }
    setPassage(value.quote && entry ? { id: activeId, quote: value.quote, url: entry.url } : null);
    return true;
  }

  function selectSource(activeId, quote, url) {
    const tab = dockRef.current.tabs.find(tab => tab.id === activeId);
    if (!tab) {
      workspace.notify('That source tab has been closed.', 'error');
      return false;
    }
    if (url && currentSource(tab).url !== url) {
      workspace.notify('This tab has navigated to a different page.', 'error');
      return false;
    }
    const cached = pages.current.get(activeId);
    const page = cached?.url === currentSource(tab).url ? cached.page : null;
    setPassage(quote ? { id: activeId, quote, url: currentSource(tab).url, page } : null);
    setDock(current => activateSource(current, activeId));
    return true;
  }

  function rememberPage(tabId, url, page, mode, scrollTop = 0) {
    const tab = dockRef.current.tabs.find(tab => tab.id === tabId);
    const entry = currentSource(tab);
    if (entry?.url !== url || tab.suspended) return;
    pages.current.set(tabId, { url, page });
    const view = { mode, scrollTop };
    views.current.set(entry, view);
    dirty.current = true;
    clearTimeout(writeTimer.current);
    writeTimer.current = setTimeout(flush, 160);
    const title = page?.title;
    const titled = Boolean(title && entry.title !== title && entry.title === new URL(url).hostname);
    // Scroll-only updates stay in the WeakMap until the next flush. A mode change
    // must reach the dock entry so close and reopen keep Reader View.
    if (!titled && entry.view?.mode === mode) return;
    setDock(current => ({ ...current, tabs: current.tabs.map(item => item.id === tabId ? {
      ...item, entries: item.entries.map((entry, i) => i === item.index
        ? { ...entry, view, ...(titled ? { title } : {}) } : entry),
    } : item) }));
  }

  // Expanding a Reader attachment is an explicit user action. Only the
  // public URL goes to Reader. Recheck the tab after the request as well.
  async function preparePage({ tabId, spaceId, url }, signal) {
    const current = () => sources().find(tab => tab.id === tabId && tab.spaceId === spaceId && tab.url === url);
    const source = current();
    if (!source || source.search || source.paragraphs?.length) return;
    const page = await getReaderPage(url, signal, { citation: true });
    signal.throwIfAborted();
    if (!current()) return;
    if (!page.paragraphs.length) throw new Error('Reader could not find more public text on that page.');
    rememberPage(tabId, url, page, 'reader');
  }

  function move(delta) {
    setDock(current => ({ ...current, tabs: current.tabs.map(tab => tab.id === current.activeId ? {
      ...tab, usedAt: Date.now(), index: Math.max(0, Math.min(tab.entries.length - 1, tab.index + delta)),
    } : tab) }));
  }

  function navigate(value) {
    const entry = sourceEntry(value);
    if (!entry) return false;
    setPassage(value.quote && entry.view?.mode === 'reader'
      ? { id: dockRef.current.activeId, quote: value.quote, url: entry.url } : null);
    setDock(current => navigateSource(current, submittedVisit(value)));
    return true;
  }

  // The dashboard chunk can load after an early ask, focus call, page attach or
  // restored conversation. Keep those calls in one queue, in arrival order.
  function callDashboard(method, ...args) {
    if (dashboardFailed.current) return;
    if (dashboardRef.current && !pendingCalls.current.length) dashboardRef.current[method]?.(...args);
    else pendingCalls.current.push([method, args]);
  }

  function showDashboard(workflow) {
    if (singlePane) pauseBrowser();
    // Keep the dashboard in the history, so Back closes it instead of leaving Orbit.
    if (location.hash.toLowerCase() !== '#orbit-dashboard') history.pushState(null, '', location.pathname + location.search + '#orbit-dashboard');
    setDashboard(true);
    callDashboard('focus', workflow);
  }

  function ask(input) {
    const request = typeof input === 'string' ? { question: input } : input;
    if (!request?.question) return;
    showDashboard();
    callDashboard('ask', request);
  }

  const dashboardReady = useCallback(() => {
    const calls = pendingCalls.current;
    pendingCalls.current = [];
    for (const [method, args] of calls) dashboardRef.current?.[method]?.(...args);
    const waiters = readyWaiters.current;
    readyWaiters.current = [];
    for (const waiter of waiters) waiter();
    // A skip link pressed before the chunk loaded moves focus once it exists.
    if (skipPending.current) {
      skipPending.current = false;
      requestAnimationFrame(() => document.getElementById('orbit-dashboard-query')?.focus());
    }
  }, []);

  // The on-device ranker lives in the AI chunk. Search by meaning asks before
  // that chunk may be loaded, so mount it and wait instead of returning nothing.
  function related(docs, query, signal) {
    if (dashboardFailed.current) return Promise.resolve([]);
    if (dashboardRef.current) return dashboardRef.current.related(docs, query, signal);
    setDashboardMounted(true);
    return new Promise(resolve => {
      const abort = () => { readyWaiters.current = readyWaiters.current.filter(item => item !== done); resolve([]); };
      const done = () => {
        signal?.removeEventListener?.('abort', abort);
        resolve(dashboardRef.current?.related(docs, query, signal) ?? []);
      };
      if (signal?.aborted) { resolve([]); return; }
      signal?.addEventListener?.('abort', abort, { once: true });
      readyWaiters.current.push(done);
    });
  }

  useEffect(() => {
    const onKey = event => {
      if (event.defaultPrevented || document.querySelector('dialog[open]') || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== 't') return;
      const current = dockRef.current;
      if (!current.closed?.length) return;
      const next = reopenClosedSourceTab(current);
      if (next === current) {
        workspace.notify('Close a source tab before reopening another one.', 'error');
        return;
      }
      event.preventDefault();
      setDock(() => next);
      const tab = next.tabs.find(item => item.id === next.activeId);
      workspace.notify('Reopened ' + (tab ? currentSource(tab).title : 'closed source'), 'success');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [setDock]);

  function showWorkspace() {
    setDashboard(false);
    if (location.hash.toLowerCase() === '#orbit-dashboard') history.replaceState(null, '', location.pathname + location.search);
  }

  function openWorkspaceTab(spaceId, tabId, quote) {
    if (workspace.openTab(spaceId, tabId, quote)) showWorkspace();
  }

  useImperativeHandle(bridge, () => ({ show: showDashboard, ask, open: openSource, openMany, sources, selectSource,
    related, manageTabs: openManager,
  }));
  useEffect(flush, [dock, flush]);
  useEffect(() => {
    const sync = event => {
      if (event.key !== null && event.key !== DOCK_STORAGE) return;
      if (dirty.current || manager || dockStore.state() !== 'stale') return;
      const previous = dockRef.current;
      // Never replace a live form or start a network request just because
      // another window switched tabs. Conflicting saves are refused above.
      if (previous.visible || retained) return;
      const next = { ...dockStore.load(), visible: false };
      const live = new Set(next.tabs.filter(tab => !tab.suspended).map(tab => tab.id));
      for (const id of pages.current.keys()) if (!live.has(id)) pages.current.delete(id);
      checkpoint.current = null;
      dockRef.current = next;
      renderDock(next);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [dockStore, manager, retained]);
  useEffect(() => {
    let live = true;
    queueMicrotask(() => {
      if (live) workspace.sourcesChanged(sources().find(source => source.active));
    });
    return () => { live = false; };
  }, [dock.activeId, dock.tabs, dock.visible]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    const visibility = () => { if (document.hidden) flush(); };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      clearTimeout(writeTimer.current);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [flush]);
  useEffect(() => {
    const breakpoint = matchMedia('(max-width: 740px)');
    const update = event => setStacked(event.matches);
    breakpoint.addEventListener('change', update);
    return () => breakpoint.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => {
    const compact = matchMedia(singlePaneQuery);
    const onResize = () => {
      // A virtual keyboard may shrink a split view mid-sentence.
      if (compact.matches && split.querySelector('.orbit-split-primary').contains(document.activeElement)) pauseBrowser();
      setSinglePane(compact.matches);
    };
    const onHash = () => {
      const hash = location.hash.toLowerCase();
      if (compact.matches && chatRoutes.has(hash)) pauseBrowser();
      setDashboard(hash === '#orbit-dashboard');
    };
    if (compact.matches && chatRoutes.has(location.hash.toLowerCase())) pauseBrowser();
    compact.addEventListener('change', onResize);
    window.addEventListener('hashchange', onHash);
    return () => {
      compact.removeEventListener('change', onResize);
      window.removeEventListener('hashchange', onHash);
    };
  }, [pauseBrowser, split, setDashboard]);

  function resize(width) {
    setDock(current => ({ ...current, width: Math.max(28, Math.min(66, width)), expanded: false }));
  }

  function moveDivider(event) {
    if (pointer.current !== event.pointerId || !outer.current) return;
    const box = outer.current.getBoundingClientRect();
    const stacked = matchMedia('(max-width: 740px)').matches;
    const fraction = stacked ? (event.clientY - box.top) / box.height : (event.clientX - box.left) / box.width;
    resize((dock.left ? fraction : 1 - fraction) * 100);
  }

  function endDrag(event) {
    if (event.pointerId !== pointer.current) return;
    pointer.current = null;
    setDragging(false);
  }

  function reopen() {
    const place = checkpoint.current;
    setResuming(true);
    if (place?.activeId === dockRef.current.activeId) {
      workspace.resume(place.workspace);
      if (place.dashboard) {
        callDashboard('restore', place.conversation);
        if (location.hash !== '#orbit-dashboard') history.replaceState(null, '', location.pathname + location.search + '#orbit-dashboard');
        setDashboard(true);
      } else showWorkspace();
    }
    setDock(current => activateSource(current, current.activeId));
    requestAnimationFrame(() => requestAnimationFrame(() => setResuming(false)));
  }

  function close() {
    if (singlePane) {
      pauseBrowser();
      requestAnimationFrame(() => {
        const resume = split.querySelector(dashboard ? '#orbit-dashboard [data-resume-browser]' : '.orbit-return-source');
        resume?.focus({ preventScroll: true });
      });
      return;
    }
    const place = { activeId: dockRef.current.activeId, dashboard, workspace: workspace.capture(),
      conversation: dashboard ? dashboardRef.current?.position() : undefined };
    checkpoint.current = place;
    save(RESUME_STORAGE, place);
    // An already loaded cross-origin document can only retain its native
    // position and form state by keeping that same sandbox mounted.
    keepFrame(Boolean(outer.current?.querySelector('.orbit-remote-frame[data-loaded=true]')));
    setDock(current => ({ ...current, visible: false }));
    flush();
  }

  function dividerKey(event) {
    const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    resize((dock.expanded ? 66 : dock.width) + direction * (dock.left ? 3 : -3));
  }

  return <>
    {/* The shell skip link sits in the hidden page, so the open dashboard needs its own. */}
    {dashboard && <a className="skip-link" href="#orbit-dashboard" onClick={event => {
      event.preventDefault();
      const box = document.getElementById('orbit-dashboard-query');
      if (box) box.focus();
      else skipPending.current = true;
    }}>Skip to the question box</a>}
    {!dashboard && hasSession && <button type="button" className="orbit-return-source" onClick={reopen}>Resume browser</button>}
    {dashboardMounted && <DashboardBoundary active={dashboard} onWorkspace={showWorkspace} onFailure={() => {
      dashboardFailed.current = true;
      pendingCalls.current = [];
      for (const done of readyWaiters.current.splice(0)) done();
    }}>
      <DashboardPanel controller={dashboardRef} active={dashboard} onOpenSource={openSource} openMany={openMany} preparePage={preparePage}
        onWorkspace={showWorkspace} hasSession={hasSession} onReopen={reopen} snapshot={snapshot} activeSpace={workspace.activeSpace} onReady={dashboardReady}
        onTab={openWorkspaceTab} onSelectSource={selectSource} saveNote={workspace.saveNote} notify={workspace.notify} />
    </DashboardBoundary>}
    {manager && createPortal(<manager.Panel dock={dock} currentDock={() => withViews(dockRef.current)}
      command={manager.command} pages={pages.current} dockState={dockStore.state} onCommit={commitDock}
      onSelect={selectSource} onClose={() => showManager(null)} />, document.body)}
    {createPortal(<>
      <div className="orbit-divider" role="separator" aria-label="Resize browser pane" aria-orientation={stacked ? 'horizontal' : 'vertical'} aria-controls="orbit-remote-view" aria-valuemin={28} aria-valuemax={66} aria-valuenow={Math.round(dock.expanded ? 66 : dock.width)} tabIndex={dock.visible ? 0 : -1} aria-hidden={!dock.visible}
        onKeyDown={dividerKey} onPointerDown={event => { if (event.button !== 0) return; pointer.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); setDragging(true); }} onPointerMove={moveDivider} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} />
      <div className="orbit-split-remote" aria-hidden={!dock.visible} inert={!dock.visible}>
        {(dock.visible || retained && dock.tabs.length > 0) && <RemoteView dock={dock} singlePane={singlePane} readerRequest={readerRequest} onSelect={selectSource} onManage={() => openManager()} restorePage={restorePage}
          passage={passage} onLocated={() => setPassage(null)}
          onAskPage={selection => {
            const current = sources().find(tab => tab.active);
            if (!current) return;
            showDashboard('auto');
            callDashboard('attachPage', current, selection);
            if (stacked) pauseBrowser();
          }}
          onRemove={id => {
            pages.current.delete(id);
            setDock(current => closeSourceTab(withViews(current), id));
          }}
          onDuplicate={id => setDock(current => {
            const next = current.tabs.length >= MAX_TABS ? current : duplicateSourceTab(withViews(current), id);
            if (next === current) workspace.notify('Close a source tab to make room for more pages.', 'error');
            return next;
          })}
          onPin={id => setDock(current => togglePinSourceTab(current, id))}
          onNavigate={navigate} onBack={() => move(-1)} onForward={() => move(1)} onPage={rememberPage}
          onSummarize={source => ask({ question: 'Summarize ' + source.title, workflow: 'summarize', source })}
          onSwap={() => setDock(current => ({ ...current, left: !current.left }))}
          onExpand={() => setDock(current => ({ ...current, expanded: !current.expanded }))} onClose={close} />}
      </div>
    </>, split)}
  </>;
}

export function mountOrbitPanels(host, workspace) {
  const root = createRoot(host.querySelector('#orbit-panels'));
  const bridge = React.createRef();
  const split = host.querySelector('.orbit-split');
  const legacy = host.querySelector('#app');
  flushSync(() => root.render(<App workspace={workspace} bridge={bridge} split={split} legacy={legacy} />));
  return bridge.current;
}
