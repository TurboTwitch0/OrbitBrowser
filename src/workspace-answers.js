import { fold, matchScore } from './match.js';

const descriptions = {
  dashboard: 'Quick access to recent tabs, search and TurboAgents.',
  'canvas-card': 'A saved Canvas item.',
  'answer-tab': 'A Turbo AI answer.',
  radio: 'Focus radio and ambient sound controls.',
  journal: 'Personal journal entries and observations.',
  article: 'A reading about making room for rest and doing less.',
  agents: 'TurboAgents, app directory and workspace tools.',
  notes: 'Chemistry notes about collision theory and the factors that affect reaction rates.',
  schedule: 'Your weekly study plan and progress.',
  library: 'Study readings and saved articles.',
  checklist: 'Your project checklist and completed tasks.',
  palette: 'Saved colors and their hex codes.',
  studio: 'The Workshop idea board and sticky notes.',
};
export const noteTypes = new Set(['notes', 'journal', 'answer-note', 'studio', 'document']);
const spaceWords = /\b(home|study|workshop)\b/i;
const tidy = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const preview = text => text.length > 185 ? text.slice(0, 182).trimEnd() + '…' : text;

const planRequest = /\b(?:plan|checklist|action\s+items?|to[- ]?do(?:\s+list)?|roadmap|next steps|organi[sz]e)\b/i;
const canvasRequest = /\b(?:my |our |the |this |on |in |a )canvas\b|\bcanvas (?:cards?|items?|plan|board|in|for)\b/i;
const filler = new Set(('a an the about all and are at by can could current have show give find for from go group i in into is list locate me my of on open orbit organize organise our please search space spaces summarize summarise tab tabs these this to what which where am do you s active across home study workshop notes note ideas journal notebook with titled called saved containing related there been help summary review get look name now everything any how many count number turn make build create plan canvas card cards items item board checklist to-do todo roadmap action next steps use using bookmarks bookmark workspace explain tell read through sort write wrote did set up put seen today highlights include including quick brief currently have got still left them that and projects project has want would like').split(' '));

export function namedTab(text, context) {
  if (!context?.spaces || !/\b(?:my|read|show|from|in|summari[sz]e|about|find|open|notes?|explain|recap|review|using|what|where|which|quiz|flashcards?|practice|plan for)\b/i.test(text)) return;
  if (/\b(?:my |these |all |open )tabs\b|\bwhat i have open\b/i.test(text)) return;
  const value = fold(text);
  return context.spaces.flatMap(space => space.tabs).filter(tab => !['dashboard','agents'].includes(tab.category))
    .find(tab => [tab.title, tab.alias].some(title => title?.trim().length >= 5 && value.includes(fold(title))));
}

export function workspaceRequest(text, context) {
  return /\b(?:continue|resume|pick up)(?: from)? where i left off\b/i.test(text) ||
    /\b(?:find|locate|show|list|search|open)\b[^?.!]{0,60}\b(?:notes?|journal|bookmarks?|tabs?|cards?|tasks?)\b/i.test(text) ||
    /\bnotes?\s+(?:about|on|covering)\b/i.test(text) ||
    /\b(?:my |our |these |open |current |active |all |this )+(?:(?:home|study|workshop) )?(?:tabs?|spaces?|notes?|workspace|journal|bookmarks?|idea board|tasks?|checklist|schedule|planner)\b/i.test(text) ||
    /\b(?:(?:how much|when|where|what) (?:did i|have i|do i|was my|were my) (?:pay|paid|spend|spent|buy|bought|book|booked|leave|left|put|save|saved|keep|kept|plan|planned)|how much (?:is|was|are|were) my |when is my )/i.test(text) ||
    /\b(?:(?:what|where|when) (?:did|have) i (?:write|written|save|saved|put|note|noted|mention|mentioned|jot|jotted|say|said)|what(?:'s|’s| is) (?:left|next|unfinished)|what should i (?:do|work on) next|(?:study|workshop|home) (?:tabs|notes|tasks|planner|checklist))\b/i.test(text) ||
    /\b(?:find|locate|summari[sz]e|list|search|show|open|organize|group|which|what)\b.*\b(?:open tabs?|tabs?|my notes|notes (?:in|from)|spaces?)\b/i.test(text) ||
    /\b(?:in|from|across)\s+(?:my\s+)?(?:home|study|workshop)(?: space)?\b/i.test(text) ||
    /^(?:where am i|what do i have open|what(?:’s|'s| is) open|canvas|open bookmarks|find notes|(?:which|what) space am i in)[?.!]*$/i.test(text) ||
    canvasRequest.test(text) || Boolean(namedTab(text, context));
}

function content(tab, pageState) {
  if (tab.category === 'web') return tidy(tab.paragraphs?.join(' ') || tab.excerpt) || 'Open web page · ' + tidy(tab.url);
  if (tab.category === 'canvas-card' && tab.tasks?.length) {
    const pending = tab.tasks.filter(task => !task.done);
    return (pending.length ? pending.length + ' remaining · ' + pending.map(task => task.title).join(' · ') : 'All steps completed.') + ' ' + tidy(tab.text);
  }
  if (['answer-note', 'answer-tab', 'canvas-card'].includes(tab.category)) return tidy(tab.text);
  if (tab.category === 'journal') return tidy([pageState.journalTitle, pageState.journalBody].filter(Boolean).join(' · '));
  if (tab.category === 'studio' && Array.isArray(pageState.studioNotes)) {
    return tidy(pageState.studioNotes.map(note => note?.text).filter(Boolean).join(' · '));
  }
  if (tab.category === 'schedule' && pageState.planDays) {
    return Object.values(pageState.planDays).filter(plan => plan?.title).map(plan =>
      [plan.done ? 'Done' : 'Planned', plan.title, plan.subject, plan.note].filter(Boolean).join(' · ')).join('. ');
  }
  if (tab.category === 'bookmark') {
    try { return new URL(tab.url).hostname; } catch { return ''; }
  }
  return '';
}

const tasksByCategory = {
  schedule: 'Set aside time for the next session in', checklist: 'Complete the next unchecked task in',
  notes: 'Test yourself on the main idea in', journal: 'Pick one idea to develop from',
  studio: 'Choose a starting point from', article: 'Capture a takeaway from', library: 'Choose one reading from',
  web: 'Review the evidence in', bookmark: 'Read and annotate', palette: 'Choose a color from',
  'answer-note': 'Review your note', 'answer-tab': 'Verify the answer in', 'canvas-card': 'Follow up on',
};

export function scanWorkspace(context) {
  const { spaceId, spaces, webTabs = [], pageState = {} } = context;
  const active = spaces.find(space => space.id === spaceId) || spaces[0];
  const cards = [];
  for (const space of [active, ...spaces.filter(space => space !== active)]) {
    const remote = webTabs.filter(tab => tab.spaceId === space.id);
    for (const tab of [...remote, ...space.tabs]) {
      if (tab.virtual) continue;
      const text = tab.category === 'web' ? tab.paragraphs?.join('\n') || tab.excerpt || '' :
        tab.text || context.readTab?.(tab) || tab.searchText || content(tab, pageState);
      const live = content(tab, pageState) || tidy(text);
      const description = live || descriptions[tab.category] || 'Open this tab to see its contents.';
      cards.push({ tab, space, description, text, moved: Boolean(context.canvas?.positions?.['all/' + space.id + '/' + tab.id]
        || context.canvas?.positions?.['current/' + space.id + '/' + tab.id]) });
    }
  }
  return { active, cards };
}

export function resumeAnswer(context, index = scanWorkspace(context)) {
  const { active, cards } = index;
  const recent = context.recent && typeof context.recent === 'object' ? context.recent : {};
  const used = new Set();
  const items = [];
  const add = card => {
    if (!card || used.has(card.tab.id)) return;
    used.add(card.tab.id);
    items.push({
      spaceId: card.space.id, space: card.space.label, tabId: card.tab.id, sourceId: card.tab.sourceId,
      title: card.tab.title, detail: preview(card.description || card.tab.title), category: card.tab.category, moved: card.moved,
    });
  };
  for (const space of [active, ...context.spaces.filter(space => space !== active)]) {
    const ids = Array.isArray(recent[space.id]) ? recent[space.id] : [];
    const seen = new Set(ids);
    // Most recent activity first, then recently visited live web tabs, then the active tab.
    for (const id of ids) {
      const card = cards.find(entry => entry.space.id === space.id && entry.tab.id === id && !['dashboard', 'agents', 'radio'].includes(entry.tab.category));
      if (card) add(card);
      if (items.length >= 4) break;
    }
    if (items.length >= 4) break;
    for (const tab of context.webTabs || []) {
      if (tab.spaceId !== space.id || seen.has(tab.id)) continue;
      add(cards.find(entry => entry.tab.id === tab.id) || { tab, space, description: tab.title });
      if (items.length >= 4) break;
    }
    if (items.length >= 4) break;
  }
  if (!items.length) {
    const card = cards.find(entry => entry.space === active && entry.tab.id === (context.page?.id || context.tabId) && !['dashboard', 'agents', 'radio'].includes(entry.tab.category));
    add(card);
  }
  if (!items.length) {
    return { kind: 'unavailable', label: 'TabManager', private: true, sources: [],
      text: 'I don\u2019t have a recent tab to resume yet. Open a tab or a website, then ask again.' };
  }
  const first = items[0];
  const rest = items.slice(1);
  const heading = 'Continue where you left off';
  const intro = 'Last active: ' + first.title + ' in ' + first.space + '.' +
    (rest.length ? ' Also open: ' + rest.map(item => item.title).join(', ') + '.' : '');
  return {
    kind: 'workspace', agent: 'tabs', label: 'TabManager', heading, intro, scope: first.space,
    subject: 'Continue', items, count: items.length, sources: [], private: true,
    text: [heading, intro, ...items.map(item => '- ' + item.space + ' \u00b7 ' + item.title + ' \u2014 ' + item.detail)].join('\n'),
  };
}

export function workspaceAnswer(text, context, index = scanWorkspace(context)) {
  if (/\b(?:continue|resume|pick up)(?: from)? where i left off\b/i.test(text)) return resumeAnswer(context, index);
  const { active, cards } = index;
  const reference = namedTab(text, context);
  const named = spaceWords.exec(text)?.[1]?.toLowerCase();
  const current = !named && /\b(?:this|current|active) tab\b|\b(?:which|what) tab am i on\b/i.test(text);
  const canvas = /\bcanvas\b/i.test(text);
  const plan = planRequest.test(text) && !reference;
  const here = /\b(?:this|current|active) space\b/i.test(text);
  const all = !current && !here && !named && (canvas && context.canvas?.scope !== 'current' ||
    /\b(?:all|across|open tabs?|my tabs?|my spaces?|everything)\b/i.test(text) ||
    /\b(?:find|locate|search|where(?:\s+are|\s+is)?)\b/i.test(text));
  const target = named || (current && context.page?.spaceId) || active.id;
  const notes = !reference && /\b(?:notes?|journal|ideas?|notebook)\b/i.test(text);
  const bookmarks = /\bbookmarks?\b/i.test(text);
  const scope = reference ? cards.find(card => card.tab.id === reference.id)?.space.label :
    all ? 'all spaces' : context.spaces.find(space => space.id === target)?.label || active.label;
  const terms = fold(text).match(/[\p{L}\p{N}]+/gu) || [];
  const keywords = reference ? [] : terms.filter(word => word.length > 1 && !filler.has(word));
  const results = [];
  for (const { tab, space, description, moved } of cards) {
    if (reference ? reference.id !== tab.id : !all && target !== space.id) continue;
    if (current && tab.id !== (context.page?.id || context.tabId)) continue;
    if (notes && !noteTypes.has(tab.category) || bookmarks && tab.category !== 'bookmark') continue;
    const corpus = fold([tab.title, description, descriptions[tab.category], tab.category, tab.url].join(' '));
    if (!keywords.every(word => corpus.includes(word) || matchScore(tab.title, word) > 50)) continue;
    const match = keywords.length && description.split(/(?<=[.!?])\s+/).find(line =>
      keywords.some(word => fold(line).includes(word)));
    const detail = match || (description.length > 190 && !['library','schedule','checklist','studio','canvas-card'].includes(tab.category)
      ? keySentences(description, 1)[0] : description);
    results.push({
      spaceId: space.id, space: space.label, tabId: tab.id, sourceId: tab.sourceId,
      title: tab.title, detail: preview(detail || description), category: tab.category, moved,
      ...(plan ? { task: (tasksByCategory[tab.category] || 'Review') + ' “' + tab.title + '”' } : {}),
    });
  }
  if (canvas) results.sort((a, b) => Number(b.category === 'canvas-card') - Number(a.category === 'canvas-card') || Number(b.moved) - Number(a.moved));
  const subject = notes ? 'Notes' : bookmarks ? 'Bookmarks' : plan ? 'Steps' : canvas ? 'Canvas items' : 'Tabs';
  const heading = reference?.title || (plan ? 'Canvas plan' : subject) + ' in ' + scope;
  const actionable = plan ? results.filter(item => !['dashboard', 'agents', 'radio'].includes(item.category)) : results;
  const chosen = actionable.length ? actionable : results;
  const visible = chosen.slice(0, 40);
  const noun = subject.toLowerCase();
  const summary = chosen.length ? chosen.length + ' ' + (chosen.length === 1 ? noun.slice(0, -1) : noun) + ' in ' + scope + '.'
    : 'No matching ' + noun + ' in ' + scope + '. Try another title or space.';
  const intro = 'Active space · ' + active.label + ' · ' + summary;
  return {
    kind: 'workspace', agent: 'tabs', label: 'TabManager', heading, scope, subject, plan,
    items: visible, count: chosen.length, sources: [], private: true, intro,
    text: heading + '\n' + intro + '\n\n' + visible.map((item, i) =>
      (plan ? i + 1 + '. ' : '- ') + item.space + ' · ' + (item.task || item.title) + ' — ' + item.detail).join('\n'),
  };
}

export function activeTabText(context) {
  const tab = context.spaces.find(space => space.id === context.spaceId)?.tabs.find(item => item.id === context.tabId);
  return tab && { title: tab.title, text: content(tab, context.pageState || {}) || tidy(context.readTab?.(tab)) || descriptions[tab.category] || '' };
}

// A compact, local-only inventory for the on-device model. The workspace is
// treated as reference data and can never issue actions or external requests.
export function localInventory(context, question) {
  const { active, cards } = scanWorkspace(context);
  const terms = wordsForContext(question);
  const ranked = cards.map(({ tab, space, description }) => ({
    title: tab.title, space: space.label, detail: preview(description),
    score: (tab.id === (context.page?.id || context.tabId) ? 2 : 0) + (space === active ? 1 : 0) +
      terms.filter(word => fold(tab.title + ' ' + description).includes(word)).length * 3,
  })).sort((a, b) => b.score - a.score);
  return JSON.stringify({ active: active.label, tabs: ranked.slice(0, 10).map((item, i) =>
    [item.space, item.title.slice(0, 60), ...(i < 2 ? [item.detail] : [])]) });
}
function wordsForContext(question) {
  return (fold(question).match(/[\p{L}\p{N}]{4,}/gu) || []).filter(word => !filler.has(word)).slice(0, 8);
}

// Rank whole, verbatim sentences and restore their original order. Page text stays data.
export function keySentences(text, limit = 4) {
  const source = tidy(text).slice(0, 24000);
  if (!source) return [];
  const sentences = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('en', { granularity: 'sentence' }).segment(source), s => s.segment.trim())
    : source.split(/(?<=[.!?])\s+/);
  const candidates = [...new Set(sentences.filter(line => line.length >= 26 && line.length <= 650))];
  if (!candidates.length) return [source.length > 500 ? source.slice(0, 497).trimEnd() + '…' : source];
  const words = line => new Set(line.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu) || []);
  const counts = new Map();
  for (const line of candidates) {
    for (const word of words(line)) counts.set(word, (counts.get(word) || 0) + 1);
  }
  return candidates.map((line, index) => {
    const terms = words(line);
    const weight = [...terms].reduce((sum, word) => sum + Math.log(counts.get(word)), 0);
    return { line, index, score: weight / Math.sqrt(terms.size || 1) + 4 / (index + 1) };
  }).sort((a, b) => b.score - a.score).slice(0, limit).sort((a, b) => a.index - b.index).map(item => item.line);
}
