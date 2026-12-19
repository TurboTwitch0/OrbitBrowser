import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReviewRequest, reviewChatAnswer, reviewSession } from '../src/review-session.js';
import { clearStudyProgress, recordAttempt } from '../src/study-progress.js';
import { todayOverview } from '../src/today.js';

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

test('review requests are parsed only for due or missed quiz commands', () => {
  assert.deepEqual(parseReviewRequest('Review my due questions'), { kind: 'due', multiple: false });
  assert.deepEqual(parseReviewRequest('Quiz me on due questions'), { kind: 'due', multiple: false });
  assert.deepEqual(parseReviewRequest('Practice missed questions'), { kind: 'missed', multiple: false });
  assert.deepEqual(parseReviewRequest('Retry my wrong questions'), { kind: 'missed', multiple: false });
  assert.deepEqual(parseReviewRequest('Review my missed questions in multiple choice'), { kind: 'missed', multiple: true });
  assert.deepEqual(parseReviewRequest('Make a multiple-choice exam from my due questions'), { kind: 'due', multiple: true });
  for (const text of ['Review my notes', 'Quiz me on Photosynthesis', 'What should I study next?', 'Review the water cycle', 'Review my missed notes', 'x'.repeat(200), '', null]) {
    assert.equal(parseReviewRequest(text), null, String(text));
  }
});

test('review sessions rebuild cloze cards with sources and update the saved progress', t => {
  useStorage(t);
  clearStudyProgress();
  const source = { id: 'wikipedia:1', title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=1',
    excerpt: 'Plants absorb light to convert carbon dioxide into sugars.' };
  const earlier = new Date('2026-12-18T12:00:00Z');
  const now = new Date('2026-12-19T13:00:00Z');
  recordAttempt({ subject: 'Photosynthesis', question: 'Fill in the blank · Plants absorb ____.', answer: 'light', correct: true, source, now: earlier });
  recordAttempt({ subject: 'Photosynthesis', question: 'Fill in the blank · Plants make ____.', answer: 'sugars', correct: false, source, now });
  recordAttempt({ subject: 'Mars', question: 'Fill in the blank · Mars is the ____ planet.', answer: 'fourth', correct: true, now: earlier });
  recordAttempt({ subject: 'Biology', question: 'How would you describe cells?', answer: 'Basic unit', correct: true, now: earlier });

  const due = reviewSession('Review my due questions', { now });
  assert.equal(due.kind, 'study');
  assert.equal(due.private, true);
  assert.equal(due.study.practice, true);
  assert.equal(due.study.multiple, undefined);
  assert.equal(due.study.subject, 'Due review');
  assert.deepEqual(due.study.questions.map(item => item.question), [
    'Fill in the blank · Plants absorb ____.', 'Fill in the blank · Mars is the ____ planet.', 'Fill in the blank · Plants make ____.',
  ]);
  assert.equal(due.study.questions[0].answer, 'Plants absorb light.');
  assert.equal(due.study.questions[0].sourceId, 'wikipedia:1');
  assert.equal(due.study.questions[0].subject, 'Photosynthesis');
  assert.equal(due.study.questions[1].subject, 'Mars');
  assert.deepEqual(due.sources, [source]);
  assert.match(due.text, /Review session · 3 questions due for review/);

  const missed = reviewSession('Review my missed questions', { now });
  assert.equal(missed.kind, 'study');
  assert.equal(missed.study.subject, 'Photosynthesis');
  assert.deepEqual(missed.study.questions.map(item => item.question), ['Fill in the blank · Plants make ____.']);
  assert.equal(missed.study.questions[0].answer, 'Plants make sugars.');

  const multiple = reviewSession('Make a multiple-choice quiz from my missed questions', { now });
  assert.equal(multiple.study.multiple, true);
  assert.equal(multiple.study.questions.length, 1);

  const chat = reviewChatAnswer('Review my due questions', { now });
  assert.equal(chat.kind, 'local');
  assert.match(chat.text, /Plants absorb ____/);
  assert.match(chat.text, /Open Ask Turbo AI/);
  assert.equal(reviewChatAnswer('Explain cells', { now }), null);

  const overview = todayOverview({ id: 'study', label: 'Study', tabs: [] }, { now });
  assert.equal(overview.suggestions[0].question, 'Review my due questions');
  assert.equal(overview.suggestions[0].workflow, 'study');
  assert.equal(overview.study.due, 4);
});

test('review sessions explain when nothing is due or missed and ignore unusable cards', t => {
  useStorage(t);
  clearStudyProgress();
  const due = reviewSession('Review my due questions');
  assert.equal(due.kind, 'local');
  assert.equal(due.private, true);
  assert.match(due.heading, /Nothing due/);
  assert.match(due.text, /Nothing is due for review/);
  const missed = reviewSession('Review my missed questions');
  assert.match(missed.heading, /No missed questions/);
  assert.equal(reviewSession('Review my notes'), null);

  recordAttempt({ subject: 'General', question: 'How would you describe cells?', answer: 'Basic unit', correct: false, now: new Date() });
  const unusable = reviewSession('Review my missed questions');
  assert.equal(unusable.kind, 'local');
  assert.match(unusable.heading, /No missed questions/);
  clearStudyProgress();
});
