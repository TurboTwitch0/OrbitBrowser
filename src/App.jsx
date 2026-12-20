import React, { Suspense, lazy, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { RemoteView } from './RemoteView.jsx';
// The AI dashboard is not needed for the first screen. Keep it in its own
// chunk, then mount it when the page is idle or when the user asks.
const AgentDashboard = lazy(() => import('./AgentDashboard.jsx').then(module => ({ default: module.AgentDashboard })));
import { DOCK_STORAGE, RESUME_STORAGE, addSourceTabs, closeSourceTab, currentSource, duplicateSourceTab, navigateSource, reopenClosedSourceTab, restoreDock, sourceEntry, togglePinSourceTab } from './browser-tabs.js';
import { read, save } from './state.js';
import { getReaderPage } from './online.js';
import './orbit-workspace.css';

export function App({ workspace, bridge }) {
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
  const [dock, renderDock] = useState(() => restoreDock(read(DOCK_STORAGE, null)));
  const dockRef = useRef(dock);
  const pages = useRef(new Map());
  const views = useRef(new WeakMap());
  const checkpoint = useRef(read(RESUME_STORAGE, null));
  const writeTimer = useRef(null);
  const [retained, keepFrame] = useState(false);
  const [passage, setPassage] = useState(null);
  const [readerRequest, setReaderRequest] = useState(0);
  const [resuming, setResuming] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [stacked, setStacked] = useState(() => matchMedia('(max-width: 740px)').matches);
  const outer = useRef(null);
  const pointer = useRef(null);
  const dashboardRef = useRef(null);
  const hasSession = Boolean(dock.tabs.length && !dock.visible);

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
    save(DOCK_STORAGE, withViews(dockRef.current));
  }, []);

  function restorePage(id, entry) {
    const cached = pages.current.get(id);
    const view = views.current.get(entry) || entry.view;
    if (!view) return null;
    return { ...view, url: entry.url, page: cached?.url === entry.url ? cached.page : null };
  }

  // A lookup can finish after the user has changed tabs. Always apply its result to the current dock.
  const setDock = useCallback(update => {
    const next = update(dockRef.current);
    dockRef.current = next;
    renderDock(next);
  }, []);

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
    return { ...context, webTabs, page: webTabs.find(tab => tab.active) };
  }

  function openMany(values, spaceId = workspace.snapshot().spaceId) {
    const { state, skipped } = addSourceTabs(dockRef.current, values, spaceId);
    if (skipped) workspace.notify('Close a source tab to make room for more pages.', 'error');
    if (state === dockRef.current) return false;
    setDock(() => state);
    return true;
  }

  function openSource(value) {
    if (!sourceEntry(value)) return false;
    const active = dockRef.current.tabs.find(tab => tab.id === dockRef.current.activeId);
    const previous = currentSource(active);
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
    setDock(current => ({ ...current, activeId, visible: true }));
    return true;
  }

  function rememberPage(tabId, url, page, mode, scrollTop = 0) {
    const tab = dockRef.current.tabs.find(tab => tab.id === tabId);
    const entry = currentSource(tab);
    if (entry?.url !== url) return;
    pages.current.set(tabId, { url, page });
    const view = { mode, scrollTop };
    views.current.set(entry, view);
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
    if (!source || source.paragraphs?.length) return;
    const page = await getReaderPage(url, signal, { citation: true });
    signal.throwIfAborted();
    if (!current()) return;
    if (!page.paragraphs.length) throw new Error('Reader could not find more public text on that page.');
    rememberPage(tabId, url, page, 'reader');
  }

  function move(delta) {
    setDock(current => ({ ...current, tabs: current.tabs.map(tab => tab.id === current.activeId ? {
      ...tab, index: Math.max(0, Math.min(tab.entries.length - 1, tab.index + delta)),
    } : tab) }));
  }

  function navigate(value) {
    if (!sourceEntry(value)) return false;
    setDock(current => navigateSource(current, value));
    return true;
  }

  // The dashboard chunk can load after an early ask, focus call, page attach or
  // restored conversation. Keep those calls in one queue, in arrival order.
  function callDashboard(method, ...args) {
    if (dashboardRef.current && !pendingCalls.current.length) dashboardRef.current[method]?.(...args);
    else pendingCalls.current.push([method, args]);
  }

  function showDashboard(workflow) {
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

  // The AI chunk is large, so it loads only when the visitor shows interest:
  // a hover or focus on an AI entry, or Ctrl+K. A click opens it at once.
  useEffect(() => {
    if (dashboardMounted) return;
    // Do not spend a data-saver plan or a slow link on the AI chunk.
    const connection = navigator.connection;
    if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || '')) return;
    const mount = () => setDashboardMounted(true);
    const nearAI = node => Boolean(node?.closest?.('#open-turbo-ai, [data-action="turbo-ai"], .today-asks, .hero-turbo-actions'));
    const onNode = event => { if (nearAI(event.target)) mount(); };
    const onKey = event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') mount(); };
    document.addEventListener('pointerover', onNode, true);
    document.addEventListener('focusin', onNode, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerover', onNode, true);
      document.removeEventListener('focusin', onNode, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [dashboardMounted]);

  useEffect(() => {
    const onKey = event => {
      if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== 't') return;
      const current = dockRef.current;
      if (!current.closed?.length) return;
      const next = reopenClosedSourceTab(current);
      if (next === current) return;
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
    related,
  }));
  useEffect(flush, [dock, flush]);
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
    const events = {
      'orbit:show-dashboard': () => showDashboard(),
      'orbit:open-source': event => openSource(event.detail),
      'orbit:ask-dashboard': event => ask(event.detail),
      hashchange: () => setDashboard(location.hash.toLowerCase() === '#orbit-dashboard'),
    };
    for (const [name, handler] of Object.entries(events)) window.addEventListener(name, handler);
    return () => {
      for (const [name, handler] of Object.entries(events)) window.removeEventListener(name, handler);
    };
  }, []);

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
    setDock(current => ({ ...current, visible: true }));
    requestAnimationFrame(() => requestAnimationFrame(() => setResuming(false)));
  }

  function close() {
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

  return <div ref={outer} className="orbit-split" data-dock={dock.visible} data-left={dock.left} data-dragging={dragging} data-resuming={resuming} style={{ '--orbit-dock-size': (dock.expanded ? 66 : dock.width) + '%' }}>
    <div className="orbit-split-primary">
      {/* The shell skip link sits in the hidden page, so the open dashboard needs its own. */}
      {dashboard && <a className="skip-link" href="#orbit-dashboard" onClick={event => {
        event.preventDefault();
        const box = document.getElementById('orbit-dashboard-query');
        if (box) box.focus();
        else skipPending.current = true;
      }}>Skip to the question box</a>}
      <div className="orbit-legacy" id="app" hidden={dashboard} />
      {!dashboard && hasSession && <button type="button" className="orbit-return-source" onClick={reopen}>Resume browser</button>}
      {dashboardMounted && <Suspense fallback={null}>
        <AgentDashboard controller={dashboardRef} active={dashboard} onOpenSource={openSource} openMany={openMany} preparePage={preparePage}
          onWorkspace={showWorkspace} hasSession={hasSession} onReopen={reopen} snapshot={snapshot} onReady={dashboardReady}
          onTab={openWorkspaceTab} onSelectSource={selectSource} saveNote={workspace.saveNote} notify={workspace.notify} />
      </Suspense>}
    </div>
    <div className="orbit-divider" role="separator" aria-label="Resize browser pane" aria-orientation={stacked ? 'horizontal' : 'vertical'} aria-controls="orbit-remote-view" aria-valuemin={28} aria-valuemax={66} aria-valuenow={Math.round(dock.expanded ? 66 : dock.width)} tabIndex={dock.visible ? 0 : -1} aria-hidden={!dock.visible}
      onKeyDown={dividerKey} onPointerDown={event => { if (event.button !== 0) return; pointer.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); setDragging(true); }} onPointerMove={moveDivider} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} />
    <div className="orbit-split-remote" aria-hidden={!dock.visible} inert={!dock.visible}>
      {(dock.visible || retained && dock.tabs.length > 0) && <RemoteView dock={dock} readerRequest={readerRequest} onSelect={selectSource} restorePage={restorePage}
        passage={passage} onLocated={() => setPassage(null)}
        onAskPage={selection => {
          const current = snapshot().page;
          if (!current) return;
          showDashboard('auto');
          callDashboard('attachPage', current, selection);
          if (stacked) {
            // Keep the tab and its scroll position. Give the question and
            // keyboard the whole phone screen until the user resumes reading.
            checkpoint.current = null;
            save(RESUME_STORAGE, null);
            setDock(state => ({ ...state, visible: false }));
          }
        }}
        onRemove={id => {
          pages.current.delete(id);
          setDock(current => closeSourceTab(withViews(current), id));
        }}
        onDuplicate={id => setDock(current => {
          const next = duplicateSourceTab(withViews(current), id);
          if (next === current) workspace.notify('Close a source tab to make room for more pages.', 'error');
          return next;
        })}
        onPin={id => setDock(current => togglePinSourceTab(current, id))}
        onNavigate={navigate} onBack={() => move(-1)} onForward={() => move(1)} onPage={rememberPage}
        onSummarize={source => ask({ question: 'Summarize ' + source.title, workflow: 'summarize', source })}
        onSwap={() => setDock(current => ({ ...current, left: !current.left }))}
        onExpand={() => setDock(current => ({ ...current, expanded: !current.expanded }))} onClose={close} />}
    </div>
  </div>;
}

export function mountOrbitApp(host, workspace) {
  const root = createRoot(host);
  const bridge = React.createRef();
  flushSync(() => root.render(<App workspace={workspace} bridge={bridge} />));
  return { legacy: host.querySelector('#app'), ...bridge.current };
}
