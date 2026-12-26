import { publicAddress, save } from './state.js';
import { fold } from './match.js';

// Local learning progress. It remembers quiz attempts to schedule spaced
// review and to find weak topics. Nothing leaves this browser.
export const STUDY_KEY = 'orbit.study-progress.v1';
const DAY = 86400000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MAX_SUBJECTS = 400;
const MAX_QUESTIONS = 2000;
const INTERVALS = [1, 3, 7, 14, 30, 60];
const clean = (value, limit = 160) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '');

function dayKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  return [value.getFullYear(), value.getMonth() + 1, value.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

function hash(text) {
  let value = 2166136261;
  for (const char of fold(text)) {
    value ^= char.codePointAt(0);
    value = Math.imul(value, 16777619) >>> 0;
  }
  return value.toString(36);
}

function subjectKey(subject, subjects) {
  const name = fold(clean(subject, 80) || 'General');
  const key = name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'general';
  const legacy = name.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'general';
  if (key !== legacy && Object.hasOwn(subjects, legacy) && fold(subjects[legacy].subject) === name) return legacy;
  return key;
}

function emptyState() {
  return { version: 1, subjects: {}, days: [], daily: {}, attempts: 0, correct: 0 };
}

function cleanSource(source) {
  if (!source || typeof source !== 'object') return undefined;
  const url = publicAddress(source.url);
  const title = clean(source.title, 200);
  if (!url || !title || typeof source.excerpt !== 'string') return undefined;
  return { id: clean(source.id, 160) || url.href, title, url: url.href, excerpt: clean(source.excerpt, 1800) };
}

function cleanTarget(value) {
  if (!value || typeof value !== 'object') return undefined;
  const source = cleanSource(value.source);
  const sourceId = clean(value.sourceId, 160);
  const tabId = clean(value.tabId, 160);
  const spaceId = clean(value.spaceId, 160);
  const title = clean(value.title, 200);
  if (source) return { title, source };
  if (sourceId) return { title, sourceId, url: publicAddress(value.url)?.href };
  return tabId && spaceId ? { title, tabId, spaceId } : undefined;
}

function sanitize(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object') return state;
  state.attempts = Number.isFinite(raw.attempts) && raw.attempts >= 0 ? Math.min(raw.attempts, 1e9) : 0;
  state.correct = Number.isFinite(raw.correct) && raw.correct >= 0 ? Math.min(raw.correct, state.attempts) : 0;
  state.days = Array.isArray(raw.days) ? [...new Set(raw.days.filter(day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)))].sort().slice(-400) : [];
  const daily = raw.daily && typeof raw.daily === 'object' ? raw.daily : {};
  for (const [day, row] of Object.entries(daily).slice(0, 400)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !row || typeof row !== 'object') continue;
    const attempts = Number.isFinite(row.attempts) && row.attempts > 0 ? Math.min(Math.floor(row.attempts), 1e6) : 0;
    if (!attempts) continue;
    const correct = Number.isFinite(row.correct) ? Math.min(Math.max(Math.floor(row.correct), 0), attempts) : 0;
    state.daily[day] = { attempts, correct };
  }
  const subjects = raw.subjects && typeof raw.subjects === 'object' ? raw.subjects : {};
  for (const [key, bucket] of Object.entries(subjects).slice(0, MAX_SUBJECTS)) {
    if (!/^[\p{L}\p{N}-]{1,160}$/u.test(key)) continue;
    if (!bucket || typeof bucket !== 'object' || !bucket.questions || typeof bucket.questions !== 'object') continue;
    const questions = {};
    for (const [id, item] of Object.entries(bucket.questions).slice(0, MAX_QUESTIONS)) {
      if (!/^[a-zA-Z0-9-]{1,80}$/.test(id)) continue;
      if (!item || typeof item !== 'object') continue;
      const question = clean(item.question, 400);
      const answer = clean(item.answer, 400);
      if (!question || !answer) continue;
      const attempts = Number.isFinite(item.attempts) && item.attempts > 0 ? Math.min(Math.floor(item.attempts), 1e6) : 0;
      const correct = Number.isFinite(item.correct) ? Math.min(Math.max(Math.floor(item.correct), 0), attempts) : 0;
      questions[id] = {
        question, answer, attempts, correct, wrong: attempts - correct,
        interval: Number.isFinite(item.interval) && item.interval > 0 ? Math.min(item.interval, 3650) : 0,
        streak: Number.isFinite(item.streak) && item.streak >= 0 ? Math.min(Math.floor(item.streak), 1000) : 0,
        due: Number.isFinite(item.due) ? item.due : 0,
        lastSeen: Number.isFinite(item.lastSeen) ? item.lastSeen : 0,
        sourceId: clean(item.sourceId, 160), target: cleanTarget(item.target),
        ...(cleanSource(item.source) ? { source: cleanSource(item.source) } : {}),
      };
    }
    // Per-subject daily totals keep weekly reports inside the report window.
    const bucketDaily = {};
    const storedDaily = bucket.daily && typeof bucket.daily === 'object' ? bucket.daily : {};
    for (const [day, row] of Object.entries(storedDaily).slice(0, 400)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !row || typeof row !== 'object') continue;
      const attempts = Number.isFinite(row.attempts) && row.attempts > 0 ? Math.min(Math.floor(row.attempts), 1e6) : 0;
      if (!attempts) continue;
      const correct = Number.isFinite(row.correct) ? Math.min(Math.max(Math.floor(row.correct), 0), attempts) : 0;
      bucketDaily[day] = { attempts, correct };
    }
    state.subjects[key] = {
      subject: clean(bucket.subject, 120) || key,
      attempts: Number.isFinite(bucket.attempts) && bucket.attempts > 0 ? Math.min(Math.floor(bucket.attempts), 1e8) : 0,
      correct: Number.isFinite(bucket.correct) && bucket.correct > 0 && Number.isFinite(bucket.attempts)
        ? Math.max(0, Math.min(Math.floor(bucket.correct), Math.floor(bucket.attempts), 1e8)) : 0,
      updated: Number.isFinite(bucket.updated) ? bucket.updated : 0,
      daily: bucketDaily,
      questions,
    };
  }
  return state;
}

// The whole progress record is cleaned once per stored value. Several views ask
// for it in a row, so a raw cache avoids repeating the same cleanup work.
let cachedRaw;
let cachedState;
let writable;

// Freeze the shared record so a reader cannot change the cache by accident.
function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

function storedRaw() {
  try { return globalThis.localStorage?.getItem(STUDY_KEY) ?? null; } catch { return undefined; }
}

export function loadStudyProgress() {
  const raw = storedRaw();
  if (raw !== cachedRaw || !cachedState) {
    let parsed = null;
    try { parsed = raw === null ? null : JSON.parse(raw); } catch { parsed = null; }
    cachedState = deepFreeze(sanitize(parsed));
    // A malformed, newer or oversized record may still be recoverable. Never
    // overwrite it with the partial view used by the study dashboard.
    writable = raw === null || Boolean(parsed && parsed.version === 1 && parsed.subjects && !Array.isArray(parsed.subjects)
      && typeof parsed.subjects === 'object' && Object.keys(parsed.subjects).length <= MAX_SUBJECTS
      && Object.values(parsed.subjects).every(bucket => bucket?.questions && typeof bucket.questions === 'object'
        && !Array.isArray(bucket.questions) && Object.keys(bucket.questions).length <= MAX_QUESTIONS));
    cachedRaw = raw;
  }
  // Readers must not change the record. recordAttempt copies it before writing.
  return cachedState;
}

function persist(state) {
  return writable && storedRaw() === cachedRaw && save(STUDY_KEY, state);
}

export function recordAttempt({ subject, question, answer, correct, sourceId, source, target, now = new Date() } = {}) {
  const q = clean(question, 400);
  const a = clean(answer, 400);
  if (!q || !a) return null;
  const state = structuredClone(loadStudyProgress());
  const key = subjectKey(subject, state.subjects);
  const bucket = Object.hasOwn(state.subjects, key) ? state.subjects[key] :
    { subject: clean(subject, 120) || 'General', attempts: 0, correct: 0, updated: 0, daily: {}, questions: {} };
  const id = hash(q);
  const previous = bucket.questions[id] || { question: q, answer: a, attempts: 0, correct: 0, wrong: 0, interval: 0, streak: 0, due: 0, lastSeen: 0 };
  const time = (now instanceof Date ? now : new Date(now)).getTime();
  const passed = Boolean(correct);
  const streak = passed ? Math.min((previous.streak || 0) + 1, INTERVALS.length) : 0;
  const interval = passed ? INTERVALS[Math.max(0, streak - 1)] : 0;
  const item = {
    ...previous, question: q, answer: a, sourceId: clean(sourceId, 160) || previous.sourceId, target: cleanTarget(target) || previous.target,
    ...(cleanSource(source) || previous.source ? { source: cleanSource(source) || previous.source } : {}),
    attempts: previous.attempts + 1, correct: previous.correct + (passed ? 1 : 0), wrong: previous.wrong + (passed ? 0 : 1),
    streak, interval, lastSeen: time, due: passed ? time + interval * DAY : time,
  };
  bucket.questions[id] = item;
  bucket.attempts += 1;
  if (passed) bucket.correct += 1;
  bucket.updated = time;
  const keyDay = dayKey(now);
  const bucketDaily = bucket.daily && typeof bucket.daily === 'object' ? bucket.daily : {};
  const subjectDay = bucketDaily[keyDay] || { attempts: 0, correct: 0 };
  bucketDaily[keyDay] = { attempts: subjectDay.attempts + 1, correct: subjectDay.correct + (passed ? 1 : 0) };
  bucket.daily = Object.fromEntries(Object.keys(bucketDaily).sort().slice(-400).map(day => [day, bucketDaily[day]]));
  state.subjects[key] = bucket;
  state.attempts += 1;
  if (passed) state.correct += 1;
  if (!state.days.includes(keyDay)) state.days = [...state.days, keyDay].sort().slice(-400);
  const day = state.daily[keyDay] || { attempts: 0, correct: 0 };
  state.daily[keyDay] = { attempts: day.attempts + 1, correct: day.correct + (passed ? 1 : 0) };
  const keptDays = Object.keys(state.daily).sort().slice(-400);
  state.daily = Object.fromEntries(keptDays.map(key => [key, state.daily[key]]));
  const fits = Object.keys(state.subjects).length <= MAX_SUBJECTS && Object.keys(bucket.questions).length <= MAX_QUESTIONS;
  return { subject: bucket.subject, item, key, saved: fits && persist(state) };
}

export function subjectProgress(subject) {
  const state = loadStudyProgress();
  const key = subjectKey(subject, state.subjects);
  return Object.hasOwn(state.subjects, key) ? state.subjects[key] :
    { subject: clean(subject, 120) || 'General', attempts: 0, correct: 0, updated: 0, questions: {} };
}

// A question is currently missed only while its latest attempt is wrong.
// A later correct answer sets streak above zero and clears the weak status.
export function isWeakItem(item) {
  return Boolean(item) && item.attempts > 0 && (item.streak || 0) === 0;
}

export function weakFromBucket(bucket, limit = 6) {
  if (!bucket?.questions) return [];
  return Object.values(bucket.questions).filter(isWeakItem)
    .sort((a, b) => b.wrong - a.wrong || b.attempts - a.attempts || b.lastSeen - a.lastSeen).slice(0, limit);
}

export function dueFromBucket(bucket, now = new Date()) {
  if (!bucket?.questions) return [];
  const time = (now instanceof Date ? now : new Date(now)).getTime();
  return Object.values(bucket.questions).filter(item => item.attempts > 0 && item.due <= time)
    .sort((a, b) => a.due - b.due || b.wrong - a.wrong);
}

export function weakQuestions(subject, limit = 6) {
  return weakFromBucket(subjectProgress(subject), limit);
}

export function dueQuestions(subject, now = new Date()) {
  return dueFromBucket(subjectProgress(subject), now);
}

export function prioritizeCards(cards, subject, now = new Date()) {
  if (!Array.isArray(cards)) return [];
  const time = (now instanceof Date ? now : new Date(now)).getTime();
  const bucket = subjectProgress(subject);
  if (!bucket.attempts) return [...cards];
  return cards.map((card, index) => {
    const item = bucket.questions[hash(card.question)];
    const score = item ? (item.due <= time ? 3 : 0) + (isWeakItem(item) ? 2 : 0) + Math.max(0, 1 - (time - item.lastSeen) / (30 * DAY)) : 0;
    return { card, index, score };
  }).sort((a, b) => b.score - a.score || a.index - b.index).map(row => row.card);
}

export function studySummary(now = new Date()) {
  const state = loadStudyProgress();
  const today = dayKey(now);
  const days = new Set(state.days);
  let streak = 0;
  for (let offset = 0; offset < 400; offset += 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    if (days.has(dayKey(date))) streak += 1;
    else if (offset === 0) continue;
    else break;
  }
  const activity = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const day = dayKey(date);
    activity.push({ day, label: WEEKDAYS[date.getDay()], active: days.has(day), current: offset === 0 });
  }
  const time = now.getTime();
  const weakCandidates = [];
  const subjects = Object.values(state.subjects).map(bucket => {
    let weak = 0;
    let due = 0;
    for (const item of Object.values(bucket.questions)) {
      if (isWeakItem(item)) weak += 1;
      if (item.attempts > 0 && item.due <= time) due += 1;
    }
    weakCandidates.push(...weakFromBucket(bucket, 6));
    return {
      subject: bucket.subject, attempts: bucket.attempts, correct: bucket.correct,
      accuracy: bucket.attempts ? Math.round(100 * bucket.correct / bucket.attempts) : 0,
      weak, due,
    };
  }).sort((a, b) => b.attempts - a.attempts);
  const weak = weakCandidates
    .sort((a, b) => b.wrong - a.wrong || b.lastSeen - a.lastSeen).slice(0, 4)
    .map(item => ({ question: item.question, answer: item.answer, wrong: item.wrong }));
  return {
    attempted: state.attempts, correct: state.correct, accuracy: state.attempts ? Math.round(100 * state.correct / state.attempts) : 0,
    activeDays: state.days.length, streak, activity, subjects, weak, due: subjects.reduce((sum, item) => sum + item.due, 0),
  };
}

// Real due dates grouped into local calendar days for the coach and Study page.
export function reviewForecast(now = new Date(), windowDays = 7) {
  const date = now instanceof Date ? now : new Date(now);
  const time = date.getTime();
  const state = loadStudyProgress();
  const items = Object.entries(state.subjects).flatMap(([key, bucket]) =>
    Object.values(bucket.questions).filter(item => item.attempts > 0).map(item => ({ ...item, subject: bucket.subject, key })))
    .sort((a, b) => a.due - b.due || a.subject.localeCompare(b.subject));
  const startOfDay = value => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  const today = startOfDay(date);
  const dueNow = items.filter(item => item.due <= time);
  const scheduled = new Map();
  const later = [];
  for (const item of items.filter(row => row.due > time)) {
    const dueDate = new Date(item.due);
    const offset = Math.round((startOfDay(dueDate) - today) / DAY);
    if (offset < 0 || offset > windowDays) { later.push(item); continue; }
    if (!scheduled.has(offset)) scheduled.set(offset, { offset, date: dueDate, items: [] });
    scheduled.get(offset).items.push(item);
  }
  const days = [...scheduled.values()].sort((a, b) => a.offset - b.offset).map(day => ({
    ...day,
    label: day.offset === 0 ? 'Today' : day.offset === 1 ? 'Tomorrow'
      : day.date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
  }));
  return { dueNow, days, later, total: items.length, next: items.find(item => item.due > time) || null,
    subjects: Object.keys(state.subjects).length };
}

export function clearStudyProgress() {
  return save(STUDY_KEY, emptyState());
}
