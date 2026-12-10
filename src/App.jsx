import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { RemoteView } from './RemoteView.jsx';
import { OrbitResults } from './OrbitResults.jsx';
import { dispatchOrbitPrompt, routeOrbitPrompt } from './router.js';
import { createTurboLite, getTurboLiteOfflineStatus, TURBO_LITE_MODEL_DOWNLOAD_MB } from './turbo-lite.js';
import { agentSystemPrompt } from './turbo-agents.js';
import { buildLocalContext } from './turbo-context.js';
import { answerTurboCalculation } from './turbo-tools.js';
import { searchReferences } from './turbo-search.js';
import { read, save } from './state.js';
import './orbit-workspace.css';

const DOCK_STORAGE = 'orbit.source-browser.v1';
const DASHBOARD_STORAGE = 'orbit.agent-workspace.v1';
const SHOW_DASHBOARD = 'orbit:show-dashboard';
const OPEN_SOURCE = 'orbit:open-source';
const ASK_DASHBOARD = 'orbit:ask-dashboard';
const MAX_DOCK_HISTORY = 24;
const MAX_PROMPT = 500;
const MAX_TURNS = 16;

const examples = [
  { agent: 'TurboStocks', prompt: 'AAPL daily market update' },
  { agent: 'OrbitStudy', prompt: 'Help me study lunar eclipses for an exam' },
  { agent: 'TurboBrowser', prompt: 'What is the James Webb Space Telescope?' },
];

function sourceEntry(value) {
  try {
    const data = typeof value === 'string' ? { url: value } : value;
    const url = new URL(data.url);
    const host = url.hostname.replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048 || url.origin === location.origin ||
      !host.includes('.') || /^[\d.]+$/.test(host) || /\.(?:local|localhost|internal|test|invalid)$/i.test(host)) return null;
    return {
      url: url.href,
      title: typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 180) : url.hostname,
      excerpt: typeof data.excerpt === 'string' ? data.excerpt.slice(0, 1600) : '',
    };
  } catch { return null; }
}

function readDock() {
  const saved = read(DOCK_STORAGE, null);
  const entries = Array.isArray(saved?.entries) ? saved.entries.map(sourceEntry).filter(Boolean).slice(-MAX_DOCK_HISTORY) : [];
  return {
    entries, index: Math.max(0, Math.min(entries.length - 1, Number.isInteger(saved?.index) ? saved.index : entries.length - 1)),
    visible: entries.length > 0 && saved?.visible === true,
    left: saved?.left === true, expanded: saved?.expanded === true,
    width: Number.isFinite(saved?.width) ? Math.min(66, Math.max(28, saved.width)) : 46,
  };
}

function readDashboard() {
  const saved = read(DASHBOARD_STORAGE, null);
  return {
    browse: saved?.browse === 'off' ? 'off' : 'auto',
    draft: typeof saved?.draft === 'string' ? saved.draft.slice(0, MAX_PROMPT) : '',
    turns: Array.isArray(saved?.turns) ? saved.turns.filter(turn => typeof turn?.question === 'string' && typeof turn?.result?.text === 'string').slice(-MAX_TURNS) : [],
  };
}

async function fetchMarket(ticker, { signal } = {}) {
  const response = await fetch(`/api/orbit-market?${new URLSearchParams({ symbol: ticker })}`, { signal });
  if (!response.ok) throw new Error(response.status === 404 ? 'No daily market data found for that ticker.' : 'The market data source is temporarily unavailable.');
  const data = await response.json();
  if (!Array.isArray(data.rows) || !data.rows.length) throw new Error('The market feed returned no daily prices for that ticker.');
  return data;
}

async function searchPublic(query, { signal, agent } = {}) {
  if (agent === 'study') return searchReferences(query, { signal });
  const source = /\b(?:journal articles?|peer.reviewed|scientific papers?|research papers?|scholarly)\b/i.test(query) ? 'research'
    : /\b(?:latest|today|recent|news|updates?)\b/i.test(query) && /\b(?:technology|tech|software|ai|internet|open source)\b/i.test(query) ? 'technology'
      : null;
  if (source) {
    try {
      const topic = query.replace(/\b(?:show|find|me|the|latest|today(?:’s|'s)?|recent|updates?|news|academic|scholarly|research papers?|scientific papers?|peer.reviewed|journal articles?|about|on)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      const response = await fetch(`/api/orbit-web?${new URLSearchParams({ q: topic || query, source })}`, { signal });
      if (response.ok) {
        const payload = await response.json();
        if (Array.isArray(payload.results) && payload.results.length) return payload.results.map((item, index) => ({
          id: `${source}:${index}`, title: item.title, url: item.url,
          excerpt: [item.publisher || payload.provider, item.publishedAt?.slice(0, 10)].filter(Boolean).join(' · '),
        }));
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return searchReferences(query, { signal });
}

function localHistory(turns) {
  return turns.filter(turn => turn.result.kind === 'local').flatMap(turn => [
    { role: 'user', text: turn.question }, { role: 'assistant', text: turn.result.text },
  ]);
}

function AgentDashboard({ active, onOpenSource, onWorkspace, hasSession, onReopen }) {
  const [saved] = useState(readDashboard);
  const [browse, setBrowse] = useState(saved.browse);
  const [draft, setDraft] = useState(saved.draft);
  const [turns, setTurns] = useState(saved.turns);
  const [request, setRequest] = useState(null);
  const [partial, setPartial] = useState('');
  const [notice, setNotice] = useState('');
  const [modelStatus, setModelStatus] = useState('idle');
  const [progress, setProgress] = useState('');
  const [modelCached, setModelCached] = useState(false);
  const input = useRef(null);
  const transcript = useRef(null);
  const pending = useRef(null);
  const model = useRef(null);
  const loading = useRef(null);
  const browseMode = useRef(browse);
  const activeState = useRef({ turns, browse });
  activeState.current = { turns, browse };

  useEffect(() => { save(DASHBOARD_STORAGE, { browse, draft, turns }); }, [browse, draft, turns]);
  useEffect(() => {
    if (!active || browse !== 'off' || modelStatus === 'ready') return;
    let live = true;
    getTurboLiteOfflineStatus().then(status => { if (live) setModelCached(status.ready); });
    return () => { live = false; };
  }, [active, browse, modelStatus]);
  useEffect(() => () => {
    pending.current?.abort();
    loading.current?.abort();
    model.current?.unload();
  }, []);
  useLayoutEffect(() => {
    const panel = transcript.current;
    const newest = panel?.querySelector('.orbit-agent-turn:last-child');
    if (newest && active) panel.scrollTop += newest.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8;
  }, [active, turns, request]);

  async function loadLocal(signal) {
    if (model.current?.modelId) return;
    if (loading.current) throw new Error('The on-device model is still loading.');
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener('abort', stop, { once: true });
    loading.current = controller;
    model.current ??= createTurboLite({ onProgress: report => setProgress(report.text || 'Loading on-device AI…') });
    setModelStatus('loading');
    setNotice('');
    try {
      if (signal?.aborted) controller.abort();
      await model.current.load({ signal: controller.signal });
      setModelStatus('ready');
    } catch (error) {
      setModelStatus('idle');
      throw error;
    } finally {
      signal?.removeEventListener('abort', stop);
      loading.current = null;
    }
  }

  async function answerLocal(question, { signal, agent }, previous) {
    const calculation = answerTurboCalculation(question);
    if (calculation !== null) return calculation;
    if (!model.current?.modelId) {
      if (!(await getTurboLiteOfflineStatus()).ready) throw new Error('Load the on-device model below, then send your question again.');
      await loadLocal(signal);
    }
    const mode = agent === 'study' ? 'study' : agent === 'stocks' ? 'business' : 'general';
    const context = buildLocalContext(localHistory(previous), question, { maxBytes: 2100, maxMessages: 7 });
    const system = `${agentSystemPrompt(mode)} On-device mode has no live reports, prices, or web access.`;
    return model.current.stream([{ role: 'system', content: system }, ...context], {
      signal, onChunk: delta => setPartial(text => text + delta),
    });
  }

  async function submit(value) {
    if (pending.current) return;
    const question = typeof value === 'string' ? value.trim() : '';
    if (!question) { input.current?.focus(); return; }
    if (question.length > MAX_PROMPT) { setNotice(`Keep your question under ${MAX_PROMPT + 1} characters.`); return; }
    const previous = activeState.current.turns;
    const selected = activeState.current.browse;
    const controller = new AbortController();
    pending.current = controller;
    setRequest({ question, route: routeOrbitPrompt(question, { browse: selected }) });
    setPartial('');
    setNotice('');
    setDraft('');
    let localFailure;
    try {
      const last = previous.at(-1);
      const result = await dispatchOrbitPrompt(question, {
        browse: selected, signal: controller.signal,
        context: last ? { agent: last.result.agent, ticker: last.result.market?.symbol, query: last.result.query, references: last.result.sources } : undefined,
        fetchMarket, search: searchPublic,
        answerLocal: async (prompt, options) => {
          try { return await answerLocal(prompt, options, previous); }
          catch (error) { localFailure = error.message; throw error; }
        },
      });
      if (controller.signal.aborted) return;
      if (selected === 'off' && localFailure) {
        setNotice(localFailure);
        setDraft(question);
        return;
      }
      setTurns(items => [...items, { id: crypto.randomUUID(), question, result }].slice(-MAX_TURNS));
      if (selected === 'auto' && browseMode.current === 'auto') {
        const firstSource = result.kind === 'address' ? result.reader : result.sources?.[0];
        if (firstSource) onOpenSource(firstSource);
      }
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error.message || 'The agent could not finish. Try again.');
      setDraft(text => text || question);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setRequest(null);
        setPartial('');
        if (controller.signal.aborted) setDraft(text => text || question);
        input.current?.focus({ preventScroll: true });
      }
    }
  }

  useLayoutEffect(() => {
    const ask = event => { void submit(event.detail); };
    window.addEventListener(ASK_DASHBOARD, ask);
    return () => window.removeEventListener(ASK_DASHBOARD, ask);
  }, [onOpenSource]);

  function changeBrowse(next) {
    if (next === browseMode.current) return;
    browseMode.current = next;
    pending.current?.abort();
    setBrowse(next);
    setNotice('');
  }

  return <section className="orbit-agent-shell" id="orbit-dashboard" hidden={!active} aria-label="Orbit AI Dashboard">
    <header className="orbit-agent-header">
      <div className="orbit-agent-brand"><span aria-hidden="true">✦</span><strong>Orbit</strong></div>
      <div className="orbit-agent-navigation">
        {hasSession && <button type="button" onClick={onReopen}>Resume browser</button>}
        <button type="button" onClick={onWorkspace}>Workspaces</button>
      </div>
    </header>
    <div ref={transcript} className="orbit-agent-scroll" aria-label="Agent conversation">
      <div className="orbit-agent-content">
        {!turns.length && !request && <div className="orbit-agent-welcome">
          <h1>What do you want to explore?</h1>
          <div className="orbit-agent-examples">{examples.map(example => <button key={example.agent} type="button" onClick={() => { setDraft(example.prompt); input.current?.focus(); }}>
            <span>{example.agent}</span><strong>{example.prompt}</strong>
          </button>)}</div>
        </div>}
        {turns.map(turn => <article key={turn.id} className="orbit-agent-turn">
          <p className="orbit-agent-question">{turn.question}</p>
          <OrbitResults result={turn.result} onOpenSource={onOpenSource} />
        </article>)}
        {request && <article className="orbit-agent-turn" aria-busy="true">
          <p className="orbit-agent-question">{request.question}</p>
          <div className="orbit-agent-loading" role="status"><strong>{request.route.label}</strong><p>{partial || (browse === 'off' ? 'Preparing an on-device reply…' : 'Looking for sources…')}</p></div>
        </article>}
      </div>
    </div>
    <div className="orbit-agent-footer">
      {notice && <p className="orbit-agent-notice" role="status">{notice}</p>}
      {browse === 'off' && <div className="orbit-agent-model">
        <span>{modelStatus === 'ready' ? 'On-device AI is ready' : modelStatus === 'loading' ? progress || 'Loading model…' : `On-device model · ${TURBO_LITE_MODEL_DOWNLOAD_MB} MB on first use`}</span>
        {modelStatus === 'idle' && <button type="button" onClick={() => { void loadLocal().catch(error => { if (error.name !== 'AbortError') setNotice(error.message); }); }}>{modelCached ? 'Load saved model' : 'Load local model'}</button>}
        {modelStatus === 'loading' && <button type="button" onClick={() => loading.current?.abort()}>Cancel loading</button>}
      </div>}
      <form className="orbit-agent-form" aria-label="Ask Orbit" onSubmit={event => { event.preventDefault(); void submit(draft); }}>
        <label htmlFor="orbit-dashboard-query" className="orbit-visually-hidden">Ask or enter a website</label>
        <textarea ref={input} id="orbit-dashboard-query" rows="2" maxLength={MAX_PROMPT} placeholder="Ask a question or enter a website" value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(draft); }
        }} />
        <div className="orbit-agent-form-controls">
          <div className="orbit-browse-switch" role="group" aria-label="Browse Web">
            <span>Browse Web</span>
            <button type="button" aria-pressed={browse === 'auto'} onClick={() => changeBrowse('auto')}>Auto</button>
            <button type="button" aria-pressed={browse === 'off'} onClick={() => changeBrowse('off')}>Off</button>
          </div>
          {request ? <button type="button" className="orbit-send" onClick={() => pending.current?.abort()}>Stop</button> : <button type="submit" className="orbit-send" disabled={!draft.trim()}>Ask Orbit <span aria-hidden="true">↑</span></button>}
        </div>
      </form>
      <p className="orbit-agent-privacy">{browse === 'auto' ? 'Auto sends the search topic to public sources. Market quotes use the published daily close.' : 'Off answers on this device and skips web searches.'}</p>
    </div>
  </section>;
}

export function App() {
  const [dashboard, setDashboard] = useState(() => location.hash.toLowerCase() === '#orbit-dashboard');
  const [dock, setDock] = useState(readDock);
  const [dragging, setDragging] = useState(false);
  const [stacked, setStacked] = useState(() => matchMedia('(max-width: 740px)').matches);
  const outer = useRef(null);
  const pointer = useRef(null);
  const entry = dock.entries[dock.index];

  function openSource(value) {
    const item = sourceEntry(value);
    if (!item) return false;
    setDock(current => {
      if (current.entries[current.index]?.url === item.url) {
        const entries = current.entries.map((old, index) => index === current.index && item.excerpt ? item : old);
        return { ...current, entries, visible: true };
      }
      const entries = [...current.entries.slice(0, current.index + 1), item].slice(-MAX_DOCK_HISTORY);
      return { ...current, visible: true, entries, index: entries.length - 1 };
    });
    return true;
  }

  function move(delta) {
    setDock(current => ({ ...current, index: Math.max(0, Math.min(current.entries.length - 1, current.index + delta)) }));
  }

  function showDashboard() {
    if (location.hash.toLowerCase() !== '#orbit-dashboard') history.replaceState(null, '', `${location.pathname}${location.search}#orbit-dashboard`);
    setDashboard(true);
    requestAnimationFrame(() => document.querySelector('#orbit-dashboard-query')?.focus({ preventScroll: true }));
  }

  function showWorkspace() {
    setDashboard(false);
    if (location.hash.toLowerCase() === '#orbit-dashboard') history.replaceState(null, '', location.pathname + location.search);
  }

  useEffect(() => { save(DOCK_STORAGE, dock); }, [dock]);
  useEffect(() => {
    const breakpoint = matchMedia('(max-width: 740px)');
    const update = event => setStacked(event.matches);
    breakpoint.addEventListener('change', update);
    return () => breakpoint.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => {
    const open = event => openSource(event.detail);
    const updateHash = () => { if (location.hash.toLowerCase() === '#orbit-dashboard') showDashboard(); };
    window.addEventListener(SHOW_DASHBOARD, showDashboard);
    window.addEventListener(OPEN_SOURCE, open);
    window.addEventListener(ASK_DASHBOARD, showDashboard);
    window.addEventListener('hashchange', updateHash);
    return () => {
      window.removeEventListener(SHOW_DASHBOARD, showDashboard);
      window.removeEventListener(OPEN_SOURCE, open);
      window.removeEventListener(ASK_DASHBOARD, showDashboard);
      window.removeEventListener('hashchange', updateHash);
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

  const reopen = () => setDock(current => ({ ...current, visible: true }));

  function dividerKey(event) {
    const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    resize((dock.expanded ? 66 : dock.width) + direction * (dock.left ? 3 : -3));
  }

  return <div ref={outer} className="orbit-split" data-dock={dock.visible} data-left={dock.left} data-dragging={dragging} style={{ '--orbit-dock-size': `${dock.expanded ? 66 : dock.width}%` }}>
    <div className="orbit-split-primary">
      <div className="orbit-legacy" id="app" hidden={dashboard} />
      {!dashboard && entry && !dock.visible && <button type="button" className="orbit-return-source" onClick={reopen}>Resume browser</button>}
      <AgentDashboard active={dashboard} onOpenSource={openSource} onWorkspace={showWorkspace} hasSession={Boolean(entry && !dock.visible)} onReopen={reopen} />
    </div>
    <div className="orbit-divider" role="separator" aria-label="Resize browser pane" aria-orientation={stacked ? 'horizontal' : 'vertical'} aria-controls="orbit-remote-view" aria-valuemin={28} aria-valuemax={66} aria-valuenow={Math.round(dock.expanded ? 66 : dock.width)} tabIndex={dock.visible ? 0 : -1} aria-hidden={!dock.visible}
      onKeyDown={dividerKey} onPointerDown={event => { if (event.button !== 0) return; pointer.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); setDragging(true); }} onPointerMove={moveDivider} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} />
    <div className="orbit-split-remote" aria-hidden={!dock.visible} inert={!dock.visible}>
      {entry && <RemoteView entry={entry} onNavigate={openSource} onBack={() => move(-1)} onForward={() => move(1)} canBack={dock.index > 0} canForward={dock.index < dock.entries.length - 1}
        expanded={dock.expanded} onSwap={() => setDock(current => ({ ...current, left: !current.left }))} onExpand={() => setDock(current => ({ ...current, expanded: !current.expanded }))} onClose={() => setDock(current => ({ ...current, visible: false }))} />}
    </div>
  </div>;
}

export function mountOrbitApp(host) {
  const root = createRoot(host);
  flushSync(() => root.render(<App />));
  return {
    legacy: host.querySelector('#app'),
    show: () => window.dispatchEvent(new CustomEvent(SHOW_DASHBOARD)),
    ask: prompt => window.dispatchEvent(new CustomEvent(ASK_DASHBOARD, { detail: prompt })),
    open: value => {
      const source = sourceEntry(value);
      if (!source) return false;
      window.dispatchEvent(new CustomEvent(OPEN_SOURCE, { detail: source }));
      return true;
    },
  };
}
