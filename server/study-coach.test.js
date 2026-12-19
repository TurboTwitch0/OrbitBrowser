import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStudyCoach, studyCoachAnswer } from '../src/study-coach.js';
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
