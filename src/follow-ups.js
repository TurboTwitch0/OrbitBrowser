import { lessonFollowUps } from './lessons.js';
import { publicAddress } from './state.js';
import { agentFollowUps } from './agent-system.js';

const TOOLED = new Set(['factcheck', 'presentation', 'organizer', 'dataanalyst', 'critic', 'translator', 'brainstorm', 'teacher']);

export function followUps(result) {
  if (result.evidenceReply) return [];
  if (Array.isArray(result.factcheck?.rows)) {
    const mixed = result.factcheck.rows.findIndex(row => row?.verdict === 'mixed');
    if (mixed >= 0) return [
      { question: 'Show both sides of claim ' + (mixed + 1), workflow: 'research' },
      { question: 'Show your sources', workflow: 'research' },
    ];
  }
  if (result.lesson) return lessonFollowUps(result);
  if (result.revision) {
    return [['concise', 'Make that shorter'], ['formal', 'Make it more formal'], ['casual', 'Make it more casual']]
      .filter(([mode]) => mode !== result.mode).map(([, question]) => ({ question, workflow: 'write' }));
  }
  if (result.list) return [];
  if (result.calculation && !result.partial && !result.limitation) {
    const options = [];
    if (result.instant) options.push({ question: 'Show your working', workflow: 'math' });
    options.push({ question: 'Double it', workflow: 'math' }, { question: 'What is 10% of that?', workflow: 'math' });
    return options;
  }
  // A coordinated plan keeps the useful next moves from its last real step.
  if (result.coordinator?.steps?.length) {
    const topic = result.coordinator.topic || '';
    const last = [...result.coordinator.steps].reverse().find(step => step.status === 'done') || result.coordinator.steps.at(-1);
    const failed = result.coordinator.steps.some(step => step.status === 'failed');
    const choices = [];
    if (failed) choices.push({ question: 'Retry the failed step', workflow: last?.workflow || 'auto' });
    if (!failed && last?.kind !== 'factcheck') choices.push({ question: 'Fact-check these findings', workflow: 'factcheck' });
    if (!['presentation'].includes(last?.kind)) choices.push({ question: 'Create a presentation outline from this', workflow: 'presentation' });
    if (topic && topic.length <= 70) choices.push({ question: 'Quiz me on ' + topic, workflow: 'study' });
    choices.push({ question: 'Organize this into a checklist', workflow: 'organize' });
    return choices.slice(0, 4);
  }
  if (TOOLED.has(result.agent)) {
    const topic = result.heading && result.heading.length <= 80 ? result.heading.replace(/^(?:Data summary|Fact check|Checklist|Lesson|Presentation outline|Critique)(?: · )?/i, '') : '';
    const choices = agentFollowUps(result.agent, topic);
    if (choices.length) return choices;
  }
  if (result.minutes) {
    const choices = [result.minutes <= 15 ? 25 : 15, result.minutes >= 45 ? 30 : 45]
      .map(minutes => ({ question: 'Fit that into ' + minutes + ' minutes', workflow: 'tabs' }));
    if (result.items.some(item => ['notes', 'journal', 'web', 'reference', 'answer-note'].includes(item.category))) {
      choices.push({ question: 'Quiz me on those sources', workflow: 'study' });
    } else choices.push({ question: 'Show my remaining tasks' + (result.scope === 'all spaces' ? '' : ' in ' + result.scope), workflow: 'tabs' });
    return choices;
  }
  if (result.agenda) return result.items.length && !result.checked ? [
    { question: 'Fit those into 25 minutes', workflow: 'tabs' },
    { question: 'Prioritize the important things', workflow: 'tabs' },
    { question: 'I only have 20 minutes', workflow: 'tabs' },
    { question: 'What have I finished' + (result.scope === 'all spaces' ? '' : ' in ' + result.scope) + '?', workflow: 'tabs' },
  ] : [{ question: 'Show my remaining tasks', workflow: 'tabs' }];
  if (result.passages) return [
    { question: 'Make that shorter', workflow: 'summarize' },
    { question: 'Explain the hardest concepts', workflow: 'tabs' },
    { question: 'Quiz me on those passages', workflow: 'study' },
    { question: 'Make a 20-minute plan from those', workflow: 'tabs' },
    { question: 'Tell me more', workflow: 'ask' },
  ];
  if (result.study?.practice) return [
    { question: 'Give me hints', workflow: 'study' },
    { question: 'Create a revision plan based on what I got wrong', workflow: 'study' },
    { question: 'Summarize those notes', workflow: 'summarize' },
    { question: 'Make a 20-minute plan from those', workflow: 'tabs' },
  ];
  if (result.mistake) {
    const choices = [];
    if (result.mistake.count) choices.push({ question: 'Explain my mistake', workflow: 'study' });
    choices.push({ question: 'Review my missed questions', workflow: 'study' });
    choices.push({ question: 'Show my study progress', workflow: 'study' });
    return choices.slice(0, 3);
  }
  if (result.report) {
    const choices = [];
    if (Number(result.report.due) > 0) choices.push({ question: 'Review my due questions', workflow: 'study' });
    if (result.report.subject) choices.push({ question: 'Quiz me on ' + result.report.subject, workflow: 'study' });
    choices.push({ question: 'Show my study progress', workflow: 'study' });
    return choices.slice(0, 3);
  }
  if (result.noteSearch) {
    const choices = [];
    if (result.noteSearch.topic) choices.push({ question: 'Quiz me on ' + result.noteSearch.topic, workflow: 'study' });
    choices.push({ question: 'Quiz me on my notes', workflow: 'study' });
    choices.push({ question: 'What do my notes say?', workflow: 'study' });
    return choices.slice(0, 3);
  }
  if (result.help || result.highlights || result.highlightQuiz?.count === 0 || result.noteQuiz?.count === 0) return [];
  if (result.coach?.empty) return [];
  if (result.coach) {
    const choices = [];
    if (Number(result.coach.due) > 0) choices.push({ question: 'Review my due questions', workflow: 'study' });
    if (Number(result.coach.weak) > 0) choices.push({ question: 'Review my missed questions', workflow: 'study' });
    if (result.coach.subjects || result.coach.subject) choices.push({ question: 'Show my study progress', workflow: 'study' });
    choices.push({ question: 'When is my next review?', workflow: 'study' });
    return choices.slice(0, 4);
  }
  if (result.comparison?.entries?.length >= 2) return [
    { question: result.comparison.entries[0].unit ? 'By how much?' : 'How many more?', workflow: 'research' },
    { question: 'Put them in a comparison table', workflow: 'research' },
    { question: 'Show your sources', workflow: 'research' },
  ];
  if (result.table && result.pointTitles?.length >= 2) return [
    { question: 'Show your sources', workflow: 'research' },
    { question: 'Quiz me on ' + result.pointTitles[0], workflow: 'study' },
  ];
  if (result.kind === 'workspace') {
    const space = result.items?.[0]?.space || 'Study';
    const scope = result.scope === 'all spaces' ? 'Study' : space;
    const primary = result.items?.find(item => !['dashboard', 'agents', 'radio'].includes(item.category))?.title;
    const choices = [
      'Find notes in ' + scope,
      result.plan ? 'Show Canvas items in ' + space :
        'Turn my open tabs' + (result.scope === 'all spaces' ? '' : ' in ' + scope) + ' into a Canvas plan',
      primary && primary.length <= 72 ? 'Summarize ' + primary : 'Summarize my open tabs',
      'Show my ' + (space === 'Workshop' ? 'Study' : 'Workshop') + ' tabs',
    ];
    if (result.items?.length && !result.plan) choices.splice(2, 0, 'Quiz me on those tabs');
    return choices.map(question => ({ question, workflow: question.startsWith('Quiz me') ? 'study' : 'tabs' }));
  }
  if (result.instant) {
    if (result.reverse) return [{ question: result.reverse, workflow: 'ask' }];
    if (result.instant === 'definition') return [
      { question: 'Research ' + result.heading, workflow: 'research' },
      { question: 'Quiz me on ' + result.heading, workflow: 'study' },
    ];
    return [];
  }
  if (result.sources?.length) {
    const isWiki = source => publicAddress(source.url)?.hostname === 'en.wikipedia.org';
    const articles = result.sources.filter(isWiki);
    const topic = articles.find(article => article.url === result.citations?.[0])?.title || articles[0]?.title;
    const related = articles.find(article => article.title !== topic && article.title.length < 64)?.title;
    const choices = [{ question: 'Summarize these sources', workflow: 'summarize' }];
    if (result.pointTitles?.length >= 2) choices.push({ question: 'Put them in a comparison table', workflow: 'research' });
    choices.push({ question: 'Show your sources', workflow: 'research' });
    if (result.confidence?.note) choices.push({ question: 'Explain the evidence', workflow: 'research' });
    if (topic && topic.length < 70) {
      choices.push({ question: 'Quiz me on ' + topic, workflow: 'study' });
      if (result.pointTitles?.length === 2 && related) {
        choices.push({ question: 'Quiz me on ' + related, workflow: 'study' });
      } else if (related && topic.length + related.length < 90) {
        choices.push({ question: 'Compare ' + topic + ' and ' + related, workflow: 'research' });
      } else choices.push({ question: 'Find ' + topic + ' in my notes', workflow: 'tabs' });
    }
    if (result.label === 'Code') choices.push({ question: 'Summarize the last answer', workflow: 'summarize' });
    return choices;
  }
  if (result.kind === 'unavailable' || result.kind === 'address') return [];
  // Clarifications, honest live-info answers, offline code tools and small talk
  // should not offer an unrelated "Summarize the last answer" chip.
  if (result.clarify || result.fresh || result.coding) return [];
  if (result.kind === 'local' && result.agent === 'general' && !result.sources?.length) return [];
  return [{ question: 'Summarize the last answer', workflow: 'summarize' }];
}
