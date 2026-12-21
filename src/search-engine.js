import { fold, matchScore, near, stem, tokens as words } from './match.js';
import { hasCredentials, isPrivatePrompt } from './private-input.js';
import { read, save, objectFromStorage } from './state.js';
import { fixSpelling, workspaceCorrection } from './query-fix.js';
import { loadReadings } from './readings.js';
import { pastExchanges } from './recall.js';
import { loadAnswerNotes } from './notes.js';
import { loadHighlights } from './highlights.js';
import { relatedTerms } from './semantic.js';

export const SAVED_SEARCHES_KEY = 'orbit.saved-searches.v1';
export const HISTORY_KEY = 'orbit.recent-searches.v1';
export const SEARCH_FREQUENCY_KEY = 'orbit.search-frequency.v1';
const MAX_SAVED = 40;
const DAY = 86400000;
const NOTE_CATEGORIES = new Set(['notes', 'answer-note', 'answer-tab', 'journal', 'studio', 'document']);
const KINDS = ['note', 'bookmark', 'web', 'canvas', 'tab', 'reading', 'chat', 'conversation', 'document', 'highlight', 'all'];
const KIND_LABEL = { note: 'Note', bookmark: 'Bookmark', web: 'Web page', canvas: 'Canvas', tab: 'Tab', reading: 'Saved reading', chat: 'Saved chat', conversation: 'Saved chat', document: 'Document', highlight: 'Highlight' };
const STOP = new Set('a an the and or of to in on at for from with about into over after before last past this that these those my our your me please show find search look up what which when where who how many much any all is are was were do does did have has had can could would should'.split(' '));

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function hash(value) {
  let result = 5381;
  for (let i = 0; i < value.length; i += 1) result = ((result << 5) + result + value.charCodeAt(i)) | 0;
  return result;
}

// Token sets are reused across keystrokes for large notes and saved pages.
const tokenCache = new Map();
function documentTokens(text) {
  const value = String(text || '');
  const key = value.length + ':' + hash(value.slice(0, 180)) + ':' + hash(value.slice(-120));
  let cached = tokenCache.get(key);
  if (!cached) {
    const list = words(value.slice(0, 80000));
    const short = list.slice(0, 4000);
    cached = { set: new Set(list), list: short, roots: new Set(list.map(stem)),
      seeds: new Set(short.map(word => word.slice(0, 2)).filter(part => part.length === 2)) };
    if (tokenCache.size >= 1800) tokenCache.clear();
    tokenCache.set(key, cached);
  }
  return cached;
}

function normalizeKind(value) {
  const raw = fold(value);
  const aliases = {
    notes: 'note', note: 'note', notebook: 'note', bookmarks: 'bookmark', bookmark: 'bookmark',
    tabs: 'tab', tab: 'tab', web: 'web', page: 'web', pages: 'web', canvas: 'canvas',
    readings: 'reading', reading: 'reading', article: 'reading', articles: 'reading',
    chats: 'chat', chat: 'chat', conversations: 'chat', conversation: 'chat',
    documents: 'document', document: 'document', highlights: 'highlight', highlight: 'highlight', quote: 'highlight', quotes: 'highlight', all: 'all',
  };
  return aliases[raw] || (KINDS.includes(raw) ? raw : '');
}

function dateStart(value, now, endOfPeriod = false) {
  const text = fold(value).replace(/[?.!]$/, '');
  if (!text) return null;
  const relative = /^(\d{1,3})\s*(day|days|week|weeks|month|months|year|years)\s+ago$/.exec(text);
  if (relative) {
    const unit = relative[2].startsWith('day') ? DAY : relative[2].startsWith('week') ? 7 * DAY : relative[2].startsWith('month') ? 30 * DAY : 365 * DAY;
    return now - Number(relative[1]) * unit;
  }
  if (text === 'today') { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }
  if (text === 'yesterday') { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - DAY; }
  if (text === 'last week') return now - 7 * DAY;
  if (text === 'last month') return now - 30 * DAY;
  if (text === 'last year') return now - 365 * DAY;
  if (text === 'this week') { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - d.getUTCDay() * DAY; }
  if (text === 'this month') { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  if (text === 'this year') { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), 0, 1); }
  const iso = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(text);
  if (iso) {
    const year = Number(iso[1]);
    const month = iso[2] ? Number(iso[2]) - 1 : endOfPeriod ? 11 : 0;
    const day = iso[3] ? Number(iso[3]) : endOfPeriod && !iso[2] ? 31 : 1;
    const time = Date.UTC(year, month, day);
    return endOfPeriod ? time + DAY : time;
  }
  return null;
}

function parseTagList(value) {
  return clean(value).replace(/^#/, '').split(/[,\s]+/).map(fold).filter(Boolean);
}

function parseNatural(raw, filters, now) {
  let text = raw.trim();
  let changed = false;
  const take = (pattern, handler) => {
    const match = pattern.exec(text);
    if (!match) return;
    handler(match);
    text = text.replace(match[0], ' ').replace(/\s+/g, ' ').trim();
    changed = true;
  };
  // Command forms stay conservative so normal questions keep their AI route.
  take(/^(?:search|find|look for|show)\s+(?:all\s+)?(?:my\s+|the\s+|saved\s+)?(notes?|bookmarks?|tabs?|web\s+pages?|canvas(?:\s+(?:cards?|items?))?|documents?|files?|saved\s+(?:articles?|readings?)|articles?|readings?|chats?|conversations?|highlights?|quotes?|history)\s+(?:in\s+(?:my\s+)?([\p{L}\p{N} _-]+?)\s+)?(?:for|about|on|with|tagged|from)\s+(.+)$/iu, match => {
    const kind = /chat|conversation|history/i.test(match[1]) ? 'chat' : /highlight|quote/i.test(match[1]) ? 'highlight' : /article|reading/i.test(match[1]) ? 'reading' : /document|file/i.test(match[1]) ? 'document' : normalizeKind(match[1]);
    if (kind) filters.kind = kind;
    if (match[2]) filters.spaceText = match[2].trim();
    let tail = match[3].trim();
    if (/\btagged\s+/i.test(match[0])) { filters.tags.push(...parseTagList(tail)); return; }
    const from = /\s+from\s+(today|yesterday|last\s+(?:week|month|year)|this\s+(?:week|month|year)|\d{4}(?:-\d{2}(?:-\d{2})?)?)$/i.exec(tail);
    if (from) {
      filters.after = dateStart(from[1], now);
      tail = tail.slice(0, from.index);
    }
    text = tail;
  });
  take(/^(?:search|find|look for|show)\s+(.+?)\s+(?:tagged|with\s+tags?)\s+(.+)$/i, match => {
    filters.tags.push(...parseTagList(match[2]));
    text = match[1];
  });
  take(/^(.+?)\s+tagged\s+([\p{L}\p{N}_-]+)$/iu, match => {
    filters.tags.push(fold(match[2]));
    text = match[1];
  });
  take(/\b(?:from|in)\s+(today|yesterday|last\s+(?:week|month|year)|this\s+(?:week|month|year))\b/i, match => {
    filters.after = dateStart(match[1], now);
  });
  take(/^(today|yesterday|last\s+(?:week|month|year)|this\s+(?:week|month|year))(?:\s+(?:about|on|for))?\s*/i, match => {
    filters.after = dateStart(match[1], now);
  });
  take(/^(.+?)\s+(today|yesterday|last\s+(?:week|month|year)|this\s+(?:week|month|year))$/i, match => {
    filters.after = dateStart(match[2], now);
    text = match[1];
  });
  take(/\b(?:from|in)\s+((?:19|20)\d\d)\b/, match => {
    filters.after = Date.UTC(Number(match[1]), 0, 1);
    filters.before = Date.UTC(Number(match[1]) + 1, 0, 1);
    filters.dateLabel = match[1];
  });
  return changed ? clean(text) : raw;
}

/**
 * Parse syntax filters (in:, is:, tag:, before:, after:, site:) and optional
 * natural-language commands into a compact query plan.
 */
export function parseSearchQuery(raw, { spaces = [], nl = false, now = Date.now() } = {}) {
  const original = clean(raw);
  const filters = { kind: '', space: '', spaceText: '', site: '', tags: [], after: null, before: null, dateLabel: '' };
  let terms = [];
  const tokens = original.match(/"[^"]*"|\S+/g) || [];
  const free = [];
  let filterTokens = 0;
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    const field = /^(in|space|is|type|kind|site|tag|tags|before|after|year):(.*)$/i.exec(token);
    if (!field) { free.push(token); continue; }
    filterTokens += 1;
    const [, key, rawValue] = field;
    const value = rawValue.replace(/^["“]|["”]$/g, '').replace(/,$/, '').trim();
    const name = key.toLowerCase();
    if (name === 'in' || name === 'space') filters.spaceText = value;
    else if (name === 'is' || name === 'type' || name === 'kind') filters.kind = normalizeKind(value) || `invalid:${value}`;
    else if (name === 'site') filters.site = value.replace(/^www\./i, '').toLowerCase();
    else if (name === 'tag' || name === 'tags') filters.tags.push(...parseTagList(value));
    else if (name === 'before') { filters.before = dateStart(value, now, true); filters.dateLabel = filters.dateLabel || value; }
    else if (name === 'after') { filters.after = dateStart(value, now); filters.dateLabel = filters.dateLabel || value; }
    else if (name === 'year') { const year = /^\d{4}$/.test(value) ? Number(value) : null; if (year) { filters.after = Date.UTC(year, 0, 1); filters.before = Date.UTC(year + 1, 0, 1); filters.dateLabel = value; } }
  }
  let rest = free.join(' ').trim().replace(/^["“]|["”]$/g, '');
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
    else if (!nl) { filters.invalidSpace = filters.spaceText; filters.spaceText = ''; }
  }
  terms = rest.replace(/\b(?:in|is|tag|tags|before|after|year|site):\S+/gi, ' ').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();
  const explicit = filterTokens > 0 || Boolean(filters.kind || filters.spaceText || filters.site || filters.tags.length || filters.after || filters.before);
  return {
    raw: original, terms, folded: fold(terms), filters, explicit,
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
    dateLabel: filters.dateLabel,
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
  if (wanted === 'tab') return doc.type === 'tab';
  if (wanted === 'document') return doc.kind === 'note' || /\.(?:pdf|docx?|txt|md)$/i.test(doc.url || '') || doc.category === 'document';
  return doc.kind === wanted || (wanted === 'chat' && doc.kind === 'conversation');
}

function docTime(doc) {
  const value = Number(doc.updatedAt || doc.createdAt || doc.savedAt || doc.when || doc.addedAt || 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function matchesFilters(doc, filters) {
  if (!kindMatches(filters.kind, doc)) return false;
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
  return loadReadings().map(reading => {
    let hostname = '';
    try { hostname = new URL(reading.url).hostname.replace(/^www\./, ''); } catch { /* keep blank */ }
    return { kind: 'reading', id: 'reading:' + reading.url, type: 'reading', title: reading.title, text: reading.paragraphs.join('\n'),
      url: reading.url, hostname, savedAt: reading.savedAt, tags: [] };
  });
}

function highlightDocs() {
  return loadHighlights().map(highlight => {
    let hostname = '';
    try { hostname = new URL(highlight.url).hostname.replace(/^www\./, ''); } catch { /* keep blank */ }
    return { kind: 'highlight', id: 'highlight:' + highlight.id, type: 'highlight', title: highlight.title,
      text: [highlight.quote, highlight.note].filter(Boolean).join('\n'), quote: highlight.quote,
      url: highlight.url, hostname, savedAt: highlight.createdAt, tags: [], raw: highlight };
  });
}

function chatDocs() {
  return pastExchanges(80).map((exchange, index) => ({
    kind: 'conversation', id: 'chat:' + index, type: 'conversation', title: exchange.question, text: exchange.answer,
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
      if (!note || !clean(note.text)) continue;
      const key = (note.spaceId || 'home') + ':' + note.id;
      if (seen.has(key)) continue;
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
  if (docTokens.set.has(token) || docTokens.roots.has(stem(token))) return 1;
  if (tags.some(tag => tag.includes(token))) return 2;
  const length = token.length;
  if (length < 3) return 0;
  const firstTwo = token.slice(0, 2);
  if (length > 4 && docTokens.seeds.has(firstTwo) && docTokens.list.some(word => word.startsWith(token))) return 1;
  if (length === 3 || length === 4) {
    if (docTokens.seeds.has(firstTwo) && docTokens.list.some(word => word.startsWith(token))) return 1;
  }
  if (allowNear && length >= 4) {
    // Compare only words near the same length so typo checks stay cheap. A
    // one-edit typo still shares the first or last character with the word.
    for (const word of docTokens.list) {
      if (word[0] !== token[0] && word[word.length - 1] !== token[token.length - 1]) continue;
      if (Math.abs(word.length - length) <= (length >= 7 ? 2 : 1) && near(token, word)) return 1;
    }
  }
  return 0;
}

/** Return the best original sentence and the exact matching word for highlighting. */
export function findPassage(text, query, { limit = 220, requireAll = false } = {}) {
  if (!text || !query) return null;
  const raw = String(text).replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const all = words(query).filter(token => token.length > 1);
  const meaningful = all.filter(token => !STOP.has(token));
  const terms = meaningful.length ? meaningful : all;
  if (!terms.length) return null;
  const sentences = raw.match(/[^.!?\n]{6,600}(?:[.!?]+|$)/g) || [raw];
  let best = null;
  for (const sentence of sentences) {
    const folded = fold(sentence);
    const parts = words(sentence);
    const partSet = new Set(parts);
    const roots = new Set(parts.map(stem));
    let hits = 0;
    let firstWord = '';
    for (const term of terms) {
      const found = parts.find(part => part === term || stem(part) === stem(term) || part.startsWith(term) ||
        (term.length >= 4 && Math.abs(part.length - term.length) <= (term.length >= 7 ? 2 : 1) && near(term, part)));
      if (partSet.has(term) || roots.has(stem(term)) || folded.includes(term) || found) {
        hits += 1;
        if (!firstWord && found) firstWord = found;
      }
    }
    if (!hits) continue;
    const score = hits * 10 + (best && hits < terms.length ? 0 : 0) - Math.min(sentence.length, 400) / 2000;
    if (!best || score > best.score) best = { sentence, score, hits, firstWord };
  }
  if (!best) return null;
  const required = requireAll ? terms.length : terms.length <= 2 ? terms.length : Math.max(2, Math.ceil(terms.length * 0.6));
  if (best.hits < required) return null;
  let sentence = best.sentence.trim();
  let quote = best.firstWord;
  const phraseMatch = terms.length > 1 ? new RegExp(terms.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'i').exec(sentence) : null;
  if (phraseMatch) quote = phraseMatch[0];
  else if (!quote) {
    const match = new RegExp('(?:' + terms.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'i').exec(sentence);
    quote = match?.[0] || '';
  }
  if (!quote) {
    const wordMatch = words(sentence).find(part => terms.some(term => part.toLowerCase().startsWith(term)));
    quote = wordMatch || '';
  }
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
  if (doc.type === 'highlight') {
    let host = doc.hostname || '';
    if (!host) { try { host = new URL(doc.url).hostname.replace(/^www\./, ''); } catch { /* keep blank */ } }
    return { type: 'highlight', icon: 'note', title: doc.title, subtitle: 'Highlight · ' + host,
      url: doc.url, description: description || doc.quote, quote: quote || doc.quote, match, semantic, spaceId: doc.spaceId };
  }
  if (doc.type === 'reading') {
    let host = doc.hostname || '';
    if (!host) { try { host = new URL(doc.url).hostname.replace(/^www\./, ''); } catch { /* keep blank */ } }
    return { type: 'reading', icon: 'globe', title: doc.title, subtitle: 'Saved reading · ' + host,
      url: doc.url, description: description || undefined, quote: quote || undefined, match, semantic };
  }
  if (doc.type === 'conversation') {
    return { type: 'conversation', icon: 'clock', title: doc.question, subtitle: 'Saved chat · ' + (doc.source || 'Turbo AI'),
      description: description || undefined, quote: quote || undefined, question: doc.question, workflow: doc.workflow || 'ask', when: doc.when, match, semantic };
  }
  const kind = tabKind(doc.raw || doc);
  const kindLabel = kind === 'bookmark' ? 'Bookmark' : kind === 'note' ? 'Note' : kind === 'canvas' ? 'Canvas' : kind === 'web' ? 'Web page' : '';
  return { type: 'tab', title: doc.title, icon: doc.sourceId || kind === 'web' ? 'globe' : kind === 'note' ? 'note' : 'tabs',
    subtitle: [kindLabel, doc.spaceLabel, doc.folder].filter(Boolean).join(' · '), tabId: doc.tabId, spaceId: doc.spaceId,
    sourceId: doc.sourceId, match, saved: kind === 'bookmark', note: kind === 'note', semantic,
    description: description || undefined, quote: quote || undefined, url: doc.url };
}

const frequencyCache = new Map();
let frequencyLoaded = false;

/** Load device-only result frequency for ranking. Values contain counts, not queries. */
export function loadSearchFrequency() {
  if (frequencyLoaded) return frequencyCache;
  const stored = read(SEARCH_FREQUENCY_KEY, {});
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, value] of Object.entries(stored).slice(0, 300)) {
      const count = Number(value?.count);
      const at = Number(value?.at);
      if (typeof key === 'string' && Number.isFinite(count) && count > 0) frequencyCache.set(key, { count: Math.min(999, count), at: Number.isFinite(at) ? at : 0 });
    }
  }
  frequencyLoaded = true;
  return frequencyCache;
}

function frequencyKeyFor(value) {
  if (!value) return '';
  if (value.type === 'reading' || value.type === 'highlight') return value.type + ':' + value.url;
  if (value.type === 'conversation') return 'chat:' + (value.question || value.title || '');
  if (value.tabId) return (value.spaceId || '') + ':' + value.tabId;
  return '';
}

/** Remember that the user opened an item from search. This improves later ranking. */
export function recordSearchHit(value) {
  const key = frequencyKeyFor(value);
  if (!key || key.length > 500) return false;
  const frequency = loadSearchFrequency();
  const previous = frequency.get(key) || { count: 0, at: 0 };
  frequency.set(key, { count: Math.min(999, previous.count + 1), at: Date.now() });
  if (frequency.size > 300) frequency.delete(frequency.keys().next().value);
  return save(SEARCH_FREQUENCY_KEY, Object.fromEntries(frequency));
}

export function clearSearchFrequency() {
  frequencyCache.clear();
  frequencyLoaded = true;
  return save(SEARCH_FREQUENCY_KEY, {});
}

function frequencyFor(doc, context) {
  const key = doc.type === 'highlight' ? 'highlight:' + doc.url : doc.type === 'reading' ? 'reading:' + doc.url
    : doc.type === 'conversation' ? 'chat:' + (doc.question || '') : doc.spaceId + ':' + doc.tabId;
  return context.frequency?.get(key)?.count || 0;
}

function scoreDoc(doc, parsed, context) {
  const query = parsed.folded;
  const tokens = parsed.tokenList;
  if (!tokens.length) {
    const recency = docTime(doc) ? Math.max(0, 12 - (Date.now() - docTime(doc)) / (30 * DAY)) : 0;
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
  const bodyTokens = documentTokens(doc.text);
  for (const token of tokens) {
    const hit = tokenMatches(token, bodyTokens, titleFold, tags);
    if (hit) { exactCoverage += hit === 2 ? 1.15 : 1; hits += 1; continue; }
    // A query word with no exact match can still find one close synonym that
    // is really present in this item. Exact words keep the higher rank.
    for (const word of relatedTerms(token)) {
      if (tokenMatches(word, bodyTokens, titleFold, tags, false)) { semanticHits += 1; break; }
    }
  }
  if (titleScore >= 70 && hits === 0 && tokens.every(token => titleFold.includes(token))) exactCoverage = tokens.length;
  if (!hits && !semanticHits && !titleScore) return null;
  const needed = tokens.length <= 2 ? tokens.length : Math.max(2, Math.ceil(tokens.length * 0.6));
  if (exactCoverage + semanticHits < needed) return null;
  let score = titleScore * 1.35 + exactCoverage * 28 + semanticHits * 16;
  if (titleScore >= 90) score += 24;
  const folder = fold(doc.folder || '');
  if (folder && tokens.some(token => folder.includes(token))) score += 8;
  if (doc.url && doc.hostname && query.includes(doc.hostname)) score += 22;
  const time = docTime(doc);
  if (time) score += Math.max(0, 8 - Math.abs(Date.now() - time) / (45 * DAY));
  if (context.recentBySpace && doc.spaceId) {
    const history = Array.isArray(context.recentBySpace[doc.spaceId]) ? context.recentBySpace[doc.spaceId] : [];
    const place = history.indexOf(doc.tabId);
    if (place >= 0) score += Math.max(4, 18 - place * 2);
  }
  if (context.activeSpaceId && doc.spaceId === context.activeSpaceId) score += 5;
  // Repeated opens are a stronger signal than one recent visit.
  const opened = frequencyFor(doc, context);
  if (opened) score += Math.min(14, Math.log2(opened + 1) * 3.5);
  if (context.day === undefined) context.day = Date.now();
  return { doc, score, titleScore, semantic: semanticHits > 0 && hits < tokens.length, tabs: 0 };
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
  const docs = collectWorkspace(spaces, {
    readings: !filters.kind || normalizeKind(filters.kind) === 'reading' || normalizeKind(filters.kind) === 'all',
    chats: !filters.kind || normalizeKind(filters.kind) === 'chat' || normalizeKind(filters.kind) === 'conversation' || normalizeKind(filters.kind) === 'all',
    highlights: !filters.kind || normalizeKind(filters.kind) === 'highlight' || normalizeKind(filters.kind) === 'all',
  }).filter(doc => matchesFilters(doc, filters));
  const rawTokens = words(parsed.terms).filter(token => token.length > 1 || /\d/.test(token));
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
    const fallback = row.doc.text ? clean(row.doc.text).slice(0, 180) : '';
    const item = itemFor(row.doc, { match: row.score, quote: passage?.quote || '', description: passage?.snippet || fallback, semantic: row.semantic });
    if (row.doc.type === 'conversation') { item.question = row.doc.question; item.workflow = row.doc.workflow; }
    return item;
  });
  let corrected = '';
  if (!result.length && parsed.terms && !parsed.hasFilters) {
    const fixed = correctionFor(parsed.terms, spaces);
    if (fixed) {
      const retry = searchWorkspace(fixed, spaces, { limit, activeSpaceId, recent, now });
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
  const context = {};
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
    const query = typeof item?.query === 'string' ? clean(item.query).slice(0, 1200) : '';
    const key = fold(query);
    if (!query || seen.has(key) || isPrivatePrompt(query) || !['auto', 'ask', 'web'].includes(item.workflow || 'auto')) return [];
    seen.add(key);
    return [{ query, workflow: item.workflow || 'auto', savedAt: Number(item.savedAt) || 0 }];
  }).slice(0, MAX_SAVED);
}

export function saveSearch(query, workflow = 'auto') {
  const text = clean(query);
  if (!text || text.length > 1200) return { ok: false, error: 'Enter a search to save.' };
  if (hasCredentials(text) || isPrivatePrompt(text)) return { ok: false, error: 'For privacy, remove private details before saving a search.' };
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
  const add = (text, label) => {
    const value = clean(text);
    if (!value || value.length > 120 || fold(value) === term) return;
    if (!fold(value).startsWith(term) && !fold(value).split(' ').some(word => word.startsWith(term))) return;
    if (candidates.some(item => fold(item.title) === fold(value))) return;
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
