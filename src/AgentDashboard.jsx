import React, { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { OrbitResults } from './OrbitResults.jsx';
import { evidenceAnswer, evidenceRequest, reviewedText } from './citation-evidence.js';
import { chatStorage, chatVersions, reconcileChats } from './chat-storage.js';
import { MeaningControl, useMeaning } from './MeaningControl.jsx';
import { MemoryControl } from './MemoryControl.jsx';
import { memoryCommandAnswer, assistantMemoryPrompt } from './memory.js';
import { recallAnswer } from './recall.js';
import { modelRequest, hasCredentials, isPrivatePrompt, privacyNotice, retainedTurn } from './private-input.js';
import { studyCoachAnswer } from './study-coach.js';
import { learningCommand } from './learning-commands.js';
import { explainMistake } from './mistake-explainer.js';
import { reviewSession } from './review-session.js';
import { noteSearchAnswer } from './note-search.js';
import { noteAiAnswer } from './note-ai.js';
import { boardAiAnswer, boardAiRequest } from './board-ai.js';
import { studyReportAnswer } from './study-report.js';
import { helpAnswer } from './help.js';
import { highlightQuiz, highlightRecallAnswer } from './highlight-recall.js';
import { noteQuiz } from './note-quiz.js';
import { chatFileName, chatTranscript } from './chat-export.js';
import { previousAnswer, replyAnnouncement, replyState } from './reply-state.js';
import { agentById, chooseWorkflow, rememberSearch } from './intent.js';
import { bindSearchField } from './search-field.js';
import { localModel, modelPresentation } from './local-model.js';
import { LocalModelControl } from './LocalModelControl.jsx';
import { read, save } from './state.js';
import { searchVisit } from './search-request.js';
import { setSessionBrowse } from './web-search.js';
import { canPersist, featureEnabled } from './privacy.js';
import { icon } from './icons.js';
import { planCoordinator, updateCoordinatorStep } from './agent-plan.js';
import { agentSystemById } from './agent-system.js';

const DASHBOARD_STORAGE = 'orbit.agent-workspace.v1';
const TRANSCRIPT_VIEW = 'orbit.agent-position.v1';
const MAX_PROMPT = 1200;
const MAX_TURNS = 16;
const networkAllowed = () => featureEnabled('ai');
function watchPrivacy(listener) {
  window.addEventListener('orbit:privacy-change', listener);
  return () => window.removeEventListener('orbit:privacy-change', listener);
}
const pagePrompts = ['Key points', 'Quiz me', 'Make a 15-minute plan'];
const examples = [
  { agent: 'TabManager', prompt: 'Summarize my open tabs', workflow: 'tabs' },
  { agent: 'Study', prompt: 'Quiz me on my Study notes', workflow: 'study' },
  { agent: 'Research', prompt: 'Compare Earth and Mars', workflow: 'research' },
  { agent: 'Coordinator', prompt: 'Research renewable energy, compare the options, fact-check the findings, and create a presentation outline.', workflow: 'auto' },
];

function normalizeDashboard(saved) {
  const turns = Array.isArray(saved?.turns) ? saved.turns.filter(turn =>
    typeof turn?.id === 'string' && retainedTurn(turn)) : [];
  return {
    browse: saved?.browse === 'off' ? 'off' : 'auto',
    draft: typeof saved?.draft === 'string' && !isPrivatePrompt(saved.draft) ? saved.draft.slice(0, MAX_PROMPT) : '',
    workflow: (agentById(saved?.workflow) || ['ask', 'auto'].includes(saved?.workflow)) ? saved.workflow : 'auto',
    turns: turns.slice(-MAX_TURNS),
  };
}

function localHistory(turns) {
  return turns.filter(turn => turn.result.kind === 'local' && (!turn.result.private || turn.result.onDevice) &&
    !isPrivatePrompt(turn.question) && replyState(turn.result) === 'complete').flatMap(turn => [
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

// Live progress from real callbacks only. The current operation stays active
// until the next one starts or the request ends.
function RequestProgress({ request }) {
  const operations = Array.isArray(request.operations) ? request.operations : [];
  const active = [...operations].reverse().find(operation => operation.status === 'active');
  const failed = operations.find(operation => operation.status === 'failed');
  const completed = operations.filter(operation => operation.status === 'done');
  return <div className="orbit-agent-loading" role="status" data-failed={request.failed ? 'true' : undefined}>
    <strong>{request.label}</strong>
    <p className="orbit-agent-progress">
      {failed ? 'Stopped at: ' + failed.text : active ? 'Now: ' + active.text : completed.length ? 'Finishing the answer' : 'Starting'}
      {completed.length > 0 && <span> · {completed.length} {completed.length === 1 ? 'operation done' : 'operations done'}</span>}
    </p>
    {request.steps.length > 1 && <ol className="orbit-agent-progress-steps">
      {request.steps.map((step, index) => <li key={index} data-current={index === request.steps.length - 1}>{step}</li>)}
    </ol>}
    {completed.length > 1 && <details className="orbit-agent-operations">
      <summary>{completed.length} completed operations</summary>
      <ol>{completed.map((operation, index) => <li key={index}>{operation.text}</li>)}</ol>
    </details>}
  </div>;
}

function webAlternative(question, result) {
  if (result.kind !== 'unavailable' || result.agent !== 'browser' || result.private || result.followup ||
      !['no-results', 'timeout', 'network', 'invalid-response', 'response-too-large', 'interrupted',
        'rate-limit', 'search-unavailable', 'query-too-long'].includes(result.error?.code)) return null;
  return searchVisit(question, read('orbit.settings', {})?.engine);
}

// Completed answers are immutable. Typing a draft or streaming a new reply
// should not rebuild every list, source card and quiz in the previous turns.
// Event handlers read the last committed composer state, including retries.
const FinishedTurn = React.memo(function FinishedTurn({ turn, browse, actions }) {
  const alternative = browse === 'auto' && !turn.retryScope && !turn.retrySource && webAlternative(turn.question, turn.result);
  return <article data-turn={turn.id} data-outcome={replyState(turn.result)} className="orbit-agent-turn">
    <p className="orbit-agent-question">{turn.question}</p>
    {turn.result.private && <p className="orbit-agent-not-saved">Not saved on this device. It clears when you reload.</p>}
    {Array.isArray(turn.activity) && turn.activity.length > 1 && <details className="orbit-agent-activity">
      <summary>{turn.activity.length} activity updates</summary>
      <ol>{turn.activity.map((step, i) => <li key={i}>{String(step)}</li>)}</ol>
    </details>}
    <AnswerBoundary>
      <OrbitResults result={turn.result} question={turn.question}
        onWebSearch={alternative ? () => actions.current.onOpenSource(alternative) : undefined}
        onOpenSource={(...args) => actions.current.onOpenSource(...args)}
        onSelectSource={(...args) => actions.current.onSelectSource(...args)}
        onTab={(...args) => actions.current.onTab(...args)}
        onOpenAll={sources => actions.current.openMany(sources, turn.spaceId)}
        onSave={(sources, destination, text) => {
          const saved = actions.current.saveNote({ question: turn.question, text: text || turn.result.text, sources, spaceId: turn.spaceId, destination, result: turn.result });
          if (saved && destination !== 'notes') actions.current.onWorkspace();
          return saved;
        }}
        onEditStep={(index, text) => actions.current.editTurnResult(turn.id, result => updateCoordinatorStep(result, index, text))}
        notify={(...args) => actions.current.notify?.(...args)} onFollowUp={choice => actions.current.submit({ ...choice, previous: turn })}
        onExpandPage={turn.expand && (turn.expand === 'local' || browse === 'auto') ? () => actions.current.submit({
          question: turn.question, workflow: turn.workflow, scope: { ...turn.retryScope, selection: '' },
          previous: null, expandPage: true,
        }) : undefined}
        onRetry={() => actions.current.submit({ question: turn.question, workflow: turn.workflow, source: turn.retrySource,
          fromComposer: actions.current.draft === turn.question && !turn.retryScope,
          scope: turn.retryScope, previous: actions.current.turns.find(item => item.id === turn.retryFrom) || null })} />
    </AnswerBoundary>
  </article>;
});

export function AgentDashboard({
  active, controller, snapshot, activeSpace, onOpenSource, openMany, onTab, onSelectSource, saveNote, notify,
  onWorkspace, onReopen, hasSession, preparePage, onReady,
}) {
  const [storage] = useState(() => chatStorage(DASHBOARD_STORAGE, normalizeDashboard));
  const saved = storage.initial;
  const persisted = useRef(saved);
  const lastComposer = useRef(saved);
  const [browseChoice, setBrowse] = useState(saved.browse);
  const allowOnline = React.useSyncExternalStore(watchPrivacy, networkAllowed);
  const browse = allowOnline ? browseChoice : 'off';
  const [draft, setDraft] = useState(() => canPersist('orbit.turbo.drafts.v1') ? saved.draft : '');
  const [turns, setTurns] = useState(saved.turns);
  const [workflow, setWorkflow] = useState(saved.workflow);
  const [request, setRequest] = useState(null);
  const [partial, setPartial] = useState(null);
  const [notice, setNotice] = useState('');
  const [pageScope, setPageScope] = useState(null);
  const savedDraft = useRef(null);
  const form = useRef(null);
  const field = useRef(null);
  const input = useRef(null);
  const transcript = useRef(null);
  const anchor = useRef(null);
  const [resumeVersion, setResumeVersion] = useState(0);
  const firstLayout = useRef(true);
  const pending = useRef(null);
  const selectedAgent = agentById(workflow);
  const meaning = useMeaning();

  // The dashboard can load after the page. Replay early calls to its handle.
  useEffect(() => { onReady?.(); }, [onReady]);

  // A long transcript makes the saved record large, so typing must not write it
  // on every key. The draft goes in after a short pause and on leaving the page.
  const latest = useRef({});
  latest.current = { browse: browseChoice, draft, workflow, turns, pageScope };
  const draftTimer = useRef(null);
  const saveFailed = useRef(false);
  function receiveChanges() {
    const fresh = storage.changes();
    if (!fresh) return;
    const current = latest.current.turns;
    const versions = chatVersions(persisted.current.turns);
    const merged = reconcileChats(current, versions, fresh.turns);
    persisted.current = fresh;
    if (merged === current) return;
    if (pending.current && current.some(turn => versions.has(turn.id) && !merged.includes(turn))) {
      pending.current.abort();
    }
    const next = merged.sort((a, b) => (a.when || 0) - (b.when || 0)).slice(-MAX_TURNS);
    latest.current = { ...latest.current, turns: next };
    setTurns(next);
    if (!next.length) setConfirmClear(false);
  }
  function writeDashboard(clear = false) {
    clearTimeout(draftTimer.current);
    draftTimer.current = null;
    if (!canPersist(DASHBOARD_STORAGE)) return false;
    receiveChanges();
    const { browse, draft, workflow, turns, pageScope } = latest.current;
    const composer = pageScope ? savedDraft.current : { draft, workflow };
    const fields = { browse, workflow: composer?.workflow ?? workflow,
      draft: isPrivatePrompt(composer?.draft) ? '' : composer?.draft || '' };
    const next = { ...persisted.current, turns: clear ? [] : turns.filter(retainedTurn) };
    // An idle tab must not replace another tab's more recent composer settings.
    for (const key of Object.keys(fields)) {
      if (key === 'draft' && !canPersist('orbit.turbo.drafts.v1')) continue;
      if (fields[key] !== lastComposer.current[key]) next[key] = fields[key];
    }
    if (clear && !pageScope && canPersist('orbit.turbo.drafts.v1')) fields.draft = next.draft = '';
    if (!storage.write(next)) return false;
    persisted.current = next;
    lastComposer.current = fields;
    return true;
  }
  function storeDashboard() {
    const success = writeDashboard();
    if (!success && !saveFailed.current && canPersist(DASHBOARD_STORAGE)) notify?.('Chat changes could not be saved. Check site storage.', 'error');
    saveFailed.current = !success;
  }
  useEffect(() => { storeDashboard(); }, [browseChoice, workflow, turns, pageScope]);
  useEffect(() => {
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(storeDashboard, 300);
    return () => clearTimeout(draftTimer.current);
  }, [draft]);
  useEffect(() => {
    const sync = event => {
      if (event.key === DASHBOARD_STORAGE || event.key === null) receiveChanges();
    };
    window.addEventListener('storage', sync);
    window.addEventListener('pagehide', storeDashboard);
    window.addEventListener('blur', storeDashboard);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('pagehide', storeDashboard);
      window.removeEventListener('blur', storeDashboard);
      storeDashboard();
    };
  }, []);

  // Tell a screen reader that a new answer is ready. The transcript itself must
  // not be a live region: streamed chunks would be read one at a time.
  const [announce, setAnnounce] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  // Auto browse can ask for the on-device model, so the model row must show then too.
  const [needsModel, setNeedsModel] = useState(false);
  const cancelClear = useRef(null);
  useEffect(() => {
    if (confirmClear) cancelClear.current?.focus({ preventScroll: true });
  }, [confirmClear]);
  useEffect(() => {
    if (!active) {
      pending.current?.abort();
      field.current?.close();
      setConfirmClear(false);
      setNeedsModel(false);
      return;
    }
    // Prepare the question engine only when the user opens the dashboard.
    // A later submit can retry if the connection drops during this preload.
    void import('./workflows.js').catch(() => {});
    return localModel.refreshAfterPaint();
  }, [active]);
  useEffect(() => () => pending.current?.abort(), []);
  useLayoutEffect(() => {
    const binding = bindSearchField(form.current, {
      onValue: setDraft, onAgent: id => setWorkflow(id || 'auto'),
    });
    field.current = binding;
    return () => binding.dispose();
  }, []);
  useLayoutEffect(() => { field.current?.setAgent(workflow); }, [workflow]);

  function position() {
    const panel = transcript.current;
    if (!panel?.clientHeight) return anchor.current;
    const top = panel.getBoundingClientRect().top;
    const visible = Array.from(panel.querySelectorAll('[data-turn]')).find(turn => turn.getBoundingClientRect().bottom > top);
    return visible ? { id: visible.dataset.turn, offset: top - visible.getBoundingClientRect().top } : null;
  }

  useLayoutEffect(() => {
    if (!active) return;
    const panel = transcript.current;
    const remember = () => {
      if (!panel.clientHeight) return;
      anchor.current = position();
      save(TRANSCRIPT_VIEW, anchor.current);
    };
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(remember, 130);
    };
    panel.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('pagehide', remember);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', remember);
      panel.removeEventListener('scroll', schedule);
    };
  }, [active]);

  useLayoutEffect(() => {
    const panel = transcript.current;
    const newest = panel?.querySelector('.orbit-agent-turn:last-child');
    if (!newest || !active) return;
    const saved = firstLayout.current && !request ? read(TRANSCRIPT_VIEW, null) : anchor.current;
    firstLayout.current = false;
    const target = saved && !request && Number.isFinite(saved.offset)
      ? Array.from(panel.querySelectorAll('[data-turn]')).find(turn => turn.dataset.turn === saved.id) : null;
    // Preserve a saved position. For a fresh turn, leave room for the first
    // lines of the answer even if the keyboard or a source pane shrinks the
    // viewport. Stop following once the user starts scrolling.
    function align() {
      const bounds = panel.getBoundingClientRect();
      let difference = (target || newest).getBoundingClientRect().top - bounds.top + (target ? saved.offset : -8);
      const result = !target && newest.querySelector('.orbit-results');
      if (result) {
        const space = Math.min(120, Math.max(0, bounds.height - 8));
        difference = Math.max(difference, result.getBoundingClientRect().top - bounds.bottom + space);
      }
      if (Math.abs(difference) > 1) panel.scrollTop += difference;
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(panel);
    observer.observe(target || newest);
    const events = new AbortController();
    const options = { signal: events.signal, passive: true };
    function release() {
      events.abort();
      observer.disconnect();
    }
    panel.addEventListener('wheel', release, options);
    panel.addEventListener('touchmove', release, options);
    panel.addEventListener('pointerdown', event => {
      if (event.target === panel || event.target.closest('button, input, a, summary')) release();
    }, options);
    panel.addEventListener('keydown', event => {
      if (['ArrowDown', 'ArrowUp', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) release();
    }, options);
    return release;
  }, [active, turns, request?.id, resumeVersion]);

  async function answerLocal(question, { signal, agent }, workspace, label) {
    // The on-device prompt parts are not needed to draw the screen, so they load here.
    const [{ localPrompt, wantsWorkspace }, { localInventory }] = await Promise.all([
      import('./local-prompt.js'), import('./workspace-answers.js'),
    ]);
    signal.throwIfAborted();
    const context = localPrompt({
      history: localHistory(turns), question, agent, kind: localModel.snapshot().kind,
      memory: assistantMemoryPrompt(question), reference: wantsWorkspace(question) ? localInventory(workspace, question) : '',
    });
    let text = '';
    // Draw at most once per frame. A fast model can send many tiny chunks, and
    // one state update for each would repaint the whole transcript.
    let frame = 0;
    const paint = () => {
      frame = 0;
      if (signal.aborted) return;
      setPartial({ kind: 'local', label, text, sources: [] });
    };
    signal.addEventListener('abort', () => { if (frame) cancelAnimationFrame(frame); frame = 0; }, { once: true });
    try {
      return await localModel.stream(context, {
        signal, onChunk: delta => {
          if (signal.aborted) return;
          text += delta;
          if (!frame) frame = requestAnimationFrame(paint);
        },
      });
    } finally {
      if (frame) cancelAnimationFrame(frame);
    }
  }

  function focus(next) {
    if (next) setWorkflow(next);
    setNotice('');
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }

  function attachPage(tab, selection) {
    pending.current?.abort();
    if (!pageScope) savedDraft.current = { draft, workflow };
    setDraft('');
    setPageScope({ title: tab.title, spaceId: tab.spaceId, tabId: tab.id, url: tab.url, selection });
    focus('auto');
  }

  function detachPage() {
    if (!pageScope) return;
    setPageScope(null);
    setDraft(savedDraft.current?.draft || '');
    setWorkflow(savedDraft.current?.workflow || 'auto');
    savedDraft.current = null;
  }

  // Every local answer ends the same way: add the turn, clear the busy state,
  // clear a sent draft and close the mention menu.
  function finishLocalTurn({ question, workflow: kind, spaceId, result, fromComposer }) {
    pending.current = null;
    setAnnounce(replyAnnouncement(result));
    setTurns(items => [...items, { id: crypto.randomUUID(), when: Date.now(), question, workflow: kind, spaceId, result, activity: [] }].slice(-MAX_TURNS));
    setRequest(null);
    setPartial(null);
    setNotice('');
    setNeedsModel(false);
    if (fromComposer && replyState(result) !== 'unavailable') setDraft('');
    field.current?.close();
    // A saved reading place would hide this new answer below the fold.
    anchor.current = null;
  }

  async function submit({ question: value, workflow: requested = workflow, source, previous, fromComposer = false, scope, expandPage = false, webFallback = false }) {
    const question = typeof value === 'string' ? value.trim() : '';
    if (!question) return focus();
    setAnnounce('');
    const direct = modelRequest(question);
    if (direct !== null && (!direct || isPrivatePrompt(question))) {
      setNotice(!direct ? 'Add a prompt after /model.' : 'Remove /model for memory or private commands.');
      return;
    }
    if (direct !== null && (scope || fromComposer && pageScope || source)) {
      setNotice('Detach the page before asking the on-device model directly.');
      return;
    }
    const complete = previous === undefined ? previousAnswer(turns) : previous;
    // "Double it" must not silently jump back over an invalid or interrupted
    // calculation. A follow-up button can still target a specific older turn.
    const prior = previous === undefined && complete?.result?.calculation && complete !== turns.at(-1)
      ? undefined : complete;
    if (hasCredentials(question)) { setNotice(privacyNotice); return; }
    if (question.length > MAX_PROMPT) { setNotice('Keep your question under 1,201 characters.'); return; }
    // Local memory commands never reach a model or network provider.
    const privateAnswer = memoryCommandAnswer(question) ?? recallAnswer(question);
    if (privateAnswer) {
      pending.current?.abort();
      finishLocalTurn({ question, workflow, spaceId: activeSpace().id, result: privateAnswer, fromComposer });
      if (privateAnswer.label === 'Memory') window.dispatchEvent(new Event('orbit-memory-change'));
      return;
    }
    if (isPrivatePrompt(question)) { setNotice('Add a word or phrase to your memory command.'); return; }
    // A numbered request refers to the visible answer. Repeated requests
    // keep the original numbering, even after a clarification or reload.
    if (!scope && !pageScope && !source && evidenceRequest(question)) {
      const priorTurn = previous === undefined ? turns.at(-1) : previous;
      const target = priorTurn?.result?.evidenceReply
        ? turns.find(item => item.id === priorTurn.result.evidenceOf) : priorTurn;
      const result = evidenceAnswer(question, target?.result);
      pending.current?.abort();
      finishLocalTurn({ question, workflow: 'research', spaceId: activeSpace().id,
        result: { ...result, evidenceOf: target?.id }, fromComposer });
      return;
    }
    // Learning commands read the saved quiz record on this device. Teach Me
    // without saved passages continues in the Teach workflow.
    const learningAnswer = direct === null && !scope && !pageScope
      ? studyCoachAnswer(question) ?? learningCommand(question, { previousSources: prior?.result?.sources || [] }) : null;
    if (learningAnswer) {
      pending.current?.abort();
      finishLocalTurn({ question, workflow: 'study', spaceId: activeSpace().id, result: learningAnswer, fromComposer });
      return;
    }
    if (/^teach me\b/i.test(question)) requested = 'teach';
    // Local answers from saved data: Canvas boards, chat recall and study
    // coaching. With search by meaning on, note topic questions use the
    // workspace ranker.
    const localRequest = direct === null && !scope && !pageScope;
    const board = localRequest && boardAiRequest(question);
    const boardAnswer = board ? boardAiAnswer(question, {
      spaces: board.mode === 'tabs' ? snapshot().spaces : [], previousTurn: prior,
    }) : null;
    const localAssistant = localRequest ? boardAnswer ?? helpAnswer(question) ?? noteAiAnswer(question) ?? highlightRecallAnswer(question) ?? noteQuiz(question) ?? highlightQuiz(question) ?? reviewSession(question) ?? explainMistake(question) ?? noteSearchAnswer(question, { semantic: meaning.enabled }) ?? studyReportAnswer(question) : null;
    if (localAssistant) {
      pending.current?.abort();
      finishLocalTurn({ question, workflow: 'auto', spaceId: activeSpace().id, result: localAssistant, fromComposer });
      if (localAssistant.boardId) {
        onWorkspace?.();
        setTimeout(() => window.dispatchEvent(new CustomEvent('orbit-open-board', { detail: { id: localAssistant.boardId } })), 40);
      }
      return;
    }
    // Save the previous answer or plan straight into Notes or Canvas.
    const saveCommand = /^(?:save|send|add|put|store)\b[^?.!]{0,40}\b(?:to|into|in|on)\s+(?:my\s+|the\s+)?(canvas|notes?)\b/i.exec(question);
    if (saveCommand) {
      pending.current?.abort();
      const priorTurn = prior;
      const destination = saveCommand[1].toLowerCase().startsWith('canvas') ? 'canvas' : 'notes';
      const place = destination === 'canvas' ? 'Canvas' : 'Notes';
      let saved = null;
      const result = priorTurn?.result && typeof saveNote === 'function'
        ? (saved = saveNote({ question: priorTurn.question, text: reviewedText(priorTurn.result) || '', sources: priorTurn.result.sources || [],
            spaceId: priorTurn.spaceId, destination, result: priorTurn.result }), null) : null;
      const confirmation = saved
        ? { kind: 'local', label: place, agent: 'tabs', heading: 'Saved to ' + place, private: true, sources: [],
            text: 'Saved the previous answer' + (priorTurn?.question ? ' (“' + priorTurn.question.slice(0, 80) + '”)' : '') + ' to ' + place + '.' +
              (destination === 'canvas' ? ' Open Canvas to arrange the cards.' : ' Open Notes to read or edit it.') }
        : { kind: 'unavailable', label: place, agent: 'tabs', heading: 'Nothing to save yet', private: true, sources: [],
            text: 'Ask for a plan or answer first, then say “Save that plan to Canvas” or “Save that to Notes”.' };
      finishLocalTurn({ question, workflow: 'tabs', spaceId: priorTurn?.spaceId || activeSpace().id, result: confirmation, fromComposer });
      if (saved && destination === 'canvas') onWorkspace?.();
      return;
    }
    const target = scope || (fromComposer ? pageScope : null);
    const coordinatorSteps = direct === null && !target && !source ? planCoordinator(question) : null;
    pending.current?.abort();
    const job = new AbortController();
    pending.current = job;
    const { signal } = job;
    let context = snapshot();
    if (!target && !previous && pageScope) detachPage();
    const next = direct !== null ? 'ask' : source ? 'summarize' : chooseWorkflow(question, requested, context);
    const label = direct !== null ? 'On-device model' : coordinatorSteps ? 'Coordinator' : agentById(next)?.name || 'Turbo AI';
    const id = crypto.randomUUID();
    anchor.current = null;
    setRequest({ id, question, label, agents: agentSystemById(next)?.name || label,
      steps: [coordinatorSteps ? 'Coordinator · Preparing steps' : 'Preparing your question'], operations: [] });
    if (fromComposer) setWorkflow(requested);
    else if (!previous && !draft && !pageScope) setWorkflow(requested);
    setPartial(null);
    setNotice('');
    setNeedsModel(false);
    if (fromComposer) setDraft('');
    field.current?.close();
    const activity = [];
    // Record every real operation with its own timestamps. A step becomes done
    // only when the next one starts, so the panel never claims false progress.
    const onStep = step => {
      if (signal.aborted) return;
      const text = String(step);
      if (!activity.includes(text) && activity.length < 40) activity.push(text);
      const now = Date.now();
      setRequest(current => {
        if (!current || current.id !== id || current.steps.at(-1) === text) return current;
        const operations = (current.operations || []).map(operation => operation.status === 'active'
          ? { ...operation, status: 'done', endedAt: now } : operation);
        operations.push({ text, status: 'active', startedAt: now });
        return { ...current, steps: [...current.steps, text].slice(-3), operations: operations.slice(-40) };
      });
    };
    try {
      const { runWorkflow, runCoordinator } = await import('./workflows.js');
      signal.throwIfAborted();
      if (expandPage && target) {
        if (browse === 'auto') {
          onStep('Opening the public Reader page');
          await preparePage(target, signal);
          signal.throwIfAborted();
          context = snapshot();
        }
        if (pageScope?.tabId === target.tabId && pageScope.url === target.url) setPageScope(target);
      }
      const workflowOptions = {
        workflow: next, context, source, previous: prior, browse, signal, pageScope: target,
        semantic: meaning.ranker(signal, onStep),
        answerLocal: (prompt, options) => answerLocal(prompt, options, context, label),
        localReady: localModel.snapshot().status === 'ready' || modelPresentation(localModel.snapshot()).canAutoLoad, onStep,
        onPartial: value => { if (!signal.aborted) setPartial(value); },
      };
      const result = coordinatorSteps
        ? await runCoordinator(coordinatorSteps, {
          runWorkflow, context, previous: prior, browse, signal, pageScope: target,
          semantic: workflowOptions.semantic, answerLocal: workflowOptions.answerLocal,
          localReady: workflowOptions.localReady, onStep,
        })
        : await runWorkflow(question, workflowOptions);
      if (signal.aborted) return;
      const status = replyState(result);
      // Only a public question submitted from a browser search field can
      // switch to web results automatically. Do not forward any chat context.
      if (webFallback && !fromComposer && !source && !target && !coordinatorSteps && !pageScope &&
          browse === 'auto' && location.hash === '#orbit-dashboard' && !document.hidden) {
        const alternative = webAlternative(question, result);
        if (alternative && onOpenSource(alternative)) {
          onWorkspace();
          return;
        }
      }
      if (status === 'unavailable' && result.kind !== 'unavailable') throw new Error('No answer was returned. Try again.');
      if (status === 'complete' && !result.private && browse === 'auto' && result.kind !== 'address' && !source && !target && canPersist(DASHBOARD_STORAGE)) rememberSearch(question, next);
      if (status === 'unavailable' && fromComposer) setDraft(text => text || question);
      setAnnounce(replyAnnouncement(result));
      const attached = target && context.webTabs.find(tab => tab.id === target.tabId && tab.url === target.url);
      const turn = { id, when: Date.now(), question, workflow: next, spaceId: context.spaceId,
        result: canPersist(DASHBOARD_STORAGE) ? result : { ...result, private: true }, activity,
        expand: result.kind === 'unavailable' && !expandPage && attached &&
          (target.selection || !attached.paragraphs?.length) ? (attached.paragraphs?.length ? 'local' : 'public') : undefined,
        retryFrom: status !== 'complete' ? prior?.id : undefined,
        retrySource: source && result.kind === 'unavailable' ? source : undefined,
        retryScope: target && result.kind === 'unavailable' ? target : undefined };
      anchor.current = null;
      setTurns(items => [...items, turn].slice(-MAX_TURNS));
      if (browse === 'auto' && result.kind !== 'unavailable' && !result.private && !result.quiet) {
        const first = result.kind === 'address' ? result.reader : result.sources?.[0];
        if (first) openMany([first], context.spaceId);
      }
    } catch (error) {
      if (!signal.aborted) {
        setRequest(current => current?.id === id ? { ...current, failed: true,
          operations: (current.operations || []).map(operation => operation.status === 'active'
            ? { ...operation, status: 'failed', endedAt: Date.now() } : operation) } : current);
        setNotice(error.name === 'TimeoutError' ? 'The request timed out. Try again.' : error.message || 'The agent could not finish. Try again.');
        // Point at the loader the answer asks for, even in Auto browse.
        if (error.name === 'TurboAIError' || /on-device model/.test(error.message || '')) setNeedsModel(true);
        setDraft(text => text || question);
      }
    } finally {
      if (pending.current === job) {
        pending.current = null;
        setRequest(null);
        setPartial(null);
        if (signal.aborted) {
          setDraft(text => text || question);
          setAnnounce('Request stopped.');
        }
        if (!document.activeElement || document.activeElement === document.body) input.current?.focus({ preventScroll: true });
      }
    }
  }

  useImperativeHandle(controller, () => ({
    focus, ask: submit, position, attachPage,
    related(docs, query, signal) {
      return meaning.ranker(signal, () => {})?.(docs, query, []);
    },
    restore(saved) {
      anchor.current = saved;
      firstLayout.current = false;
      setResumeVersion(count => count + 1);
    },
  }));
  // Editing a finished plan step updates the saved turn, so Notes and Canvas
  // receive the edited text.
  function editTurnResult(id, update) {
    setTurns(items => items.map(turn => turn.id === id ? { ...turn, result: update(turn.result) } : turn));
  }
  function changeBrowse(next) {
    if (next === browse) return;
    pending.current?.abort();
    if (next === 'off') meaning.cancel();
    setBrowse(next);
    setSessionBrowse(next);
    setNotice('');
    setNeedsModel(false);
  }
  function exportChat() {
    const text = chatTranscript(turns);
    if (!text) { notify?.('This conversation only has private replies. There is nothing to export.'); return; }
    try {
      const blob = new Blob([text], { type: 'text/markdown' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = chatFileName();
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify?.('Chat exported as Markdown.');
    } catch {
      notify?.('Could not export this chat in this browser.', 'error');
    }
  }
  // Ask inside the pane: a browser confirm can be blocked and cannot show the
  // effect in place.
  function clearChat() {
    if (!turns.length) return;
    setConfirmClear(true);
  }

  function deleteChat() {
    setConfirmClear(false);
    const cleared = { ...latest.current, turns: [], draft: '' };
    if (canPersist(DASHBOARD_STORAGE) && !writeDashboard(true) && turns.some(retainedTurn)) {
      setNotice('Could not clear the saved chat. Check site storage and try again.');
      input.current?.focus({ preventScroll: true });
      return;
    }
    latest.current = cleared;
    pending.current?.abort();
    setTurns([]);
    setPartial(null);
    setRequest(null);
    setDraft('');
    setNotice('');
    field.current?.close();
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }

  const turnActions = useRef(null);
  useLayoutEffect(() => {
    turnActions.current = { onOpenSource, onSelectSource, onTab, openMany, saveNote, onWorkspace,
      editTurnResult, notify, submit, draft, turns };
  });

  return <section className="orbit-agent-shell" id="orbit-dashboard" hidden={!active} aria-label="Orbit AI Dashboard">
    <header className="orbit-agent-header">
      <div className="orbit-agent-brand"><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon('orbit', 19) }} />
        <strong>Orbit</strong><small>{activeSpace().label}</small></div>
      <div className="orbit-agent-navigation">
        {selectedAgent && <span className="orbit-agent-mode" data-agent={selectedAgent.id}>{selectedAgent.tools?.[0] || selectedAgent.detail}</span>}
        <MeaningControl state={meaning} browse={browse} active={active} />
        <MemoryControl notify={notify} />
        {turns.length > 0 && <>
          <button type="button" onClick={exportChat} disabled={Boolean(request)}>Export chat</button>
          <button type="button" onClick={clearChat} disabled={Boolean(request)}>Clear chat</button>
        </>}
        {hasSession && <button type="button" data-resume-browser onClick={onReopen}>Resume browser</button>}
        <button type="button" onClick={() => { anchor.current = position(); onWorkspace(); }}>Workspaces</button>
      </div>
    </header>
    <div ref={transcript} className="orbit-agent-scroll" role="region" tabIndex={0} aria-label="Agent conversation">
      <div className="orbit-agent-content">
        {!turns.length && !request && !pageScope && <div className="orbit-agent-welcome">
          <h1>{workflow === 'research' ? 'Search with sources' : 'Ask Turbo AI'}</h1>
          <div className="orbit-agent-examples">{examples.map(example => <button key={example.agent} type="button"
            onClick={() => { setDraft(example.prompt); focus(example.workflow); }}>
            <span>@{example.agent}</span><strong>{example.prompt}</strong>
          </button>)}</div>
        </div>}
        {turns.map(turn => <FinishedTurn key={turn.id} turn={turn} browse={browse} actions={turnActions} />)}
        {request && <article className="orbit-agent-turn" aria-busy="true">
          <p className="orbit-agent-question">{request.question}</p>
          <RequestProgress request={request} />
          {partial && <OrbitResults result={partial} onOpenSource={onOpenSource} streaming />}
        </article>}
        {pageScope && !request && !turns.length && <div className="orbit-agent-welcome or-read-welcome">
          <span>Reading on this device</span>
          <h1>{pageScope.title}</h1>
          {pageScope.selection && <blockquote>{pageScope.selection}</blockquote>}
          <div className="or-followups">{pagePrompts.map(question =>
            <button type="button" key={question} onClick={() => submit({ question, scope: pageScope })}>{question}</button>)}</div>
        </div>}
      </div>
    </div>
    <div className="orbit-agent-footer">
      {confirmClear && <div className="orbit-agent-confirm" role="group" aria-label="Confirm clear chat"
        onKeyDown={event => {
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          setConfirmClear(false);
          input.current?.focus({ preventScroll: true });
        }}>
        <span>{canPersist(DASHBOARD_STORAGE) ? 'Clear this chat? Saved notes and Canvas cards stay.' : 'Clear this view? Previously saved chats stay on this device.'}</span>
        <button type="button" onClick={deleteChat}>Clear chat</button>
        <button ref={cancelClear} type="button" onClick={() => { setConfirmClear(false); input.current?.focus({ preventScroll: true }); }}>Cancel</button>
      </div>}
      <p id="orbit-agent-announcement" className="orbit-visually-hidden" role="status" aria-live="polite" aria-atomic="true">{announce}</p>
      {notice && <p className="orbit-agent-notice" role="status">{notice}</p>}
      {active && (browse === 'off' || needsModel) && <LocalModelControl busy={Boolean(request)} cancel={() => pending.current?.abort()} />}
      <form ref={form} className="orbit-agent-form" aria-label="Ask Orbit" onSubmit={event => { event.preventDefault(); if (!request) void submit({ question: draft, fromComposer: true }); }}>
        {pageScope && <div className="or-read-scope">
          <span>{pageScope.selection ? 'Selected text' : 'Reader'}</span>
          <strong title={pageScope.title}>{pageScope.selection || pageScope.title}</strong>
          <button type="button" aria-label="Stop asking about this page" title="Remove page" onClick={() => { detachPage(); focus(); }}>×</button>
        </div>}
        {pageScope && turns.length > 0 && <div className="or-read-prompts">
          {pagePrompts.map(question => <button type="button" key={question} onClick={() => submit({ question, scope: pageScope })}>{question}</button>)}
        </div>}
        <label htmlFor="orbit-dashboard-query" className="orbit-visually-hidden">Ask or enter a website</label>
        <div className="orbit-agent-input">
          <span data-agent-pill="" hidden />
          <textarea ref={input} id="orbit-dashboard-query" rows="2" maxLength={MAX_PROMPT}
            placeholder={pageScope ? 'Ask about ' + (pageScope.selection ? 'the selected text' : 'this page') : selectedAgent?.detail || 'Ask a question or enter a website'} value={draft} onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!request) void submit({ question: draft, fromComposer: true });
              }
            }} />
        </div>
        <div className="orbit-agent-form-controls">
          <button type="button" className="orbit-mention" aria-label="Choose a TurboAgent" title="Choose a TurboAgent (@)" data-mention="">@</button>
          <div className="orbit-browse-switch" role="group" aria-label="Browse Web">
            <span>Browse Web</span>
            <button type="button" aria-pressed={browse === 'auto'} disabled={!allowOnline}
              title={allowOnline ? undefined : 'Online search is off in Privacy Center'} onClick={() => changeBrowse('auto')}>Auto</button>
            <button type="button" aria-pressed={browse === 'off'} onClick={() => changeBrowse('off')}>Off</button>
          </div>
          {request ? <button key="stop" type="button" className="orbit-send" onClick={event => {
            event.preventDefault();
            pending.current?.abort();
          }}>Stop</button> :
            <button key="ask" type="submit" className="orbit-send" disabled={!draft.trim()}>Ask Orbit <span aria-hidden="true">↑</span></button>}
        </div>
      </form>
      <p className="orbit-agent-privacy">{pageScope ? 'Page questions stay on this device. Remove the page to ask about other topics.' : !allowOnline ? 'Online search is off in Privacy Center. Local tools are available.' : browse === 'auto' ? 'Auto looks up public topics online. Tab and note searches stay on this device.' : 'Off uses only this device.'}</p>
    </div>
  </section>;
}
