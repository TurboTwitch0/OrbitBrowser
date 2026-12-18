import { taskRecords } from './pages.js';
import { rankPassages } from './passages.js';

export function durationInMinutes(question) {
  const normalized = question.replace(/\bhalf (?:an |a )?hour\b/i, '30 minutes').replace(/\b(?:an|one)[ -]hour\b/i, '1 hour');
  const found = /(?<![\d.])(-?\d+(?:\.\d+)?)\s*[- ]?\s*(minutes?|mins?|hours?|hrs?|h|m)\b/i.exec(normalized);
  if (!found) return 0;
  const hours = /^h/i.test(found[2]);
  const extra = hours && /^\s*(?:and\s+)?(\d+)\s*(?:minutes?|mins?|m)\b/i.exec(normalized.slice(found.index + found[0].length));
  const minutes = Number(found[1]) * (hours ? 60 : 1) + (extra ? Number(extra[1]) : 0);
  return Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 1440 ? minutes : -1;
}

export function agendaRequest(question) {
  return /\b(?:unfinished|pending|remaining|incomplete|overdue|outstanding|unchecked|completed|checked off|finished|still (?:to do|open|left))\b.*\b(?:tasks?|plans?|work|items?|study|workshop|home|canvas|checklist|to-?dos?)\b/i.test(question)
    || /\b(?:tasks?|plans?|items?|checklist|canvas)\b.*\b(?:left|due|next|pending|remaining|unfinished|completed|incomplete|done|still open|are open)\b/i.test(question)
    || /\bwork\b.*\b(?:left|due|next|pending|remaining|unfinished|incomplete|still open)\b/i.test(question)
    || /\bwhat (?:have i|did i) (?:done|finished|completed|checked off)\b/i.test(question)
    || /\b(?:what(?:'s|’s| is| do i have| have i got) (?:still )?(?:left|next|due|unfinished)|what (?:have|did) i (?:finish|complete|check off)|what should i (?:do|work on|tackle|focus on) next|(?:my|workshop|study|home|canvas) (?:tasks?|to[- ]?dos?|schedule|checklist)|on (?:my|the) (?:agenda|schedule|checklist))\b/i.test(question);
}

export function namedSpace(question) {
  const match = /\b(?:in|from|for|across) (?:my |the )?(home|study|workshop)\b/i.exec(question)
    || /\b(home|study|workshop) (?:space|tabs?|notes?|plan|planner|tasks?|checklist|session)\b/i.exec(question)
    || /\b(home|workshop)\b/i.exec(question);
  return match?.[1].toLowerCase();
}

function localDate(now, offset) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function identity(doc) {
  return { spaceId: doc.spaceId, space: doc.space, tabId: doc.tabId, category: doc.category, title: doc.title,
    sourceId: doc.sourceId, url: doc.url, source: doc.source, quote: doc.quote };
}

export function pendingWork(question, context, docs, now = new Date()) {
  const spaceId = namedSpace(question) || (/\b(?:this|active|current) space\b/i.test(question) ? context.spaceId : null);
  const space = context.spaces.find(item => item.id === spaceId);
  const canvas = /\bcanvas\b/i.test(question);
  const checked = /\b(?:completed|checked off|finished|already done|are done|have i (?:done|completed)|did i (?:check off|finish|complete))\b/i.test(question);
  const date = /\btomorrow\b/i.test(question) ? localDate(now, 1) : /\btoday\b/i.test(question) ? localDate(now, 0) : null;
  const include = doc => (!space || doc.spaceId === space.id) && (!canvas || doc.category === 'canvas-card')
    && (!/\b(?:schedule|planner|agenda)\b/i.test(question) || doc.category === 'schedule')
    && (!/\bchecklist\b/i.test(question) || doc.category === 'checklist' || doc.category === 'canvas-card');
  const today = localDate(now, 0);
  const items = [];
  for (const doc of docs.filter(include)) {
    const tasks = taskRecords(doc.tab, context.pageState || {});
    for (const task of tasks) {
      if (!task.title || Boolean(task.done) !== checked || date && task.date !== date) continue;
      if (/\boverdue\b/i.test(question) && (!task.date || task.date >= today)) continue;
      const priority = task.date === today ? 5 : task.date && task.date < today ? 4 : doc.category === 'canvas-card' ? 3 :
        doc.category === 'checklist' ? 2 : 1;
      items.push({ ...identity(doc), task: task.title, quote: task.title,
        detail: [doc.title, task.detail].filter(Boolean).join(' · '), priority });
    }
  }
  items.sort((a, b) => b.priority - a.priority);
  const scope = space?.label || 'all spaces';
  const heading = (checked ? 'Completed' : 'Still to do') + (canvas ? ' on Canvas' : '') + (space ? ' in ' + scope : '');
  const count = items.length;
  const intro = (count ? count + (count === 1 ? ' task' : ' tasks') : 'No matching tasks') +
    (date ? ' scheduled for ' + date : ' in ' + scope) + '.';
  const visible = items.slice(0, 40);
  return {
    kind: 'workspace', label: 'TabManager', agent: 'tabs', private: true, agenda: true, checked, scope,
    heading, intro, count, items: visible, sources: [], subject: 'Tasks', agendaQuery: question,
    text: [heading, intro, ...visible.map(item => '- ' + item.task + ' · ' + item.detail)].join('\n'),
  };
}

// Plan durations are integers. Allocate the remainder by fractional weight so
// the sum of the displayed blocks always equals the time the user asked for.
function distribute(minutes, weights) {
  const total = weights.reduce((sum, amount) => sum + amount, 0);
  const exact = weights.map(weight => 1 + (minutes - weights.length) * weight / total);
  const blocks = exact.map(Math.floor);
  let remaining = minutes - blocks.reduce((sum, amount) => sum + amount, 0);
  const order = exact.map((value, i) => ({ i, fraction: value - blocks[i] })).sort((a, b) => b.fraction - a.fraction);
  for (const block of order) {
    if (remaining-- <= 0) break;
    blocks[block.i]++;
  }
  return blocks;
}

export function timePlan(documents, minutes, agenda) {
  const work = documents.filter(doc => !['dashboard', 'agents', 'radio'].includes(doc.category) && doc.text);
  const maximum = Math.min(8, Math.max(1, Math.floor(minutes / 3)));
  const items = [];
  const add = (doc, task, detail, weight) => items.push({ ...identity(doc), action: task, task, detail, weight,
    ...(doc.text?.includes(detail) ? { quote: detail } : {}) });
  if (agenda?.length) {
    for (const item of agenda.slice(0, maximum)) add(item, item.action || item.task, item.detail, item.weight || 1);
  } else if (work.length === 1) {
    const doc = work[0];
    const facts = rankPassages([doc], '', { overview: true, limit: 3 });
    const topic = doc.title;
    add(doc, 'Read ' + topic + ' and pick the main idea', facts[0]?.quote || topic, 2);
    if (maximum >= 2) add(doc, 'Explain it without looking', 'Use an example to connect the idea to something you know.', 3);
    if (maximum >= 3) add(doc, 'Check your explanation against the source', facts[1]?.quote || 'Correct one gap and write a question for later.', 1);
  } else {
    for (const doc of work.slice(0, maximum)) {
      const text = rankPassages([doc], '', { overview: true, limit: 1 })[0]?.quote;
      const task = doc.category === 'schedule' ? 'Choose the next session in ' :
        doc.category === 'library' ? 'Pick a reading from ' : doc.category === 'studio' ? 'Sketch one idea from ' :
        doc.category === 'journal' ? 'Expand one thought from ' : 'Review and recall one point from ';
      add(doc, task + doc.title, text || doc.title, doc.category === 'schedule' ? 1 : 2);
    }
  }
  if (!items.length) return null;
  const blocks = distribute(minutes, items.map(item => item.weight));
  let elapsed = 0;
  items.forEach((item, index) => {
    item.startMinute = elapsed;
    item.minutes = blocks[index];
    item.task = blocks[index] + ' min · ' + item.task;
    elapsed += blocks[index];
  });
  const subject = items.every(item => item.title === items[0].title) ? items[0].title :
    items.every(item => item.space === items[0].space) ? items[0].space : 'your tabs';
  const heading = minutes + '-minute plan for ' + subject;
  const left = (agenda?.length || work.length) - items.length;
  const intro = items.length + (items.length === 1 ? ' block' : ' blocks') +
    (left > 0 ? ' · ' + left + ' more for later' : '') + ' · Send to Canvas to track your progress.';
  const sources = Array.from(new Map(items.filter(item => item.source).map(item => [item.source.url, item.source])).values());
  return { kind: 'workspace', label: 'TabManager', agent: 'tabs', private: true, heading, intro, plan: true,
    scope: items.every(item => item.space === items[0].space) ? items[0].space : 'all spaces', minutes, items, count: items.length, sources, subject: 'Steps',
    text: [heading, ...items.map((item, i) => (i + 1) + '. ' + item.task + '\n' + item.detail),
      ...sources.map(source => source.title + ' · ' + source.url)].join('\n\n') };
}
