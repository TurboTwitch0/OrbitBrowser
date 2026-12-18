import { taskRecords } from './pages.js';
import { studySummary } from './study-progress.js';

// Pure Orbit Today model. It only uses real workspace data and never invents
// statistics or activity. Missing data simply yields fewer sections.
const clean = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

export function todayOverview(space, { pageState = {}, notes = [], webTabs = [], recent = {}, limit = 4 } = {}) {
  const tabs = [...(space?.tabs || []), ...(Array.isArray(webTabs) ? webTabs.filter(tab => tab?.spaceId === space?.id) : [])];
  const state = pageState || {};
  const unfinished = [];
  for (const tab of space?.tabs || []) {
    if (!['canvas-card', 'checklist', 'schedule'].includes(tab?.category)) continue;
    let records = [];
    try { records = taskRecords(tab, state) || []; } catch { records = []; }
    for (const record of records) {
      if (record?.done) continue;
      const label = clean(record.title || record.task);
      if (!label) continue;
      unfinished.push({ task: label, detail: clean(record.detail || record.date || tab.title), tabId: tab.id, spaceId: space.id, category: tab.category });
    }
  }
  const recentIds = Array.isArray(recent?.[space?.id]) ? recent[space.id] : [];
  const recentTabs = recentIds.map(id => tabs.find(tab => tab.id === id) || notes.find(note => note.id === id)).filter(Boolean)
    .filter(tab => tab.category !== 'dashboard' && tab.id !== 'turboagents')
    .slice(0, limit)
    .map(tab => ({ id: tab.id, spaceId: tab.spaceId || space.id, title: clean(tab.title) || 'Untitled', category: tab.category || 'page', sourceId: tab.sourceId }));
  const recentNotes = [...notes.filter(note => note?.spaceId === space.id && typeof note.title === 'string')]
    .slice(-limit).reverse()
    .map(note => ({ id: note.id, spaceId: note.spaceId, title: clean(note.title) || 'Saved note', category: note.category || 'answer-note' }));
  const suggestions = [];
  const add = (label, question, workflow) => {
    if (suggestions.length < 3 && !suggestions.some(item => item.question === question)) suggestions.push({ label, question, workflow });
  };
  if (unfinished.length) add('Make a plan for what’s left', 'What do I have left to finish?', 'tabs');
  if (space?.id === 'study' || notes.some(note => note?.spaceId === space?.id && /study|notes|quiz|revision/i.test(note.title || ''))) {
    add('Start a 30-minute study session', 'Create a 30-minute study session', 'tabs');
    add('Quiz what I learned today', 'Quiz me on everything I learned today', 'study');
  }
  if ((space?.id === 'workshop' && unfinished.length) || unfinished.some(task => task.category === 'canvas-card')) {
    add('Organize this space', 'Organize my ' + (space?.label || 'Workspace') + ' space', 'tabs');
  }
  add('Continue where I left off', 'Continue where I left off', 'tabs');
  add('Summarize my open tabs', 'Summarize my open tabs', 'summarize');
  const progress = studySummary();
  const study = progress.attempted > 0 ? progress : null;
  return { tasks: unfinished.slice(0, limit), notes: recentNotes, recent: recentTabs, suggestions, study, counts: { tasks: unfinished.length } };
}
