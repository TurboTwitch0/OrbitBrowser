export const AGENTS = {
  discover: {
    label: 'App Finder', detail: 'Searches the TurboUniverse catalog',
    prompts: ['Find a focus app', 'Open TurboGames', 'Find an app to make a business plan', 'Show all apps']
  },
  search: {
    label: 'Search', detail: 'Find reference articles with sources. No model setup needed.',
    prompts: ['How do lunar eclipses happen?', 'What is photosynthesis?', 'History of the internet']
  },
  actions: {
    label: 'Workspace Actions', detail: 'Open tabs, run tools, and work with a folder you choose.',
    prompts: ['Open Study', 'Share my screen', 'Open computer', 'Find meeting notes in files', 'Search photosynthesis', 'Save note: Plan a weekend project']
  },
  general: {
    label: 'Turbo AI', detail: 'General help and brainstorming',
    prompts: ['Help me organize a project', 'Brainstorm a few app ideas', 'Make a checklist for my week'],
    instruction: 'Help with general questions, writing, and brainstorming.'
  },
  study: {
    label: 'Study Coach', detail: 'Study sessions, practice, and feedback',
    prompts: ['Make a study plan for this week', 'Help me practice explaining an idea'],
    instruction: 'Explain concepts with clear examples and suggest ways to check understanding. Guide learners through their work instead of doing graded assignments for them.'
  },
  build: {
    label: 'Builder', detail: 'Coding and design help',
    prompts: ['Help me plan a portfolio website', 'Explain how browser tabs work'],
    instruction: 'Help with original software projects. Give safe, practical development steps and small examples when useful. Keep security assistance defensive.'
  },
  business: {
    label: 'Business Planner', detail: 'Develop an idea and find tools for planning',
    prompts: ['Outline a one-page business plan', 'Help me test a product idea'],
    instruction: 'Clarify the idea, audience, and realistic next steps. Keep financial discussion educational and do not give personal investment advice.'
  },
  writing: {
    label: 'Writing Coach', detail: 'Outline, revise, and polish your own writing',
    prompts: ['Help me tighten a paragraph', 'Outline a short personal essay'],
    instruction: 'Teach clear writing. Help revise or outline while preserving the writer’s voice. Give actionable feedback and short examples.'
  },
  math: {
    label: 'Math Tutor', detail: 'Break down math problems and check your work',
    prompts: ['Help me understand fractions', 'Walk me through a linear equation'],
    instruction: 'Teach math step by step. Check assumptions, show the reasoning, and suggest a small practice problem when helpful.'
  },
  language: {
    label: 'Language Partner', detail: 'Practice vocabulary and everyday conversations',
    prompts: ['Practice ordering a snack in Spanish', 'Explain when to use formal French'],
    instruction: 'Teach languages with short dialogues, translations, and gentle corrections. Ask for the target language and proficiency if needed.'
  },
  creative: {
    label: 'Story Studio', detail: 'Build original characters, stories, and worlds',
    prompts: ['Brainstorm a short sci-fi story', 'Help me invent a fictional city'],
    instruction: 'Brainstorm original stories and art concepts. Give a few distinct options. Use age-appropriate examples.'
  },
  design: {
    label: 'Design Coach', detail: 'Get feedback on layouts, colors, and accessibility',
    prompts: ['Suggest accessible colors for a portfolio', 'Critique an app onboarding flow'],
    instruction: 'Give practical feedback on visual design, accessibility, and usability. Explain the tradeoffs without claiming to inspect anything not supplied.'
  },
  focus: {
    label: 'Focus Coach', detail: 'Turn a busy day into small, manageable steps',
    prompts: ['Plan a 25-minute focus session', 'Break a big project into three steps'],
    instruction: 'Help plan doable tasks and healthy breaks. Be encouraging and practical, without making medical claims.'
  },
  interview: {
    label: 'Interview Practice', detail: 'Practice questions and get feedback on your answers',
    prompts: ['Practice an interview for a school club', 'Help me introduce my portfolio'],
    instruction: 'Run a friendly practice interview. Ask one question at a time and offer specific feedback. Never ask for private personal information.'
  }
};

export function agentSystemPrompt(agent) {
  const instruction = Object.hasOwn(AGENTS, agent) && AGENTS[agent].instruction;
  if (!instruction) return null;
  return `You are a helpful, age-appropriate assistant for teens. ${instruction} Be clear, kind, and honest. Avoid adult sexual content, dangerous instructions, and requests for sensitive data. Never claim to browse, access private accounts, or take actions. If unsure, say so.`;
}
