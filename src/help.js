// Short on-device guide for both chats. No model or network request.

const patterns = [
  /^(?:show\s+)?help[?.!]*$/i,
  /^help(?: me)? get started[?.!]*$/i,
  /^how (?:do|can) i (?:(?:use|start using) (?:orbit|orbit browser|this app|this browser|you)|get started(?: with (?:orbit|orbit browser|this app|this browser|you))?)[?.!]*$/i,
  /^what can (?:you|orbit|orbit browser|turbo(?: ai)?|this browser|this app) do(?: for me)?[?.!]*$/i,
  /^what (?:are|do) (?:your|orbit's|my) (?:features|capabilities|commands)(?: do)?[?.!]*$/i,
  /^what (?:can|should) i (?:ask|try|do here)(?: you)?[?.!]*$/i,
  /^(?:give|show|list) (?:me )?(?:some )?(?:examples?|ideas|commands)[?.!]*$/i,
  /^what commands (?:are there|can i use|do you have)[?.!]*$/i,
];

export function helpRequest(text) {
  if (typeof text !== 'string' || text.length > 140) return null;
  const value = text.trim();
  return patterns.some(pattern => pattern.test(value)) ? { mode: 'help' } : null;
}

export function helpAnswer(text, { standalone = false } = {}) {
  if (!helpRequest(text)) return null;
  // The standalone chat has no study cards or save actions. Point those tasks to Ask Turbo AI.
  const research = standalone
    ? '- **Research with sources.** For research with sources, open Ask Turbo AI and ask a question there, such as “Compare Earth and Mars”. Answers cite passages you can open in Reader.'
    : '- **Research with sources.** Ask a question in Research, or “Compare Earth and Mars”. Answers cite passages you can open in Reader.';
  const study = standalone
    ? '- **Study and review.** “Review my due questions”, “Show my study progress”, “What should I study next?”, “Explain my mistake”, “What do my notes say about …” and “How was my study week?” work here. Quizzes and exams from a topic work in Ask Turbo AI.'
    : '- **Study and review.** “Quiz me on photosynthesis”, “Make a multiple-choice exam on cells”, “Review my due questions”, “Show my study progress”, “What should I study next?”, “Explain my mistake”, “What do my notes say about …” and “How was my study week?”.';
  const organize = standalone
    ? '- **Plan and organize.** “Plan my Study space in 25 minutes” or “Show my remaining tasks” opens the answer in Ask Turbo AI. Use **Save to Notes** or **Send to Canvas** under an answer to keep it.'
    : '- **Plan and organize.** “Plan my Study space in 25 minutes”, “Show my remaining tasks”, “Save that to Notes” or “Save that plan to Canvas”.';
  // The heading is drawn from `heading`, so the body must not repeat it.
  const body = [
    'Many tasks work on this device with no model or key:',
    '',
    '- **Ask about your workspace.** Try “What is in my Study space?”, “Summarize my open tabs” or “Find notes about …”.',
    research,
    study,
    '- **Read and mark pages.** Open Reader View to highlight text, add notes, save a page offline and find text on the page.',
    organize,
    '- **Get instant answers.** Try “20% off $85”, “100 USD to EUR”, “255 to hex”, “atomic number of gold”, “days until July 4” or “3 pm in Tokyo to Chicago”.',
    '- **Use local AI.** Load the on-device model for general questions with no hosted key. Hosted AI needs the site owner’s access code.',
    '- **Manage chats.** **Export chat** downloads Markdown. In Ask Turbo AI, **Clear chat** removes the conversation after you confirm. In the standalone Turbo AI chat, **New chat** starts a fresh thread, and the delete button on a history row removes an old thread after you confirm.',
    '',
    'Notes, highlights, quiz progress and chats stay in this browser unless a feature says otherwise.',
  ].join('\n');
  return { kind: 'local', label: 'Help', agent: 'tabs', private: true, sources: [], heading: 'What Orbit can do', help: {}, text: body };
}
