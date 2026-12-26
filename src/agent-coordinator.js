import { KINDS, clean, short, composeCoordinatorPlan } from './agent-plan.js';
export { composeCoordinatorPlan, planCoordinator, rebuildCoordinator, updateCoordinatorStep } from './agent-plan.js';
import { studyResult } from './router.js';
import { digest } from './evidence.js';
import { claimsFrom, factCheckClaims, presentationOutline } from './agent-tools.js';
import { replyState } from './reply-state.js';

function citationFallback(topic, collected) {
  const points = collected.slice(0, 3).flatMap(source =>
    String(source.excerpt || '').split(/(?<=[.!?])\s+/).filter(sentence => sentence.length >= 40 && sentence.length <= 240).slice(0, 2));
  if (!points.length) return null;
  return digest('Summarize', topic || 'Key points', points.slice(0, 4), collected.slice(0, 3), { private: true });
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
