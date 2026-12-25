import { publicAddress, save } from './state.js';

// Offline Reader copies live only in this browser. Each copy is an explicit
// user save and stays bounded so storage never grows without limit.
export const READINGS_KEY = 'orbit.saved-readings.v1';
export const READINGS_LIMIT = 12;
const MAX_PARAGRAPHS = 90;
const MAX_PARAGRAPH_LENGTH = 8000;
const MAX_TOTAL_CHARS = 120000;

function normalizeUrl(value) {
  const url = publicAddress(value);
  if (!url || url.origin === globalThis.location?.origin) return null;
  url.hash = '';
  return url;
}

function cleanParagraphs(value) {
  const paragraphs = [];
  if (!Array.isArray(value)) return { paragraphs, truncated: false };
  let total = 0;
  let truncated = value.length > MAX_PARAGRAPHS * 2;
  for (const paragraph of value.slice(0, MAX_PARAGRAPHS * 2)) {
    if (typeof paragraph !== 'string') continue;
    // Reader output normally has single spaces. Avoid allocating a new
    // string for every paragraph of an already normalized copy.
    const text = /\s\s|[^\S ]/.test(paragraph) ? paragraph.replace(/\s+/g, ' ').trim() : paragraph.trim();
    for (let from = 0; from < text.length;) {
      if (paragraphs.length >= MAX_PARAGRAPHS || total >= MAX_TOTAL_CHARS) return { paragraphs, truncated: true };
      let end = Math.min(text.length, from + MAX_PARAGRAPH_LENGTH, from + MAX_TOTAL_CHARS - total);
      if (end < text.length) {
        const space = text.lastIndexOf(' ', end);
        if (space > from) end = space;
        if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      }
      if (end <= from) return { paragraphs, truncated: true };
      paragraphs.push(text.slice(from, end));
      total += end - from;
      from = end + Number(text[end] === ' ');
    }
  }
  return { paragraphs, truncated };
}

function parseReadings(raw) {
  let stored;
  try { stored = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(stored)) return [];
  const seen = new Set();
  const readings = [];
  for (const item of stored.slice(0, READINGS_LIMIT * 2)) {
    const url = normalizeUrl(item?.url);
    const { paragraphs, truncated } = cleanParagraphs(item?.paragraphs);
    if (!url || seen.has(url.href) || !paragraphs.length) continue;
    seen.add(url.href);
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 180) : url.hostname;
    readings.push(Object.freeze({ url: url.href, hostname: url.hostname, title, paragraphs: Object.freeze(paragraphs),
      text: paragraphs.join('\n'), truncated: truncated || item.truncated === true,
      savedAt: Number.isFinite(item.savedAt) ? item.savedAt : 0 }));
    if (readings.length >= READINGS_LIMIT) break;
  }
  return readings;
}

// A search keystroke can inspect all 12 copies. Reuse the sanitized data and
// invalidate immediately on a change in this tab or another tab.
let cachedRaw;
let cachedReadings;
export function loadReadings() {
  let raw;
  try { raw = localStorage.getItem(READINGS_KEY); } catch { return []; }
  if (!cachedReadings || raw !== cachedRaw) {
    cachedReadings = Object.freeze(parseReadings(raw));
    cachedRaw = raw;
  }
  return cachedReadings;
}

export function getReading(url) {
  const target = normalizeUrl(url);
  if (!target) return null;
  return loadReadings().find(item => item.url === target.href) || null;
}

export function saveReading({ url, title, paragraphs, truncated = false }, now = Date.now()) {
  const target = normalizeUrl(url);
  if (!target) return { ok: false, error: 'Only public HTTPS pages can be saved offline.' };
  const { paragraphs: clean, truncated: shortened } = cleanParagraphs(paragraphs);
  if (!clean.length) return { ok: false, error: 'Open Reader View before saving this page offline.' };
  const name = typeof title === 'string' && title.trim() ? title.trim().slice(0, 180) : target.hostname;
  const reading = { url: target.href, title: name, paragraphs: clean, truncated: shortened || truncated === true, savedAt: now };
  const next = [reading, ...loadReadings().filter(item => item.url !== target.href)].slice(0, READINGS_LIMIT);
  if (!save(READINGS_KEY, next)) return { ok: false, error: 'This browser could not save the page offline. Storage may be full.' };
  return { ok: true, reading };
}

export function removeReading(url) {
  const target = normalizeUrl(url);
  if (!target) return false;
  const readings = loadReadings();
  const next = readings.filter(item => item.url !== target.href);
  if (next.length === readings.length) return false;
  return save(READINGS_KEY, next);
}
