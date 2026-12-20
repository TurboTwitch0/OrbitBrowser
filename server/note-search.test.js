import test from 'node:test';
import assert from 'node:assert/strict';
import { noteSearchAnswer, noteSearchRequest } from '../src/note-search.js';
import { loadAnswerNotes } from '../src/notes.js';
import { followUps } from '../src/follow-ups.js';
import { clearStudyProgress } from '../src/study-progress.js';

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

const notes = [
  { id: 'note-11111111-1111-1111-1111-111111111111', spaceId: 'study', category: 'answer-note', title: 'Cell guide',
    text: 'Mitochondria release energy from glucose in the cell. Cells also need oxygen to grow.', folder: 'Biology',
    tags: ['revision'], createdAt: 1, updatedAt: 2 },
  { id: 'note-22222222-2222-2222-2222-222222222222', spaceId: 'study', category: 'answer-note', title: 'Rates guide',
    text: 'A catalyst lowers the activation energy of a reaction. Heat also speeds up reactions.', folder: 'Chemistry',
    tags: [], createdAt: 2, updatedAt: 3 },
];

test('note search commands cover note questions only', () => {
  assert.deepEqual(noteSearchRequest('What do my notes say about cells?'), { topic: 'cells' });
  assert.deepEqual(noteSearchRequest('Search my notes for a catalyst'), { topic: 'a catalyst' });
  assert.deepEqual(noteSearchRequest('What do my notes say?'), { topic: '' });
  assert.deepEqual(noteSearchRequest('What have I written about oxygen?'), { topic: 'oxygen' });
  assert.equal(noteSearchRequest('Quiz me on my notes'), null);
  assert.equal(noteSearchRequest('What do my highlights say about cells?'), null);
  assert.equal(noteSearchRequest('How was my study week?'), null);
});

test('note search answers from the matching saved note sentence', t => {
  const store = useStorage(t);
  clearStudyProgress();
  store.set('orbit.answer-notes.v1', JSON.stringify(notes));
  const answer = noteSearchAnswer('What do my notes say about mitochondria?');
  assert.equal(answer.private, true);
  assert.equal(answer.heading, 'From your notes: “mitochondria”');
  assert.match(answer.text, /Cell guide \(Biology/);
  assert.match(answer.text, /“Mitochondria release energy from glucose in the cell\.”/);
  assert.doesNotMatch(answer.text, /A catalyst lowers/);
  assert.equal(answer.noteSearch.count, 1);
  assert.deepEqual(followUps(answer).map(item => item.question),
    ['Quiz me on mitochondria', 'Quiz me on my notes', 'What do my notes say?']);
  assert.ok(followUps(answer).length <= 3);

  const both = noteSearchAnswer('What do my notes say?');
  assert.equal(both.heading, 'Your saved notes');
  assert.match(both.text, /2 saved notes on this device/);
  assert.match(both.text, /Rates guide \(Chemistry/);
  assert.equal(both.noteSearch.count, 2);

  const missing = noteSearchAnswer('What do my notes say about volcanoes?');
  assert.equal(missing.heading, 'No notes about “volcanoes”');
  assert.match(missing.text, /None of your 2 saved notes mentions/);
  assert.equal(missing.noteSearch.count, 0);
});

test('with semantic search on, note topic questions reach the workspace ranker', t => {
  const store = useStorage(t);
  store.set('orbit.answer-notes.v1', JSON.stringify(notes));
  assert.equal(noteSearchAnswer('What do my notes say about travel costs?', { semantic: true }), null);
  assert.equal(noteSearchAnswer('What did I write about mitochondria?', { semantic: true }), null);
  assert.equal(noteSearchAnswer('Where did I write about mitochondria?', { semantic: true }), null);
  // Lookup verbs and list questions keep the exact local note answer.
  const found = noteSearchAnswer('Search my notes for a catalyst', { semantic: true });
  assert.equal(found.heading, 'From your notes: “a catalyst”');
  assert.equal(noteSearchAnswer('What do my notes say?', { semantic: true }).heading, 'Your saved notes');
  // Without semantic search, the note answer is unchanged.
  assert.match(noteSearchAnswer('What do my notes say about mitochondria?').text, /Mitochondria release energy/);
});

test('saved notes keep who wrote them', t => {
  const store = useStorage(t);
  store.set('orbit.answer-notes.v1', JSON.stringify([
    { id: 'note-11111111-1111-1111-1111-111111111111', spaceId: 'home', category: 'answer-note', title: 'Mine', text: 'My own words.', createdAt: 100, updatedAt: 101 },
    { id: 'note-22222222-2222-2222-2222-222222222222', spaceId: 'home', category: 'answer-note', title: 'From AI', text: 'AI text.', origin: 'assistant' },
    { id: 'note-33333333-3333-3333-3333-333333333333', spaceId: 'home', category: 'answer-note', title: 'Old answer', text: 'Old AI text.' },
  ]));
  assert.deepEqual(loadAnswerNotes().map(note => note.origin), ['user', 'assistant', 'assistant']);
});

test('note search is honest when no notes are saved', t => {
  useStorage(t);
  clearStudyProgress();
  const answer = noteSearchAnswer('What do my notes say?');
  assert.equal(answer.heading, 'No notes saved yet');
  assert.match(answer.text, /No notes are saved on this device yet/);
  assert.equal(answer.noteSearch.count, 0);
  assert.equal(noteSearchAnswer('Show my study progress'), null);
});
