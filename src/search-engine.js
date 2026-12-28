import { boardDocuments } from './board-search.js';
import { matchNormalizedText } from './passages.js';
import { fold, matchScore, near, stem, tokens as words } from './match.js';
import { hasCredentials, isPrivateSearch } from './private-input.js';
import { read, save, objectFromStorage } from './state.js';
import { fixSpelling, workspaceCorrection } from './query-fix.js';
import { loadReadings } from './readings.js';
import { pastExchanges } from './recall.js';
import { loadAnswerNotes } from './notes.js';
import { loadHighlights } from './highlights.js';
import { relatedConcepts, relatedTerms } from './semantic.js';

export const SAVED_SEARCHES_KEY = 'orbit.saved-searches.v1';
export const HISTORY_KEY = 'orbit.recent-searches.v1';
export const SEARCH_FREQUENCY_KEY = 'orbit.search-frequency.v1';
const MAX_SAVED = 40;
const DAY = 86400000;
const NOTE_CATEGORIES = new Set(['notes', 'answer-note', 'answer-tab', 'journal', 'studio', 'document']);
const KINDS = ['note', 'bookmark', 'web', 'canvas', 'board', 'card', 'task', 'tab', 'reading', 'chat', 'conversation', 'document', 'highlight', 'all'];
const KIND_LABEL = { note: 'Note', bookmark: 'Bookmark', web: 'Web page', canvas: 'Canvas', board: 'Board', card: 'Card', task: 'Open task', tab: 'Tab', reading: 'Saved reading', chat: 'Saved chat', conversation: 'Saved chat', document: 'Document', highlight: 'Highlight' };
const STOP = new Set('a an the and or of to in on at for from with about into over after before last past this that these those my our your me please show find search look up what which when where who how many much any all is are was were do does did have has had can could would should'.split(' '));

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// The full text is the key. Prefix/suffix fingerprints collide for
// equal-length edits in the middle of a document. Bound both the number of
// records and their combined text/vocabulary so giant notes do not linger.
const tokenCache = new Map();
let indexedSize = 0;
const INDEX_BUDGET = 5_000_000;
function documentTokens(text) {
  const value = String(text || '');
  const seen = tokenCache.get(value);
  if (seen) return seen;
  const normalized = fold(value);
  const set = new Set(normalized.match(/[\p{L}\p{N}]+/gu) || []);
  const list = [...set];
  const roots = new Set();
  const seeds = new Set();
  for (const word of list) {
    roots.add(stem(word));
    if (word.length >= 3) seeds.add(word.slice(0, 2));
  }
  const size = value.length * (normalized === value ? 1 : 2) + list.length * 32;
  const cached = { set, list, roots, seeds, size, normalized };
  if (size <= INDEX_BUDGET / 2) {
    while (tokenCache.size >= 1800 || indexedSize + size > INDEX_BUDGET) {
      const oldest = tokenCache.keys().next().value;
      indexedSize -= tokenCache.get(oldest).size;
      tokenCache.delete(oldest);
    }
    tokenCache.set(value, cached);
    indexedSize += size;
  }
  return cached;
}

function normalizeKind(value) {
  const raw = fold(value);
  const aliases = {
    notes: 'note', note: 'note', notebook: 'note', bookmarks: 'bookmark', bookmark: 'bookmark',
    link: 'bookmark', links: 'bookmark', file: 'document', files: 'document',
    cards: 'card', boards: 'board', tasks: 'task', 'canvas card': 'canvas',
    'canvas board': 'board', 'canvas boards': 'board', 'canvas task': 'task', 'canvas tasks': 'task',
    'open canvas tasks': 'task', 'unfinished canvas tasks': 'task',
    'canvas cards': 'canvas', 'canvas items': 'canvas', 'web pages': 'web', 'web page': 'web',
    tabs: 'tab', tab: 'tab', web: 'web', page: 'web', pages: 'web', canvas: 'canvas',
    readings: 'reading', reading: 'reading', article: 'reading', articles: 'reading',
    chats: 'chat', chat: 'chat', conversations: 'chat', conversation: 'chat',
    documents: 'document', document: 'document', highlights: 'highlight', highlight: 'highlight', quote: 'highlight', quotes: 'highlight', all: 'all',
  };
  return Object.hasOwn(aliases, raw) ? aliases[raw] : KINDS.includes(raw) ? raw : '';
}

function dateStart(value, now, endOfPeriod = false) {
  const text = fold(value).replace(/[?.!]$/, '');
  if (!text) return null;
  const relative = /^(\d{1,3})\s*(day|days|week|weeks|month|months|year|years)\s+ago$/.exec(text);
  if (relative) {
    const unit = relative[2].startsWith('day') ? DAY : relative[2].startsWith('week') ? 7 * DAY : relative[2].startsWith('month') ? 30 * DAY : 365 * DAY;
    return now - Number(relative[1]) * unit;
  }
  if (text === 'today' || text === 'yesterday') {
    const date = new Date(now);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
      + (endOfPeriod ? DAY : 0) - (text === 'yesterday' ? DAY : 0);
  }
  if (text === 'last week') return now - 7 * DAY;
  if (text === 'last month') return now - 30 * DAY;
  if (text === 'last year') return now - 365 * DAY;
  if (text === 'this week') { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - d.getUTCDay() * DAY; }
  if (text === 'this month') { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  if (text === 'this year') { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), 0, 1); }
  const iso = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(text);
  if (iso) {
    const year = Number(iso[1]);
    const month = iso[2] ? Number(iso[2]) - 1 : 0;
    const day = iso[3] ? Number(iso[3]) : 1;
    if (year < 1000 || month < 0 || month > 11 || day < 1 || day > 31) return null;
    const time = Date.UTC(year, month, day);
    if (new Date(time).getUTCMonth() !== month) return null;
    if (!endOfPeriod) return time;
    return iso[3] ? time + DAY : iso[2] ? Date.UTC(year, month + 1, 1) : Date.UTC(year + 1, 0, 1);
  }
  return null;
}

function parseTagList(value) {
  return clean(value).replace(/^#/, '').split(/[,\s]+/).map(fold).filter(Boolean);
}

// A day, month or year includes the full last day of the period.
function setPeriod(filters, value, now) {
  const start = dateStart(value, now);
  if (start === null) { filters.invalidDate = true; return; }
  filters.after = start;
  filters.dateLabel = value;
  if (/^(?:today|yesterday|\d{4}(?:-\d{2}){0,2})$/i.test(value)) filters.before = dateStart(value, now, true);
}

function parseNatural(raw, filters, now) {
  let text = raw.trim().replace(/^(?:please |(?:can|could|would) you )(?=search|find|look for|show)/i, '');
  const action = /^(?:search|find|look for|show)(?: me)?\s+(?:all\s+)?(?:my\s+|the\s+)?(?:saved\s+)?(notes?|bookmarks?|links?|tabs?|web\s+pages?|(?:open |unfinished )?canvas(?:\s+(?:cards?|items?|boards?|tasks?))?|boards?|documents?|files?|articles?|readings?|chats?|conversations?|highlights?|quotes?|history)\b/i.exec(text);
  if (action) {
    filters.kind = action[1].toLowerCase() === 'history' ? 'chat' : normalizeKind(action[1]);
    text = text.slice(action[0].length).trim().replace(/[?!.]$/, '');
    const section = /^in (?:my )?(.+?)(?: space)?(?=\s+(?:for|about|on|with|tagged|from)\s+|$)/i.exec(text);
    if (section && !/^(?:today|yesterday|(?:this|last) (?:week|month|year)|\d{4})$/i.test(section[1])) {
      filters.spaceText = section[1];
      text = text.slice(section[0].length).trim();
    }
    const host = /^(?:on|from)\s+(?:https?:\/\/)?(?:www\.)?([a-z0-9.-]+\.[a-z]{2,})\/?(?: (?:about|for|with) (.*))?$/i.exec(text);
    if (host) { filters.site = host[1].toLowerCase(); text = host[2] || ''; }
    text = text.replace(/^(?:for|about|on|with)\s+/i, '');
  }
  const date = /(?:^|\s+)(?:from |in |on )?(today|yesterday|(?:last|this) (?:week|month|year)|\d{4}(?:-\d{2}){0,2})$/i.exec(text);
  if (date && (action || date[0] !== date[1] || !/^\d/.test(date[1]))) {
    setPeriod(filters, date[1], now);
    text = text.slice(0, date.index).trim();
  }
  const start = /^(today|yesterday|(?:last|this) (?:week|month|year))(?:\s+(?:about|on|for))?\s+/i.exec(text);
  if (start) { setPeriod(filters, start[1], now); text = text.slice(start[0].length); }
  const tagged = /(?:^|\s+)(?:tagged|with tags?)\s+(.+)$/i.exec(text);
  if (tagged) {
    filters.tags.push(...parseTagList(tagged[1]));
    text = text.slice(0, tagged.index).trim().replace(/^(?:search|find|look for|show) /i, '');
  }
  return clean(text);
}

/**
 * Parse syntax filters (in:, is:, tag:, before:, after:, site:) and optional
 * natural-language commands into a compact query plan.
 */
export function parseSearchQuery(raw, { spaces = [], nl = false, now = Date.now() } = {}) {
  const original = clean(raw);
  const filters = { kind: '', space: '', spaceText: '', site: '', tags: [], after: null, before: null, dateLabel: '' };
  let terms = [];
  const tokens = original.match(/(?:[\w-]+:)?(?:"[^"]*"|“[^”]*”)|\S+/g) || [];
  const free = [];
  let filterTokens = 0;
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    const field = /^(in|space|is|type|kind|folder|title|site|tag|tags|before|after|year):(.*)$/i.exec(token);
    if (!field) { free.push(token); continue; }
    filterTokens += 1;
    const [, key, rawValue] = field;
    const value = rawValue.replace(/^["“]|["”]$/g, '').replace(/,$/, '').trim();
    const name = key.toLowerCase();
    if (!value) { filters.empty = name; continue; }
    if (name === 'title' || name === 'folder') filters[name] = fold(value);
    else if (name === 'in' || name === 'space') filters.spaceText = value;
    else if (name === 'is' || name === 'type' || name === 'kind') filters.kind = normalizeKind(value) || `invalid:${value}`;
    else if (name === 'site') filters.site = value.replace(/^www\./i, '').toLowerCase();
    else if (name === 'tag' || name === 'tags') filters.tags.push(...parseTagList(value));
    else if (name === 'before' || name === 'after') {
      filters[name] = dateStart(value, now, name === 'before');
      if (filters[name] === null) filters.invalidDate = true;
      filters.dateLabel = filters.dateLabel || value;
    } else if (name === 'year') {
      if (/^\d{4}$/.test(value)) setPeriod(filters, value, now);
      else filters.invalidDate = true;
    }
  }
  let rest = free.join(' ').trim();
  const phrases = [...rest.matchAll(/["“]([^"”]+)["”]/g)].map(match => fold(match[1])).filter(Boolean);
  // Bare #tag tokens inside the query act as a tag filter.
  if (!filters.tags.length) {
    const hashtags = [...rest.matchAll(/(?:^|\s)#([\p{L}][\p{L}\p{N}_-]{1,30})/gu)].map(match => fold(match[1]));
    if (hashtags.length) {
      filters.tags.push(...hashtags);
      rest = rest.replace(/(?:^|\s)#[\p{L}][\p{L}\p{N}_-]{1,30}/gu, ' ').trim();
    }
  }
  // Natural language date/typed terms only in explicit command mode.
  if (nl) rest = parseNatural(rest, filters, now);
  if (filters.spaceText) {
    const wanted = fold(filters.spaceText);
    const match = spaces.find(space => fold(space.id) === wanted || fold(space.label) === wanted);
    if (match) { filters.space = match.id; filters.spaceText = ''; }
    else { filters.invalidSpace = filters.spaceText; filters.spaceText = ''; }
  }
  terms = rest.replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();
  if (filters.before !== null && filters.after !== null && filters.after >= filters.before) filters.invalidDate = true;
  const explicit = filterTokens > 0 || Boolean(filters.kind || filters.space || filters.invalidSpace || filters.site
    || filters.tags.length || filters.after !== null || filters.before !== null || filters.invalidDate);
  return {
    raw: original, terms, folded: fold(terms), filters, phrases, explicit,
    hasFilters: explicit,
    query: terms || original,
  };
}

export function scopeFromParse(parsed) {
  const { filters } = parsed;
  return {
    space: filters.space,
    spaceText: filters.spaceText,
    kind: filters.kind,
    site: filters.site,
    tags: filters.tags,
    after: filters.after,
    before: filters.before,
    dateLabel: filters.dateLabel, title: filters.title, folder: filters.folder,
    terms: parsed.terms,
  };
}

export function tabKind(tab) {
  if (!tab) return 'tab';
  if (tab.category === 'bookmark') return 'bookmark';
  if (tab.category === 'canvas-card') return 'canvas';
  if (NOTE_CATEGORIES.has(tab.category)) return 'note';
  if (tab.sourceId || tab.category === 'web') return 'web';
  return 'tab';
}

function kindMatches(kind, doc) {
  const wanted = normalizeKind(kind) || kind;
  if (!wanted || wanted === 'all') return true;
  if (wanted === 'canvas' && doc.type === 'board') return true;
  if (wanted === 'tab') return doc.type === 'tab';
  if (wanted === 'document') return doc.kind === 'note' || /\.(?:pdf|docx?|txt|md)$/i.test(doc.url || '') || doc.category === 'document';
  return doc.kind === wanted || (wanted === 'chat' && doc.kind === 'conversation');
}

function docTime(doc) {
  const value = Number(doc.updatedAt || doc.createdAt || doc.savedAt || doc.when || doc.addedAt || 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function matchesFilters(doc, filters) {
  if (filters.invalidSpace || filters.empty || filters.invalidDate || !kindMatches(filters.kind, doc)) return false;
  if (filters.folder && fold(doc.folder) !== filters.folder) return false;
  if (filters.title && !fold(doc.title).includes(filters.title)) return false;
  if (filters.space && doc.spaceId !== filters.space) return false;
  if (filters.site) {
    let host = doc.hostname || '';
    if (!host && doc.url) { try { host = new URL(doc.url).hostname.replace(/^www\./, ''); } catch { /* invalid url */ } }
    if (!host || (host !== filters.site && !host.endsWith('.' + filters.site))) return false;
  }
  if (filters.tags?.length) {
    const tags = (Array.isArray(doc.tags) ? doc.tags : String(doc.tags || '').split(/[,\s]+/)).map(fold);
    if (!filters.tags.every(tag => tags.includes(tag))) return false;
  }
  if (filters.after || filters.before) {
    const time = docTime(doc);
    if (!time) return false;
    if (filters.after && time < filters.after) return false;
    if (filters.before && time >= filters.before) return false;
  }
  return true;
}

function parseDocDate(...values) {
  for (const value of values) {
    if (Number.isFinite(Number(value)) && Number(value) > 0) return Number(value);
    if (typeof value === 'string' && value.trim()) {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function readingDocs() {
  return loadReadings().map(reading => ({
    kind: 'reading', id: 'reading:' + reading.url, type: 'reading', title: reading.title, text: reading.text || reading.paragraphs.join('\n'),
    url: reading.url, hostname: String(reading.hostname || '').replace(/^www\./, ''), savedAt: reading.savedAt, tags: [],
  }));
}

function highlightDocs() {
  return loadHighlights().map(highlight => ({
    kind: 'highlight', id: 'highlight:' + highlight.id, type: 'highlight', title: highlight.title,
    text: [highlight.quote, highlight.note].filter(Boolean).join('\n'), quote: highlight.quote,
    url: highlight.url, hostname: String(highlight.hostname || '').replace(/^www\./, ''), savedAt: highlight.createdAt, tags: [], raw: highlight,
  }));
}

function chatDocs() {
  return pastExchanges().map(exchange => ({
    kind: 'conversation', id: 'chat:' + exchange.id, exchangeId: exchange.id, type: 'conversation', title: exchange.question, text: exchange.answer,
    question: exchange.question, source: exchange.source, when: exchange.when, workflow: 'ask', tags: [],
  }));
}

export function collectWorkspace(spaces = [], { readings = true, chats = true, notes = true, highlights = true } = {}) {
  const docs = [];
  const seen = new Set();
  for (const space of spaces) {
    for (const tab of Array.isArray(space?.tabs) ? space.tabs : []) {
      if (!tab || typeof tab !== 'object') continue;
      const key = (space.id || '') + ':' + (tab.id || tab.title);
      if (seen.has(key)) continue;
      seen.add(key);
      const kind = tabKind(tab);
      const kindName = kind === 'canvas' ? 'canvas' : kind;
      const text = tab.searchText || tab.text || (Array.isArray(tab.paragraphs) ? tab.paragraphs.join('\n') : '') || tab.excerpt || '';
      let hostname = '';
      try { hostname = tab.url ? new URL(tab.url).hostname.replace(/^www\./, '') : ''; } catch { /* local tab */ }
      docs.push({
        kind: kindName, id: tab.id, type: 'tab', tabId: tab.id, spaceId: space.id, spaceLabel: space.label || space.id,
        sourceId: tab.sourceId, title: tab.title || tab.alias || tab.url || 'Untitled', alias: tab.alias || '', text,
        url: tab.url || '', hostname, category: tab.category, tags: tab.tags || tab.tag || [], folder: tab.folder || '',
        updatedAt: parseDocDate(tab.updatedAt, tab.createdAt, tab.savedAt, tab.addedAt), raw: tab,
      });
    }
  }
  if (notes) {
    for (const note of loadAnswerNotes()) {
      if (!note) continue;
      const key = (note.spaceId || 'home') + ':' + note.id;
      if (seen.has(key) || !note.text?.trim()) continue;
      seen.add(key);
      docs.push({ kind: 'note', id: note.id, type: 'tab', tabId: note.id, spaceId: note.spaceId || 'home', spaceLabel: note.spaceId || 'home',
        title: note.title || 'Saved note', alias: note.folder || '', text: note.text, url: note.url || '', hostname: '',
        category: note.category || 'answer-note', tags: note.tags || [], folder: note.folder || '',
        updatedAt: parseDocDate(note.updatedAt, note.createdAt), raw: note });
    }
  }
  if (readings) docs.push(...readingDocs());
  if (chats) docs.push(...chatDocs());
  if (highlights) docs.push(...highlightDocs());
  return docs;
}

function tokenMatches(token, docTokens, titleFold, tags, allowNear = true) {
  if (titleFold.includes(token)) return 2;
  if (docTokens.set.has(token)) return 1;
  if (docTokens.roots.has(stem(token))) return .94;
  if (tags.some(tag => tag.includes(token))) return 2;
  const length = token.length;
  if (length < 3) return 0;
  const firstTwo = token.slice(0, 2);
  if (docTokens.seeds.has(firstTwo) && docTokens.list.some(word => word.startsWith(token))) return .74;
  if (allowNear && length >= 4) {
    // Compare only words near the same length so typo checks stay cheap. A
    // one-edit typo still shares the first or last character with the word.
    for (const word of docTokens.list) {
      if (word[0] !== token[0] && word[word.length - 1] !== token[token.length - 1]) continue;
      if (Math.abs(word.length - length) <= (length >= 7 ? 2 : 1) && near(token, word)) return .45;
    }
  }
  return 0;
}

/** Return the best original sentence and the exact matching word for highlighting. */
export function findPassage(text, query, { limit = 220, requireAll = false } = {}) {
  if (!text || !query) return null;
  const raw = clean(text);
  if (!raw) return null;
  const all = [...new Set(words(query).filter(token => token.length > 1 || /\d/.test(token)))];
  const meaningful = all.filter(token => !STOP.has(token));
  const terms = meaningful.length ? meaningful : all;
  if (!terms.length || terms.length > 40) return null;
  const required = requireAll || terms.length <= 2 ? terms.length : Math.max(2, Math.ceil(terms.length * 0.6));
  // Only use exact text from the winning passage for the Reader jump. A
  // normalized search term may differ in case, accents or number of glyphs.
  const phrase = fold(query);
  const exact = phrase.length >= 3 && phrase.length <= 120 && matchNormalizedText(raw, fold(raw), phrase);
  if (exact?.exact && exact.match) {
    const at = raw.indexOf(exact.match);
    const left = 1 + Math.max(raw.lastIndexOf('.', at - 1), raw.lastIndexOf('!', at - 1), raw.lastIndexOf('?', at - 1));
    const right = raw.slice(at + exact.match.length).search(/[.!?]/);
    const end = right >= 0 ? at + exact.match.length + right + 1 : raw.length;
    const full = raw.slice(Math.max(0, left), end).trim();
    if (full.length <= limit && full.includes(exact.match)) return { snippet: full, quote: exact.match, folded: fold(full) };
    return { snippet: exact.snippet, quote: exact.match, folded: fold(exact.snippet) };
  }
  const sentences = raw.match(/[^.!?]{1,600}[.!?]*/g) || [raw];
  let best = null;
  for (const sentence of sentences) {
    const originals = sentence.match(/[\p{L}\p{M}\p{N}]+/gu);
    if (!originals) continue;
    const parts = originals.map(fold);
    let hits = 0;
    let strength = 0;
    let firstWord = '';
    for (const term of terms) {
      let index = parts.indexOf(term);
      let weight = 4;
      if (index < 0) {
        const root = stem(term);
        index = parts.findIndex(part => stem(part) === root || part.startsWith(term));
        weight = 3;
      }
      if (index < 0 && term.length >= 4) {
        index = parts.findIndex(part => near(term, part));
        weight = 2;
      }
      if (index < 0) {
        const related = relatedTerms(term);
        if (related.length) index = parts.findIndex(part => related.includes(part));
        weight = 1;
      }
      if (index < 0) continue;
      hits++;
      strength += weight;
      if (!firstWord) firstWord = originals[index];
    }
    if (hits < required) continue;
    const score = hits * 8 + strength - Math.min(sentence.length, 400) / 2000;
    if (!best || score > best.score) best = { sentence, score, firstWord };
  }
  if (!best) return null;
  let sentence = best.sentence.trim();
  const quote = best.firstWord;
  if (sentence.length > limit) {
    const at = quote ? Math.max(0, sentence.toLowerCase().indexOf(quote.toLowerCase())) : 0;
    const start = Math.max(0, Math.min(at - 70, sentence.length - limit));
    sentence = (start > 0 ? '…' : '') + sentence.slice(start, start + limit).trim() + (start + limit < sentence.length ? '…' : '');
  }
  return { snippet: sentence, quote, folded: fold(sentence) };
}

function correctionFor(query, spaces) {
  if (!query || query.length < 4) return '';
  const fixed = fixSpelling(query);
  if (fixed) return fixed;
  const fromWorkspace = workspaceCorrection(query, spaces);
  return fromWorkspace || '';
}

function itemFor(doc, { match = 0, quote = '', description = '', semantic = false } = {}) {
  if (doc.type === 'board') return {
    type: 'board', boardId: doc.boardId, nodeId: doc.nodeId, taskId: doc.taskId,
    icon: doc.taskId ? 'check' : 'canvas', title: doc.title, description: description || undefined, match, semantic,
    subtitle: doc.kind === 'board' ? 'Board · ' + doc.count + (doc.count === 1 ? ' card' : ' cards')
      : KIND_LABEL[doc.kind] + ' · ' + doc.boardTitle,
  };
  if (doc.type === 'highlight') {
    let host = doc.hostname || '';
    if (!host) { try { host = new URL(doc.url).hostname.replace(/^www\./, ''); } catch { /* keep blank */ } }
    return { type: 'highlight', icon: 'note', title: doc.title, subtitle: 'Highlight · ' + host,
      url: doc.url, description: description || doc.quote, quote: doc.quote, match, semantic, spaceId: doc.spaceId };
  }
  if (doc.type === 'reading') {
    let host = doc.hostname || '';
    if (!host) { try { host = new URL(doc.url).hostname.replace(/^www\./, ''); } catch { /* keep blank */ } }
    return { type: 'reading', icon: 'globe', title: doc.title, subtitle: 'Saved reading · ' + host,
      url: doc.url, description: description || undefined, quote: quote || undefined, match, semantic };
  }
  if (doc.type === 'conversation') {
    return { type: 'conversation', exchangeId: doc.exchangeId, icon: 'clock', title: doc.question, subtitle: 'Saved chat · ' + (doc.source || 'Turbo AI'),
      description: description || undefined, quote: quote || undefined, question: doc.question, workflow: doc.workflow || 'ask', when: doc.when, match, semantic };
  }
  const kind = tabKind(doc.raw || doc);
  const kindLabel = kind === 'bookmark' ? 'Bookmark' : kind === 'note' ? 'Note' : kind === 'canvas' ? 'Canvas' : kind === 'web' ? 'Web page' : '';
  return { type: 'tab', title: doc.title, icon: doc.sourceId || kind === 'web' ? 'globe' : kind === 'note' ? 'note' : 'tabs',
    subtitle: [kindLabel, doc.spaceLabel, doc.folder].filter(Boolean).join(' · '), tabId: doc.tabId, spaceId: doc.spaceId,
    sourceId: doc.sourceId, match, saved: kind === 'bookmark', note: kind === 'note', semantic,
    description: description || undefined, quote: quote || undefined, url: doc.url };
}

let frequencyCache = new Map();
let frequencyRaw;

/** Only index stable workspace IDs and clean public paths. Older versions
 * used the full question as a key for chats. Discard those on the next save. */
function validFrequencyKey(key) {
  return key && key.length <= 500 && !/^chat:/i.test(key) && !/[?#]/.test(key) && !hasCredentials(key);
}

export function loadSearchFrequency() {
  let raw;
  try { raw = localStorage.getItem(SEARCH_FREQUENCY_KEY); } catch { raw = null; }
  if (raw === frequencyRaw) return frequencyCache;
  frequencyRaw = raw;
  frequencyCache = new Map();
  let stored;
  try { stored = JSON.parse(raw); } catch { return frequencyCache; }
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, value] of Object.entries(stored).slice(-300)) {
      const count = Number(value?.count);
      const at = Number(value?.at);
      if (validFrequencyKey(key) && Number.isSafeInteger(count) && count > 0) {
        frequencyCache.set(key, { count: Math.min(999, count), at: Number.isFinite(at) ? at : 0 });
      }
    }
  }
  return frequencyCache;
}

function frequencyKeyFor(value) {
  if (!value || value.type === 'conversation') return '';
  if (value.type === 'reading' || value.type === 'highlight') return value.url ? value.type + ':' + value.url : '';
  if (value.tabId) return (value.spaceId || '') + ':' + value.tabId;
  return '';
}

export function recordSearchHit(value) {
  const key = frequencyKeyFor(value);
  if (!validFrequencyKey(key)) return false;
  const frequency = new Map(loadSearchFrequency());
  const count = frequency.get(key)?.count || 0;
  frequency.delete(key);
  frequency.set(key, { count: Math.min(999, count + 1), at: Date.now() });
  if (frequency.size > 300) frequency.delete(frequency.keys().next().value);
  return save(SEARCH_FREQUENCY_KEY, Object.fromEntries(frequency));
}

export function clearSearchFrequency() {
  return save(SEARCH_FREQUENCY_KEY, {});
}

function frequencyFor(doc, context) {
  return context.frequency?.get(frequencyKeyFor(doc))?.count || 0;
}

function scoreDoc(doc, parsed, context) {
  const query = parsed.folded;
  // While typing inside a board filter, keep matching a word prefix
  // through its first two letters. Broad workspace searches stay stricter.
  const shortBoardPrefix = doc.type === 'board' && /^[\p{L}\p{N}]{1,2}$/u.test(query);
  const tokens = shortBoardPrefix ? [query] : parsed.tokenList;
  if (parsed.phrases?.length) {
    const title = fold(doc.title);
    let body;
    if (!parsed.phrases.every(phrase => title.includes(phrase) || (body ??= fold(doc.text)).includes(phrase))) return null;
  }
  if (!tokens.length) {
    const recency = docTime(doc) ? Math.max(0, 12 - Math.abs(context.day - docTime(doc)) / (30 * DAY)) : 0;
    return { doc, score: 20 + recency, titleScore: 0, quote: '', snippet: '' };
  }
  const titleFold = fold([doc.title, doc.alias].filter(Boolean).join(' '));
  const tags = (Array.isArray(doc.tags) ? doc.tags : String(doc.tags || '').split(/[,\s]+/)).map(fold).filter(Boolean);
  if (doc.folder) tags.push(fold(doc.folder));
  let titleScore = matchScore(doc.title, query);
  if (doc.alias) titleScore = Math.max(titleScore, matchScore(doc.alias, query));
  if (doc.hostname) titleScore = Math.max(titleScore, matchScore(doc.hostname, query));
  let hits = 0;
  let exactCoverage = 0;
  let semanticHits = 0;
  let concepts = 0;
  let bodyTokens;
  for (const token of tokens) {
    let hit = titleFold.includes(token) ? 2 : tokenMatches(token, bodyTokens ??= documentTokens(doc.text), titleFold, tags);
    if (!hit && shortBoardPrefix) {
      const prefix = token.length === 2 ? bodyTokens.seeds.has(token) : bodyTokens.list.some(word => word.startsWith(token));
      if (prefix) hit = .74;
    }
    if (hit) { exactCoverage += hit === 2 ? 1.15 : hit; hits += 1; continue; }
    // A query word with no exact match can still find one close synonym that
    // is really present in this item. Exact words keep the higher rank.
    const present = word => tokenMatches(word, bodyTokens, titleFold, tags, false) >= .94;
    if (relatedTerms(token).some(present)) semanticHits += 1;
    else if (tokens.length > 1 && relatedConcepts(token)?.some(present)) concepts += 1;
  }
  if (!hits && !semanticHits && !titleScore) return null;
  if (!hits) concepts = 0;
  const needed = tokens.length <= 2 ? tokens.length : Math.max(2, Math.ceil(tokens.length * 0.6));
  if (hits + semanticHits + concepts < needed) return null;
  let score = titleScore * 1.35 + exactCoverage * 32 + semanticHits * 16 + concepts * 8;
  if (tokens.length >= 2 && bodyTokens?.normalized.includes(query)) score += 42;
  if (titleScore >= 90) score += 24;
  const folder = fold(doc.folder || '');
  if (folder && tokens.some(token => folder.includes(token))) score += 8;
  if (doc.url && doc.hostname && query.includes(doc.hostname)) score += 22;
  const time = docTime(doc);
  if (time) score += Math.max(0, 8 - Math.abs(context.day - time) / (45 * DAY));
  if (context.recentBySpace && doc.spaceId) {
    const history = Array.isArray(context.recentBySpace[doc.spaceId]) ? context.recentBySpace[doc.spaceId] : [];
    const place = history.indexOf(doc.tabId);
    if (place >= 0) score += Math.max(4, 18 - place * 2);
  }
  if (context.activeSpaceId && doc.spaceId === context.activeSpaceId) score += 5;
  // Repeated opens are a stronger signal than one recent visit.
  const opened = frequencyFor(doc, context);
  if (opened) score += Math.min(14, Math.log2(opened + 1) * 3.5);
  return { doc, score, titleScore, semantic: semanticHits + concepts > 0 && hits < tokens.length };
}

function filteredDocuments(spaces, filters) {
  const kind = normalizeKind(filters.kind);
  const all = !filters.kind || kind === 'all';
  if (filters.invalidDate || filters.invalidSpace || filters.empty) return [];
  const boardFilter = ['board', 'card', 'task', 'canvas'].includes(kind);
  const boards = boardFilter && !filters.space && !filters.site ? boardDocuments(kind) : [];
  if (boardFilter && kind !== 'canvas') return boards.filter(doc => matchesFilters(doc, filters));
  return collectWorkspace(spaces, {
    readings: all || kind === 'reading', chats: all || kind === 'chat',
    highlights: all || kind === 'highlight', notes: all || ['note', 'document', 'tab'].includes(kind),
  }).concat(boards).filter(doc => matchesFilters(doc, filters));
}

// Semantic suggestions and exact matches obey identical filters, even when
// a request targets only saved chats or annotations outside the tab list.
export function semanticDocuments(spaces, filters) {
  return filteredDocuments(spaces, filters).filter(doc => doc.text)
    .map(doc => ({ choice: itemFor(doc, { semantic: true }), text: doc.text }));
}

/**
 * Search the full local workspace: tabs, notes, bookmarks, saved readings and
 * saved conversations. This is deterministic and makes no network requests.
 */
export function searchWorkspace(query, spaces = [], {
  limit = 20, activeSpaceId = '', recent = objectFromStorage('orbit.recent-tabs.v1'), now = Date.now(), parsed: given,
} = {}) {
  const parsed = given || parseSearchQuery(query, { spaces, nl: false, now });
  const context = { recentBySpace: recent, activeSpaceId, day: now, frequency: loadSearchFrequency() };
  const filters = parsed.filters;
  const docs = filteredDocuments(spaces, filters);
  const rawTokens = [...new Set(words(parsed.terms).filter(token => token.length > 1 || /\d/.test(token)))].slice(0, 40);
  parsed.tokenList = rawTokens.filter(token => !STOP.has(token));
  if (!parsed.tokenList.length) parsed.tokenList = rawTokens;
  const rows = [];
  for (const doc of docs) {
    const scored = scoreDoc(doc, parsed, context);
    if (scored) rows.push(scored);
  }
  rows.sort((a, b) => b.score - a.score || docTime(b.doc) - docTime(a.doc));
  const result = rows.slice(0, limit).map(row => {
    const passage = row.doc.text && parsed.terms ? findPassage(row.doc.text, parsed.terms) : null;
    const fallback = !passage && row.doc.text ? clean(row.doc.text.slice(0, 320)).slice(0, 180) : '';
    const item = itemFor(row.doc, { match: row.score, quote: passage?.quote || '', description: passage?.snippet || fallback, semantic: row.semantic });
    return item;
  });
  let corrected = '';
  if (!result.length && parsed.terms && !parsed.hasFilters && !parsed.phrases?.length && !given?.corrected) {
    const fixed = correctionFor(parsed.terms, spaces);
    if (fixed) {
      const retry = searchWorkspace(fixed, spaces, { limit, activeSpaceId, recent, now, parsed: { ...parseSearchQuery(fixed, { spaces, now }), corrected: true } });
      if (retry.results.length) return { parsed, results: retry.results, corrected: fixed };
    }
  }
  if (!result.length && parsed.terms) corrected = fixSpelling(parsed.terms) || '';
  return { parsed, results: result, corrected };
}

export function searchConversations(query, { limit = 5, now = Date.now(), spaces = [] } = {}) {
  const parsed = parseSearchQuery(query, { spaces, nl: false, now });
  const filters = { ...parsed.filters, kind: 'chat' };
  if (parsed.filters.kind && normalizeKind(parsed.filters.kind) !== 'chat' && normalizeKind(parsed.filters.kind) !== 'conversation' && normalizeKind(parsed.filters.kind) !== 'all' && normalizeKind(parsed.filters.kind) !== 'tab') return [];
  const docs = chatDocs().filter(doc => matchesFilters(doc, filters));
  parsed.tokenList = words(parsed.terms);
  const context = { day: now };
  const rows = docs.map(doc => scoreDoc(doc, parsed, context)).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, limit);
  return rows.map(row => {
    const passage = findPassage(row.doc.text, parsed.terms || row.doc.title);
    return itemFor(row.doc, { match: row.score, quote: passage?.quote || '', description: passage?.snippet || '' });
  });
}

// Saved searches live only on this device, just like search history.
export function loadSavedSearches() {
  const items = read(SAVED_SEARCHES_KEY, []);
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  return items.flatMap(item => {
    const query = typeof item?.query === 'string' && item.query.length <= 1200 ? clean(item.query) : '';
    const key = fold(query);
    if (!query || seen.has(key) || isPrivateSearch(item.query) || !['auto', 'ask', 'web'].includes(item.workflow || 'auto')) return [];
    seen.add(key);
    return [{ query, workflow: item.workflow || 'auto', savedAt: Number(item.savedAt) || 0 }];
  }).slice(0, MAX_SAVED);
}

export function saveSearch(query, workflow = 'auto') {
  const text = clean(query);
  if (!text || text.length > 1200) return { ok: false, error: 'Enter a search to save.' };
  if (isPrivateSearch(query)) return { ok: false, error: 'For privacy, remove private details before saving a search.' };
  if (/\b(?:define|what is|who is|when is|where is)\b/i.test(text) && /password|secret|token/i.test(text)) return { ok: false, error: 'Private searches are not saved.' };
  const current = loadSavedSearches();
  const existing = current.find(item => fold(item.query) === fold(text));
  const entry = { query: text, workflow: ['auto', 'ask', 'web'].includes(workflow) ? workflow : 'auto', savedAt: Date.now() };
  const next = [entry, ...current.filter(item => fold(item.query) !== fold(text))].slice(0, MAX_SAVED);
  if (!save(SAVED_SEARCHES_KEY, next)) return { ok: false, error: 'This browser could not save the search. Storage may be full.' };
  return { ok: true, existed: Boolean(existing), query: text };
}

export function removeSavedSearch(query) {
  return save(SAVED_SEARCHES_KEY, loadSavedSearches().filter(item => item.query !== query));
}

export function clearSavedSearches() {
  return save(SAVED_SEARCHES_KEY, []);
}

export function savedSearchMatches(query, saved, limit = 4) {
  const wanted = fold(query);
  if (!wanted) return saved.slice(0, limit).map(item => ({ ...item, match: 50 }));
  return saved.map(item => ({ ...item, match: matchScore(item.query, wanted) }))
    .filter(item => item.match).sort((a, b) => b.match - a.match).slice(0, limit);
}

/** Autocomplete uses only user-owned queries and recent tab titles. */
export function autocomplete(query, spaces = [], history = [], saved = [], recent = objectFromStorage('orbit.recent-tabs.v1'), limit = 3) {
  const term = fold(query);
  if (term.length < 2 || term.length > 80) return [];
  const candidates = [];
  const added = new Set();
  const add = (text, label) => {
    if (candidates.length >= limit) return;
    const value = clean(text);
    if (!value || value.length > 120) return;
    const labelKey = fold(value);
    if (labelKey === term || added.has(labelKey)) return;
    if (!labelKey.startsWith(term) && !labelKey.includes(' ' + term)) return;
    if (isPrivateSearch(value)) return;
    added.add(labelKey);
    candidates.push({ type: 'complete', icon: 'search', title: value, subtitle: label, match: 40, description: 'Press Enter to complete' });
  };
  for (const item of saved) add(item.query, 'Saved search');
  for (const item of history) add(item.query, 'Recent search');
  const bySpace = recent && typeof recent === 'object' ? recent : {};
  for (const [spaceId, ids] of Object.entries(bySpace)) {
    if (!Array.isArray(ids)) continue;
    const space = spaces.find(entry => entry.id === spaceId);
    const byId = new Map((space?.tabs || []).map(tab => [tab.id, tab]));
    for (const id of ids.slice(0, 6)) {
      const tab = byId.get(id);
      if (tab && typeof tab.title === 'string') add(tab.title, 'Recent activity · ' + (space.label || space.id));
    }
  }
  for (const space of spaces) for (const tab of space.tabs || []) {
    if (candidates.length >= limit) return candidates;
    if (typeof tab?.title === 'string' && tab.title.length <= 80) add(tab.title, 'In ' + (space.label || space.id));
  }
  return candidates.slice(0, limit);
}

/** Predict likely searches from recent activity even before the user types. */
export function activityPredictions(spaces = [], recent = objectFromStorage('orbit.recent-tabs.v1'), limit = 3) {
  const result = [];
  const bySpace = recent && typeof recent === 'object' ? recent : {};
  const seen = new Set();
  for (const [spaceId, ids] of Object.entries(bySpace)) {
    const space = spaces.find(entry => entry.id === spaceId);
    if (!space || !Array.isArray(ids)) continue;
    for (const id of ids) {
      const tab = space.tabs.find(entry => entry.id === id);
      if (!tab || typeof tab.title !== 'string' || tab.virtual || seen.has(tab.id + spaceId)) continue;
      if (['dashboard', 'agents', 'radio'].includes(tab.category)) continue;
      seen.add(tab.id + spaceId);
      result.push({ query: tab.title, kind: tabKind(tab), spaceId, space: space.label || spaceId, tab });
      if (result.length >= limit) break;
    }
    if (result.length >= limit) break;
  }
  return result;
}

export { KINDS, KIND_LABEL };
