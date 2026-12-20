import { taskRecords } from './pages.js';
import { reviewForecast, studySummary } from './study-progress.js';

// Pure Orbit Today model. It only uses real workspace data and never invents
// statistics or activity. Missing data simply yields fewer sections.
const clean = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

const localKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');

export function todayOverview(space, { pageState = {}, notes = [], webTabs = [], recent = {}, limit = 4, now = new Date() } = {}) {
  const tabs = [...(space?.tabs || []), ...(Array.isArray(webTabs) ? webTabs.filter(tab => tab?.spaceId === space?.id) : [])];
  const state = pageState || {};
  const unfinished = [];
  const upcoming = [];
  const today = localKey(now);
  const weekEnd = localKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
  for (const tab of space?.tabs || []) {
    if (!['canvas-card', 'checklist', 'schedule'].includes(tab?.category)) continue;
    let records = [];
    try { records = taskRecords(tab, state) || []; } catch { records = []; }
    for (const record of records) {
      if (record?.done) continue;
      const label = clean(record.title || record.task);
      if (!label) continue;
      unfinished.push({ task: label, detail: clean(record.detail || record.date || tab.title), tabId: tab.id, spaceId: space.id, category: tab.category });
      const date = typeof record.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.date) && Number.isFinite(Date.parse(record.date + 'T00:00:00Z')) ? record.date : null;
      if (date && date >= today && date <= weekEnd) {
        upcoming.push({ task: label, detail: clean(record.detail), time: clean(record.start), end: clean(record.end),
          subject: clean(record.subject), note: clean(record.note), date, tabId: tab.id, spaceId: space.id, category: tab.category });
      }
    }
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '') || a.task.localeCompare(b.task));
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
  const progress = studySummary(now);
  const reviews = reviewForecast(now);
  const studySpace = space?.id === 'study' || notes.some(note => note?.spaceId === space?.id && /study|notes|quiz|revision/i.test(note.title || ''));
  if (progress.due > 0) add('Review due questions', 'Review my due questions', 'study');
  if (space?.id === 'study' && progress.attempted > 0) {
    add('What to study next', 'What should I study today?', 'study');
    add('Show my review schedule', 'Show my review schedule', 'study');
  }
  if (unfinished.length) add('Make a plan for what’s left', 'What do I have left to finish?', 'tabs');
  if (studySpace) {
    add('Start a 30-minute study session', 'Create a 30-minute study session', 'tabs');
    add('Quiz what I learned today', 'Quiz me on everything I learned today', 'study');
  }
  if (space?.id === 'study' && progress.attempted === 0) add('What to study next', 'What should I study today?', 'study');
  if ((space?.id === 'workshop' && unfinished.length) || unfinished.some(task => task.category === 'canvas-card')) {
    add('Organize this space', 'Organize my ' + (space?.label || 'Workspace') + ' space', 'tabs');
  }
  add('Continue where I left off', 'Continue where I left off', 'tabs');
  add('Summarize my open tabs', 'Summarize my open tabs', 'summarize');
  const study = progress.attempted > 0 ? progress : null;
  return { tasks: unfinished.slice(0, limit), upcoming: upcoming.slice(0, limit * 2), notes: recentNotes, recent: recentTabs, suggestions,
    study, progress, reviews, counts: { tasks: unfinished.length, upcoming: upcoming.length } };
}
