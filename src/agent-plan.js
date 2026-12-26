// Plan and edit multi-step requests with the existing Orbit workflows.
// Each step is real work (research, comparison, local synthesis); nothing is
// simulated, and every step checks cancellation before it starts.

const actionAhead = /(?:please\s+)?(?:research|look\s+up|look\s+into|find\s+out(?:\s+about)?|find\s+information|investigate|compare|fact[- ]?check|verify|check\s+the|create|make|build|write|summari[sz]e|generate|give|quiz|test|practice|turn|prepare|explain|study|organi[sz]e|plan|critique|review|analy[sz]e|translate|teach|brainstorm|draft)\b/i;
const splitPattern = new RegExp(
  String.raw`(?:,\s*|\s+(?:and(?:\s+then)?|then|also)\s+)(?=${actionAhead.source})`, 'i',
);
export const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
export const KINDS = {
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

export const short = (value, limit = 700) => clean(value).slice(0, limit);

/** Compose the plain-text plan that gives the user the full ordered record. */
export function composeCoordinatorPlan(steps, coordinator = {}) {
  const lines = steps.map((step, index) => {
    const meta = [step.agent, step.status === 'done' ? 'done' : step.status || 'pending',
      step.sourceCount ? step.sourceCount + (step.sourceCount === 1 ? ' source' : ' sources') : ''].filter(Boolean).join(' · ');
    return `${index + 1}. ${step.label} — ${meta}${step.edited ? ' · edited' : ''}\n   ${short(step.detail || step.text || step.error || '', 240) || 'No output.'}`;
  });
  return ['Coordinator plan' + (coordinator.topic ? ' · ' + coordinator.topic : ''), ...lines].join('\n');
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
