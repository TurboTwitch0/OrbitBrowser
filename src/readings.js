import { publicAddress, read, save } from './state.js';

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
  if (!Array.isArray(value)) return [];
  const paragraphs = [];
  let total = 0;
  for (const paragraph of value.slice(0, MAX_PARAGRAPHS * 2)) {
    if (typeof paragraph !== 'string') continue;
    const text = paragraph.replace(/\s+/g, ' ').trim().slice(0, MAX_PARAGRAPH_LENGTH);
    if (!text) continue;
    if (total + text.length > MAX_TOTAL_CHARS) break;
    paragraphs.push(text);
    total += text.length;
    if (paragraphs.length >= MAX_PARAGRAPHS) break;
  }
  return paragraphs;
}

export function loadReadings() {
  const stored = read(READINGS_KEY, []);
  if (!Array.isArray(stored)) return [];
  const seen = new Set();
  const readings = [];
  for (const item of stored.slice(0, READINGS_LIMIT * 2)) {
    const url = normalizeUrl(item?.url);
    const paragraphs = cleanParagraphs(item?.paragraphs);
    if (!url || seen.has(url.href) || !paragraphs.length) continue;
    seen.add(url.href);
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 180) : url.hostname;
    readings.push({ url: url.href, title, paragraphs, truncated: item.truncated === true,
      savedAt: Number.isFinite(item.savedAt) ? item.savedAt : 0 });
    if (readings.length >= READINGS_LIMIT) break;
  }
  return readings;
}

export function getReading(url) {
  const target = normalizeUrl(url);
  if (!target) return null;
  return loadReadings().find(item => item.url === target.href) || null;
}

export function saveReading({ url, title, paragraphs, truncated = false }, now = Date.now()) {
  const target = normalizeUrl(url);
  if (!target) return { ok: false, error: 'Only public HTTPS pages can be saved offline.' };
  const clean = cleanParagraphs(paragraphs);
  if (!clean.length) return { ok: false, error: 'Open Reader View before saving this page offline.' };
  const name = typeof title === 'string' && title.trim() ? title.trim().slice(0, 180) : target.hostname;
  const reading = { url: target.href, title: name, paragraphs: clean, truncated: truncated === true, savedAt: now };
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
