import test from 'node:test';
import assert from 'node:assert/strict';
import { exportNotesJson, importNotesJson, noteToMarkdown } from '../src/note-tools.js';

const note = (changes = {}) => ({
  id: 'note-' + crypto.randomUUID(), spaceId: 'home', category: 'answer-note', origin: 'user',
  title: 'Outline', text: '', tasks: [], sources: [], createdAt: 10, ...changes,
});

test('Orbit notes round-trip title-only, long, case-sensitive, separate Space and Canvas entries', () => {
  const text = '    indent\n\n\n'.repeat(2000) + 'KEEP THE END';
  const rows = [note(), note({ text }), note({ text: text.toLowerCase() }),
    note({ text, spaceId: 'workshop' }), note({ text, category: 'canvas-card' }),
    note({ text, folder: 'Term 2', tags: ['Friday'] })];
  const backup = exportNotesJson(rows);
  const imported = importNotesJson(backup);
  assert.equal(imported.added.length, rows.length);
  assert.equal(imported.skipped, 0);
  assert.deepEqual(imported.added.map(row => row.text), rows.map(row => row.text));
  assert.equal(imported.added[3].spaceId, 'workshop');
  assert.equal(imported.added[4].category, 'canvas-card');
  assert.equal(imported.added[5].folder, 'Term 2');
  assert.equal(importNotesJson(backup, { existing: imported.added }).skipped, rows.length);
  assert.ok(noteToMarkdown(rows[1]).includes(text));
});

test('restoring a plan keeps step targets, progress, excerpts and validated links', () => {
  const saved = note({ title: 'Study cells', text: 'Cell structures', spaceId: 'study' });
  const source = { title: 'Biology', url: 'https://example.org/cells', excerpt: 'Cell cycle.' };
  const plan = note({ category: 'canvas-card', title: 'Reading', text: 'Read about cells', sources: [source], tasks: [
    { title: 'Study notes', tabId: saved.id, spaceId: 'study', done: true, minutes: 15, quote: 'Cell structures' },
    { title: 'Open source', tabId: 'web', spaceId: 'study', source, done: false, minutes: 25 },
  ] });
  const backup = exportNotesJson([plan, saved]);
  const [restored, target] = importNotesJson(backup).added;
  assert.equal(restored.tasks[0].tabId, target.id);
  assert.equal(restored.tasks[0].spaceId, 'study');
  assert.equal(restored.tasks[0].quote, 'Cell structures');
  assert.equal(restored.tasks[0].done, true);
  assert.equal(restored.tasks[1].minutes, 25);
  assert.equal(restored.tasks[1].source.url, source.url);
  assert.equal(restored.sources[0].excerpt, 'Cell cycle.');
  assert.equal(importNotesJson(backup, { existing: [restored, target] }).added.length, 0);
});

test('bad source addresses cannot break note Markdown or become imported links', () => {
  const sources = ['https://', 'http://example.org', 'https://user:pass@example.org', 'https://localhost/', 'javascript:alert(1)'].map(url => ({ url }));
  const original = note({ text: 'My note', sources });
  assert.doesNotThrow(() => noteToMarkdown(original));
  assert.doesNotMatch(noteToMarkdown(original), /Sources|user:pass|javascript/);
  assert.deepEqual(importNotesJson([original]).added[0].sources, []);
  assert.deepEqual(JSON.parse(exportNotesJson([original])).notes[0].sources, []);
});
