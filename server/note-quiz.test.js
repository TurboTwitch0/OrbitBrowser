import test from 'node:test';
import assert from 'node:assert/strict';
import { noteQuiz, noteQuizChatAnswer, noteQuizRequest } from '../src/note-quiz.js';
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

function saveNote(store, note) {
  const id = note.id || 'note-11111111-1111-1111-1111-111111111111';
  const full = { id, spaceId: 'study', category: 'answer-note', title: 'Untitled', text: '', folder: '', tags: [],
    createdAt: 1, updatedAt: 1, ...note, id };
  store.set('orbit.answer-notes.v1', JSON.stringify([...JSON.parse(store.get('orbit.answer-notes.v1') || '[]'), full]));
  return full;
}

function parts(question, answer) {
  const phrase = question.replace(/^Fill in the blank · /, '');
  const [before, after, extra] = phrase.split('____');
  assert.equal(extra, undefined);
  assert.ok(answer.startsWith(before), 'answer starts with the text before the blank');
  assert.ok(answer.endsWith(after), 'answer ends with the text after the blank');
  return answer.slice(before.length, answer.length - after.length);
}

test('note quiz request detects saved-note quiz questions only', () => {
  assert.deepEqual(noteQuizRequest('Quiz me on my notes'), { topic: '', multiple: false });
  assert.deepEqual(noteQuizRequest('Quiz me on my Study notes'), { topic: '', multiple: false });
  assert.deepEqual(noteQuizRequest('Quiz me on my notes about Biology'), { topic: 'Biology', multiple: false });
  assert.deepEqual(noteQuizRequest('Make a multiple-choice quiz from my notes'), { topic: '', multiple: true });
  assert.deepEqual(noteQuizRequest('Create a practice test using my notes about cells'), { topic: 'cells', multiple: true });
  assert.deepEqual(noteQuizRequest('Quiz me on what I wrote about osmosis'), { topic: 'osmosis', multiple: false });
  for (const text of ['Show my notes', 'Quiz me on my highlights', 'Quiz me on cells', 'Summarize my notes', 'x'.repeat(200)])
    assert.equal(noteQuizRequest(text), null, text);
});

test('note quiz builds fill-in-the-blank questions from real saved notes', t => {
  const store = useStorage(t);
  saveNote(store, { title: 'Cell guide', folder: 'Biology', tags: ['revision'],
    text: '## Big idea\n\nCells need energy to grow and divide. Mitochondria release energy from glucose.\n\n- Review **diffusion**' });
  saveNote(store, { id: 'note-22222222-2222-2222-2222-222222222222', title: 'Plant guide',
    text: 'Plants absorb light to make sugars during photosynthesis.' });

  const result = noteQuiz('Quiz me on my notes');
  assert.equal(result.kind, 'study');
  assert.equal(result.private, true);
  assert.equal(result.heading, 'Notebook quiz');
  assert.equal(result.study.practice, true);
  assert.equal(result.study.subject, 'Your notes');
  assert.equal(result.study.questions.length, 3);
  for (const item of result.study.questions) {
    const missing = parts(item.question, item.answer);
    assert.ok(missing.length >= 4, missing);
    assert.equal(item.target.spaceId, 'study');
    assert.ok(item.target.tabId.startsWith('note-'));
    assert.ok(item.target.title);
  }
  const cells = result.study.questions.find(item => /Cells/.test(item.answer));
  assert.equal(parts(cells.question, cells.answer), 'energy');
  assert.match(cells.question, /Cells need ____ to grow and divide\./);
  assert.equal(cells.target.tabId, 'note-11111111-1111-1111-1111-111111111111');
  assert.ok(followUps(result).some(choice => choice.question === 'Give me hints'));

  const topic = noteQuiz('Quiz me on my notes about Biology');
  assert.equal(topic.study.subject, 'Notes: Biology');
  assert.equal(topic.study.questions.length, 2);
  assert.ok(topic.study.questions.every(item => item.target.title === 'Cell guide'));
  assert.match(topic.text, /2 saved notes about “Biology”/);

  const single = noteQuiz('Quiz me on my notes about Plants');
  assert.equal(single.study.subject, 'Notes: Plants');
  assert.equal(single.study.questions.length, 1);

  const multiple = noteQuiz('Make a multiple-choice quiz from my notes');
  assert.equal(multiple.study.multiple, true);

  const chat = noteQuizChatAnswer('Quiz me on my notes');
  assert.equal(chat.kind, 'local');
  assert.equal(chat.private, true);
  assert.match(chat.text, /1\. .*____.* · Answer:/);
  assert.match(chat.text, /Open Ask Turbo AI/);
});

test('note quiz reports empty, missing-topic and short-note cases without inventing questions', t => {
  const store = useStorage(t);
  const empty = noteQuiz('Quiz me on my notes');
  assert.equal(empty.kind, 'local');
  assert.equal(empty.heading, 'No notes to quiz');
  assert.equal(empty.noteQuiz.count, 0);
  assert.match(empty.text, /No saved notes are on this device/);
  assert.deepEqual(followUps(empty), []);

  saveNote(store, { title: 'Cell guide', text: 'Cells need energy to grow and divide.' });
  const missing = noteQuiz('Quiz me on my notes about volcanoes');
  assert.equal(missing.heading, 'No notes about “volcanoes”');
  assert.equal(missing.noteQuiz.count, 0);
  assert.deepEqual(followUps(missing), []);

  store.set('orbit.answer-notes.v1', JSON.stringify([{ id: 'note-33333333-3333-3333-3333-333333333333', spaceId: 'study',
    category: 'answer-note', title: 'Tiny note', text: 'Too short.', createdAt: 1, updatedAt: 1 }]));
  // Tiny notes still produce a sentence only when long enough.
  const tiny = noteQuiz('Quiz me on my notes');
  assert.equal(tiny.kind, 'local');
  assert.equal(tiny.heading, 'No notes to quiz');
  assert.match(tiny.text, /too short/);

  const chat = noteQuizChatAnswer('Quiz me on my notes');
  assert.equal(chat.kind, 'local');
  assert.equal(chat.noteQuiz.count, 0);
});
