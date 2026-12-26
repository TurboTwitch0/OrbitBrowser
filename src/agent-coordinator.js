import { studyResult } from './router.js';
import { digest } from './evidence.js';
import { claimsFrom, factCheckClaims, presentationOutline } from './agent-tools.js';
import { replyState } from './reply-state.js';

// Plans and runs multi-step requests with the existing Orbit workflows.
// Each step is real work (research, comparison, local synthesis); nothing is
// simulated, and every step checks cancellation before it starts.

const actionAhead = /(?:please\s+)?(?:research|look\s+up|look\s+into|find\s+out(?:\s+about)?|find\s+information|investigate|compare|fact[- ]?check|verify|check\s+the|create|make|build|write|summari[sz]e|generate|give|quiz|test|practice|turn|prepare|explain|study|organi[sz]e|plan|critique|review|analy[sz]e|translate|teach|brainstorm|draft)\b/i;
const splitPattern = new RegExp(
  String.raw`(?:,\s*|\s+(?:and(?:\s+then)?|then|also)\s+)(?=${actionAhead.source})`, 'i',
);
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const KINDS = {
  research: { label: 'Research', agent: 'Research' },
  compare: { label: 'Compare', agent: 'Compare' },
  study: { label: 'Study guide', agent: 'Study' },
  quiz: { label: 'Quiz', agent: 'Study' },
  explain: { label: 'Explain', agent: 'Teacher' },
  summarize: { label: 'Summarize', agent: 'Summarize' },
  factcheck: { label: 'Fact-check', agent: 'FactCheck' },
  presentation: { label: 'Presentation', agent: 'Presentation' },
  organize: { label: 'Organize', agent: 'Organizer' },
  critique: { label: 'Critique', agent: 'Critic' },
  analyze: { label: 'Analyze data', agent: 'DataAnalyst' },
  translate: { label: 'Translate', agent: 'Translator' },
  teach: { label: 'Teach', agent: 'Teacher' },
  brainstorm: { label: 'Brainstorm', agent: 'Brainstorm' },
};

function stripTopic(value) {
  return clean(value).replace(/^(?:the|my|this|that|some|a|an)\s+/i, '').replace(/[.!?]+$/, '').trim();
}

function topicFrom(clause) {
  const found = /\b(?:on|about|for|covering|of)\s+(.+?)[.!?]*$/i.exec(clause);
  return found ? stripTopic(found[1]) : '';
}

function classify(clause) {
  const text = clean(clause).replace(/^(?:and(?:\s+then)?|then|also|please)\s+/i, '').replace(/[.!?]+$/, '').trim();
  if (!text) return null;
  const research = /^(?:research|look up|look into|find out about|find information (?:on|about)|investigate|learn about)\b(.*)$/i.exec(text);
  if (research) {
    const topic = stripTopic(research[1]);
    if (!topic) return null;
    return { kind: 'research', label: 'Research', workflow: 'research', question: text, topic };
  }
  const compare = /^compare\b(.*)$/i.exec(text);
  if (compare) {
    const rest = stripTopic(compare[1]);
    const namedPair = /\b(?:[A-Za-z][\w-]*\s+)?(?:and|vs\.?|versus|with|to)\s+[A-Za-z]/i.test(rest);
    const vague = !rest || (!namedPair && /^(?:different|various|several|two|some|the|those|these|them|both|options?|technolog|approaches|methods|types|sources?|results?|findings?)/i.test(rest)) ||
      /^(?:it|that|this|them|those|these|both|the (?:two|sources|results|options|findings))$/i.test(rest);
    return { kind: 'compare', label: 'Compare', workflow: 'research', question: vague ? 'Compare those two' : text, topic: rest, vague };
  }
  if (/(?:^|\b)(?:fact[- ]?check|verify)\b/i.test(text) && /(?:findings?|claims?|facts?|sources?|results?|statements?)/i.test(text)) {
    const topic = topicFrom(text);
    return { kind: 'factcheck', label: 'Fact-check', workflow: 'factcheck', question: 'Fact-check those findings', topic };
  }
  if (/\b(?:presentation|slide deck|slides|pitch deck)\b/i.test(text)) {
    const topic = topicFrom(text);
    return { kind: 'presentation', label: 'Presentation', workflow: 'presentation', question: 'Create a presentation outline' + (topic ? ' for ' + topic : ''), topic };
  }
  if (/\b(?:study guide|study notes|revision notes|revision guide|cheat sheet)\b/i.test(text) && !/\b(?:quiz|test me|flash\s?cards?)\b/i.test(text)) {
    const topic = topicFrom(text);
    return { kind: 'study', label: 'Study guide', workflow: 'study', question: 'Make study notes on ' + (topic || '{topic}'), topic };
  }
  if (/\b(?:quiz|test me|test us|flash\s?cards?|practice questions|self[- ]test)\b/i.test(text)) {
    const topic = topicFrom(text);
    return { kind: 'quiz', label: 'Quiz', workflow: 'study', question: 'Quiz me on ' + (topic || '{topic}'), topic };
  }
  if (/^(?:critique|review|give feedback on|improve)\b/i.test(text)) {
    return { kind: 'critique', label: 'Critique', workflow: 'critique', question: text, topic: topicFrom(text) };
  }
  if (/^(?:analy[sz]e|calculate with|summari[sz]e (?:the )?(?:data|table|numbers))\b/i.test(text)) {
    return { kind: 'analyze', label: 'Analyze data', workflow: 'analyze', question: text, topic: topicFrom(text) };
  }
  if (/^translate\b/i.test(text)) {
    return { kind: 'translate', label: 'Translate', workflow: 'translate', question: text, topic: topicFrom(text) };
  }
  if (/^(?:teach me|walk me through|explain step by step)\b/i.test(text)) {
    return { kind: 'teach', label: 'Teach', workflow: 'teach', question: text, topic: topicFrom(text) };
  }
  if (/^(?:brainstorm|come up with|suggest (?:some )?(?:ideas|options))\b/i.test(text)) {
    return { kind: 'brainstorm', label: 'Brainstorm', workflow: 'brainstorm', question: text, topic: topicFrom(text) };
  }
  if (/^(?:organi[sz]e|sort|group)\b/i.test(text)) {
    return { kind: 'organize', label: 'Organize', workflow: 'organize', question: text, topic: topicFrom(text) };
  }
  if (/^(?:explain|describe|clarify)\b/i.test(text)) {
    const rest = stripTopic(text.replace(/^(?:explain|describe|clarify)\s+/i, '').replace(/^(?:the\s+)?(?:result|answer|it|that)\b/i, ''));
    return { kind: 'explain', label: 'Explain', workflow: 'auto', question: text, topic: rest };
  }
  if (/\bsummari[sz]e\b/i.test(text)) {
    const topic = topicFrom(text);
    const prior = /^summari[sz]e$/i.test(text) || /\bsummari[sz]e\s+(?:it|that|this|them|those|these|the\s+(?:results?|sources?|findings|answer|comparison|passages?))\b/i.test(text);
    return { kind: 'summarize', label: 'Summarize', workflow: 'summarize', question: prior ? 'Summarize those sources' : text, topic };
  }
  return null;
}

/** Return an ordered plan when a request clearly asks for two or more actions. */
export function planCoordinator(question) {
  const text = clean(question);
  if (text.length < 8 || text.length > 1200) return null;
  const clauses = text.split(splitPattern).map(clean).filter(Boolean);
  if (clauses.length < 2) return null;
  const steps = clauses.map(classify).filter(Boolean);
  if (steps.length < 2) return null;
  const topic = steps.map(step => step.topic).find(Boolean) || '';
  return steps.map(step => ({ ...step, question: step.question.replaceAll('{topic}', topic || 'these sources') }));
}

function citationFallback(topic, collected) {
  const points = collected.slice(0, 3).flatMap(source =>
    String(source.excerpt || '').split(/(?<=[.!?])\s+/).filter(sentence => sentence.length >= 40 && sentence.length <= 240).slice(0, 2));
  if (!points.length) return null;
  return digest('Summarize', topic || 'Key points', points.slice(0, 4), collected.slice(0, 3), { private: true });
}

const short = (value, limit = 700) => clean(value).slice(0, limit);

/** Compose the plain-text plan that gives the user the full ordered record. */
export function composeCoordinatorPlan(steps, coordinator = {}) {
  const lines = steps.map((step, index) => {
    const meta = [step.agent, step.status === 'done' ? 'done' : step.status || 'pending',
      step.sourceCount ? step.sourceCount + (step.sourceCount === 1 ? ' source' : ' sources') : ''].filter(Boolean).join(' · ');
    return `${index + 1}. ${step.label} — ${meta}${step.edited ? ' · edited' : ''}\n   ${short(step.detail || step.text || step.error || '', 240) || 'No output.'}`;
  });
  return ['Coordinator plan' + (coordinator.topic ? ' · ' + coordinator.topic : ''), ...lines].join('\n');
}

// The step header already prints the heading. Do not repeat it in the body.
function bodyWithoutHeading(result) {
  const text = clean(result?.text || '');
  const heading = clean(result?.heading || '');
  if (!text || !heading) return text;
  if (text === heading) return '';
  return clean(text.startsWith(heading) ? text.slice(heading.length) : text);
}

function stepRecord(step, result, startedAt) {
  const agent = KINDS[step.kind]?.agent || step.label;
  const status = replyState(result);
  const failed = ['unavailable', 'limited', 'clarify'].includes(status);
  const body = bodyWithoutHeading(result);
  const sourceUrls = Array.isArray(result?.sources) ? result.sources.map(source => source?.url).filter(Boolean).slice(0, 8) : [];
  return {
    kind: step.kind, label: step.label, agent, question: step.question, workflow: step.workflow || 'auto',
    status: failed ? 'failed' : status === 'complete' ? 'done' : 'partial',
    startedAt, endedAt: Date.now(), durationMs: Math.max(0, Date.now() - startedAt),
    heading: short(result?.heading || result?.label || '', 140),
    text: short(body, 700),
    detail: short(body, 1600),
    sourceCount: Array.isArray(result?.sources) ? result.sources.length : 0,
    sourceUrls,
    error: failed ? short(result?.text || 'This step did not return an answer.', 240) : '',
    edited: false,
  };
}

function collectedPoints(results) {
  const points = [];
  for (const entry of results) {
    for (const point of Array.isArray(entry.result?.points) ? entry.result.points : []) {
      if (typeof point === 'string' && point.length >= 20) points.push(point.replace(/\s*\[\d+\]\s*$/, '').trim());
    }
    for (const note of Array.isArray(entry.result?.study?.notes) ? entry.result.study.notes : []) {
      if (typeof note?.text === 'string' && note.text.length >= 20) points.push(note.text.trim());
    }
  }
  return [...new Set(points)].slice(0, 8);
}

export function rebuildCoordinator(result) {
  if (!result?.coordinator?.steps?.length) return result;
  const plan = composeCoordinatorPlan(result.coordinator.steps, result.coordinator);
  const lastDone = [...result.coordinator.steps].reverse().find(step => step.status === 'done');
  const base = result.coordinator.baseText ?? result.text ?? '';
  const body = lastDone?.edited ? lastDone.detail : base;
  return { ...result, text: [body, plan].filter(Boolean).join('\n\n'), coordinator: { ...result.coordinator, plan } };
}

/** Replace one intermediate result. Only the edited step and the plan change. */
export function updateCoordinatorStep(result, index, text) {
  if (!result?.coordinator?.steps?.[index]) return result;
  const next = clean(text).slice(0, 1600);
  if (!next) return result;
  const steps = result.coordinator.steps.map((step, i) => i === index
    ? { ...step, detail: next, text: short(next, 700), heading: step.heading || short(next, 140), edited: true, editedAt: Date.now() }
    : step);
  return rebuildCoordinator({ ...result, coordinator: { ...result.coordinator, steps, baseText: result.coordinator.baseText ?? result.text } });
}

export async function runCoordinator(steps, {
  runWorkflow, context, previous: prior, browse = 'auto', signal, semantic, answerLocal, localReady, pageScope,
  onStep = () => {}, onStepEvent = () => {},
} = {}) {
  let previous = prior;
  let topic = '';
  let topicSource = '';
  const collected = [];
  const results = [];
  const stepRecords = [];

  const emit = (event) => {
    try { onStepEvent(event); } catch { /* a UI callback must not stop the work */ }
  };

  for (const [index, step] of steps.entries()) {
    signal?.throwIfAborted?.();
    const question = step.question.replaceAll('{topic}', topic || 'these sources');
    const agent = KINDS[step.kind]?.agent || step.label;
    const startedAt = Date.now();
    onStep(`Coordinator · Step ${index + 1}/${steps.length}: ${step.label}`);
    emit({ type: 'step-start', index, total: steps.length, label: step.label, agent, question, startedAt });
    const options = { context, previous, browse, signal, semantic, answerLocal, localReady, pageScope, onStep };
    let result;
    let asked = question;

    // Build study material and quizzes directly from the sources the earlier
    // steps already collected. This avoids duplicate lookups and keeps every
    // answer traceable to the same evidence.
    if ((step.kind === 'study' || step.kind === 'quiz') && collected.length) {
      const ordered = collected;
      const subject = topic || collected[0].title;
      onStep(`Coordinator · Building ${step.label.toLowerCase()} from ${Math.min(3, ordered.length)} collected sources`);
      result = studyResult({
        kind: 'study', agent: 'study', label: 'Study', query: subject, private: false,
        heading: (step.kind === 'quiz' ? 'Quiz: ' : 'Study guide: ') + subject,
      }, ordered.slice(0, 3));
      if (step.kind === 'quiz') {
        const questions = result.study?.questions || [];
        const notes = result.study?.notes || [];
        result = {
          ...result,
          heading: 'Quiz: ' + subject,
          study: result.study,
          text: [
            'Quiz: ' + subject,
            ...questions.map((item, index) => `${index + 1}. ${item.question}`),
            'Answer key',
            ...notes.map((note, index) => `${index + 1}. ${note.text} · ${subject}`),
          ].join('\n\n'),
        };
      }
    } else if (step.kind === 'factcheck') {
      const claims = claimsFrom(previous?.result);
      onStep('Coordinator · Checking ' + claims.length + (claims.length === 1 ? ' claim' : ' claims') + ' against ' + collected.length + ' collected sources');
      const checked = factCheckClaims(claims, collected, { topic });
      result = checked.error
        ? { kind: 'unavailable', label: 'FactCheck', heading: 'Fact check', text: checked.error, sources: [] }
        : checked;
    } else if (step.kind === 'presentation') {
      const points = collectedPoints(results);
      onStep('Coordinator · Building slides from ' + points.length + ' collected ' + (points.length === 1 ? 'point' : 'points'));
      result = presentationOutline({ topic: topicSource || topic, points, sources: collected });
    } else if (step.kind === 'summarize' && collected.length) {
      const summary = previous?.result && previous.result.kind !== 'unavailable'
        ? await runWorkflow('Summarize those sources', { ...options, workflow: 'summarize' })
        : null;
      result = summary && summary.kind !== 'unavailable' ? summary : citationFallback(topic, collected) ||
        await runWorkflow(question, { ...options, workflow: 'summarize' });
    } else if (step.kind === 'explain' && previous?.result && previous.result.kind !== 'unavailable' && topic) {
      result = await runWorkflow('Explain ' + topic + ' in simple words', {
        ...options, previous: null, workflow: 'auto', skipCoordinator: true,
      });
    } else if (step.kind === 'compare' && step.vague) {
      const priorSources = collected.filter(source => source?.url && /^wikipedia:/.test(source.id || ''));
      asked = priorSources.length >= 2 ? 'Compare those two' : (topic ? `Compare ${topic}` : step.question);
      result = await runWorkflow(asked, { ...options, workflow: 'research' });
    } else {
      result = await runWorkflow(question, { ...options, workflow: step.workflow });
    }
    signal?.throwIfAborted?.();
    if (!result || typeof result !== 'object') result = { kind: 'unavailable', label: step.label, text: 'This step did not return an answer.', sources: [] };

    // A generated comparison of two sources just collected by this public
    // plan inherits their scope. A user-supplied follow-up, a workspace lookup
    // or a private step must still keep the entire plan out of history.
    if (step.kind === 'compare' && step.vague && asked === 'Compare those two' &&
        result.publicEvidence && !pageScope && browse === 'auto' && collected.length >= 2 &&
        result.sources?.every(source => collected.some(row => row.url === source.url)) &&
        results.every(entry => !entry.result.private)) {
      result = { ...result, private: false };
    }
    for (const source of result.sources || []) {
      if (source?.url && !collected.some(item => item.url === source.url)) collected.push(source);
    }
    const record = stepRecord({ ...step, question: asked }, result, startedAt);
    if (!topic && record.status !== 'failed') {
      const candidate = result.query || result.study?.subject || result.sources?.[0]?.title || '';
      if (typeof candidate === 'string' && candidate.trim()) { topic = clean(candidate).slice(0, 120); topicSource = topic; }
    }
    results.push({ kind: step.kind, label: step.label, question: asked, result });
    if (record.status !== 'failed') previous = { question: asked, result };
    stepRecords.push(record);
    emit({ type: 'step-end', index, total: steps.length, ...record });
  }

  const successful = results.filter((_, i) => stepRecords[i].status !== 'failed');
  const finalEntry = successful.at(-1) || results.at(-1);
  const final = { ...finalEntry.result };
  if (!successful.length) final.kind = 'unavailable';
  if (stepRecords.some(record => record.status === 'partial')) final.partial = true;
  if (results.some(entry => entry.result.private)) final.private = true;
  const records = stepRecords;
  const baseText = typeof final.text === 'string' ? final.text : '';
  final.coordinator = {
    title: 'Coordinator plan', topic: topicSource || undefined, baseText,
    steps: records,
    agents: [...new Set(records.map(record => record.agent))],
    sourceCount: collected.length,
    failed: records.filter(record => record.status === 'failed').length,
  };
  const plan = composeCoordinatorPlan(records, final.coordinator);
  final.coordinator.plan = plan;
  final.text = [baseText, plan].filter(Boolean).join('\n\n');
  if (final.coordinator.failed) final.coordinator.note = final.coordinator.failed + ' of ' + records.length + ' steps could not finish. Open the step to see why.';
  return final;
}
