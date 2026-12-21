import { instantPreview } from './instant.js';
import { hasCredentials, isPrivatePrompt, privacyNotice } from './private-input.js';
import { objectFromStorage } from './state.js';
import { fold, matchScore } from './match.js';
import { workspaceRequest } from './workspace-answers.js';
import { matchNormalizedText, matchTerms, textMatch } from './passages.js';
import { fixSpelling, relatedSearches, workspaceCorrection } from './query-fix.js';
import { loadReadings } from './readings.js';
import { addressIntent, read, save } from './state.js';
import { isCodeQuestion } from './code-help.js';
import { looksLikeMath } from './math-reason.js';
import { normalizeQuestion } from './language.js';

export const AGENT_MENU = [
  { id: 'research', name: 'Research', icon: 'search', detail: 'Find answers with public sources' },
  { id: 'compare', name: 'Compare', icon: 'canvas', detail: 'Compare topics, websites and documents' },
  { id: 'summarize', name: 'Summarize', icon: 'note', detail: 'Condense a page, notes or pasted text' },
  { id: 'study', name: 'Study', icon: 'study', detail: 'Build study notes and recall questions' },
  { id: 'planner', name: 'Planner', icon: 'clock', detail: 'Plan sessions, tasks and Canvas steps' },
  { id: 'code', name: 'Code', icon: 'code', detail: 'Explore code and developer documentation' },
  { id: 'writer', name: 'Writer', icon: 'note', detail: 'Improve grammar, tone and clarity' },
  { id: 'math', name: 'Math', icon: 'bolt', detail: 'Solve math problems with clear steps' },
  { id: 'tabs', name: 'TabManager', icon: 'tabs', detail: 'Find tabs and notes across your spaces' },
];
export const agentById = id => AGENT_MENU.find(item => item.id === id);
export const HISTORY_KEY = 'orbit.recent-searches.v1';
const normalize = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
const aiQuery = /^(?:how|who|what|when|where|why|which|can you|could you|would you|draft|help|teach|write|create|explain|summari[sz]e|compare|describe|tell me|solve|brainstorm|make|define|translate|plan|show me|find (?:my |the )?(?:tabs|notes))\b|[?？]$|^\s*\d[\d\s()+\-*/.×÷]*[+\-*/×÷]\s*\d/i;

export function mentionAt(text, cursor = text.length) {
  const before = text.slice(0, cursor);
  const match = /(?:^|\s)@([a-z]*)$/i.exec(before);
  if (!match) return null;
  const start = cursor - match[1].length - 1;
  const suffix = /^[a-z]*/i.exec(text.slice(cursor))[0];
  return { start, end: cursor + suffix.length, filter: match[1].toLowerCase() };
}

export function takeMention(text) {
  const match = /(?:^|\s)@([a-z]+)(?:\s+|$)/i.exec(text);
  if (!match) return null;
  const agent = AGENT_MENU.find(item => item.name.toLowerCase() === match[1].toLowerCase());
  if (!agent) return null;
  return { agent, text: (text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length)).trim() };
}

export function recentSearches() {
  const items = read(HISTORY_KEY, []);
  if (!Array.isArray(items)) return [];
  return items.filter(item => typeof item?.query === 'string' && item.query.trim() && item.query.length <= 1200 && !isPrivatePrompt(item.query)
    && (['auto', 'ask', 'web'].includes(item.workflow) || agentById(item.workflow))).slice(0, 20);
}

export function rememberSearch(text, workflow = 'auto') {
  const query = text.trim();
  if (!query || query.length > 1200 || /[\r\n]/.test(query) || ['tabs', 'summarize'].includes(workflow) || isPrivatePrompt(query)) return;
  const { url, invalid } = addressIntent(query);
  if (url || invalid) return;
  const items = recentSearches().filter(item => normalize(item.query) !== normalize(query));
  save(HISTORY_KEY, [{ query, workflow }, ...items].slice(0, 20));
}

export function deleteSearch(query) {
  return save(HISTORY_KEY, query ? recentSearches().filter(item => item.query !== query) : []);
}

const notes = new Set(['notes', 'answer-note', 'journal', 'studio', 'document']);
const ranked = (a, b) => b.match - a.match;
const bodyText = tab => tab.searchText || tab.text || tab.paragraphs?.join('\n') || tab.excerpt;

function matchingTabs(spaces, filter, scope = {}) {
  const tokens = filter.split(' ');
  return spaces.filter(space => !scope.space || scope.space === space.id).flatMap(space => space.tabs.map(tab => {
    const uri = fold(tab.url);
    const saved = tab.category === 'bookmark';
    const note = notes.has(tab.category);
    if (scope.kind === 'note' && !note || scope.kind === 'bookmark' && !saved ||
      scope.kind === 'web' && !tab.sourceId || scope.kind === 'canvas' && tab.category !== 'canvas-card') return null;
    const kind = saved ? 'Bookmark' : note ? 'Note' : tab.category === 'canvas-card' ? 'Canvas' : '';
    const name = matchScore(tab.title, filter);
    const alias = tab.alias ? matchScore(tab.alias, filter) : 0;
    const address = uri.replace(/^https?:\/\/(?:www\.)?/, '').split(/[/?#]/)[0];
    if (scope.site && (!/^https?:/.test(uri) || address !== scope.site && !address.endsWith('.' + scope.site))) return null;
    const domain = saved || tab.sourceId ? matchScore(address, filter) : 0;
    let match = filter && (uri === filter || tab.id === filter) ? 100 : Math.max(name, alias, domain);
    let hit;
    if (!match && !filter.startsWith('orbit://')) {
      const terms = fold([tab.title, tab.category, kind, uri, space.label, tab.alias, tab.folder].filter(Boolean).join(' '));
      if (tokens.every(word => terms.includes(word))) match = 38;
      else if (filter.length >= 3) {
        hit = textMatch(bodyText(tab), filter);
        if (hit) match = hit.exact && filter.length > 4 ? 54 : 45;
      }
    }
    return match ? { type: 'tab', title: tab.title, icon: tab.sourceId || saved ? 'globe' : note ? 'note' : 'tabs',
      subtitle: [kind, space.label, tab.folder].filter(Boolean).join(' · '), tabId: tab.id, spaceId: space.id,
      sourceId: tab.sourceId, match, saved, note, description: hit?.snippet, quote: hit?.match, url: tab.url } : null;
  })).filter(Boolean).sort(ranked);
}

function scopedTabs(term, spaces) {
  const scope = {};
  const filter = term.replace(/(?:^|\s)(in|is|site):(\S*)/g, (_, field, value) => {
    if (field === 'in') scope.space = value;
    if (field === 'is') scope.kind = value === 'canvas' ? value : value.replace(/s$/, '');
    if (field === 'site') scope.site = value.replace(/^www\./, '');
    return ' ';
  }).trim().replace(/\s+/g, ' ');
  if (!Object.keys(scope).length) return;
  if ('space' in scope && !spaces.some(space => scope.space === space.id)) return { groups: [], error: 'Try in:home, in:study or in:workshop.' };
  if ('kind' in scope && !['note', 'bookmark', 'web', 'canvas', 'tab'].includes(scope.kind)) return { groups: [], error: 'Try is:note, is:bookmark, is:web or is:canvas.' };
  if ('site' in scope && !scope.site) return { groups: [], error: 'Enter a site, like site:example.com.' };
  const items = matchingTabs(spaces, filter, scope).slice(0, 20);
  if (items.length) return { groups: [{ title: 'In your workspace', items }] };
  const request = filter.length >= 4 && filter.length <= 160 && !/["“”]/.test(filter)
    ? { kind: 'meaning', scope, filter } : undefined;
  return { groups: [], request, error: 'No matching tabs. Try a shorter phrase or remove a filter.' };
}

// Reuse the same space, site and item-type restrictions as lexical matching.
// Only run this after an explicit local filter returned no ordinary matches.
export async function relatedTabs({ scope, filter }, spaces, rank, signal) {
  const records = new Map(spaces.map(space => [space.id, new Map(space.tabs.map(tab => [tab.id, tab]))]));
  const docs = matchingTabs(spaces, '', scope).flatMap(choice => {
    const tab = records.get(choice.spaceId).get(choice.tabId);
    const text = bodyText(tab);
    return text ? [{ choice, text }] : [];
  });
  if (!docs.length) return [];
  const rows = await rank(docs, filter, signal);
  signal.throwIfAborted();
  const used = new Set();
  return (rows || []).flatMap(({ doc, quote }) => {
    if (used.has(doc)) return [];
    used.add(doc);
    return [{ ...doc.choice, description: quote, quote }];
  });
}

// Match within individual paragraphs so every returned quote has a place
// Reader can highlight, even past the general page search character limit.
const readingIndex = new WeakMap();
function readingHit(reading, filter) {
  let index = readingIndex.get(reading);
  if (!index) {
    index = reading.paragraphs.map(text => /[^\x00-\x7f]/.test(text) ? fold(text) : text.toLowerCase());
    readingIndex.set(reading, index);
  }
  const exact = index.findIndex(text => text.includes(filter));
  if (exact >= 0) return matchNormalizedText(reading.paragraphs[exact], index[exact], filter);
  if (!filter.includes(' ')) return;
  const terms = matchTerms(filter);
  if (terms.length < 2 || terms.length > 6) return;
  for (let i = 0; i < index.length; i++) {
    const hit = matchNormalizedText(reading.paragraphs[i], index[i], filter, terms);
    if (hit) return hit;
  }
}

function readingMatches(filter) {
  if (!filter || filter.length < 3 || filter.length > 120) return [];
  return loadReadings().flatMap(reading => {
    const titleScore = matchScore(reading.title, filter);
    const hit = titleScore ? null : readingHit(reading, filter);
    if (!titleScore && !hit) return [];
    let host = '';
    try { host = new URL(reading.url).hostname.replace(/^www\./, ''); } catch { return []; }
    return [{ type: 'reading', icon: 'globe', title: reading.title, subtitle: 'Saved reading · ' + host,
      url: reading.url, description: hit?.snippet, quote: hit?.match, match: titleScore || 46 }];
  }).sort(ranked).slice(0, 3);
}

export function suggestions(value, spaces, history, selectedAgent, engine = 'duckduckgo') {
  const query = value.trim();
  const term = fold(query);
  const groups = [];
  const add = (title, items) => { if (items.length) groups.push({ title, items }); };
  if (hasCredentials(query)) return { groups, error: privacyNotice };
  if (isPrivatePrompt(query)) {
    add('On this device', [{ type: 'ask', workflow: 'ask', icon: 'bolt', title: query, subtitle: 'Ask Turbo AI privately' }]);
    return { groups };
  }
  if (selectedAgent) {
    add('TurboAgents', [{ type: 'ask', workflow: selectedAgent.id, icon: selectedAgent.icon,
      title: query || selectedAgent.detail, subtitle: '@' + selectedAgent.name }]);
    return { groups };
  }
  const scoped = scopedTabs(term, spaces);
  if (scoped) return scoped;
  const internal = /^orbit:\/\//.test(term);
  const { answer, request } = instantPreview(query);
  const { url, invalid } = addressIntent(query);
  const target = term.replace(/^(?:open|switch to|jump to|take me to|go to|show)\s+(?:the\s+|my\s+)?/, '')
    .replace(/^(?:bookmark|note|tab)[: ]+/, '').replace(/\s+space$/, '');
  const names = spaces.map(space => ({ type: 'space', title: space.label, icon: space.id, spaceId: space.id,
    subtitle: 'Switch space', match: term === 'orbit://' + space.id ? 100 : matchScore(space.label, target) }))
    .filter(item => item.match).sort(ranked);
  const tabs = matchingTabs(spaces, target);
  // Personalize open-tab ranking with real recent activity in each Space.
  const recentBySpace = objectFromStorage('orbit.recent-tabs.v1');
  for (const tab of tabs) {
    const history = Array.isArray(recentBySpace[tab.spaceId]) ? recentBySpace[tab.spaceId] : [];
    const index = history.indexOf(tab.tabId);
    if (index >= 0) tab.match += Math.max(4, 18 - index * 2);
  }
  tabs.sort(ranked);
  const provider = engine === 'google' ? 'Google' : 'DuckDuckGo';
  const recent = history.map(item => ({
    type: 'recent', workflow: item.workflow, icon: 'clock', title: item.query, match: matchScore(item.query, term),
    subtitle: agentById(item.workflow) ? '@' + agentById(item.workflow).name :
      item.workflow === 'ask' ? 'Turbo AI' : item.workflow === 'web' ? provider : 'Sources',
  })).filter(item => item.match).sort(ranked);
  if (!query) {
    add('Recent searches', recent);
    add('Spaces', names);
    add('Open tabs', tabs.slice(0, 3));
    return { groups };
  }
  if (answer) {
    add('Instant answer', [{
      type: 'instant', icon: answer.kind === 'snippet' ? 'code' : answer.kind === 'definition' ? 'study' : 'bolt',
      title: answer.value, description: answer.detail, subtitle: answer.label,
      copy: answer.kind === 'definition' ? answer.detail : answer.value, answer, workflow: 'ask',
    }]);
  } else if (invalid && !internal) {
    return { groups, error: 'Enter a valid public HTTPS address without a password or custom port.' };
  } else if (url) {
    const live = tabs.filter(tab => tab.sourceId && tab.url === url.href);
    add('Switch to tab', live);
    add('Website', [
      { type: 'website', title: url.href, url: url.href, icon: 'globe', subtitle: 'Open in Orbit' },
      { type: 'save', title: 'Save link in this space', url: url.href, icon: 'plus' },
    ]);
    add('Open tabs', tabs.filter(tab => !live.includes(tab)).slice(0, 4));
    return { groups };
  }

  // A misspelled query still finds real tabs and answers after correction.
  if (!answer && !internal && !invalid && !url && !tabs.length && !names.length && !recent.length && query.length >= 4) {
    const corrected = workspaceCorrection(target, spaces) || fixSpelling(query);
    if (corrected) {
      const display = /^[A-Z]/.test(query) ? corrected[0].toUpperCase() + corrected.slice(1) : corrected;
      const askCorrected = aiQuery.test(corrected) || workspaceRequest(corrected);
      const items = [{ type: 'correction', icon: askCorrected ? 'sparkles' : 'search', title: display,
        subtitle: askCorrected ? 'Ask Turbo AI' : 'Search with sources', workflow: askCorrected ? 'ask' : 'auto',
        description: 'Corrected from “' + query + '”' },
        ...matchingTabs(spaces, fold(corrected)).slice(0, 4)];
      add('Did you mean', items);
    }
  }

  const question = aiQuery.test(query) || workspaceRequest(query);
  const ask = { type: 'ask', title: query, icon: 'sparkles', subtitle: 'Ask Turbo AI', workflow: 'ask' };
  const search = { type: 'ask', title: query, icon: 'search', subtitle: 'Search with sources', workflow: 'auto' };
  const choices = question ? [ask, search] : [search, ask];
  choices.push({ type: 'ask', title: query, icon: 'globe', subtitle: 'Open ' + provider + ' in a new tab', workflow: 'web' });
  const related = relatedSearches(query, history).filter(item => !recent.some(row => row.title === item.query)).map(item => ({
    type: 'recent', workflow: item.workflow, icon: 'search', title: item.query, match: 40, quote: undefined,
    subtitle: 'Related search' + (agentById(item.workflow) ? ' · @' + agentById(item.workflow).name : ''),
  }));
  const readings = answer ? [] : readingMatches(target);
  const sections = [
    { title: 'Spaces', rows: names, score: names[0]?.match },
    { title: 'Open tabs', rows: tabs.slice(0, 8), score: tabs[0]?.match },
    { title: 'Recent searches', rows: recent, score: recent[0]?.match === 100 ? 99 : Math.min(52, recent[0]?.match || 0) },
    { title: 'Related searches', rows: related, score: related.length ? 48 : 0 },
    { title: 'Saved readings', rows: readings, score: readings.length ? 47 : 0 },
  ];
  if (!internal) sections.push({ title: 'Search & AI', rows: choices, score: question ? 94 : 50 });
  for (const section of sections.filter(item => item.score).sort((a, b) => b.score - a.score)) {
    add(section.title, section.rows);
  }
  return { groups, request, error: internal && !groups.length ? 'This Orbit tab or space is unavailable.' : '' };
}

export function agentChoice(agent) {
  return { type: 'agent', agent, title: '@' + agent.name, icon: agent.icon, description: agent.detail };
}

export const summaryCommand = /^(?:please\s+)?(?:summari[sz]e|give me (?:a )?summary (?:of )?|tl;?dr)\b[:\s]*/i;

export function chooseWorkflow(question, selected = 'auto', context) {
  const text = normalizeQuestion(typeof question === 'string' ? question : '');
  if (/^(?:(?:please )?summari[sz]e )?(?:this|the active|my active|the current|my current) (?:tab|page|article|website)[.!?]*$/i.test(text)) return 'summarize';
  if (selected === 'tabs' || selected === 'planner') return 'tabs';
  if (selected === 'compare') return 'research';
  if (selected === 'writer') return 'write';
  if (selected === 'math') return 'math';
  if (selected === 'auto') {
    const asksStudy = /\b(?:make|create|build|write|generate|give|prepare)\b[^.?!]{0,40}\b(?:study notes?|study guide|revision notes|cheat sheet|practice quiz|quiz)\b/i.test(text)
      || /^(?:quiz|test|practice test) me\b/i.test(text);
    const asksWriter = /\b(?:make|write|rewrite|turn|sound|change)\b[^.?!]{0,30}\b(?:more formal|formal|formal tone|professional|more casual|casual tone|more concise|shorter|clearer|polished|grammar|spelling|corrected)\b/i.test(text)
      || /\b(?:fix|correct|check|proofread)\s+(?:the\s+|my\s+|this\s+)?(?:grammar|spelling|sentence|text|writing|paragraph|typos?|mistakes?)\b/i.test(text);
    if (asksStudy) return 'study';
    if (asksWriter) return 'write';
    if (isCodeQuestion(text)) return 'code';
    if (looksLikeMath(text)) return 'math';
  }
  if (selected === 'tabs' || selected === 'planner' || workspaceRequest(text, context)) return 'tabs';
  if (selected === 'summarize' || summaryCommand.test(text)) return 'summarize';
  return selected;
}
