// Search fields need the menu, but never run a model or build agent prompts on startup.
export const AGENT_INFO = {
  research: {
    name: 'Research', icon: 'search', workflow: 'research',
    detail: 'Find cited answers with public sources',
    tools: ['Public reference search', 'Cited excerpts', 'Reader page text'],
  },
  compare: {
    name: 'Compare', icon: 'canvas', workflow: 'research',
    detail: 'Compare topics, websites or documents side by side',
    tools: ['Two-topic source lookup', 'Comparison table', 'Conflict scan'],
  },
  study: {
    name: 'Study', icon: 'study', workflow: 'study',
    detail: 'Build sourced study notes and recall questions',
    tools: ['Cited note builder', 'Active recall questions', 'Practice and review history'],
  },
  code: {
    name: 'Code', icon: 'code', workflow: 'code',
    detail: 'Explain code and find developer documentation',
    tools: ['MDN documentation search', 'On-device code model', 'Offline code checks'],
  },
  writer: {
    name: 'Writer', icon: 'note', workflow: 'write',
    detail: 'Improve grammar, tone and clarity',
    tools: ['Spelling and grammar rules', 'Tone and length rewrite', 'On-device rewrite model'],
  },
  planner: {
    name: 'Planner', icon: 'clock', workflow: 'tabs',
    detail: 'Plan sessions, tasks and Canvas steps',
    tools: ['Workspace tab scan', 'Notes and Canvas scan', 'Time boxing'],
  },
  math: {
    name: 'Math', icon: 'bolt', workflow: 'math',
    detail: 'Solve math with visible steps and a check',
    tools: ['Equation solver', 'Step-by-step working', 'Answer check'],
  },
  organizer: {
    name: 'Organizer', icon: 'folder', workflow: 'organize',
    detail: 'Turn results into an ordered checklist for Notes or Canvas',
    tools: ['Collected result steps', 'Checklist and owner builder', 'Notes and Canvas export'],
  },
  factcheck: {
    name: 'FactCheck', icon: 'check', workflow: 'factcheck',
    detail: 'Check claims against the cited sources',
    tools: ['Claim splitting', 'Source passage matching', 'Number conflict scan'],
  },
  teacher: {
    name: 'Teacher', icon: 'study', workflow: 'teach',
    detail: 'Explain step by step and check understanding',
    tools: ['Cited explanation ladder', 'Worked example', 'Practice check'],
  },
  brainstorm: {
    name: 'Brainstorm', icon: 'sparkles', workflow: 'brainstorm',
    detail: 'Generate distinct options and pick a first step',
    tools: ['On-device idea model', 'Constraint-aware grouping', 'First-step picker'],
  },
  presentation: {
    name: 'Presentation', icon: 'screen', workflow: 'presentation',
    detail: 'Build a slide outline from checked findings',
    tools: ['Collected key points', 'Slide and speaker-note builder', 'Gap list'],
  },
  translator: {
    name: 'Translator', icon: 'globe', workflow: 'translate',
    detail: 'Translate text and explain the wording',
    tools: ['On-device translation model', 'Language and tone notes'],
  },
  dataanalyst: {
    name: 'DataAnalyst', icon: 'canvas', workflow: 'analyze',
    detail: 'Read CSV or number lists and compute real statistics',
    tools: ['CSV and TSV parser', 'Count, mean, median, range and spread', 'Missing-value report'],
  },
  critic: {
    name: 'Critic', icon: 'search', workflow: 'critique',
    detail: 'Review text or an answer with measured checks',
    tools: ['Word and sentence counts', 'Passive-voice and filler-word scan', 'Evidence check against sources'],
  },
  summarize: {
    name: 'Summarize', icon: 'note', workflow: 'summarize',
    detail: 'Condense a page, notes or pasted text',
    tools: ['Key-sentence selection', 'Cited page text', 'Saved reading'],
  },
  tabs: {
    name: 'TabManager', icon: 'tabs', workflow: 'tabs',
    detail: 'Find tabs and notes across your spaces',
    tools: ['Workspace index', 'Note search', 'Canvas scan'],
  },
};

// Order shown in the @ menu. The 15 coordinated agents come first.
export const AGENT_ORDER = [
  'research', 'compare', 'study', 'code', 'writer', 'planner', 'math',
  'organizer', 'factcheck', 'teacher', 'brainstorm', 'presentation',
  'translator', 'dataanalyst', 'critic', 'summarize', 'tabs',
];

export const AGENT_MENU = AGENT_ORDER.map(id => {
  const agent = AGENT_INFO[id];
  return { id, name: agent.name, icon: agent.icon, detail: agent.detail, workflow: agent.workflow, tools: agent.tools };
});
