import { save } from './state.js';
import { fold } from './match.js';
import {
  loadStudyProgress, recordAttempt, studySummary, subjectProgress, weakFromBucket, dueFromBucket, isWeakItem,
} from './study-progress.js';

// Personalized learning engine. Every value is computed from answers and
// events saved on this device. A missing record produces an empty state, never
// an estimated score.

export const GOALS_KEY = 'orbit.learning-goals.v1';
export const EXAMS_KEY = 'orbit.learning-exams.v1';
export const ACHIEVEMENTS_KEY = 'orbit.learning-achievements.v1';
export const TEACH_KEY = 'orbit.teach-session.v1';
const DAY = 86400000;
const clean = (value, limit = 160) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '');
const clampInt = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

function localDay(date) {
  const value = date instanceof Date ? date : new Date(date);
  return [value.getFullYear(), value.getMonth() + 1, value.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

function addDays(date, offset) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

function readJSON(key, fallback) {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null');
    return value ?? fallback;
  } catch { return fallback; }
}

export function sentenceList(text) {
  return String(text || '').split(/(?<=[.!?])\s+/).map(item => item.replace(/\s+/g, ' ').trim())
    .filter(item => item.length >= 30 && item.length <= 280 && /[.!?]$/.test(item));
}

const STOP = new Set('the and for with that this from have has had are was were will would could should about into your our their them they there here what when where which who how why than then also just very really some any can does did not but you i my me we us it its a an of to in on at by or is be as if do so more most other over same such only used using make makes made onto been being these those'.split(' '));

// ---------------------------------------------------------------- goals

function normalizeGoals(raw) {
  const daily = clampInt(raw?.daily, 1, 200, 0);
  const weekly = clampInt(raw?.weekly, 1, 1000, 0);
  return { daily, weekly, updatedAt: Number.isFinite(raw?.updatedAt) ? raw.updatedAt : 0, set: daily > 0 && weekly > 0 };
}

export function loadGoals() {
  return normalizeGoals(readJSON(GOALS_KEY, null));
}

export function saveGoals({ daily, weekly } = {}, { now = new Date() } = {}) {
  const next = normalizeGoals({ daily, weekly, updatedAt: now.getTime() });
  if (!next.set) return { ok: false, goals: next };
  const saved = save(GOALS_KEY, next);
  return { ok: saved, goals: next };
}

/** Real goal progress from recorded answers. No goal means no percentage. */
export function goalProgress({ now = new Date(), progress = loadStudyProgress() } = {}) {
  const goals = loadGoals();
  const today = localDay(now);
  const todayRow = progress.daily?.[today] || { attempts: 0, correct: 0 };
  let weekAttempts = 0;
  let weekCorrect = 0;
  const week = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = localDay(addDays(now, -offset));
    const row = progress.daily?.[day] || { attempts: 0, correct: 0 };
    weekAttempts += row.attempts;
    weekCorrect += row.correct;
    week.push({ day, label: new Date(day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }), attempts: row.attempts });
  }
  const suggestions = (() => {
    const active = week.filter(row => row.attempts > 0);
    if (!active.length) return { daily: 5, weekly: 30, basis: 'Starter target. You have no answers in the last 7 days.' };
    const average = Math.round(weekAttempts / active.length);
    return { daily: Math.max(5, Math.ceil(average / 5) * 5), weekly: Math.max(15, Math.ceil(weekAttempts / 5) * 5),
      basis: 'Based on ' + weekAttempts + ' answers across ' + active.length + ' active ' + (active.length === 1 ? 'day' : 'days') + ' in the last 7 days.' };
  })();
  return {
    goals,
    today: { attempts: todayRow.attempts, correct: todayRow.correct, target: goals.daily || 0,
      percent: goals.daily ? Math.min(100, Math.round(100 * todayRow.attempts / goals.daily)) : 0,
      met: Boolean(goals.daily) && todayRow.attempts >= goals.daily },
    week: { attempts: weekAttempts, correct: weekCorrect, target: goals.weekly || 0,
      percent: goals.weekly ? Math.min(100, Math.round(100 * weekAttempts / goals.weekly)) : 0,
      met: Boolean(goals.weekly) && weekAttempts >= goals.weekly, days: week },
    suggestions,
  };
}

// ---------------------------------------------------------------- exams

function normalizeExams(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const title = clean(item.title, 80);
    const date = typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : '';
    if (!title || !date) return [];
    const time = new Date(date + 'T12:00:00').getTime();
    if (!Number.isFinite(time)) return [];
    return [{ id: typeof item.id === 'string' ? item.id : 'exam-' + Math.random().toString(36).slice(2, 10),
      title, date, subject: clean(item.subject, 80), createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0 }];
  }).slice(0, 20);
}

export function loadExams() {
  return normalizeExams(readJSON(EXAMS_KEY, []));
}

export function saveExam({ title, date, subject = '' } = {}, { now = new Date() } = {}) {
  const name = clean(title, 80);
  const day = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
  if (!name || !day) return { ok: false, error: 'Add an exam name and a date, for example “Biology exam on 2027-03-15”.' };
  if (!Number.isFinite(new Date(day + 'T12:00:00').getTime())) return { ok: false, error: 'Use a real date in the form YYYY-MM-DD.' };
  const exam = { id: 'exam-' + Math.random().toString(36).slice(2, 10), title: name, date: day, subject: clean(subject, 80), createdAt: now.getTime() };
  const exams = normalizeExams([...loadExams().filter(item => item.title !== name || item.date !== day), exam]);
  return save(EXAMS_KEY, exams) ? { ok: true, exam, exams } : { ok: false, error: 'This browser could not save the exam date.' };
}

export function removeExam(id) {
  const exams = loadExams().filter(item => item.id !== id);
  return save(EXAMS_KEY, exams) ? { ok: true, exams } : { ok: false };
}

/** Days left and a real workload note from current due and missed counts. */
export function countdowns({ now = new Date(), progress = loadStudyProgress() } = {}) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const subjectNeed = new Map();
  for (const bucket of Object.values(progress.subjects)) {
    const due = dueFromBucket(bucket, now).length;
    const weak = weakFromBucket(bucket, 200).length;
    subjectNeed.set(fold(bucket.subject), { due, weak });
  }
  return loadExams().map(exam => {
    const target = new Date(exam.date + 'T12:00:00');
    const daysLeft = Math.round((new Date(target.getFullYear(), target.getMonth(), target.getDate()) - today) / DAY);
    const need = subjectNeed.get(fold(exam.subject)) || { due: 0, weak: 0 };
    return { ...exam, daysLeft, passed: daysLeft < 0,
      workload: need,
      pace: daysLeft > 0 && (need.due + need.weak) > 0
        ? Math.ceil((need.due + need.weak) / daysLeft) + ' questions per day to clear current due and missed questions.'
        : '' };
  }).sort((a, b) => a.daysLeft - b.daysLeft);
}

// --------------------------------------------------------------- mastery

export function masteryLevel({ attempts = 0, accuracy = 0, weak = 0 }) {
  if (!attempts) return { key: 'new', label: 'No answers yet', note: 'Answer a quiz question to start.' };
  if (weak > 0 && accuracy < 70) return { key: 'needs-review', label: 'Needs review', note: 'Based on ' + attempts + ' recorded ' + (attempts === 1 ? 'answer' : 'answers') + ' with a current missed question.' };
  if (attempts < 5) return { key: 'starting', label: 'Starting', note: 'Based on ' + attempts + ' recorded ' + (attempts === 1 ? 'answer' : 'answers') + '. More answers give a clearer picture.' };
  if (accuracy >= 85 && attempts >= 20) return { key: 'secure', label: 'Secure', note: 'Based on ' + attempts + ' answers with ' + accuracy + '% correct.' };
  if (accuracy >= 70) return { key: 'building', label: 'Building', note: 'Based on ' + attempts + ' answers with ' + accuracy + '% correct.' };
  return { key: 'needs-review', label: 'Needs review', note: 'Based on ' + attempts + ' answers with ' + accuracy + '% correct.' };
}

function trendOf(bucket, now) {
  const cutoff = new Date(now.getTime() - 7 * DAY);
  const earlier = new Date(now.getTime() - 14 * DAY);
  let recent = { attempts: 0, correct: 0 }, before = { attempts: 0, correct: 0 };
  for (const [day, row] of Object.entries(bucket?.daily || {})) {
    const time = new Date(day + 'T12:00:00').getTime();
    if (time >= cutoff.getTime()) { recent.attempts += row.attempts; recent.correct += row.correct; }
    else if (time >= earlier.getTime()) { before.attempts += row.attempts; before.correct += row.correct; }
  }
  if (recent.attempts < 3 || before.attempts < 3) return { key: 'unknown', text: 'Not enough recent answers for a trend.' };
  const change = Math.round(100 * recent.correct / recent.attempts) - Math.round(100 * before.correct / before.attempts);
  if (Math.abs(change) < 3) return { key: 'flat', text: 'About the same as the week before.', change };
  return { key: change > 0 ? 'up' : 'down', text: (change > 0 ? 'Up ' : 'Down ') + Math.abs(change) + ' points from the week before.', change };
}

export function masteryRows({ now = new Date(), progress = loadStudyProgress() } = {}) {
  return Object.values(progress.subjects).filter(bucket => bucket.attempts > 0).map(bucket => {
    const accuracy = Math.round(100 * bucket.correct / bucket.attempts);
    const due = dueFromBucket(bucket, now).length;
    const weak = weakFromBucket(bucket, 200).length;
    return {
      subject: bucket.subject, attempts: bucket.attempts, correct: bucket.correct, accuracy, due, weak,
      lastStudied: bucket.updated, level: masteryLevel({ attempts: bucket.attempts, accuracy, weak }), trend: trendOf(bucket, now),
    };
  }).sort((a, b) => b.attempts - a.attempts || a.subject.localeCompare(b.subject));
}

/** Every weak question with its subject, from recorded answers only. */
export function weaknesses({ now = new Date(), progress = loadStudyProgress(), limit = 12 } = {}) {
  const rows = [];
  for (const bucket of Object.values(progress.subjects)) {
    for (const item of weakFromBucket(bucket, 200)) {
      rows.push({ subject: bucket.subject, question: item.question, answer: item.answer, wrong: item.wrong,
        attempts: item.attempts, lastSeen: item.lastSeen, source: item.source || null,
        accuracy: item.attempts ? Math.round(100 * item.correct / item.attempts) : 0 });
    }
  }
  return rows.sort((a, b) => b.wrong - a.wrong || b.lastSeen - a.lastSeen).slice(0, limit);
}

// ----------------------------------------------------------- activity data

export function activitySeries({ now = new Date(), progress = loadStudyProgress(), days = 14 } = {}) {
  const out = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = addDays(now, -offset);
    const day = localDay(date);
    const row = progress.daily?.[day] || { attempts: 0, correct: 0 };
    out.push({ day, label: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      weekday: date.toLocaleDateString('en-US', { weekday: 'narrow' }), attempts: row.attempts, correct: row.correct,
      accuracy: row.attempts ? Math.round(100 * row.correct / row.attempts) : null });
  }
  return out;
}

// --------------------------------------------------- recommendations

export function revisionRecommendations({ now = new Date(), progress = loadStudyProgress(), subject = '', limit = 6 } = {}) {
  const wanted = fold(subject);
  const rows = [];
  for (const bucket of Object.values(progress.subjects)) {
    if (wanted && !fold(bucket.subject).includes(wanted)) continue;
    if (!bucket.attempts) continue;
    const due = dueFromBucket(bucket, now).length;
    const weak = weakFromBucket(bucket, 200).length;
    const accuracy = Math.round(100 * bucket.correct / bucket.attempts);
    const score = due * 2 + weak * 3 + Math.max(0, 70 - accuracy) / 10;
    if (!due && !weak && accuracy >= 70) continue;
    rows.push({ subject: bucket.subject, due, weak, accuracy, attempts: bucket.attempts, score,
      title: due ? 'Review ' + due + ' due ' + (due === 1 ? 'question' : 'questions') + ' in ' + bucket.subject
        : weak ? 'Retry ' + weak + ' missed ' + (weak === 1 ? 'question' : 'questions') + ' in ' + bucket.subject
          : 'Practice ' + bucket.subject + ' to raise accuracy',
      detail: 'Based on ' + bucket.attempts + ' recorded ' + (bucket.attempts === 1 ? 'answer' : 'answers') + ' · ' + accuracy + '% correct.',
      minutes: Math.max(5, Math.min(25, (due || 0) + (weak || 0) || 10)),
      command: due ? 'Review my due questions' : 'Practice my ' + bucket.subject + ' questions' });
  }
  return rows.sort((a, b) => b.score - a.score || a.subject.localeCompare(b.subject)).slice(0, limit);
}

/** Ordered next steps for one subject. Reasons name the real evidence. */
export function adaptivePath(subject, { now = new Date(), progress = loadStudyProgress() } = {}) {
  const name = clean(subject, 80);
  const bucket = Object.values(progress.subjects).find(item => fold(item.subject) === fold(name))
    || (name ? subjectProgress(name) : null);
  if (!name) return { ok: false, error: 'Name the subject for the learning path, for example “Build a learning path for biology”.' };
  const attempts = bucket?.attempts || 0;
  const due = bucket ? dueFromBucket(bucket, now).length : 0;
  const weak = bucket ? weakFromBucket(bucket, 200).length : 0;
  const accuracy = attempts ? Math.round(100 * bucket.correct / attempts) : 0;
  const steps = [];
  if (!attempts) {
    steps.push({ title: 'Check what you know', detail: 'A short quiz creates the first real record for ' + name + '.', minutes: 5, command: 'Quiz me on ' + name, reason: 'No answers are recorded yet.' });
    steps.push({ title: 'Learn the main idea', detail: 'Teach Me explains one idea and checks it with you.', minutes: 10, command: 'Teach me ' + name, reason: 'Teaching comes after a first attempt.' });
    steps.push({ title: 'Practice with an exam', detail: 'Five questions at the easy level.', minutes: 10, command: 'Practice exam on ' + name, reason: 'Practice adds more recorded answers.' });
  } else {
    if (due) steps.push({ title: 'Clear due reviews', detail: due + ' ' + (due === 1 ? 'question is' : 'questions are') + ' due for review.', minutes: Math.min(25, due), command: 'Practice my ' + name + ' questions', reason: due + ' due questions in the saved schedule.' });
    if (weak) steps.push({ title: 'Retry missed questions', detail: weak + ' ' + (weak === 1 ? 'question is' : 'questions are') + ' currently marked as missed.', minutes: Math.min(20, Math.max(5, weak * 2)), command: 'Review my missed questions', reason: weak + ' recorded ' + (weak === 1 ? 'answer' : 'answers') + ' with a wrong latest attempt.' });
    if (accuracy < 70 || (!due && !weak)) steps.push({ title: 'Teach Me', detail: 'Progressive explanation with understanding checks.', minutes: 10, command: 'Teach me ' + name, reason: accuracy < 70 ? 'Accuracy on this device is ' + accuracy + '%.' : 'No questions are due right now, so a lesson adds new practice.' });
    if (due || weak) steps.push({ title: 'Check progress with an exam', detail: 'Ten questions at the standard level.', minutes: 15, command: 'Practice exam on ' + name + ' standard 10 questions', reason: 'New answers update the saved record.' });
    steps.push({ title: 'Schedule the next review', detail: 'The spaced schedule sets the next date from your answers.', minutes: 2, command: 'When is my next review?', reason: 'Review dates come from the saved schedule.' });
  }
  return { ok: true, subject: name, attempts, due, weak, accuracy, steps: steps.slice(0, 5), caveat: 'Steps follow the saved answers for ' + name + '. They are suggestions, not a grade.' };
}

// ----------------------------------------------------------- study schedule

/** A suggested multi-day schedule that fits the minutes the user has. */
export function suggestSchedule({ minutes = 25, days = 3, now = new Date(), progress = loadStudyProgress() } = {}) {
  const perDay = clampInt(minutes, 5, 480, 25);
  const dayCount = clampInt(days, 1, 14, 3);
  const pool = [];
  for (const item of revisionRecommendations({ now, progress, limit: 12 })) {
    let left = item.minutes;
    while (left > 0) {
      const block = Math.min(15, left);
      pool.push({ subject: item.subject, title: item.title, detail: item.detail, minutes: block, command: item.command });
      left -= block;
    }
  }
  if (!pool.length) {
    const subjects = Object.values(progress.subjects).filter(bucket => bucket.attempts > 0).map(bucket => bucket.subject);
    if (!subjects.length) {
      return { ok: false, error: 'No recorded answers yet. Start with “Quiz me on …” or “Teach me …”, then a schedule can use those results.' };
    }
    for (const subject of subjects.slice(0, 3)) {
      pool.push({ subject, title: 'Keep ' + subject + ' warm', detail: 'A short quiz keeps the saved record current.', minutes: 10, command: 'Quiz me on ' + subject });
    }
  }
  const plan = [];
  let cursor = 0;
  for (let index = 0; index < dayCount; index += 1) {
    const date = addDays(now, index);
    const blocks = [];
    let used = 0;
    while (cursor < pool.length && used + pool[cursor].minutes <= perDay) {
      blocks.push(pool[cursor]);
      used += pool[cursor].minutes;
      cursor += 1;
    }
    plan.push({ day: localDay(date),
      label: index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }),
      blocks, minutes: used });
  }
  return { ok: true, plan, perDay, used: plan.reduce((sum, day) => sum + day.minutes, 0),
    leftover: pool.length - cursor, estimate: 'About ' + perDay + ' minutes a day. Times are a guide, not a deadline.' };
}

// ------------------------------------------------------------ flashcards

function cardFromItem(subject, item) {
  const phrase = String(item.question || '').replace(/^Fill in the blank · /, '');
  const [before, after, extra] = phrase.split('____');
  let missing = '';
  if (after !== undefined && extra === undefined && item.answer.startsWith(before) && item.answer.endsWith(after)) {
    missing = item.answer.slice(before.length, item.answer.length - after.length).trim();
  }
  return { subject, id: item.question, question: item.question, context: item.answer, missing,
    answer: missing || item.answer, source: item.source || null, due: item.due || 0, wrong: item.wrong || 0,
    attempts: item.attempts || 0, correct: item.correct || 0 };
}

/** A deck ordered by the real spaced-review state: due, then missed, then rest. */
export function flashcardDeck({ subject = '', now = new Date(), progress = loadStudyProgress(), limit = 20 } = {}) {
  const wanted = fold(subject);
  const cards = [];
  for (const bucket of Object.values(progress.subjects)) {
    if (wanted && !fold(bucket.subject).includes(wanted)) continue;
    for (const item of Object.values(bucket.questions || {})) {
      if (!item.attempts) continue;
      cards.push(cardFromItem(bucket.subject, item));
    }
  }
  if (!cards.length) return { ok: false, error: wanted ? 'No recorded questions for “' + subject + '” yet. Take a quiz first.' : 'No recorded questions yet. Take a quiz first, then flashcards use your own saved questions.' };
  const time = now.getTime();
  const score = card => (card.due <= time ? 3 : 0) + (card.wrong > 0 && card.correct < card.attempts ? 2 : 0) + (card.attempts < 3 ? 1 : 0);
  cards.sort((a, b) => score(b) - score(a) || a.due - b.due || a.question.localeCompare(b.question));
  return { ok: true, cards: cards.slice(0, clampInt(limit, 1, 60, 20)), total: cards.length,
    subject: wanted ? clean(subject, 80) : 'All subjects' };
}

/** Grade one flashcard. It saves a real attempt, so review dates update. */
export function gradeFlashcard(card, correct, { now = new Date() } = {}) {
  if (!card?.question || !card?.context) return { ok: false };
  recordAttempt({ subject: card.subject || 'General', question: card.question, answer: card.context,
    correct: Boolean(correct), source: card.source || undefined, now });
  return { ok: true };
}

// ------------------------------------------------------------------ exams

export const DIFFICULTIES = ['easy', 'standard', 'challenge'];

export function examPlan({ subject = '', difficulty = 'standard', count = 10, now = new Date(), progress = loadStudyProgress() } = {}) {
  const level = DIFFICULTIES.includes(difficulty) ? difficulty : 'standard';
  const wanted = fold(subject);
  const questions = [];
  for (const bucket of Object.values(progress.subjects)) {
    if (wanted && !fold(bucket.subject).includes(wanted)) continue;
    for (const item of Object.values(bucket.questions || {})) {
      if (!item.attempts) continue;
      questions.push({ subject: bucket.subject, question: item.question, answer: item.answer,
        sourceId: item.sourceId, source: item.source, target: item.target });
    }
  }
  if (!questions.length) return { ok: false, error: wanted
    ? 'No recorded questions for “' + subject + '”. Take a quiz on it first so the exam uses real material.'
    : 'No recorded questions yet. Take a quiz first; every exam question comes from your saved material.' };
  const total = clampInt(count, 1, 50, 10);
  return { ok: true, subject: wanted ? clean(subject, 80) : 'All subjects', difficulty: level,
    count: Math.min(total, questions.length), available: questions.length,
    mode: level === 'easy' ? 'multiple' : level === 'challenge' ? 'written' : 'mixed',
    questions: questions.slice(0, Math.min(total, questions.length)),
    caveat: 'Questions come only from your recorded quiz material. Difficulty changes the answer mode, not the questions.' };
}

// ----------------------------------------------------------- achievements

const ACHIEVEMENTS = [
  { id: 'first-answer', title: 'First answer', detail: 'Answer one quiz question.', target: 1, value: snapshot => snapshot.attempted },
  { id: 'ten-answers', title: 'Ten answers', detail: 'Answer ten quiz questions.', target: 10, value: snapshot => snapshot.attempted },
  { id: 'fifty-answers', title: 'Fifty answers', detail: 'Answer fifty quiz questions.', target: 50, value: snapshot => snapshot.attempted },
  { id: 'hundred-answers', title: 'Hundred answers', detail: 'Answer one hundred quiz questions.', target: 100, value: snapshot => snapshot.attempted },
  { id: 'streak-3', title: 'Three-day streak', detail: 'Study on three days in a row.', target: 3, value: snapshot => snapshot.streak },
  { id: 'streak-7', title: 'Seven-day streak', detail: 'Study on seven days in a row.', target: 7, value: snapshot => snapshot.streak },
  { id: 'five-subjects', title: 'Five subjects', detail: 'Record an answer in five subjects.', target: 5, value: snapshot => snapshot.subjects.filter(row => row.attempts > 0).length },
  { id: 'accuracy-20', title: 'Careful worker', detail: 'Reach at least 90% correct after 20 answers.', target: 90, value: snapshot => snapshot.attempted >= 20 ? snapshot.accuracy : 0 },
];

export function achievements({ now = new Date(), progress = loadStudyProgress(), persist = true } = {}) {
  const summary = studySummary(now);
  const unlocked = readJSON(ACHIEVEMENTS_KEY, {});
  const stored = unlocked && typeof unlocked === 'object' && !Array.isArray(unlocked) ? unlocked : {};
  let changed = false;
  for (const item of ACHIEVEMENTS) {
    if (stored[item.id]) continue;
    if (item.value(summary) >= item.target) {
      stored[item.id] = { at: now.getTime() };
      changed = true;
    }
  }
  if (changed && persist) save(ACHIEVEMENTS_KEY, stored);
  return ACHIEVEMENTS.map(item => {
    const value = Math.min(item.target, Math.max(0, Math.round(item.value(summary))));
    const at = Number.isFinite(stored[item.id]?.at) ? stored[item.id].at : 0;
    return { id: item.id, title: item.title, detail: item.detail, target: item.target, value,
      unlocked: Boolean(at), at, percent: Math.min(100, Math.round(100 * value / item.target)) };
  });
}

// ---------------------------------------------------------------- teach me

function pickKeyword(sentence) {
  const words = [...String(sentence).matchAll(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu)]
    .map(match => ({ word: match[0], index: match.index }))
    .filter(item => item.word.length >= 5 && !STOP.has(fold(item.word)));
  if (!words.length) return null;
  return [...words].sort((a, b) => b.word.length - a.word.length || a.index - b.index)[0];
}

export function checkFromSentence(subject, sentence) {
  const pick = pickKeyword(sentence);
  if (!pick) return null;
  return {
    question: 'Fill in the blank · ' + sentence.slice(0, pick.index) + '____' + sentence.slice(pick.index + pick.word.length),
    answer: pick.word, context: sentence, subject,
  };
}

/** A progressive lesson built only from the supplied passages. */
export function buildTeachLesson({ subject, sources = [], notes = '', now = new Date() } = {}) {
  const name = clean(subject, 80);
  if (!name) return { ok: false, error: 'Name the subject to learn, for example “Teach me photosynthesis”.' };
  const sentences = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    for (const sentence of sentenceList(source?.excerpt || '').slice(0, 3)) {
      sentences.push({ text: sentence, source });
    }
  }
  if (sentences.length < 2 && notes) {
    for (const sentence of sentenceList(notes).slice(0, 4)) sentences.push({ text: sentence, source: null });
  }
  if (!sentences.length) return { ok: false, error: 'Teach Me needs a passage to teach from. Research “' + name + '”, open a page, or add notes first.' };
  const unique = [];
  const seen = new Set();
  for (const item of sentences) {
    const key = fold(item.text).slice(0, 120);
    if (seen.has(key)) continue;
    seen.add(key);
    const check = checkFromSentence(name, item.text);
    if (!check) continue;
    unique.push({ text: item.text, source: item.source ? { title: item.source.title, url: item.source.url } : null, check });
    if (unique.length >= 4) break;
  }
  if (!unique.length) return { ok: false, error: 'The supplied passage has no checkable sentence for Teach Me.' };
  return { ok: true, lesson: {
    subject: name, createdAt: now.getTime(), index: 0, attempts: 0, correct: 0, hints: 0, done: false,
    steps: unique.map((item, index) => ({ ...item, number: index + 1, status: 'pending' })),
    intro: 'We will go through ' + unique.length + ' ' + (unique.length === 1 ? 'idea' : 'ideas') + ' from the supplied passage. After each idea I will check one word.',
  } };
}

/** Evaluate one answer and adapt. Wrong answers show a hint, then the answer. */
export function checkTeachAnswer(lesson, reply, { now = new Date() } = {}) {
  if (!lesson || lesson.done) return { done: true, lesson };
  const step = lesson.steps[lesson.index];
  if (!step) return { done: true, lesson: { ...lesson, done: true } };
  const given = fold(String(reply || '')).replace(/[.?!,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  const correct = Boolean(given) && (given === fold(step.check.answer) || given.includes(fold(step.check.answer)));
  recordAttempt({ subject: lesson.subject, question: step.check.question, answer: step.check.answer, correct,
    source: step.source ? { title: step.source.title, url: step.source.url, excerpt: step.text } : undefined, now });
  const attempts = lesson.attempts + 1;
  const updated = { ...lesson, attempts, correct: lesson.correct + (correct ? 1 : 0), hints: lesson.hints + (correct ? 0 : 1) };
  const steps = lesson.steps.map((item, index) => index === lesson.index
    ? { ...item, status: correct ? 'correct' : 'needs-review', tries: (item.tries || 0) + 1 } : item);
  if (correct) {
    const next = lesson.index + 1;
    return { correct: true, message: 'Correct. ' + step.check.answer + ' fits that idea.', lesson: {
      ...updated, steps, index: next,
      done: next >= steps.length,
      nextStep: steps[next] || null,
    } };
  }
  const tries = (step.tries || 0) + 1;
  if (tries >= 2) {
    const next = lesson.index + 1;
    return { correct: false, revealed: true, message: 'The answer is “' + step.check.answer + '”. Read the idea again, then continue.', lesson: {
      ...updated, steps, index: next, done: next >= steps.length, nextStep: steps[next] || null,
    } };
  }
  return { correct: false, message: 'Not yet. Here is a hint: the missing word starts with “' + step.check.answer[0] + '” and has ' + step.check.answer.length + ' letters. Try once more.', lesson: {
    ...updated, steps: steps.map((item, index) => index === lesson.index ? { ...item, hint: true } : item),
    hint: step.check.answer[0],
  } };
}

export function teachSummary(lesson) {
  if (!lesson) return '';
  return 'You answered ' + lesson.attempts + ' ' + (lesson.attempts === 1 ? 'check' : 'checks') + ' with ' + lesson.correct + ' correct. ' +
    'Correct answers update the saved review schedule for ' + lesson.subject + '.';
}

export function saveTeachSession(lesson) {
  return save(TEACH_KEY, lesson ? { ...lesson, savedAt: Date.now() } : null);
}

export function loadTeachSession({ now = new Date(), maxHours = 12 } = {}) {
  const saved = readJSON(TEACH_KEY, null);
  if (!saved || !Array.isArray(saved.steps) || saved.done) return null;
  if (!Number.isFinite(saved.savedAt) || now.getTime() - saved.savedAt > maxHours * 3600000) return null;
  return saved;
}

// ---------------------------------------------------------------- snapshot

export function learningSnapshot({ now = new Date(), progress = loadStudyProgress() } = {}) {
  const summary = studySummary(now);
  const mastery = masteryRows({ now, progress });
  const series = activitySeries({ now, progress, days: 14 });
  const goals = goalProgress({ now, progress });
  const exams = countdowns({ now, progress });
  const recommendations = revisionRecommendations({ now, progress });
  const weak = weaknesses({ now, progress });
  const badges = achievements({ now, progress });
  const forecast = progress ? Object.values(progress.subjects).reduce((sum, bucket) => sum + dueFromBucket(bucket, now).length, 0) : 0;
  return {
    attempted: summary.attempted, correct: summary.correct, accuracy: summary.accuracy,
    streak: summary.streak, activeDays: summary.activeDays, due: forecast, weakCount: weak.length,
    subjects: mastery, series, goals, exams, recommendations, weaknesses: weak, achievements: badges,
    caveat: summary.attempted
      ? 'Every number comes from ' + summary.attempted + ' ' + (summary.attempted === 1 ? 'answer' : 'answers') + ' saved on this device.'
      : 'No quiz answers are saved yet. Start a quiz or Teach Me to create the first real record.',
  };
}

export { isWeakItem, weakFromBucket, dueFromBucket, subjectProgress, recordAttempt, loadStudyProgress, studySummary };
