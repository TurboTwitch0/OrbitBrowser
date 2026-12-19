import test from 'node:test';
import assert from 'node:assert/strict';
import { explainMistake, explainMistakeChatAnswer, groundingSentence, mistakeRequest } from '../src/mistake-explainer.js';
import { clearStudyProgress, recordAttempt } from '../src/study-progress.js';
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

const excerpt = 'Cells need glucose to make energy during respiration. Glucose is a simple sugar. Oxygen is also used.';
const source = { id: 'https://example.com/cells', title: 'Cell energy', url: 'https://example.com/cells', excerpt };

test('mistake commands cover explain and list questions only', () => {
  assert.deepEqual(mistakeRequest('Why did I get that wrong?'), { mode: 'explain', topic: '' });
  assert.deepEqual(mistakeRequest('Explain my mistake about cells'), { mode: 'explain', topic: 'cells' });
  assert.deepEqual(mistakeRequest('What did I get wrong?'), { mode: 'list', topic: '' });
  assert.deepEqual(mistakeRequest('Show my missed questions in Biology'), { mode: 'list', topic: 'Biology' });
  assert.equal(mistakeRequest('Quiz me on my notes'), null);
  assert.equal(mistakeRequest('What should I study next?'), null);
});

test('groundingSentence picks the saved sentence that supports the answer', () => {
  assert.equal(groundingSentence(excerpt, 'Fill in the blank · Cells need ____ to make energy.'),
    'Cells need glucose to make energy during respiration.');
  assert.equal(groundingSentence(excerpt, 'Fill in the blank · Photosynthesis makes ____.'), '');
  assert.equal(groundingSentence('', 'Fill in the blank · Cells need ____.'), '');
});

test('explain mistake returns the saved answer, its passage sentence and a retry card', t => {
  useStorage(t);
  clearStudyProgress();
  const now = new Date(2026, 11, 19, 12, 0, 0);
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cells need ____ to make energy.', answer: 'glucose',
    correct: false, sourceId: source.id, source, now });
  const answer = explainMistake('Explain my mistake');
  assert.equal(answer.kind, 'study');
  assert.equal(answer.heading, 'Why you missed this');
  assert.equal(answer.private, true);
  assert.match(answer.text, /Correct answer: glucose/);
  assert.match(answer.text, /missed it 1 time in Biology/);
  assert.match(answer.text, /From Cell energy: “Cells need glucose to make energy during respiration\.”/);
  assert.equal(answer.sources.length, 1);
  assert.equal(answer.sources[0].url, 'https://example.com/cells');
  assert.equal(answer.study.questions.length, 1);
  assert.equal(answer.study.questions[0].answer, 'Cells need glucose to make energy.');
  assert.equal(answer.study.questions[0].sourceId, 'https://example.com/cells');

  assert.deepEqual(followUps(answer).map(item => item.question), ['Review my missed questions', 'Show my study progress']);
  const list = explainMistake('What did I get wrong?');
  assert.deepEqual(followUps(list).map(item => item.question)[0], 'Explain my mistake');
  assert.equal(list.kind, 'local');
  assert.equal(list.heading, 'Your missed questions');
  assert.match(list.text, /1\. Cells need ____ to make energy/);
  assert.match(list.text, /Answer: glucose · missed 1 time · Biology/);

  const chat = explainMistakeChatAnswer('Why was I wrong?');
  assert.equal(chat.kind, 'local');
  assert.match(chat.text, /Open Ask Turbo AI/);

  assert.equal(explainMistake('Explain my mistake about volcanoes').heading, 'No mistake to explain');
  clearStudyProgress();
  assert.equal(explainMistake('Explain my mistake').heading, 'No mistake to explain');
});

test('explain mistake grounds note questions in the saved note text', t => {
  const store = useStorage(t);
  clearStudyProgress();
  const noteId = 'note-11111111-1111-1111-1111-111111111111';
  store.set('orbit.answer-notes.v1', JSON.stringify([{ id: noteId, spaceId: 'study', title: 'Cell guide', category: 'answer-note',
    text: 'Mitochondria release energy from glucose in the cell. They are called the powerhouse of the cell.', createdAt: 1 }]));
  recordAttempt({ subject: 'Notes: Cell guide', question: 'Fill in the blank · Mitochondria release energy from ____ in the cell.',
    answer: 'glucose', correct: false, target: { title: 'Cell guide', tabId: noteId, spaceId: 'study' }, now: new Date(2026, 11, 19, 12, 0, 0) });
  const answer = explainMistake('Explain my mistake');
  assert.equal(answer.sources.length, 0);
  assert.match(answer.text, /From Cell guide: “Mitochondria release energy from glucose in the cell\.”/);
  assert.equal(answer.study.questions.length, 1);
});
