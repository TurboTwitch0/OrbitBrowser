import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStudyCoach, studyCoachAnswer } from '../src/study-coach.js';
import { followUps } from '../src/follow-ups.js';
import { clearStudyProgress, recordAttempt } from '../src/study-progress.js';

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

test('study coach answers from real saved quiz progress and ignores other questions', t => {
  useStorage(t);
  clearStudyProgress();
  for (const question of ['What should I study next?', 'What do I need to review?', 'What’s due for review?',
    'What are my weak topics?', 'What do I need to revise today?']) {
    assert.equal(parseStudyCoach(question), true, question);
  }
  for (const question of ["What's next?", 'What should I do next?', 'What is photosynthesis?', 'Quiz me on cells', 'x'.repeat(200)]) {
    assert.equal(parseStudyCoach(question), false, question);
  }
  const empty = studyCoachAnswer('What should I study next?');
  assert.match(empty.heading, /What to study next/);
  assert.match(empty.text, /No quiz answers/);
  assert.equal(empty.private, true);
  assert.equal(studyCoachAnswer('Explain cells'), null);

  const now = new Date('2026-12-18T12:00:00Z');
  recordAttempt({ subject: 'Photosynthesis', question: 'Fill in the blank · Plants absorb ____.', answer: 'light', correct: false, now });
  recordAttempt({ subject: 'Photosynthesis', question: 'Fill in the blank · Plants absorb light to make ____.', answer: 'sugars', correct: true, now });
  recordAttempt({ subject: 'Mars', question: 'Fill in the blank · Mars is the ____ planet.', answer: 'fourth', correct: true, now });
  const answer = studyCoachAnswer('What should I study next?', { now });
  assert.equal(answer.kind, 'local');
  assert.equal(answer.private, true);
  assert.equal(answer.coach.subjects, 2);
  assert.equal(answer.coach.due, 1);
  assert.match(answer.text, /Photosynthesis — 50% correct · 1 due for review · 1 missed/);
  assert.match(answer.text, /Mars — 100% correct/);
  assert.match(answer.text, /Plants absorb ____/);
  assert.match(answer.text, /missed 1 time/);
  assert.match(answer.text, /Next step: review 1 due question in Photosynthesis/);
  assert.match(answer.text, /Quiz me on Photosynthesis/);
  assert.match(answer.text, /Review my due questions/);
  clearStudyProgress();
});

test('study coach answers progress, subject, streak and next review questions', t => {
  useStorage(t);
  clearStudyProgress();
  for (const phrase of ['Show my study progress', "What's my progress?", 'How am I doing?', 'How am I doing in Photosynthesis?',
    'Show my score in Photosynthesis', "What's my streak?", 'How many questions have I answered?',
    'When is my next review?', 'When should I review?', 'Show my review schedule', 'What reviews are coming up?',
    'What is due this week?', 'List my upcoming reviews']) {
    assert.equal(parseStudyCoach(phrase), true, phrase);
  }
  for (const phrase of ['Show my notes', 'What is my name?', 'How are you?', 'Explain cells']) {
    assert.equal(parseStudyCoach(phrase), false, phrase);
  }

  const now = new Date(2026, 11, 19, 12, 0, 0);
  const earlier = new Date(2026, 11, 19, 10, 0, 0);
  recordAttempt({ subject: 'Photosynthesis', question: 'Fill in the blank · Plants make ____.', answer: 'sugars', correct: true, now: earlier });
  recordAttempt({ subject: 'Mars', question: 'Fill in the blank · Mars is the ____ planet.', answer: 'fourth', correct: true, now: earlier });
  const early = studyCoachAnswer('When is my next review?', { now });
  assert.equal(early.heading, 'Next review');
  assert.equal(early.private, true);
  assert.match(early.text, /Next review: Mars · in 1 day/);
  assert.match(early.text, /Scheduled questions: 2/);

  recordAttempt({ subject: 'Photosynthesis', question: 'Fill in the blank · Plants absorb ____.', answer: 'light', correct: false, now });
  const overview = studyCoachAnswer('Show my study progress', { now });
  assert.equal(overview.heading, 'Your study progress');
  assert.match(overview.text, /67% correct across 3 answers \(2 correct\)/);
  assert.match(overview.text, /Current streak: 1 day · 1 active day/);
  assert.match(overview.text, /1 question due for review · 1 weak topic/);
  assert.match(overview.text, /Photosynthesis — 50% correct across 2 answers · 1 due · 1 missed/);
  assert.match(overview.text, /Mars — 100% correct across 1 answer/);
  assert.match(overview.text, /Plants absorb ____/);
  assert.match(overview.text, /Review my due questions/);
  const chips = followUps(overview).map(choice => choice.question);
  assert.deepEqual(chips, ['Review my due questions', 'Review my missed questions', 'Show my study progress', 'When is my next review?']);

  const subject = studyCoachAnswer('How am I doing in Photosynthesis?', { now });
  assert.equal(subject.heading, 'Photosynthesis progress');
  assert.equal(subject.private, true);
  assert.match(subject.text, /50% correct across 2 answers/);
  assert.match(subject.text, /1 question due for review · 1 question missed/);
  assert.match(subject.text, /Plants absorb ____/);
  assert.match(subject.text, /Review my due questions/);
  const missing = studyCoachAnswer('Show my score in Chemistry', { now });
  assert.equal(missing.heading, 'No saved progress for Chemistry');
  assert.match(missing.text, /No quiz results are saved for “Chemistry”/);
  assert.match(missing.text, /Quiz me on Chemistry/);

  const streak = studyCoachAnswer("What's my streak?", { now });
  assert.equal(streak.heading, 'Study streak');
  assert.match(streak.text, /Current streak: 1 day/);
  assert.match(streak.text, /Active study days saved: 1/);
  assert.match(streak.text, /3 · 67% correct/);

  const schedule = studyCoachAnswer('Show my review schedule', { now });
  assert.equal(schedule.heading, 'Review schedule');
  assert.equal(schedule.private, true);
  assert.match(schedule.text, /Due now — 1 question: Plants absorb ____\. \(Photosynthesis\)/);
  assert.match(schedule.text, /Tomorrow — 2 questions/);
  assert.match(schedule.text, /Plants make ____\. \(Photosynthesis\)/);
  assert.match(schedule.text, /Mars is the ____ planet\. \(Mars\)/);
  assert.match(schedule.text, /Review my due questions/);
  assert.ok(followUps(schedule).some(choice => choice.question === 'Review my due questions'));

  const dueNow = studyCoachAnswer('When is my next review?', { now });
  assert.equal(dueNow.heading, 'Review now');
  assert.match(dueNow.text, /1 question due for review now in Photosynthesis/);
  assert.match(dueNow.text, /Review my due questions/);

  clearStudyProgress();
  assert.match(studyCoachAnswer("What's my streak?").text, /start a streak/);
  assert.equal(studyCoachAnswer('When is my next review?').heading, 'No reviews scheduled');
  assert.equal(studyCoachAnswer('Show my review schedule').heading, 'No reviews scheduled');
  assert.deepEqual(followUps(studyCoachAnswer('What should I study next?')), []);
});
