const descriptions = {
  dashboard: 'Quick access to your Home tabs, search and TurboAgents.',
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
const noteTypes = new Set(['notes', 'journal', 'answer-note', 'studio', 'document']);
const spaceWords = /\b(home|study|workshop)\b/i;
const tidy = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const preview = text => text.length > 185 ? text.slice(0, 182).trimEnd() + '…' : text;

export function workspaceRequest(text) {
  return /\b(?:my |our |these |open |current |active |all |this )+(?:tabs?|spaces?|notes?|workspace|journal|bookmarks?)\b/i.test(text) ||
    /\b(?:find|locate|summari[sz]e|list|search|show|open|organize|group|which|what)\b.*\b(?:open tabs?|tabs?|my notes|notes (?:in|from)|spaces?)\b/i.test(text) ||
    /\b(?:in|from|across)\s+(?:my\s+)?(?:home|study|workshop)(?: space)?\b/i.test(text) ||
    /^(?:where am i|what do i have open|what(?:'s| is) open)[?.!]*$/i.test(text);
}

function content(tab, pageState) {
  if (tab.category === 'web') return tidy(tab.paragraphs?.join(' ') || tab.excerpt);
  if (tab.category === 'answer-note') return tidy(tab.text);
  if (tab.category === 'journal') return tidy([pageState.journalTitle, pageState.journalBody].filter(Boolean).join(' · '));
  if (tab.category === 'studio' && Array.isArray(pageState.studioNotes)) {
    return tidy(pageState.studioNotes.map(note => note?.text).filter(Boolean).join(' · '));
  }
  if (tab.category === 'schedule') {
    return Object.values(pageState.planDays || {}).map(plan => tidy(plan?.title)).filter(Boolean).join(' · ');
  }
  if (tab.category === 'bookmark') return new URL(tab.url).hostname;
  return '';
}

export function workspaceAnswer(text, context) {
  const { spaceId, spaces, webTabs = [], pageState = {} } = context;
  const active = spaces.find(space => space.id === spaceId);
  const named = spaceWords.exec(text)?.[1]?.toLowerCase();
  const current = !named && /\b(?:this|current|active) tab\b|\b(?:which|what) tab am i on\b/i.test(text);
  const all = !current && !named && /\b(?:all|across|open tabs?|my tabs?|my spaces?)\b/i.test(text);
  const target = named || (current && context.page?.spaceId) || spaceId;
  const notes = /\b(?:notes?|journal|ideas?|notebook)\b/i.test(text);
  const scope = all ? 'all spaces' : spaces.find(space => space.id === target)?.label || active.label;
  const terms = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const filler = new Set('a an the about all and are at by can could current have show give find for from go group i in into is list locate me my of on open orbit organize our please search space spaces summarize summarise tab tabs these this to what which where am do you s active across home study workshop notes note ideas journal notebook with titled called saved containing related there have been help summary review get look name me now please everything any which'.split(' '));
  const keywords = terms.filter(word => word.length > 1 && !filler.has(word) && !['how', 'many', 'count', 'number'].includes(word));
  const results = [];
  const ordered = [active, ...spaces.filter(space => space !== active)];
  for (const space of ordered) {
    if (!all && target !== space.id) continue;
    const remote = webTabs.filter(tab => tab.spaceId === space.id);
    for (const tab of [...remote, ...space.tabs]) {
      if (current && tab.id !== (context.page?.id || context.tabId)) continue;
      if (notes && !noteTypes.has(tab.category)) continue;
      const live = content(tab, pageState) || tidy(context.readTab?.(tab));
      const description = live || descriptions[tab.category] || 'Open this tab to see its contents.';
      const corpus = [tab.title, description, descriptions[tab.category], tab.category, tab.url].join(' ').toLowerCase();
      if (!keywords.every(word => corpus.includes(word))) continue;
      const match = keywords.length && description.split(/(?<=[.!?])\s+/).find(line =>
        keywords.some(word => line.toLowerCase().includes(word)));
      results.push({
        spaceId: space.id, space: space.label, tabId: tab.id, sourceId: tab.sourceId,
        title: tab.title, detail: preview(match || description),
      });
    }
  }
  const subject = notes ? 'Notes' : 'Tabs';
  const heading = subject + ' in ' + scope;
  const visible = results.slice(0, 40);
  const summary = results.length ? results.length + (notes ? ' note' : ' tab') + (results.length === 1 ? '' : 's') + ' in ' + scope + '.'
    : 'No matching ' + subject.toLowerCase() + ' in ' + scope + '. Try another title or space.';
  return {
    kind: 'workspace', agent: 'tabs', label: 'TabManager', heading,
    items: visible, count: results.length, sources: [], private: true,
    text: 'Active space · ' + active.label + '\n' + summary + '\n\n' +
      visible.map(item => '- ' + item.space + ' · ' + item.title + ' — ' + item.detail).join('\n'),
    intro: 'Active space · ' + active.label + ' · ' + summary,
  };
}

export function activeTabText(context) {
  const tab = context.spaces.find(space => space.id === context.spaceId)?.tabs.find(item => item.id === context.tabId);
  return tab && { title: tab.title, text: content(tab, context.pageState || {}) || tidy(context.readTab?.(tab)) || descriptions[tab.category] || '' };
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
