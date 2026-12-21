import { studyResult } from './router.js';
import { digest } from './evidence.js';

// Plans and runs multi-step requests with the existing Orbit workflows.
// Each step is real work (research, comparison, local synthesis); nothing is
// simulated, and every step checks cancellation before it starts.

const actionAhead = /(?:please\s+)?(?:research|look\s+up|look\s+into|find\s+out(?:\s+about)?|find\s+information|investigate|compare|create|make|build|write|summari[sz]e|generate|give|quiz|test|practice|turn|prepare|explain|study|organi[sz]e|draft)\b/i;
const splitPattern = new RegExp(
  String.raw`(?:,\s*|\s+(?:and(?:\s+then)?|then|also)\s+)(?=${actionAhead.source})`, 'i',
);
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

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
    const vague = !rest || (!namedPair && /^(?:different|various|several|two|some|the|those|these|them|both|options?|technolog|approaches|methods|types|sources?|results?)/i.test(rest)) ||
      /^(?:it|that|this|them|those|these|both|the (?:two|sources|results|options))$/i.test(rest);
    return { kind: 'compare', label: 'Compare', workflow: 'research', question: vague ? 'Compare those two' : text, topic: rest, vague };
  }
  if (/\b(?:study guide|study notes|revision notes|revision guide|cheat sheet)\b/i.test(text) && !/\b(?:quiz|test me|flash\s?cards?)\b/i.test(text)) {
    const topic = topicFrom(text);
    return { kind: 'study', label: 'Study guide', workflow: 'study', question: 'Make study notes on ' + (topic || '{topic}'), topic };
  }
  if (/\b(?:quiz|test me|test us|flash\s?cards?|practice questions|self[- ]test)\b/i.test(text)) {
    const topic = topicFrom(text);
    return { kind: 'quiz', label: 'Quiz', workflow: 'study', question: 'Quiz me on ' + (topic || '{topic}'), topic };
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

export async function runCoordinator(steps, {
  runWorkflow, context, previous: prior, browse = 'auto', signal, semantic, answerLocal, localReady, pageScope, onStep = () => {},
} = {}) {
  let previous = prior;
  let topic = '';
  let topicSource = '';
  const collected = [];
  const results = [];

  for (const [index, step] of steps.entries()) {
    signal?.throwIfAborted?.();
    const question = step.question.replaceAll('{topic}', topic || 'these sources');
    onStep(`Coordinator · Step ${index + 1}/${steps.length}: ${step.label}`);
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

    for (const source of result.sources || []) {
      if (source?.url && !collected.some(item => item.url === source.url)) collected.push(source);
    }
    if (!topic) {
      const candidate = result.query || result.study?.subject || result.sources?.[0]?.title || '';
      if (typeof candidate === 'string' && candidate.trim()) { topic = clean(candidate).slice(0, 120); topicSource = topic; }
    }
    results.push({ kind: step.kind, label: step.label, question: asked, result });
    previous = { question: asked, result };
  }

  const successful = results.filter(entry => entry.result.kind !== 'unavailable');
  const finalEntry = successful.at(-1) || results.at(-1);
  const final = { ...finalEntry.result };
  final.coordinator = {
    title: 'Coordinator plan', topic: topicSource || undefined,
    steps: results.map(({ kind, label, question, result }) => ({
      kind, label, question, status: result.kind === 'unavailable' ? 'failed' : 'done',
      heading: clean(result.heading || result.label || '').slice(0, 140),
      text: clean(result.text || '').replace(/\s+/g, ' ').slice(0, 700),
      sourceCount: Array.isArray(result.sources) ? result.sources.length : 0,
      quiz: Boolean(result.study?.questions?.length),
    })),
  };
  return final;
}
