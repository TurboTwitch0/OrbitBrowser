import test from 'node:test';
import assert from 'node:assert/strict';
import { todayOverview } from '../src/today.js';
import { clearStudyProgress, recordAttempt } from '../src/study-progress.js';
import { studyCoachAnswer, studyCoachRequest } from '../src/study-coach.js';
import { libraryShelf, taskRecords } from '../src/pages.js';
import { nextStudyStep } from '../src/study-next.js';

function useStorage(t) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  t.after(() => { delete globalThis.localStorage; });
  return store;
}

test('Study overview combines real progress, reviews, plans and study suggestions', t => {
  const store = useStorage(t);
  clearStudyProgress();
  const now = new Date(2026, 11, 19, 12, 0, 0);
  const key = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____ to make energy.', answer: 'glucose', correct: false, now });
  recordAttempt({ subject: 'Chemistry', question: 'Fill in the blank · A catalyst lowers ____ energy.', answer: 'activation', correct: true, now });
  const schedule = { id: 'study-plan', title: 'This week, thoughtfully', category: 'schedule' };
  const space = { id: 'study', label: 'Study', tabs: [schedule] };
  const pageState = { planDays: { [key]: { title: 'Practice equations', subject: 'Maths', start: '16:00', end: '17:00', done: false } } };
  const overview = todayOverview(space, { pageState, notes: [], recent: {}, now });
  assert.equal(overview.progress.attempted, 2);
  assert.equal(overview.progress.subjects.length, 2);
  assert.equal(overview.reviews.total, 2);
  assert.equal(overview.reviews.dueNow.length, 1);
  assert.equal(overview.upcoming[0].task, 'Practice equations');
  assert.equal(overview.upcoming[0].time, '16:00');
  assert.equal(overview.upcoming[0].end, '17:00');
  assert.equal(overview.upcoming[0].subject, 'Maths');
  assert.deepEqual(overview.suggestions.slice(0, 3).map(item => item.question),
    ['Review my due questions', 'What should I study today?', 'Show my review schedule']);
  const record = taskRecords(schedule, pageState)[0];
  assert.equal(record.start, '16:00');
  assert.equal(record.end, '17:00');
  assert.equal(record.subject, 'Maths');
  assert.ok(store.get('orbit.study-progress.v1'));
});

test('study coach uses today’s planner even before the first quiz result', t => {
  useStorage(t);
  clearStudyProgress();
  const now = new Date(2026, 11, 19, 9, 0, 0);
  const key = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  localStorage.setItem('orbit.pages', JSON.stringify({ planDays: {
    [key]: { title: 'Practice equations', subject: 'Maths', start: '16:00', end: '17:00', done: false },
    '2026-12-20': { title: 'Tomorrow task', subject: 'Biology', start: '09:00', end: '10:00', done: false },
  } }));
  for (const prompt of ['What should I study today?', 'How should I study today?', 'Plan my study session', 'Make me a study plan for today']) {
    assert.deepEqual(studyCoachRequest(prompt), { mode: 'plan' }, prompt);
  }
  const answer = studyCoachAnswer('How should I study today?', { now });
  assert.equal(answer.heading, 'Today’s study plan');
  assert.equal(answer.private, true);
  assert.match(answer.text, /You have 1 plan today/);
  assert.match(answer.text, /16:00–17:00 · Practice equations \(Maths\)/);
  assert.doesNotMatch(answer.text, /Tomorrow task/);
  assert.match(answer.text, /Quiz me on Maths/);

  recordAttempt({ subject: 'Maths', question: 'Fill in the blank · 2 + 2 = ____.', answer: '4', correct: false, now });
  const plan = studyCoachAnswer('What should I study today?', { now });
  assert.match(plan.text, /Study progress on this device/);
  assert.match(plan.text, /Today’s plan/);
  assert.match(plan.text, /Practice equations \(Maths\)/);
});

test('library shelf exposes the built-in books without page markup', () => {
  const shelf = libraryShelf();
  assert.equal(shelf.length, 3);
  assert.ok(shelf.every(book => book.id && book.title && book.sub));
  assert.ok(shelf.some(book => /Everyday wonders/.test(book.title)));
});

test('Study next step picks the most urgent real action and never invents one', () => {
  const base = { progress: { weak: [] }, reviews: { dueNow: [] }, todayPlans: [], notes: 0, highlights: 0 };
  const empty = nextStudyStep(base);
  assert.equal(empty.tone, 'empty');
  assert.equal(empty.question, 'What should I study today?');

  const notes = nextStudyStep({ ...base, notes: 2, highlights: 3 });
  assert.equal(notes.tone, 'notes');
  assert.equal(notes.question, 'Quiz me on my notes');
  assert.match(notes.detail, /2 saved notes/);

  const highlights = nextStudyStep({ ...base, highlights: 3 });
  assert.equal(highlights.tone, 'highlights');
  assert.equal(highlights.question, 'Quiz me on my highlights');

  const plan = nextStudyStep({ ...base, notes: 2, todayPlans: [{ task: 'Practice equations', time: '16:00', done: false }] });
  assert.equal(plan.tone, 'plan');
  assert.equal(plan.question, 'How should I study today?');
  assert.match(plan.detail, /Practice equations at 16:00/);

  const weak = nextStudyStep({ ...base, progress: { weak: [{ question: 'q1' }, { question: 'q2' }] }, todayPlans: [{ task: 'Practice equations', done: false }] });
  assert.equal(weak.tone, 'weak');
  assert.equal(weak.title, 'Retry 2 missed questions');
  assert.equal(weak.question, 'Review my missed questions');

  const due = nextStudyStep({ ...base, progress: { weak: [{ question: 'q1' }] },
    reviews: { dueNow: [{ subject: 'Biology' }, { subject: 'Chemistry' }] } });
  assert.equal(due.tone, 'due');
  assert.equal(due.title, 'Clear 2 due reviews');
  assert.match(due.detail, /In Biology and Chemistry · about 2 min/);
  assert.equal(due.question, 'Review my due questions');

  const single = nextStudyStep({ ...base, reviews: { dueNow: [{ subject: 'Biology' }] } });
  assert.equal(single.title, 'Clear 1 due review');
});

test('study coach estimates study time from today’s planner and the review forecast', t => {
  useStorage(t);
  clearStudyProgress();
  const now = new Date(2026, 11, 19, 12, 0, 0);
  const key = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  const empty = studyCoachAnswer('How long should I study today?', { now });
  assert.equal(empty.heading, 'No study time to plan');
  assert.match(empty.text, /No planner sessions today and no saved quiz questions/);
  assert.equal(empty.coach.empty, true);

  localStorage.setItem('orbit.pages', JSON.stringify({ planDays: {
    [key]: { title: 'Practice equations', subject: 'Maths', start: '16:00', end: '17:00', done: false },
  } }));
  for (const prompt of ['How long will my review take?', 'How long should I study today?', 'How much time do I need for reviews?', 'Estimate my study time']) {
    assert.deepEqual(studyCoachRequest(prompt), { mode: 'time' }, prompt);
  }
  const plansOnly = studyCoachAnswer('How long should I study today?', { now });
  assert.equal(plansOnly.heading, 'Study time');
  assert.match(plansOnly.text, /Today’s plan: 1 session · about 60 min/);
  assert.match(plansOnly.text, /16:00–17:00 · Practice equations \(Maths\)/);
  assert.match(plansOnly.text, /No saved quiz reviews yet/);
  assert.equal(plansOnly.coach.empty, true);

  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____ to make energy.', answer: 'glucose', correct: false, now });
  recordAttempt({ subject: 'Chemistry', question: 'Fill in the blank · A catalyst lowers ____ energy.', answer: 'activation', correct: true, now });
  const answer = studyCoachAnswer('How long will my review take?', { now });
  assert.equal(answer.private, true);
  assert.match(answer.text, /Today’s plan: 1 session · about 60 min/);
  assert.match(answer.text, /Review load: 1 question due now · 2 within 7 days/);
  assert.match(answer.text, /Estimated review time: about 2 min for the next 7 days/);
  assert.match(answer.text, /Start now: ask “Review my due questions” for 1 due question \(about 1 min, Biology\)/);
  assert.equal(answer.coach.scheduled, 2);
  assert.equal(answer.coach.planMinutes, 60);
});
