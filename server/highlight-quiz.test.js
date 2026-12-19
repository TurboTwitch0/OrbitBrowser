import test from 'node:test';
import assert from 'node:assert/strict';
import { highlightQuiz, highlightQuizChatAnswer, highlightQuizRequest } from '../src/highlight-recall.js';
import { addHighlight, clearHighlights } from '../src/highlights.js';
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

function parts(question, answer) {
  const phrase = question.replace(/^Fill in the blank · /, '');
  const [before, after, extra] = phrase.split('____');
  assert.equal(extra, undefined);
  assert.ok(answer.startsWith(before), 'answer starts with the text before the blank');
  assert.ok(answer.endsWith(after), 'answer ends with the text after the blank');
  return answer.slice(before.length, answer.length - after.length);
}

test('highlight quiz request detects saved-highlight quiz questions only', () => {
  assert.deepEqual(highlightQuizRequest('Quiz me on my highlights'), { topic: '', multiple: false });
  assert.deepEqual(highlightQuizRequest('Quiz me on my highlights about cells'), { topic: 'cells', multiple: false });
  assert.deepEqual(highlightQuizRequest('Make a multiple-choice quiz from my highlights'), { topic: '', multiple: true });
  assert.deepEqual(highlightQuizRequest('Quiz me on what I highlighted about the atmosphere'), { topic: 'the atmosphere', multiple: false });
  for (const text of ['Show my highlights', 'Quiz me on cells', 'Make a quiz from my notes', 'x'.repeat(200)])
    assert.equal(highlightQuizRequest(text), null, text);
});

test('highlight quiz builds fill-in-the-blank questions from real saved quotes', t => {
  useStorage(t);
  clearHighlights();
  addHighlight({ url: 'https://example.com/weather', title: 'Weather guide', quote: 'The atmosphere traps heat near the surface.', note: 'Review for quiz' }, 10);
  addHighlight({ url: 'https://example.org/cells', title: 'Cell guide', quote: 'Cells need energy to grow and divide.', note: '' }, 20);
  const result = highlightQuiz('Quiz me on my highlights');
  assert.equal(result.kind, 'study');
  assert.equal(result.private, true);
  assert.equal(result.heading, 'Highlight quiz');
  assert.equal(result.study.practice, true);
  assert.equal(result.study.questions.length, 2);
  assert.equal(result.sources.length, 2);
  for (const item of result.study.questions) {
    const missing = parts(item.question, item.answer);
    assert.ok(missing.length >= 4, missing);
    assert.ok(item.sourceId.startsWith('highlight:'));
    const source = result.sources.find(row => row.id === item.sourceId);
    assert.ok(source, 'each question links to its highlight source');
    assert.ok(source.excerpt.includes(missing));
  }
  const cells = result.study.questions.find(item => /Cells/.test(item.answer));
  assert.equal(parts(cells.question, cells.answer), 'energy');
  assert.match(cells.question, /Cells need ____ to grow and divide\./);
  assert.ok(followUps(result).some(choice => choice.question === 'Give me hints'));

  const topic = highlightQuiz('Quiz me on my highlights about atmosphere');
  assert.equal(topic.study.questions.length, 1);
  assert.equal(topic.study.subject, 'Highlights: Atmosphere');
  assert.match(topic.text, /1 saved highlight about “atmosphere”/);
  assert.match(topic.study.questions[0].answer, /atmosphere traps heat/);

  const multiple = highlightQuiz('Make a multiple-choice quiz from my highlights');
  assert.equal(multiple.study.multiple, true);

  const chat = highlightQuizChatAnswer('Quiz me on my highlights');
  assert.equal(chat.kind, 'local');
  assert.equal(chat.private, true);
  assert.match(chat.text, /1\. .*____.* · Answer:/);
  assert.match(chat.text, /Open Ask Turbo AI/);
});

test('highlight quiz reports empty and missing-topic cases without inventing questions', t => {
  useStorage(t);
  clearHighlights();
  const empty = highlightQuiz('Quiz me on my highlights');
  assert.equal(empty.kind, 'local');
  assert.equal(empty.heading, 'No highlights to quiz');
  assert.equal(empty.highlightQuiz.count, 0);
  assert.match(empty.text, /No Reader highlights are saved/);
  assert.deepEqual(followUps(empty), []);

  addHighlight({ url: 'https://example.com/weather', title: 'Weather guide', quote: 'The atmosphere traps heat near the surface.' }, 10);
  const missing = highlightQuiz('Quiz me on my highlights about volcanoes');
  assert.equal(missing.heading, 'No highlights about “volcanoes”');
  assert.match(missing.text, /nothing to quiz yet/);
  assert.equal(missing.highlightQuiz.count, 0);

  const chat = highlightQuizChatAnswer('Quiz me on my highlights');
  assert.match(chat.text, /1\. The ____ traps heat near the surface\./);
  assert.match(chat.text, /Answer: The atmosphere traps heat near the surface\./);
});
