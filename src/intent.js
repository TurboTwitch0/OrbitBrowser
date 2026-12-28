import { isCodeQuestion, looksLikeMath, writingIntent } from './intent-rules.js';
import { instantPreview } from './instant.js';
import { hasCredentials, isPrivateSearch, modelRequest, privacyNotice } from './private-input.js';
import { objectFromStorage } from './state.js';
import { fold, matchScore } from './match.js';
import { workspaceRequest } from './workspace-request.js';
import { publicSearchText } from './search-request.js';
import { currentWebTopic } from './freshness.js';
import { matchNormalizedText, matchTerms, textMatch } from './passages.js';
import { fixSpelling, relatedSearches, workspaceCorrection } from './query-fix.js';
import { loadReadings } from './readings.js';
import { addressIntent, read, save } from './state.js';
import { normalizeQuestion } from './language.js';
import { autocomplete, findPassage, loadSavedSearches, loadSearchFrequency, parseSearchQuery, savedSearchMatches, searchWorkspace, semanticDocuments } from './search-engine.js';
import { loadHighlights } from './highlights.js';
import { AGENT_MENU } from './agent-menu.js';
import { parseTabCommand } from './tab-command.js';

export { AGENT_MENU };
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
  return items.filter(item => typeof item?.query === 'string' && item.query.trim() && item.query.length <= 1200 && !isPrivateSearch(item.query)
    && (['auto', 'ask', 'web'].includes(item.workflow) || agentById(item.workflow))).slice(0, 20);
}

export function rememberSearch(text, workflow = 'auto') {
  const query = text.trim();
  if (!query || query.length > 1200 || /[\r\n]/.test(query) || ['tabs', 'summarize'].includes(workflow) || isPrivateSearch(query)) return;
  const { url, invalid } = addressIntent(query);
  if (url || invalid) return;
  const items = recentSearches().filter(item => normalize(item.query) !== normalize(query));
  save(HISTORY_KEY, [{ query, workflow, at: Date.now() }, ...items].slice(0, 20));
}

export function deleteSearch(query) {
  return save(HISTORY_KEY, query ? recentSearches().filter(item => item.query !== query) : []);
}

/** Remove history entries older than a week; undated entries stay until Clear all. */
export function clearOldSearches(days = 7) {
  const cutoff = Date.now() - days * 86400000;
  return save(HISTORY_KEY, recentSearches().filter(item => !(Number(item.at) > 0 && Number(item.at) < cutoff)));
}

const notes = new Set(['notes', 'answer-note', 'journal', 'studio', 'document']);
const ranked = (a, b) => b.match - a.match;
const bodyTextCache = new WeakMap();
function bodyText(tab) {
  if (tab.searchText) return tab.searchText;
  if (tab.text) return tab.text;
  const paragraphs = tab.paragraphs;
  if (!paragraphs) return tab.excerpt;
  const cached = bodyTextCache.get(tab);
  if (cached && cached.paragraphs === paragraphs) return cached.value;
  const value = paragraphs.join('\n');
  bodyTextCache.set(tab, { paragraphs, value });
  return value;
}

function tabTime(tab) {
  for (const key of ['updatedAt', 'createdAt', 'savedAt', 'addedAt']) {
    const value = Number(tab[key]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return 0;
}

function tabTags(tab) {
  return (Array.isArray(tab.tags) ? tab.tags : String(tab.tags || tab.tag || '').split(/[,\s]+/)).map(fold).filter(Boolean);
}

// Fold body text once per tab and reuse it for every keystroke. This keeps
// typing fast when a space has hundreds of long notes or articles.
const bodySearchCache = new WeakMap();
function bodyHit(tab, text, filter) {
  if (!text || filter.length < 3 || filter.length > 120) return;
  const raw = typeof text === 'string' ? text : String(text);
  let cached = bodySearchCache.get(tab);
  // Compare the original string first. Normalizing 48,000 characters again on
  // every keystroke was the main cost of typing in a large workspace.
  if (!cached || cached.raw !== raw) {
    const sample = raw.slice(0, 48000).replace(/\s+/g, ' ').trim();
    cached = { raw, sample, normalized: fold(sample) };
    bodySearchCache.set(tab, cached);
  }
  return matchNormalizedText(cached.sample, cached.normalized, filter);
}

function matchingTabs(spaces, filter, scope = {}) {
  const tokens = filter.split(' ').filter(Boolean);
  return spaces.filter(space => !scope.space || scope.space === space.id).flatMap(space => space.tabs.map(tab => {
    const uri = fold(tab.url);
    const saved = tab.category === 'bookmark';
    const note = notes.has(tab.category);
    if (scope.kind === 'note' && !note || scope.kind === 'bookmark' && !saved ||
      scope.kind === 'web' && !tab.sourceId || scope.kind === 'canvas' && tab.category !== 'canvas-card') return null;
    if (scope.tags?.length && !scope.tags.every(tag => tabTags(tab).includes(tag))) return null;
    if (scope.after || scope.before) {
      const time = tabTime(tab);
      if (!time || scope.after && time < scope.after || scope.before && time >= scope.before) return null;
    }
    const kind = saved ? 'Bookmark' : note ? 'Note' : tab.category === 'canvas-card' ? 'Canvas' : '';
    const name = matchScore(tab.title, filter);
    const alias = tab.alias ? matchScore(tab.alias, filter) : 0;
    const address = uri.replace(/^https?:\/\/(?:www\.)?/, '').split(/[/?#]/)[0];
    if (scope.site && (!/^https?:/.test(uri) || address !== scope.site && !address.endsWith('.' + scope.site))) return null;
    const domain = saved || tab.sourceId ? matchScore(address, filter) : 0;
    let match = filter && (uri === filter || tab.id === filter) ? 100 : Math.max(name, alias, domain);
    let hit;
    if (!match && !filter.startsWith('orbit://')) {
      const terms = fold([tab.title, tab.category, kind, uri, space.label, tab.alias, tab.folder, tab.tags].filter(Boolean).join(' '));
      if (tokens.length && tokens.every(word => terms.includes(word))) match = 38;
      else if (filter.length >= 3) {
        // One cheap window scan is enough for a typing preview. Ranking the
        // best passage for every tab on every keypress was the slow path.
        hit = bodyHit(tab, bodyText(tab), filter);
        if (hit) match = hit.exact && filter.length > 4 ? 54 : 45;
      }
    }
    return match ? { type: 'tab', title: tab.title, icon: tab.sourceId || saved ? 'globe' : note ? 'note' : 'tabs',
      subtitle: [kind, space.label, tab.folder].filter(Boolean).join(' · '), tabId: tab.id, spaceId: space.id,
      sourceId: tab.sourceId, ...(tab.search === true ? { search: true } : {}),
      match, saved, note, description: hit?.snippet, quote: hit?.match, url: tab.url } : null;
  })).filter(Boolean).sort(ranked);
}

function scopedTabs(term, spaces, parsed) {
  const filter = parsed?.terms ?? term;
  const scope = {
    space: parsed?.filters.space || '', kind: parsed?.filters.kind || '', site: parsed?.filters.site || '',
    tags: parsed?.filters.tags || [], after: parsed?.filters.after, before: parsed?.filters.before,
    folder: parsed?.filters.folder, title: parsed?.filters.title,
  };
  if (!parsed?.hasFilters) return;
  if (parsed.filters.invalidDate) return { groups: [], error: 'Check the date range. Use YYYY, YYYY-MM or YYYY-MM-DD.' };
  if (parsed.filters.empty && !['in', 'space', 'site'].includes(parsed.filters.empty)) return { groups: [], error: 'Add a value after ' + parsed.filters.empty + ': to search.' };
  if (['in', 'space'].includes(parsed.filters.empty) || parsed.filters.invalidSpace || scope.space === '' && parsed?.filters.spaceText) return { groups: [], error: 'Try in:home, in:study or in:workshop.' };
  if (scope.kind && (scope.kind.startsWith('invalid:') || !['note', 'bookmark', 'web', 'canvas', 'board', 'card', 'task', 'tab', 'all', 'document', 'reading', 'chat', 'conversation', 'highlight'].includes(scope.kind))) {
    return { groups: [], error: 'Try is:note, is:bookmark, is:web, is:canvas, is:board, is:card, is:task, is:reading, is:highlight or is:chat.' };
  }
  if (parsed?.filters.site === '' && /(?:^|\s)site:/i.test(term)) return { groups: [], error: 'Enter a site, like site:example.com.' };
  const search = searchWorkspace(parsed.raw || term, spaces, { parsed, limit: 20, activeSpaceId: spaces[0]?.id || '' });
  const items = search.results;
  const canvas = ['board', 'card', 'task', 'canvas'].includes(scope.kind);
  if (items.length) return { groups: [{ title: canvas ? 'Canvas · On this device' : 'In your workspace', items }] };
  const cleanFilter = filter;
  const quoted = /["“”]/.test(term);
  const request = !quoted && cleanFilter.length >= 4 && cleanFilter.length <= 160 && !/["“”]/.test(cleanFilter)
    ? { kind: 'meaning', scope, filter: cleanFilter } : undefined;
  return { groups: [], request, error: canvas
    ? 'No matching ' + (scope.kind === 'task' ? 'open tasks' : 'Canvas items') + '. Try is:board, is:card or is:task.'
    : 'No matching items. Try a shorter phrase or remove a filter.' };
}

// Reuse the same space, site and item-type restrictions as lexical matching.
// Only run this after an explicit local filter returned no ordinary matches.
export async function relatedTabs({ scope, filter }, spaces, rank, signal) {
  signal.throwIfAborted();
  const docs = semanticDocuments(spaces, scope);
  if (!docs.length) return [];
  const rows = await rank(docs, filter, signal);
  signal.throwIfAborted();
  const used = new Set();
  return (rows || []).flatMap(({ doc, quote }) => {
    if (used.has(doc)) return [];
    used.add(doc);
    return [{ ...doc.choice, description: quote, quote: doc.choice.type === 'highlight' ? doc.choice.quote : quote }];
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

function highlightMatches(filter) {
  if (!filter || filter.length < 3 || filter.length > 120) return [];
  return loadHighlights().flatMap(highlight => {
    const titleScore = matchScore(highlight.title, filter);
    const hit = titleScore ? null : bodyHit(highlight, [highlight.quote, highlight.note].join(' '), filter);
    if (!titleScore && !hit) return [];
    const host = String(highlight.hostname || '').replace(/^www\./, '');
    return [{ type: 'highlight', icon: 'note', title: highlight.title, subtitle: 'Highlight · ' + host,
      url: highlight.url, description: hit?.snippet || highlight.quote, quote: highlight.quote, match: titleScore || 48 }];
  }).sort(ranked).slice(0, 2);
}

export function readingMatches(filter) {
  if (!filter || filter.length < 3 || filter.length > 120) return [];
  return loadReadings().flatMap(reading => {
    const titleScore = matchScore(reading.title, filter);
    const hit = titleScore ? null : readingHit(reading, filter);
    if (!titleScore && !hit) return [];
    const host = String(reading.hostname || '').replace(/^www\./, '');
    return [{ type: 'reading', icon: 'globe', title: reading.title, subtitle: 'Saved reading · ' + host,
      url: reading.url, description: hit?.snippet, quote: hit?.match, match: titleScore || 46 }];
  }).sort(ranked).slice(0, 3);
}

const searchCommand = /^(?:(?:please|(?:can|could|would) you) )?(?:search|find|look for|show)\b/i;
const filterQuery = query => /(?:^|\s)(?:in|space|is|type|kind|tag|tags|before|after|year|site|title|folder):/i.test(query)
  || (searchCommand.test(query) && parseSearchQuery(query, { nl: true }).hasFilters);
function savedChoice(item, match) {
  const filter = filterQuery(item.query);
  return { type: 'saved', workflow: item.workflow || 'auto', icon: 'bookmark', filter,
    title: item.query, subtitle: filter ? 'Saved filter' : 'Saved search', match: match || item.match || 50 };
}
const cleanCommand = value => String(value || '').replace(/^[“"']|[”"']$/g, '').replace(/[?.!]+$/, '').trim();

export function suggestions(value, spaces, history, selectedAgent, engine = 'duckduckgo') {
  const query = value.trim();
  const term = fold(query);
  const groups = [];
  const add = (title, items) => { if (items.length) groups.push({ title, items }); };
  if (hasCredentials(query)) return { groups, error: privacyNotice };
  if (modelRequest(query) !== null) {
    add('On this device', [{ type: 'ask', workflow: 'ask', icon: 'bolt', title: query, subtitle: 'Ask the on-device model directly' }]);
    return { groups };
  }
  if (isPrivateSearch(query)) {
    // A literal address in a workspace query is still a local filter. Never
    // hand its contents to chat, a public lookup or a saved search.
    if (!selectedAgent && (searchCommand.test(term) || /^(?:is|type|kind|folder|title):/.test(term))) {
      const parsed = parseSearchQuery(term, { spaces, nl: searchCommand.test(term) });
      if (parsed.hasFilters) {
        const { groups, error } = scopedTabs(term, spaces, parsed);
        return { groups, error };
      }
    }
    add('On this device', [{ type: 'ask', workflow: 'ask', icon: 'bolt', title: query, subtitle: 'Ask Turbo AI privately' }]);
    return { groups };
  }
  if (selectedAgent) {
    add('TurboAgents', [{ type: 'ask', workflow: selectedAgent.id, icon: selectedAgent.icon,
      title: query || selectedAgent.detail, subtitle: '@' + selectedAgent.name }]);
    return { groups };
  }
  const tabRequest = parseTabCommand(query, { inManager: false });
  if (tabRequest) {
    add('Source tabs', [{ type: 'manage-tabs', icon: 'globe',
      title: tabRequest.action === 'manager' ? 'Open tab manager' : tabRequest.text,
      subtitle: 'Tab manager · Preview on this device', command: tabRequest.action === 'manager' ? '' : tabRequest.text }]);
    return { groups };
  }
  const saved = loadSavedSearches();
  const saveCommand = /^(?:please\s+)?(?:save|pin)\s+(?:this\s+|the\s+|my\s+)?(search|filter)(?:\s+(?:for|as|:))?\s*(.*)$/i.exec(query);
  if (saveCommand) {
    const wantsFilter = /filter/i.test(saveCommand[1]);
    const target = cleanCommand(saveCommand[2]) || cleanCommand(history[0]?.query);
    if (target && !isPrivateSearch(target)) {
      const label = wantsFilter ? 'Save filter' : 'Save search';
      add(label, [{ type: 'save-search', icon: 'bookmark', title: 'Save ' + (wantsFilter ? 'filter ' : '') + '“' + target + '”', subtitle: 'Saved searches', description: 'Keep this ' + (wantsFilter ? 'filter' : 'search') + ' on this device', query: target, workflow: history[0]?.query === target ? history[0].workflow || 'auto' : 'auto' }]);
    } else {
      groups.push({ title: wantsFilter ? 'Save filter' : 'Save search', items: [] });
      return { groups, error: 'Type a ' + (wantsFilter ? 'filter' : 'search') + ' to save, or choose “Save this search” after a search.' };
    }
    return { groups };
  }
  const savedList = /^(?:show\s+)?(?:my\s+)?saved (searches?|filters?)(?:\s+(?:for|about))?\s*(.*)$/i.exec(query);
  if (savedList) {
    const filtersOnly = /filters?$/i.test(savedList[1]);
    const wanted = cleanCommand(savedList[2]);
    const pool = filtersOnly ? saved.filter(item => filterQuery(item.query)) : saved;
    const rows = wanted ? savedSearchMatches(wanted, pool, 20) : pool.map(item => ({ ...item, match: 50 }));
    if (rows.length) add(filtersOnly ? 'Saved filters' : 'Saved searches', rows.map(item => savedChoice(item)));
    else add(filtersOnly ? 'Saved filters' : 'Saved searches', []);
    return { groups, error: rows.length ? '' : wanted ? 'No saved ' + (filtersOnly ? 'filter' : 'search') + ' matches “' + wanted + '”.' : 'No saved ' + (filtersOnly ? 'filters' : 'searches') + ' yet. Type a search, then choose “Save this search”.' };
  }
  const parsed = parseSearchQuery(term, { spaces, nl: searchCommand.test(term) });
  const scoped = parsed.hasFilters ? scopedTabs(term, spaces, parsed) : null;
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
  // Personalize open-tab ranking with real recent activity and repeated opens.
  const recentBySpace = objectFromStorage('orbit.recent-tabs.v1');
  const frequency = loadSearchFrequency();
  const activeSpaceId = spaces[0]?.id || '';
  for (const tab of tabs) {
    const history = Array.isArray(recentBySpace[tab.spaceId]) ? recentBySpace[tab.spaceId] : [];
    const index = history.indexOf(tab.tabId);
    if (index >= 0) tab.match += Math.max(4, 18 - index * 2);
    if (activeSpaceId && tab.spaceId === activeSpaceId) tab.match += 3;
    const opened = frequency.get((tab.spaceId || '') + ':' + tab.tabId)?.count || 0;
    if (opened) tab.match += Math.min(10, Math.log2(opened + 1) * 2.5);
  }
  tabs.sort(ranked);
  const provider = engine === 'google' ? 'Google' : 'DuckDuckGo';
  const recent = history.map(item => ({
    type: 'recent', workflow: item.workflow, icon: 'clock', title: item.query, match: matchScore(item.query, term),
    subtitle: agentById(item.workflow) ? '@' + agentById(item.workflow).name :
      item.workflow === 'ask' ? 'Turbo AI' : item.workflow === 'web' ? provider : 'Web search',
  })).filter(item => item.match).sort(ranked);
  if (!query) {
    add('Recent searches', recent);
    if (saved.length) add('Saved searches', saved.slice(0, 4).map(item => savedChoice(item)));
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

  const web = !internal && Boolean(publicSearchText(query));
  const workflow = chooseWorkflow(query);
  const liveTopic = web && currentWebTopic(query);
  // Workspace vocabulary is private and can be a poor dictionary for a
  // public question. Only use it to suggest a concrete local destination.
  if (!answer && !internal && !invalid && !url && !tabs.length && !names.length && !recent.length && query.length >= 4) {
    const common = fixSpelling(query);
    const guess = !common && !liveTopic && !aiQuery.test(query) && !/["“”]/.test(query) && workspaceCorrection(target, spaces);
    const corrected = common || guess;
    const matches = corrected ? matchingTabs(spaces, fold(corrected)).slice(0, 4) : [];
    if (common || matches.length) {
      const display = /^[A-Z]/.test(query) ? corrected[0].toUpperCase() + corrected.slice(1) : corrected;
      const askCorrected = aiQuery.test(corrected) || workspaceRequest(corrected);
      const items = [{ type: 'correction', icon: askCorrected ? 'sparkles' : 'search', title: display,
        subtitle: guess ? 'Find in your workspace' : askCorrected ? 'Ask Turbo AI' : 'Search the web',
        workflow: guess ? 'tabs' : askCorrected ? 'ask' : 'auto',
        description: 'Corrected from “' + query + '”' }, ...matches];
      add('Did you mean', items);
    }
  }

  const webRequest = web && (liveTopic && (workflow === 'auto' || liveTopic === 'version' && workflow === 'code') ||
    /^(?:how to |where (?:to|can i (?:buy|find|watch|download)) |search |look up |find )|\b(?:near me|nearby|nearest|directions to|opening hours|open now|(?:when|what time) (?:does|do) .+ (?:open|close))\b/i.test(query));
  const question = !web || !webRequest && (aiQuery.test(query) || workflow !== 'auto');
  const ask = { type: 'ask', title: query, icon: 'sparkles', subtitle: 'Ask Turbo AI',
    workflow: !web && workflow === 'auto' ? 'tabs' : question && workflow !== 'auto' && !aiQuery.test(query) ? workflow : 'ask', webFallback: web && question };
  const research = { type: 'ask', title: query, icon: 'study', subtitle: 'Search with sources', workflow: 'research' };
  const search = { type: 'search', title: query, icon: 'search', subtitle: 'Search the web in Orbit', workflow: 'auto' };
  const choices = web ? [ask, research] : [ask];
  if (web) {
    if (question) choices.push(search);
    else choices.unshift(search);
    choices.push({ type: 'ask', title: query, icon: 'globe', subtitle: 'Open ' + provider + ' in a new tab', workflow: 'web' });
  }
  const related = relatedSearches(query, history).filter(item => !recent.some(row => row.title === item.query)).map(item => ({
    type: 'recent', workflow: item.workflow, icon: 'search', title: item.query, match: 40, quote: undefined,
    subtitle: 'Related search' + (agentById(item.workflow) ? ' · @' + agentById(item.workflow).name : ''),
  }));
  const readings = answer ? [] : readingMatches(target);
  const highlights = answer ? [] : highlightMatches(target);
  const matchedSaved = savedSearchMatches(query, saved, 4).filter(item => !recent.some(row => fold(row.title) === fold(item.query)));
  const completions = answer || invalid || url ? [] : autocomplete(query, spaces, history, saved).filter(item =>
    fold(item.title) !== fold(query) && !matchedSaved.some(row => fold(row.query) === fold(item.title)));
  const sections = [
    { title: 'Spaces', rows: names, score: names[0]?.match },
    { title: 'Open tabs', rows: tabs.slice(0, 8), score: tabs[0]?.match },
    { title: 'Recent searches', rows: recent, score: recent[0]?.match === 100 ? 99 : Math.min(52, recent[0]?.match || 0) },
    { title: 'Saved searches', rows: matchedSaved.map(item => savedChoice(item)), score: matchedSaved.length ? Math.min(92, Math.max(53, matchedSaved[0].match)) : 0 },
    { title: 'Related searches', rows: related, score: related.length ? 48 : 0 },
    { title: 'Saved readings', rows: readings, score: readings.length ? 47 : 0 },
    { title: 'Highlights', rows: highlights, score: highlights.length ? 46 : 0 },
    { title: 'Autocomplete', rows: completions, score: completions.length ? 44 : 0 },
    { title: filterQuery(query) ? 'Save filter' : 'Save search', rows: query.length >= 2 && query.length <= 120 ? [{ type: 'save-search', icon: 'bookmark', title: 'Save ' + (filterQuery(query) ? 'filter ' : '') + '“' + query + '”', subtitle: 'Saved searches', description: 'Keep this ' + (filterQuery(query) ? 'filter' : 'search') + ' on this device', query, workflow: question ? 'ask' : 'auto' }] : [], score: query.length >= 2 && query.length <= 120 ? 42 : 0 },
  ];
  // On an exact resubmission, switching to an open results tab would leave
  // a failed or offline search stuck. Keep the explicit tab choice below it.
  const repeat = web && !question && tabs.some(tab => tab.sourceId && tab.search && tab.title === query);
  if (repeat) add('Search & AI', choices);
  else if (!internal) sections.push({ title: 'Search & AI', rows: choices, score: question || webRequest ? 94 : 50 });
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
  // The newer agents keep their own workflow so each one formats its own answer.
  if (selected === 'organizer') return workspaceRequest(text, context) ? 'tabs' : 'organize';
  if (selected === 'dataanalyst') return 'analyze';
  if (selected === 'translator') return 'translate';
  if (selected === 'factcheck') return 'factcheck';
  if (selected === 'presentation') return 'presentation';
  if (selected === 'critic') return 'critique';
  if (selected === 'brainstorm') return 'brainstorm';
  if (selected === 'teacher') return 'teach';
  if (selected === 'auto') {
    const asksStudy = /\b(?:make|create|build|write|generate|give|prepare)\b[^.?!]{0,40}\b(?:study notes?|study guide|revision notes|cheat sheet|practice quiz|quiz)\b/i.test(text)
      || /^(?:quiz|test|practice test) me\b/i.test(text);
    const asksWriter = /\b(?:make|write|rewrite|turn|sound|change)\b[^.?!]{0,30}\b(?:more formal|formal|formal tone|professional|more casual|casual tone|more concise|shorter|clearer|polished|grammar|spelling|corrected)\b/i.test(text)
      || /\b(?:fix|correct|check|proofread)\s+(?:the\s+|my\s+|this\s+)?(?:grammar|spelling|sentence|text|writing|paragraph|typos?|mistakes?)\b/i.test(text);
    if (asksStudy) return 'study';
    if (asksWriter || writingIntent(text)) return 'write';
    if (isCodeQuestion(text)) return 'code';
    if (looksLikeMath(text)) return 'math';
    if (/\b(?:fractions?|algebra|geometry|calculus|trigonometry|probability|statistics|equations?|percentages?)\b/i.test(text)
      && /\b(?:explain|help|understand|walk|teach|learn|what is|how do|how does)\b/i.test(text)) return 'math';
    if (/\b(?:plan|schedule|organi[sz]e|prioriti[sz]e)\b/i.test(text)
      && /\b(?:week|day|today|tomorrow|tasks?|session|project|study)\b/i.test(text)) return 'tabs';
    if (/^(?:fact[- ]?check|verify (?:the )?(?:claims|findings|facts))\b/i.test(text)) return 'factcheck';
    if (/^(?:analy[sz]e|data analysis)\b/i.test(text) && /[:\n]/.test(text)) return 'analyze';
    if (/^(?:create|make|build|prepare|write)\b[^.?!]{0,40}\b(?:presentation|slide deck|slides)\b/i.test(text)) return 'presentation';
    if (/^(?:translate)\b/i.test(text) && /\b(?:into|to|in)\s+[A-Z][a-z]+\b/.test(text)) return 'translate';
    if (/^(?:critique|review|give feedback on)\b/i.test(text) && /\b(?:text|writing|answer|paragraph|essay|plan)\b/i.test(text)) return 'critique';
  }
  if (selected === 'tabs' || selected === 'planner' || workspaceRequest(text, context)) return 'tabs';
  if (selected === 'summarize' || summaryCommand.test(text)) return 'summarize';
  return selected;
}
