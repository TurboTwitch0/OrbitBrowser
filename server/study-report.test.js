import test from 'node:test';
import assert from 'node:assert/strict';
import { studyReportAnswer, studyReportRequest, studyWeek } from '../src/study-report.js';
import { STUDY_KEY, clearStudyProgress, loadStudyProgress, recordAttempt } from '../src/study-progress.js';
import { followUps } from '../src/follow-ups.js';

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

const now = new Date(2026, 11, 19, 12, 0, 0);

test('study report commands cover week questions only', () => {
  assert.deepEqual(studyReportRequest('How was my study week?'), { range: 'week' });
  assert.deepEqual(studyReportRequest('Show my weekly report'), { range: 'week' });
  assert.deepEqual(studyReportRequest('What did I study last week?'), { range: 'last' });
  assert.deepEqual(studyReportRequest('How many questions did I answer this week?'), { range: 'week' });
  assert.equal(studyReportRequest('What should I study next?'), null);
  assert.equal(studyReportRequest('Show my study progress'), null);
  assert.equal(studyReportRequest('What do my notes say?'), null);
});

test('study week uses saved daily answers and compares with the week before', t => {
  useStorage(t);
  clearStudyProgress();
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____.', answer: 'glucose', correct: false, now });
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____.', answer: 'glucose', correct: true, now });
  recordAttempt({ subject: 'Chemistry', question: 'Fill in the blank · A catalyst lowers ____ energy.', answer: 'activation', correct: true, now });
  recordAttempt({ subject: 'Chemistry', question: 'Fill in the blank · A catalyst lowers ____ energy.', answer: 'activation', correct: true, now });
  const lastWeek = new Date(2026, 11, 10, 12, 0, 0);
  recordAttempt({ subject: 'Chemistry', question: 'Fill in the blank · Isotopes have extra ____.', answer: 'neutrons', correct: false, now: lastWeek });

  const week = studyWeek(now);
  assert.equal(week.attempts, 4);
  assert.equal(week.correct, 3);
  assert.equal(week.accuracy, 75);
  assert.equal(week.activeDays, 1);
  assert.equal(week.days.length, 7);
  assert.equal(week.previous.attempts, 1);
  assert.equal(week.change, 75);
  assert.equal(week.best.subject, 'Chemistry');
  assert.equal(week.focus.subject, 'Biology');
  assert.equal(week.busiest.attempts, 4);

  const last = studyWeek(now, { range: 'last' });
  assert.equal(last.attempts, 1);
  assert.equal(last.accuracy, 0);

  const answer = studyReportAnswer('How was my study week?', { now });
  assert.equal(answer.private, true);
  assert.match(answer.heading, /^This week in study/);
  assert.match(answer.text, /4 answers · 75% correct \(75 points up on the week before\)/);
  assert.match(answer.text, /Studied on 1 of 7 days/);
  assert.match(answer.text, /Strongest subject: Chemistry/);
  assert.match(answer.text, /Focus next: Biology/);
  assert.deepEqual(followUps(answer).map(item => item.question),
    ['Review my due questions', 'Quiz me on Biology', 'Show my study progress']);
  assert.ok(followUps(answer).length <= 3);
});

test('weekly subject results come only from the report window', t => {
  useStorage(t);
  clearStudyProgress();
  const lastMonth = new Date(2026, 10, 12, 12, 0, 0);
  for (let index = 0; index < 5; index += 1) {
    recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____.', answer: 'glucose', correct: true, now: lastMonth });
  }
  recordAttempt({ subject: 'Chemistry', question: 'Fill in the blank · A catalyst lowers ____ energy.', answer: 'activation', correct: false, now });
  const week = studyWeek(now);
  assert.equal(week.attempts, 1);
  assert.equal(week.best.subject, 'Chemistry');
  assert.equal(week.best.attempts, 1);
  assert.equal(week.best.accuracy, 0);
  assert.equal(week.focus.subject, 'Chemistry');
  assert.equal(studyWeek(now, { range: 'last' }).best, null);
  const answer = studyReportAnswer('How was my study week?', { now });
  assert.match(answer.text, /Strongest subject: Chemistry/);
  assert.doesNotMatch(answer.text, /Biology/);
});

test('study report is honest when a week has no saved answers', t => {
  useStorage(t);
  clearStudyProgress();
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____.', answer: 'glucose', correct: true, now });
  const answer = studyReportAnswer('What did I study last week?', { now });
  assert.equal(answer.heading, 'No study activity last week');
  assert.match(answer.text, /No quiz answers are saved for last week on this device/);
  assert.equal(answer.report.attempts, 0);
  assert.deepEqual(followUps(answer).slice(-1).map(item => item.question), ['Show my study progress']);

  clearStudyProgress();
  const empty = studyReportAnswer('How was my study week?', { now });
  assert.equal(empty.heading, 'No study activity this week');
  assert.match(empty.text, /Quiz me on/);
  assert.equal(studyReportAnswer('Quiz me on my notes', { now }), null);
});

test('a loaded progress record is frozen, so a reader cannot change the cache', t => {
  useStorage(t);
  clearStudyProgress();
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____.', answer: 'glucose', correct: true, now });
  const state = loadStudyProgress();
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.subjects.biology), true);
  assert.equal(Object.isFrozen(Object.values(state.subjects.biology.questions)[0]), true);
  assert.throws(() => { state.attempts += 1; }, TypeError);
  assert.equal(loadStudyProgress().attempts, 1);
  assert.equal(JSON.parse(globalThis.localStorage.getItem(STUDY_KEY)).attempts, 1);
});

test('saved progress is reused until the stored record changes', t => {
  const store = useStorage(t);
  clearStudyProgress();
  assert.equal(loadStudyProgress().attempts, 0);
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____.', answer: 'glucose', correct: true, now });
  assert.equal(loadStudyProgress().attempts, 1);
  // A second tab can replace the record. The next read must see its value.
  store.set(STUDY_KEY, JSON.stringify({ version: 1, subjects: {}, days: [], daily: {}, attempts: 7, correct: 7 }));
  assert.equal(loadStudyProgress().attempts, 7);
  assert.equal(studyWeek(now).attempts, 0);
});
