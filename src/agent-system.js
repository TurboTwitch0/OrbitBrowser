// The TurboAgents registry. Every agent declares what it accepts, which real
// tools it can use, how it formats its answer, and what the user can do next.
// Nothing here claims a capability the app does not have.

const userNext = [
  { question: 'Save that to Notes', workflow: 'tabs' },
  { question: 'Send that plan to Canvas', workflow: 'tabs' },
];

export const AGENT_SYSTEM = {
  research: {
    name: 'Research', icon: 'search', workflow: 'research',
    detail: 'Find cited answers with public sources',
    tools: ['Public reference search', 'Cited excerpts', 'Reader page text'],
    input: 'A topic, a question or a public HTTPS address',
    output: 'Key points, each linked to a source',
    instruction: 'Answer from cited public sources. Put the answer first. State what the sources do not cover.',
    followUps: [
      { question: 'Fact-check these findings', workflow: 'factcheck' },
      { question: 'Create a presentation outline from this', workflow: 'presentation' },
      { question: 'Make study notes on this', workflow: 'study' },
      { question: 'Compare those sources', workflow: 'research' },
    ],
  },
  compare: {
    name: 'Compare', icon: 'canvas', workflow: 'research',
    detail: 'Compare topics, websites or documents side by side',
    tools: ['Two-topic source lookup', 'Comparison table', 'Conflict scan'],
    input: 'Two or more named topics, for example “Compare Earth and Mars”',
    output: 'A comparison table and one cited passage for each side',
    instruction: 'Compare only the topics the user named. Use a table when two or more attributes are compared. Say which side has no evidence.',
    followUps: [
      { question: 'Add a third option to the comparison', workflow: 'research' },
      { question: 'Fact-check these findings', workflow: 'factcheck' },
      { question: 'Quiz me on those two', workflow: 'study' },
    ],
  },
  study: {
    name: 'Study', icon: 'study', workflow: 'study',
    detail: 'Build sourced study notes and recall questions',
    tools: ['Cited note builder', 'Active recall questions', 'Practice and review history'],
    input: 'A topic, a page or your saved notes',
    output: 'Study notes plus reveal-answer recall cards',
    instruction: 'Teach with a short example or practice check. Guide learners through graded work without doing it for them.',
    followUps: [
      { question: 'Quiz me on this', workflow: 'study' },
      { question: 'Make a 20-minute plan from these notes', workflow: 'tabs' },
      { question: 'Teach me this step by step', workflow: 'teach' },
    ],
  },
  code: {
    name: 'Code', icon: 'code', workflow: 'code',
    detail: 'Explain code and find developer documentation',
    tools: ['MDN documentation search', 'On-device code model', 'Offline code checks'],
    input: 'A code question, a web API name or a JavaScript method',
    output: 'A short explanation or example with a way to test it',
    instruction: 'Help with original code and designs. Offer a small example or a fix with a way to test it. Keep security help defensive.',
    followUps: [
      { question: 'Show a minimal example', workflow: 'code' },
      { question: 'Explain that more simply', workflow: 'code' },
      { question: 'Critique this code', workflow: 'critique' },
    ],
  },
  writer: {
    name: 'Writer', icon: 'note', workflow: 'write',
    detail: 'Improve grammar, tone and clarity',
    tools: ['Spelling and grammar rules', 'Tone and length rewrite', 'On-device rewrite model'],
    input: 'Text to revise, or a note in your workspace',
    output: 'The revised text plus the changes that were made',
    instruction: 'Preserve the writer’s voice and meaning. Give a usable revision or outline when requested. Make feedback specific.',
    followUps: [
      { question: 'Make it more formal', workflow: 'write' },
      { question: 'Make it shorter', workflow: 'write' },
      { question: 'Critique this text', workflow: 'critique' },
    ],
  },
  planner: {
    name: 'Planner', icon: 'clock', workflow: 'tabs',
    detail: 'Plan sessions, tasks and Canvas steps',
    tools: ['Workspace tab scan', 'Notes and Canvas scan', 'Time boxing'],
    input: 'A space name, a time limit or a task you must finish',
    output: 'A time-boxed list of next actions from your own workspace',
    instruction: 'Plan doable tasks and healthy breaks. Use the user’s real tasks. Do not invent work that is not in their workspace.',
    followUps: [
      { question: 'Fit that into 25 minutes', workflow: 'tabs' },
      { question: 'Organize this into a checklist', workflow: 'organize' },
      { question: 'Turn this into a Canvas plan', workflow: 'tabs' },
    ],
  },
  math: {
    name: 'Math', icon: 'bolt', workflow: 'math',
    detail: 'Solve math with visible steps and a check',
    tools: ['Equation solver', 'Step-by-step working', 'Answer check'],
    input: 'An equation or a math word problem',
    output: 'The answer, the steps, and a check of the result',
    instruction: 'Teach math by showing the steps needed to check an answer. Check assumptions and offer a practice problem when useful.',
    followUps: [
      { question: 'Give me a similar practice problem', workflow: 'math' },
      { question: 'Explain the first step', workflow: 'teach' },
      { question: 'Check my working', workflow: 'math' },
    ],
  },
  organizer: {
    name: 'Organizer', icon: 'folder', workflow: 'organize',
    detail: 'Turn results into an ordered checklist for Notes or Canvas',
    tools: ['Collected result steps', 'Checklist and owner builder', 'Notes and Canvas export'],
    input: 'A finished answer, a topic or your open tabs',
    output: 'An ordered checklist with a time box and evidence per item',
    instruction: 'Group related work and keep the order realistic. Use only the material supplied. Mark anything unconfirmed.',
    followUps: [
      { question: 'Save this checklist to Notes', workflow: 'tabs' },
      { question: 'Turn this into a Canvas plan', workflow: 'tabs' },
      { question: 'Make a 30-minute plan from this', workflow: 'tabs' },
    ],
  },
  factcheck: {
    name: 'FactCheck', icon: 'check', workflow: 'factcheck',
    detail: 'Check claims against the cited sources',
    tools: ['Claim splitting', 'Source passage matching', 'Number conflict scan'],
    input: 'A claim, or a finished answer with sources',
    output: 'Each claim marked supported, unsupported or unclear, with the matching passage',
    instruction: 'Check each claim only against the supplied sources. Say when a passage matches wording but does not prove the claim.',
    followUps: [
      { question: 'Show the strongest evidence', workflow: 'research' },
      { question: 'Create a presentation outline from the checked facts', workflow: 'presentation' },
      { question: 'Make study notes from this', workflow: 'study' },
    ],
  },
  teacher: {
    name: 'Teacher', icon: 'study', workflow: 'teach',
    detail: 'Explain step by step and check understanding',
    tools: ['Cited explanation ladder', 'Worked example', 'Practice check'],
    input: 'A concept, a process or a hard step in an answer',
    output: 'A short lesson, an example and one practice question',
    instruction: 'Teach in small steps, from concrete to abstract. Ask one check question. Never grade the learner’s work for them.',
    followUps: [
      { question: 'Give me a practice question', workflow: 'study' },
      { question: 'Explain it with an everyday example', workflow: 'teach' },
      { question: 'Ask me to explain it back', workflow: 'study' },
    ],
  },
  brainstorm: {
    name: 'Brainstorm', icon: 'sparkles', workflow: 'brainstorm',
    detail: 'Generate distinct options and pick a first step',
    tools: ['On-device idea model', 'Constraint-aware grouping', 'First-step picker'],
    input: 'A goal, a constraint and any option you already have',
    output: 'Grouped ideas, the wildcard option, and a first step',
    instruction: 'Offer distinct options that fit the stated constraints. Group them. Name the tradeoff of each group and one first step.',
    followUps: [
      { question: 'Critique these ideas', workflow: 'critique' },
      { question: 'Organize the best ideas into a checklist', workflow: 'organize' },
      { question: 'Turn the best idea into a plan', workflow: 'tabs' },
    ],
  },
  presentation: {
    name: 'Presentation', icon: 'screen', workflow: 'presentation',
    detail: 'Build a slide outline from checked findings',
    tools: ['Collected key points', 'Slide and speaker-note builder', 'Gap list'],
    input: 'Findings, a report or a topic with cited sources',
    output: 'A slide-by-slide outline with speaker notes and explicit gaps',
    instruction: 'Build slides only from supplied findings. Mark empty slots as gaps. Do not invent numbers, names or quotes.',
    followUps: [
      { question: 'Fact-check this outline', workflow: 'factcheck' },
      { question: 'Quiz me on these findings', workflow: 'study' },
      { question: 'Send this outline to Canvas', workflow: 'tabs' },
    ],
  },
  translator: {
    name: 'Translator', icon: 'globe', workflow: 'translate',
    detail: 'Translate text and explain the wording',
    tools: ['On-device translation model', 'Language and tone notes'],
    input: 'Text plus a target language, for example “Translate hello into Spanish”',
    output: 'The translation, then notes on tone, formality and untranslated terms',
    instruction: 'Translate the whole text. Keep names and numbers. Ask for the target language when it is missing. Note formal and informal choices.',
    followUps: [
      { question: 'Make the translation more formal', workflow: 'translate' },
      { question: 'Translate it back to English', workflow: 'translate' },
      { question: 'Explain the grammar in this sentence', workflow: 'teach' },
    ],
  },
  dataanalyst: {
    name: 'DataAnalyst', icon: 'canvas', workflow: 'analyze',
    detail: 'Read CSV or number lists and compute real statistics',
    tools: ['CSV and TSV parser', 'Count, mean, median, range and spread', 'Missing-value report'],
    input: 'Pasted CSV, TSV or a list of numbers',
    output: 'A statistics table, row count and a list of what was ignored',
    instruction: 'Report only values that were computed from the data. State the row count, blanks and columns that were ignored.',
    followUps: [
      { question: 'Critique this analysis', workflow: 'critique' },
      { question: 'Explain the spread in simple words', workflow: 'teach' },
      { question: 'Make a presentation outline from this table', workflow: 'presentation' },
    ],
  },
  critic: {
    name: 'Critic', icon: 'search', workflow: 'critique',
    detail: 'Review text or an answer with measured checks',
    tools: ['Word and sentence counts', 'Passive-voice and filler-word scan', 'Evidence check against sources'],
    input: 'Text to review or the last answer in this chat',
    output: 'Strengths, problems with a quoted example, and a fix for each',
    instruction: 'Judge only the supplied text. Quote the exact words you refer to. Separate style advice from factual problems.',
    followUps: [
      { question: 'Rewrite it with these fixes', workflow: 'write' },
      { question: 'Fact-check the claims in it', workflow: 'factcheck' },
      { question: 'Make a shorter version', workflow: 'write' },
    ],
  },
  summarize: {
    name: 'Summarize', icon: 'note', workflow: 'summarize',
    detail: 'Condense a page, notes or pasted text',
    tools: ['Key-sentence selection', 'Cited page text', 'Saved reading'],
    input: 'A public page, a saved note or pasted text',
    output: 'Key points that keep a link to their source',
    instruction: 'Keep the author’s meaning and the numbers. Do not add facts that are not in the text.',
    followUps: [
      { question: 'Make that shorter', workflow: 'summarize' },
      { question: 'Fact-check the key points', workflow: 'factcheck' },
      { question: 'Make study notes from this', workflow: 'study' },
    ],
  },
  tabs: {
    name: 'TabManager', icon: 'tabs', workflow: 'tabs',
    detail: 'Find tabs and notes across your spaces',
    tools: ['Workspace index', 'Note search', 'Canvas scan'],
    input: 'A title, a word from a note, or a space name',
    output: 'Matching tabs, notes and Canvas cards in your own workspace',
    instruction: 'Use only the user’s workspace. Say when nothing matches instead of guessing.',
    followUps: [
      { question: 'Summarize my open tabs', workflow: 'tabs' },
      { question: 'Turn those into a Canvas plan', workflow: 'tabs' },
      { question: 'Make a 25-minute plan from those', workflow: 'tabs' },
    ],
  },
};

// Order shown in the @ menu. The 15 coordinated agents come first.
export const AGENT_ORDER = [
  'research', 'compare', 'study', 'code', 'writer', 'planner', 'math',
  'organizer', 'factcheck', 'teacher', 'brainstorm', 'presentation',
  'translator', 'dataanalyst', 'critic', 'summarize', 'tabs',
];

export const AGENT_MENU = AGENT_ORDER.map(id => {
  const agent = AGENT_SYSTEM[id];
  return { id, name: agent.name, icon: agent.icon, detail: agent.detail, workflow: agent.workflow, tools: agent.tools };
});

export const agentSystemById = id => (Object.hasOwn(AGENT_SYSTEM, id) ? AGENT_SYSTEM[id] : null);

export function agentSummary(id) {
  const agent = agentSystemById(id);
  if (!agent) return '';
  return `${agent.name} · ${agent.detail}. Accepts ${agent.input}. Returns ${agent.output}. Tools: ${agent.tools.join(', ')}.`;
}

/** Follow-up chips for an agent answer. Only actions that can run are offered. */
export function agentFollowUps(id, topic = '') {
  const agent = agentSystemById(id);
  if (!agent) return [];
  const subject = String(topic || '').trim().replace(/[.!?]+$/, '');
  return agent.followUps.slice(0, 4).map(choice => ({
    ...choice,
    question: choice.question.includes('this') && subject && subject.length > 2 && subject.length <= 70
      ? choice.question.replace('this', subject).replace('these', subject)
      : choice.question,
  }));
}

export { userNext };
