import test from 'node:test';
import assert from 'node:assert/strict';
import { noteAiRequest, noteAiAnswer } from '../src/note-ai.js';
import { loadAnswerNotes, saveAnswerNotes } from '../src/notes.js';

const store = new Map();
function useStorage(t) {
  store.clear();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) };
  t.after(() => { delete globalThis.localStorage; });
}
function note(n, over = {}) {
  const time = 1700000000000 + n;
  return { id: 'note-' + String(n).padStart(8, '0') + '-1111-4111-8111-' + String(n).padStart(12, '0'), spaceId: 'home',
    category: 'answer-note', origin: 'user', title: 'Note ' + n, text: 'The cell is the basic unit of life.', tags: [], folder: '', sources: [], tasks: [],
    createdAt: time, updatedAt: time, ...over };
}

test('note AI commands parse only note questions', () => {
  assert.deepEqual(noteAiRequest('Ask my notes: what is a cell?'), { mode: 'answer', topic: '', question: 'what is a cell' });
  assert.equal(noteAiRequest('Summarize my notes about biology').mode, 'summary');
  assert.equal(noteAiRequest('Extract tasks from my notes').mode, 'tasks');
  assert.equal(noteAiRequest('Make a study guide from my notes').mode, 'guide');
  assert.equal(noteAiRequest('Combine my notes').mode, 'combine');
  assert.equal(noteAiRequest('What is the capital of France?'), null);
});

test('note AI answers quote saved notes and admit missing data', (t) => {
  useStorage(t);
  assert.match(noteAiAnswer('Summarize my notes').text, /No notes are saved/);
  const a = note(1, { title: 'Cells', text: 'Cells are the basic unit of life. Mitochondria release energy through respiration.\n\n## Tasks\n- [ ] Label the cell diagram\n- [x] Read chapter 2' });
  const b = note(2, { title: 'Rome', folder: 'History', text: 'Rome was founded in 753 BC. The republic began later.' });
  assert.equal(saveAnswerNotes([a, b]).ok, true);
  assert.ok(loadAnswerNotes().length === 2);
  const answer = noteAiAnswer('Ask my notes: what do mitochondria release?');
  assert.equal(answer.kind, 'local');
  assert.match(answer.text, /release energy/);
  assert.match(answer.text, /— Cells/);
  const missing = noteAiAnswer('Ask my notes: what is quantum entanglement?');
  assert.match(missing.text, /No selected note mentions|No answer in your notes/);
  const summary = noteAiAnswer('Summarize my notes');
  assert.match(summary.text, /## Cells/);
  assert.match(summary.text, /These lines are copied from 2 saved notes/);
  const guide = noteAiAnswer('Make a study guide from my notes');
  assert.match(guide.text, /Explain this point in your own words/);
  const tasks = noteAiAnswer('Extract tasks from my notes');
  assert.match(tasks.text, /Label the cell diagram/);
  assert.match(tasks.text, /\[x\] Read chapter 2/);
  const combined = noteAiAnswer('Combine my notes');
  assert.match(combined.text, /2 notes in 2 groups/);
  const filtered = noteAiAnswer('Summarize my notes about Rome');
  assert.match(filtered.text, /## Rome/);
  assert.doesNotMatch(filtered.text, /## Cells/);
});
