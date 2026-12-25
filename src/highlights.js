import { publicAddress, read, save } from './state.js';
import { fold } from './match.js';

// Reader highlights stay on this device and are tied to a public page URL.
// Only the selected quote, optional title and timestamps are stored.
export const HIGHLIGHTS_KEY = 'orbit.reader-highlights.v1';
export const HIGHLIGHTS_LIMIT = 200;
const PER_URL_LIMIT = 20;
const MAX_QUOTE = 1000;
const MAX_NOTE = 500;

function normalizeUrl(value) {
  const url = publicAddress(value);
  if (!url || url.origin === globalThis.location?.origin) return null;
  url.hash = '';
  return url;
}

function cleanQuote(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_QUOTE) : '';
}

function cleanTitle(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim().slice(0, 180) : fallback;
}

function cleanNote(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE) : '';
}

function parseHighlights(raw) {
  let stored;
  try { stored = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(stored)) return [];
  const seen = new Set();
  const items = [];
  for (const row of stored) {
    if (typeof row?.id !== 'string' || !/^hl-[a-z0-9-]{4,80}$/i.test(row.id)) continue;
    const url = normalizeUrl(row.url);
    const quote = cleanQuote(row.quote);
    if (!url || quote.length < 3) continue;
    const key = url.href + '\n' + fold(quote);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ id: row.id, url: url.href, hostname: url.hostname, title: cleanTitle(row.title, url.hostname), quote,
      note: cleanNote(row.note), createdAt: Number.isFinite(row.createdAt) ? row.createdAt : 0 });
    if (items.length >= HIGHLIGHTS_LIMIT) break;
  }
  return items;
}

// Search reads the whole highlight list on every keystroke. Reuse the cleaned
// list until the stored value changes in this tab or another tab.
let cachedRaw;
let cachedItems;
export function loadHighlights() {
  let raw;
  try { raw = localStorage.getItem(HIGHLIGHTS_KEY); } catch { return []; }
  if (!cachedItems || raw !== cachedRaw) {
    cachedItems = parseHighlights(raw);
    cachedRaw = raw;
  }
  return cachedItems;
}

export function highlightsFor(url) {
  const target = normalizeUrl(url);
  if (!target) return [];
  return loadHighlights().filter(item => item.url === target.href);
}

export function addHighlight({ url, quote, title, note = '' }, now = Date.now()) {
  const target = normalizeUrl(url);
  if (!target) return { ok: false, error: 'Highlights are only available for public HTTPS pages.' };
  const text = cleanQuote(quote);
  if (text.length < 3) return { ok: false, error: 'Select a sentence or phrase in Reader View first.' };
  const items = loadHighlights();
  const existing = items.find(item => item.url === target.href && fold(item.quote) === fold(text));
  if (existing) return { ok: true, duplicate: true, item: existing };
  if (items.filter(item => item.url === target.href).length >= PER_URL_LIMIT) {
    return { ok: false, error: 'This page already has ' + PER_URL_LIMIT + ' highlights. Remove one first.' };
  }
  const item = { id: 'hl-' + (crypto.randomUUID?.() ?? now + '-' + Math.random().toString(36).slice(2)),
    url: target.href, title: cleanTitle(title, target.hostname), quote: text, note: cleanNote(note), createdAt: now };
  const next = [item, ...items].slice(0, HIGHLIGHTS_LIMIT);
  if (!save(HIGHLIGHTS_KEY, next)) return { ok: false, error: 'This browser could not save the highlight. Storage may be full.' };
  return { ok: true, item };
}

export function updateHighlightNote(id, value) {
  const items = loadHighlights();
  const index = items.findIndex(item => item.id === id);
  if (index < 0) return { ok: false, error: 'That highlight is no longer available.' };
  items[index] = { ...items[index], note: cleanNote(value) };
  return save(HIGHLIGHTS_KEY, items) ? { ok: true, item: items[index] } : { ok: false, error: 'This browser could not update the highlight.' };
}

export function removeHighlight(id) {
  const items = loadHighlights();
  const next = items.filter(item => item.id !== id);
  if (next.length === items.length) return false;
  return save(HIGHLIGHTS_KEY, next);
}

export function clearHighlights() {
  return save(HIGHLIGHTS_KEY, []);
}
