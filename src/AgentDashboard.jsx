import React, { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { OrbitResults } from './OrbitResults.jsx';
import { agentById, rememberSearch } from './intent.js';
import { bindSearchField } from './search-field.js';
import { createTurboLite, getTurboLiteOfflineStatus, TURBO_LITE_MODEL_DOWNLOAD_MB } from './turbo-lite.js';
import { agentSystemPrompt } from './turbo-agents.js';
import { buildLocalContext } from './turbo-context.js';
import { chooseWorkflow, runWorkflow } from './workflows.js';
import { read, save } from './state.js';
import { icon } from './icons.js';

const DASHBOARD_STORAGE = 'orbit.agent-workspace.v1';
const MAX_PROMPT = 1200;
const MAX_TURNS = 16;
const examples = [
  { agent: 'TabManager', prompt: 'Summarize my open tabs', workflow: 'tabs' },
  { agent: 'Study', prompt: 'Help me study lunar eclipses for an exam', workflow: 'study' },
  { agent: 'Research', prompt: 'What is the James Webb Space Telescope?', workflow: 'research' },
];

function readDashboard() {
  const saved = read(DASHBOARD_STORAGE, null);
  const turns = Array.isArray(saved?.turns) ? saved.turns.filter(turn =>
    typeof turn?.id === 'string' && typeof turn.question === 'string' && typeof turn.result?.text === 'string') : [];
  return {
    browse: saved?.browse === 'off' ? 'off' : 'auto',
    draft: typeof saved?.draft === 'string' ? saved.draft.slice(0, MAX_PROMPT) : '',
    turns: turns.slice(-MAX_TURNS),
  };
}

function localHistory(turns) {
  return turns.filter(turn => turn.result.kind === 'local').flatMap(turn => [
    { role: 'user', text: turn.question }, { role: 'assistant', text: turn.result.text },
  ]);
}

class AnswerBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <div className="orbit-agent-notice" role="alert">This saved answer couldn’t be displayed. Try asking again.</div>
      : this.props.children;
  }
}

export function AgentDashboard({
  active, controller, snapshot, onOpenSource, openMany, onTab, onSelectSource, saveNote, notify,
  onWorkspace, onReopen, hasSession,
}) {
  const [saved] = useState(readDashboard);
  const [browse, setBrowse] = useState(saved.browse);
  const [draft, setDraft] = useState(saved.draft);
  const [turns, setTurns] = useState(saved.turns);
  const [workflow, setWorkflow] = useState('auto');
  const [request, setRequest] = useState(null);
  const [partial, setPartial] = useState(null);
  const [notice, setNotice] = useState('');
  const [modelStatus, setModelStatus] = useState('idle');
  const [progress, setProgress] = useState('');
  const [modelCached, setModelCached] = useState(false);
  const [spaceLabel, setSpaceLabel] = useState('');
  const form = useRef(null);
  const field = useRef(null);
  const input = useRef(null);
  const transcript = useRef(null);
  const pending = useRef(null);
  const model = useRef(null);
  const loading = useRef(null);
  const selectedAgent = agentById(workflow);

  useEffect(() => {
    save(DASHBOARD_STORAGE, { browse, draft, turns: turns.filter(turn => !turn.result.private) });
  }, [browse, draft, turns]);
  useEffect(() => {
    if (!active) {
      pending.current?.abort();
      field.current?.close();
      return;
    }
    const context = snapshot();
    setSpaceLabel(context.spaces.find(space => space.id === context.spaceId)?.label || '');
    let live = true;
    getTurboLiteOfflineStatus().then(status => { if (live) setModelCached(status.ready); });
    return () => { live = false; };
  }, [active]);
  useEffect(() => () => {
    pending.current?.abort();
    loading.current?.abort();
    model.current?.unload();
  }, []);
  useLayoutEffect(() => {
    const binding = bindSearchField(form.current, {
      onValue: setDraft, onAgent: id => setWorkflow(id || 'auto'),
    });
    field.current = binding;
    return () => binding.dispose();
  }, []);
  useLayoutEffect(() => { field.current?.setAgent(workflow); }, [workflow]);
  useLayoutEffect(() => {
    const panel = transcript.current;
    const newest = panel?.querySelector('.orbit-agent-turn:last-child');
    if (!newest || !active) return;
    // A new source pane reflows every earlier answer. Keep the question visible
    // during that transition, but stop following once the user starts scrolling.
    function align() {
      const difference = newest.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8;
      if (Math.abs(difference) > 1) panel.scrollTop += difference;
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(panel);
    observer.observe(newest);
    const events = new AbortController();
    const options = { signal: events.signal, passive: true };
    function release() {
      events.abort();
      observer.disconnect();
    }
    panel.addEventListener('wheel', release, options);
    panel.addEventListener('touchmove', release, options);
    panel.addEventListener('pointerdown', event => { if (event.target === panel) release(); }, options);
    panel.addEventListener('keydown', event => {
      if (['ArrowDown', 'ArrowUp', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) release();
    }, options);
    return release;
  }, [active, turns, request?.id]);

  async function loadLocal(signal) {
    if (model.current?.modelId) return;
    if (loading.current) throw new Error('The on-device model is still loading.');
    const job = new AbortController();
    loading.current = job;
    model.current ??= createTurboLite({ onProgress: report => setProgress(report.text || 'Loading on-device AI…') });
    setModelStatus('loading');
    setNotice('');
    try {
      await model.current.load({ signal: signal ? AbortSignal.any([signal, job.signal]) : job.signal });
      setModelStatus('ready');
      setModelCached(true);
    } catch (error) {
      setModelStatus('idle');
      throw error;
    } finally {
      loading.current = null;
    }
  }

  async function answerLocal(question, { signal, agent }, workspace, label) {
    if (!model.current?.modelId) {
      if (!modelCached) throw new Error('This question needs the on-device model. Choose Browse Web → Off and load it to continue.');
      await loadLocal(signal);
    }
    const mode = agent === 'study' ? 'study' : agent === 'stocks' ? 'business' : agent === 'build' ? 'build' : 'general';
    const context = buildLocalContext(localHistory(turns), question, { maxBytes: 2100, maxMessages: 7 });
    const space = workspace.spaces.find(item => item.id === workspace.spaceId);
    const count = space.tabs.length + workspace.webTabs.filter(tab => tab.spaceId === space.id).length;
    const system = agentSystemPrompt(mode) + ' Active space ' + space.label + ' has ' + count + ' tabs. Use concise headings and bullets when useful.';
    let text = '';
    return model.current.stream([{ role: 'system', content: system }, ...context], {
      signal, onChunk: delta => {
        if (signal.aborted) return;
        text += delta;
        setPartial({ kind: 'local', label, text, sources: [] });
      },
    });
  }

  function focus(next) {
    if (next) setWorkflow(next);
    setNotice('');
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }

  async function submit({ question: value, workflow: requested = workflow, source, previous }) {
    const question = typeof value === 'string' ? value.trim() : '';
    if (!question) return focus();
    if (question.length > MAX_PROMPT) { setNotice('Keep your question under 1,201 characters.'); return; }
    pending.current?.abort();
    const job = new AbortController();
    pending.current = job;
    const { signal } = job;
    const context = snapshot();
    const next = source ? 'summarize' : chooseWorkflow(question, requested);
    const label = agentById(next)?.name || 'Turbo AI';
    const id = crypto.randomUUID();
    setRequest({ id, question, label, steps: ['Preparing your question'] });
    setWorkflow(requested);
    setPartial(null);
    setNotice('');
    setDraft('');
    field.current?.close();
    const onStep = step => {
      if (signal.aborted) return;
      setRequest(current => current?.id === id && current.steps.at(-1) !== step
        ? { ...current, steps: [...current.steps, step].slice(-3) } : current);
    };
    try {
      const result = await runWorkflow(question, {
        workflow: next, context, source, previous: previous ?? turns.at(-1), browse, signal,
        answerLocal: (prompt, options) => answerLocal(prompt, options, context, label),
        localReady: Boolean(model.current?.modelId || modelCached), onStep,
        onPartial: value => { if (!signal.aborted) setPartial(value); },
      });
      if (signal.aborted) return;
      if (!result.private && browse === 'auto' && result.kind !== 'address' && !source) rememberSearch(question, next);
      const turn = { id, question, workflow: next, spaceId: context.spaceId, result,
        retrySource: source && result.kind === 'unavailable' ? source : undefined };
      setTurns(items => [...items, turn].slice(-MAX_TURNS));
      if (browse === 'auto' && result.kind !== 'unavailable' && !result.private) {
        const first = result.kind === 'address' ? result.reader : result.sources?.[0];
        if (first) openMany([first], context.spaceId);
      }
    } catch (error) {
      if (!signal.aborted) {
        setNotice(error.name === 'TimeoutError' ? 'The request timed out. Try again.' : error.message || 'The agent could not finish. Try again.');
        setDraft(text => text || question);
      }
    } finally {
      if (pending.current === job) {
        pending.current = null;
        setRequest(null);
        setPartial(null);
        if (signal.aborted) setDraft(text => text || question);
        if (!document.activeElement || document.activeElement === document.body) input.current?.focus({ preventScroll: true });
      }
    }
  }

  useImperativeHandle(controller, () => ({ focus, ask: submit }));
  function changeBrowse(next) {
    if (next === browse) return;
    pending.current?.abort();
    setBrowse(next);
    setNotice('');
  }

  return <section className="orbit-agent-shell" id="orbit-dashboard" hidden={!active} aria-label="Orbit AI Dashboard">
    <header className="orbit-agent-header">
      <div className="orbit-agent-brand"><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon('orbit', 19) }} />
        <strong>Orbit</strong><small>{spaceLabel}</small></div>
      <div className="orbit-agent-navigation">
        {hasSession && <button type="button" onClick={onReopen}>Resume browser</button>}
        <button type="button" onClick={onWorkspace}>Workspaces</button>
      </div>
    </header>
    <div ref={transcript} className="orbit-agent-scroll" aria-label="Agent conversation">
      <div className="orbit-agent-content">
        {!turns.length && !request && <div className="orbit-agent-welcome">
          <h1>{workflow === 'research' ? 'Search with sources' : 'Ask Turbo AI'}</h1>
          <div className="orbit-agent-examples">{examples.map(example => <button key={example.agent} type="button"
            onClick={() => { setDraft(example.prompt); focus(example.workflow); }}>
            <span>@{example.agent}</span><strong>{example.prompt}</strong>
          </button>)}</div>
        </div>}
        {turns.map(turn => <article key={turn.id} className="orbit-agent-turn">
          <p className="orbit-agent-question">{turn.question}</p>
          <AnswerBoundary>
            <OrbitResults result={turn.result} question={turn.question}
              onOpenSource={onOpenSource} onSelectSource={onSelectSource} onTab={onTab}
              onOpenAll={sources => openMany(sources, turn.spaceId)}
              onSave={sources => saveNote({ question: turn.question, text: turn.result.text, sources, spaceId: turn.spaceId })}
              notify={notify} onFollowUp={choice => submit({ ...choice, previous: turn })}
              onRetry={() => submit({ question: turn.question, workflow: turn.workflow, source: turn.retrySource })} />
          </AnswerBoundary>
        </article>)}
        {request && <article className="orbit-agent-turn" aria-busy="true">
          <p className="orbit-agent-question">{request.question}</p>
          <div className="orbit-agent-loading" role="status">
            <strong>{request.label}</strong>
            <ol>{request.steps.map((step, index) => <li key={index} data-current={index === request.steps.length - 1}>{step}</li>)}</ol>
          </div>
          {partial && <OrbitResults result={partial} onOpenSource={onOpenSource} streaming />}
        </article>}
      </div>
    </div>
    <div className="orbit-agent-footer">
      {notice && <p className="orbit-agent-notice" role="status">{notice}</p>}
      {browse === 'off' && <div className="orbit-agent-model">
        <span>{modelStatus === 'ready' ? 'On-device AI is ready' : modelStatus === 'loading' ? progress || 'Loading on-device AI…' : 'On-device model · ' + TURBO_LITE_MODEL_DOWNLOAD_MB + ' MB on first use'}</span>
        {modelStatus === 'idle' && <button type="button" onClick={() => { void loadLocal().catch(error => { if (error.name !== 'AbortError') setNotice(error.message); }); }}>{modelCached ? 'Load saved model' : 'Load local model'}</button>}
        {modelStatus === 'loading' && <button type="button" onClick={() => loading.current?.abort()}>Cancel loading</button>}
      </div>}
      <form ref={form} className="orbit-agent-form" aria-label="Ask Orbit" onSubmit={event => { event.preventDefault(); if (!request) void submit({ question: draft }); }}>
        <label htmlFor="orbit-dashboard-query" className="orbit-visually-hidden">Ask or enter a website</label>
        <div className="orbit-agent-input">
          <span data-agent-pill="" hidden />
          <textarea ref={input} id="orbit-dashboard-query" rows="2" maxLength={MAX_PROMPT}
            placeholder={selectedAgent?.detail || 'Ask a question or enter a website'} value={draft} onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!request) void submit({ question: draft });
              }
            }} />
        </div>
        <div className="orbit-agent-form-controls">
          <button type="button" className="orbit-mention" aria-label="Choose a TurboAgent" title="Choose a TurboAgent (@)" data-mention="">@</button>
          <div className="orbit-browse-switch" role="group" aria-label="Browse Web">
            <span>Browse Web</span>
            <button type="button" aria-pressed={browse === 'auto'} onClick={() => changeBrowse('auto')}>Auto</button>
            <button type="button" aria-pressed={browse === 'off'} onClick={() => changeBrowse('off')}>Off</button>
          </div>
          {request ? <button key="stop" type="button" className="orbit-send" onClick={event => {
            event.preventDefault();
            pending.current?.abort();
          }}>Stop</button> :
            <button key="ask" type="submit" className="orbit-send" disabled={!draft.trim()}>Ask Orbit <span aria-hidden="true">↑</span></button>}
        </div>
      </form>
      <p className="orbit-agent-privacy">{browse === 'auto' ? 'Auto looks up public topics online. Tab and note searches stay on this device.' : 'Off uses only this device.'}</p>
    </div>
  </section>;
}
