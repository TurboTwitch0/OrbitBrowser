import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_KEY, folderTree, folderParts, noteFolderPath, parseWikiLinks, resolveWikiLink, backlinks,
  relatedNotes, graphData, tableOfContents, duplicateGroups, bulkPlan, bulkUndoPlan, applyBulkPlan,
  addCitation, formatCitation, loadHistory, recordRevision, revisionList, restoreRevision,
  diffLines, diffSummary, saveNoteWithHistory, answerFromNotes, summarizeNotes, extractTasksFromNotes,
  studyGuideFromNotes, combineNotes, searchableNotes, MAX_REVISIONS,
} from '../src/note-system.js';
import { loadAnswerNotes, saveAnswerNotes } from '../src/notes.js';
import { exportNotesJson, importNotesJson } from '../src/note-tools.js';

const store = new Map();
const NOTES = 'orbit.answer-notes.v1';
function useStorage(t) {
  store.clear();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) };
  t.after(() => { delete globalThis.localStorage; });
}
const id = n => 'note-' + String(n).padStart(8, '0') + '-1111-4111-8111-' + String(n).padStart(12, '0');
let clock = 1700000000000;
const now = () => (clock += 1000);
function makeNote(n, over = {}) {
  const time = now();
  return { id: id(n), spaceId: 'home', category: 'answer-note', origin: 'user', title: 'Note ' + n,
    text: 'The cell is the basic unit of life. Cells divide to make new cells.', folder: '', tags: [],
    sources: [], tasks: [], createdAt: time, updatedAt: time, ...over };
}
function seed(notes) {
  assert.equal(saveAnswerNotes(notes).ok, true);
  return loadAnswerNotes();
}

test('nested folders keep real counts and paths', (t) => {
  useStorage(t);
  const notes = seed([makeNote(1, { folder: 'Biology / Cells' }), makeNote(2, { folder: 'Biology' }), makeNote(3, { folder: 'Biology / Cells / Membranes' }), makeNote(4)]);
  assert.deepEqual(folderParts('Biology / Cells'), ['Biology', 'Cells']);
  assert.equal(noteFolderPath(notes[0]), 'Biology / Cells');
  const tree = folderTree(notes);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].name, 'Biology');
  assert.equal(tree[0].count, 3);
  assert.equal(tree[0].children[0].count, 2);
  assert.equal(tree[0].children[0].children[0].count, 1);
});

test('wiki links, backlinks and graph use explicit links only', (t) => {
  useStorage(t);
  const notes = seed([
    makeNote(1, { title: 'Cells', folder: 'Biology' }),
    makeNote(2, { title: 'Membranes', text: 'See [[Cells|the cell note]] for the basics.', folder: 'Biology' }),
    makeNote(3, { title: 'Energy', text: 'No links here at all.' }),
  ]);
  const links = parseWikiLinks(notes[1].text);
  assert.equal(links.length, 1);
  assert.equal(links[0].target, 'Cells');
  assert.equal(links[0].label, 'the cell note');
  assert.equal(resolveWikiLink('cells', notes)?.id, id(1));
  assert.equal(resolveWikiLink('Missing', notes), null);
  const back = backlinks(notes[0], notes);
  assert.equal(back.length, 1);
  assert.equal(back[0].note.id, id(2));
  const graph = graphData(notes);
  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.links.length, 1);
  assert.ok(graph.orphaned.includes(id(3)));
});

test('related notes and search use tags, folders, links and text', (t) => {
  useStorage(t);
  const notes = seed([
    makeNote(1, { title: 'Cell division', folder: 'Biology', tags: ['exam'], text: 'Mitosis makes two identical cells. Chromosomes copy before division.' }),
    makeNote(2, { title: 'Chromosomes', folder: 'Biology', tags: ['exam'], text: 'Chromosomes carry genes. Mitosis copies chromosomes.' }),
    makeNote(3, { title: 'Poem', folder: 'Writing', text: 'The sea is deep and dark.' }),
  ]);
  const related = relatedNotes(notes[0], notes);
  assert.equal(related[0].note.id, id(2));
  assert.ok(related[0].reasons.includes('tags: exam'));
  assert.equal(searchableNotes(notes, 'chromosomes').length, 2, 'both notes mention the word');
  assert.equal(searchableNotes(notes, 'biology exam').length, 2);
  assert.equal(searchableNotes(notes, '').length, 3);
});

test('table of contents ignores fenced code and keeps levels', () => {
  const toc = tableOfContents('# Title\n\n## Part one\ntext\n```\n## not a heading\n```\n### Detail\n');
  assert.deepEqual(toc.map(row => [row.level, row.text]), [[1, 'Title'], [2, 'Part one'], [3, 'Detail']]);
  assert.ok(toc.every(row => row.id.startsWith('h-')));
});

test('duplicate detection finds copies and near copies, not different notes', (t) => {
  useStorage(t);
  const body = 'Photosynthesis converts light energy into chemical energy in plants.';
  const notes = seed([
    makeNote(1, { text: body }),
    makeNote(2, { text: body }),
    makeNote(3, { text: body.replace('converts', 'changes') }),
    makeNote(4, { text: 'The Roman army marched north through the forest.' }),
  ]);
  const groups = duplicateGroups(notes);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].notes.length, 3);
  const different = duplicateGroups(notes.filter(note => note.id !== id(2) && note.id !== id(3)));
  assert.equal(different.length, 0);
});

test('bulk organization previews changes and supports a full undo', (t) => {
  useStorage(t);
  const notes = seed([makeNote(1, { folder: 'Inbox', tags: ['old'] }), makeNote(2, { folder: 'Inbox' })]);
  assert.equal(bulkPlan(notes, { ids: [id(1)], action: 'move', folder: '' }).ok, false);
  const plan = bulkPlan(notes, { ids: [id(1), id(2)], action: 'move', folder: 'Biology / Cells' });
  assert.equal(plan.ok, true);
  assert.equal(plan.count, 2);
  assert.equal(plan.changes[0].before.folder, 'Inbox');
  const applied = applyBulkPlan(notes, plan);
  assert.equal(applied.updated.length, 2);
  const undo = bulkUndoPlan(notes, plan);
  const restored = applyBulkPlan(applied.updated, undo);
  assert.equal(restored.updated[0].folder, 'Inbox');
  const tagged = bulkPlan(notes, { ids: [id(1)], action: 'tag', tags: ['exam'] });
  const tagApplied = applyBulkPlan(notes, tagged);
  assert.deepEqual(tagApplied.updated[0].tags, ['old', 'exam']);
  const deletePlan = bulkPlan(notes, { ids: [id(2)], action: 'delete' });
  const deleted = applyBulkPlan(notes, deletePlan);
  assert.equal(deleted.removed.length, 1);
  const undelete = bulkUndoPlan(notes, deletePlan);
  assert.equal(undelete.changes[0].restore.id, id(2));
});

test('citations validate addresses and format a real reference', (t) => {
  useStorage(t);
  const note = makeNote(1);
  assert.equal(addCitation(note, { url: 'not a url' }).ok, false);
  const added = addCitation(note, { title: 'Cell — Wikipedia', url: 'https://en.wikipedia.org/wiki/Cell' });
  assert.equal(added.ok, true);
  assert.equal(added.sources.length, 1);
  assert.match(formatCitation(added.source), /Cell — Wikipedia\. https:\/\/en\.wikipedia\.org\/wiki\/Cell/);
  assert.equal(addCitation({ ...note, sources: added.sources }, { url: added.source.url }).ok, false);
});

test('version history records edits, restores old text and limits growth', (t) => {
  useStorage(t);
  const note = makeNote(1, { text: 'First version.' });
  const first = recordRevision(note, { now: now(), reason: 'edit' });
  assert.equal(first.recorded, true);
  assert.equal(revisionList(note.id).length, 1);
  assert.equal(recordRevision(note, { now: now(), reason: 'edit' }).recorded, false);
  const second = recordRevision({ ...note, text: 'Second version.' }, { now: now() + 120000, reason: 'edit' });
  assert.equal(second.recorded, true);
  assert.equal(revisionList(note.id).length, 2);
  const restored = restoreRevision(note, revisionList(note.id).at(-1));
  assert.equal(restored.ok, true);
  assert.equal(restored.note.text, 'First version.');
  assert.equal(revisionList(note.id).length, 3, 'restore records the version it replaced');
  for (let i = 0; i < MAX_REVISIONS + 6; i += 1) recordRevision({ ...note, text: 'Version ' + i }, { now: now() + i * 120000 });
  assert.ok(revisionList(note.id).length <= MAX_REVISIONS);
  assert.ok(store.get(HISTORY_KEY));
});

test('side-by-side comparison marks added and removed lines', () => {
  const rows = diffLines('one\ntwo\nthree', 'one\nTWO\nthree\nfour');
  assert.deepEqual(diffSummary(rows), { added: 2, removed: 1, changed: 3 });
  assert.equal(rows[0].text, 'one');
  assert.ok(rows.filter(row => row.type === 'same').length >= 2);
  assert.deepEqual(diffLines('', '').length, 1);
});

test('autosave records history, detects conflicts and reports storage failure', (t) => {
  useStorage(t);
  seed([makeNote(1, { text: 'Original text.' })]);
  const loaded = loadAnswerNotes();
  const note = loaded[0];
  const baseline = { text: note.text, title: note.title };
  note.text = 'Edited text.';
  const saved = saveNoteWithHistory(note, { baseline });
  assert.equal(saved.ok, true);
  assert.equal(revisionList(note.id)[0].text, 'Original text.');
  assert.equal(loadAnswerNotes()[0].text, 'Edited text.');
  // A second window loads the same note and edits it.
  const secondWindow = loadAnswerNotes();
  const conflict = saveNoteWithHistory({ ...secondWindow[0], text: 'Other window text.' }, { baseline: { text: 'Original text.', title: secondWindow[0].title } });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflict, true);
  assert.equal(loadAnswerNotes()[0].text, 'Edited text.');
  // A storage failure keeps the error and writes nothing.
  const failingNote = makeNote(2, { text: 'Will fail.' });
  saveAnswerNotes([failingNote]);
  const failing = loadAnswerNotes().find(item => item.id === failingNote.id);
  const failingBaseline = { text: failing.text, title: failing.title };
  failing.text = 'Changed.';
  const put = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  const failed = saveNoteWithHistory(failing, { baseline: failingBaseline });
  localStorage.setItem = put;
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Could not save/);
  // After a conflict, an explicit keep-my-version overwrite wins and records history.
  const external = loadAnswerNotes()[0];
  const mine = { ...external, text: 'My version wins.' };
  const kept = saveNoteWithHistory(mine, { baseline: null, force: true });
  assert.equal(kept.ok, true);
  assert.equal(loadAnswerNotes()[0].text, 'My version wins.');
  assert.ok(revisionList(external.id).some(row => row.text === 'Edited text.'));
});

test('export and import round-trip keeps nested folders, tags and citations', () => {
  const notes = [{ ...makeNote(1), folder: 'Biology / Cells', tags: ['exam'], sources: [{ title: 'Cell', url: 'https://en.wikipedia.org/wiki/Cell' }] }];
  const json = exportNotesJson(notes);
  const imported = importNotesJson(json, { existing: [], newId: () => id(9) });
  assert.equal(imported.ok, true);
  assert.equal(imported.added.length, 1);
  assert.equal(imported.added[0].folder, 'Biology / Cells');
  assert.deepEqual(imported.added[0].tags, ['exam']);
  assert.equal(imported.added[0].sources.length, 1);
  const again = importNotesJson(json, { existing: imported.added, newId: () => id(10) });
  assert.equal(again.added.length, 0);
  assert.equal(again.skipped, 1);
  assert.equal(importNotesJson('{bad json', {}).ok, false);
});

test('AI tools quote selected notes and never invent an answer', (t) => {
  useStorage(t);
  const notes = seed([
    makeNote(1, { title: 'Cells', text: 'Cells are the basic unit of life. Mitochondria release energy through respiration.\n\n## Tasks\n- [ ] Label the cell diagram\n- [x] Read chapter 2\n\n**Mitochondria** make energy.' }),
    makeNote(2, { title: 'History', folder: 'History', text: 'Rome was founded in 753 BC. The republic began later.' }),
  ]);
  const answer = answerFromNotes('What do mitochondria release?', notes);
  assert.equal(answer.ok, true);
  assert.ok(answer.hits.some(hit => /energy/i.test(hit.text)));
  assert.ok(answer.hits.every(hit => notes.some(note => note.id === hit.note.id)));
  assert.equal(answerFromNotes('quantum entanglement', notes).ok, false);
  assert.equal(answerFromNotes('', notes).ok, false);
  const summary = summarizeNotes(notes);
  assert.equal(summary.ok, true);
  assert.equal(summary.sections.length, 2);
  assert.ok(summary.sections[0].points.every(point => notes[0].text.includes(point)));
  const tasks = extractTasksFromNotes(notes);
  assert.equal(tasks.ok, true);
  assert.equal(tasks.tasks.length, 2);
  assert.equal(tasks.tasks[1].done, true);
  const guide = studyGuideFromNotes(notes);
  assert.equal(guide.ok, true);
  assert.ok(guide.sections[0].terms.includes('Mitochondria'));
  assert.ok(guide.sections[0].questions.every(question => question.answer && question.noteId));
  const combined = combineNotes(notes, { topic: 'energy' });
  assert.equal(combined.ok, true);
  assert.equal(combined.groups.length, 2);
  assert.equal(extractTasksFromNotes([makeNote(3, { text: 'No tasks here.' })]).ok, false);
  assert.equal(combineNotes([notes[0]]).ok, false);
});

test('bulk preview does not change live objects and undo checks changed fields and deleted IDs', t => {
  useStorage(t);
  const items = seed([makeNote(1, { folder: 'A' }), makeNote(2, { folder: 'B' })]);
  const plan = bulkPlan(items, { ids: items.map(n => n.id), action: 'move', folder: 'Lab' });
  const reverse = bulkUndoPlan(items, plan);
  const applied = applyBulkPlan(loadAnswerNotes(), plan);
  assert.equal(items[0].folder, 'A');
  assert.equal(saveAnswerNotes(applied.updated).ok, true);
  assert.equal(applyBulkPlan(loadAnswerNotes(), plan).conflict, true);
  const undo = applyBulkPlan(loadAnswerNotes(), reverse);
  assert.equal(saveAnswerNotes(undo.updated).ok, true);
  assert.deepEqual(loadAnswerNotes().map(item => item.folder), ['A', 'B']);
  assert.equal(applyBulkPlan(loadAnswerNotes(), reverse).conflict, true);
  const before = loadAnswerNotes();
  const deletion = bulkPlan(before, { ids: [id(2)], action: 'delete' });
  const undelete = bulkUndoPlan(before, deletion);
  const { removed } = applyBulkPlan(before, deletion);
  assert.equal(saveAnswerNotes([], removed).ok, true);
  const restored = applyBulkPlan(loadAnswerNotes(), undelete);
  assert.equal(saveAnswerNotes(restored.updated).ok, true);
  assert.equal(loadAnswerNotes()[1].text, items[1].text);
  assert.equal(applyBulkPlan(loadAnswerNotes(), undelete).conflict, true);
});

test('long text and citations survive history and large unrelated diffs have bounded work', t => {
  useStorage(t);
  const before = 'Intro\n' + 'one\n'.repeat(8000) + 'End';
  const after = 'Intro\n' + 'two\n'.repeat(8000) + 'End';
  const note = makeNote(1, { text: before, sources: [{ url: 'https://example.com/a', title: 'Original' }] });
  assert.ok(recordRevision(note).recorded);
  const saved = revisionList(note.id)[0];
  assert.equal(saved.text, before);
  assert.equal(saved.sources[0].title, 'Original');
  assert.deepEqual(revisionList('__proto__'), []);
  assert.equal(recordRevision({ ...note, id: '__proto__' }).ok, false);
  const rows = diffLines(before, after);
  assert.equal(rows.filter(r => r.type !== 'add').map(r => r.text).join('\n'), before);
  assert.equal(rows.filter(r => r.type !== 'remove').map(r => r.text).join('\n'), after);
});

test('metadata-only changes, external deletion and history quota failures cannot silently overwrite a note', async t => {
  useStorage(t);
  const { editNote, keepNoteDraft, forgetNoteDraft, notesForBackup } = await import('../src/notes.js');
  const [base] = seed([makeNote(1)]);
  const draft = editNote(base, { text: 'My draft', tags: ['urgent'] });
  const updated = editNote(base, { folder: 'Incoming' });
  assert.equal(saveAnswerNotes([updated]).ok, true);
  assert.equal(saveNoteWithHistory(draft, { baseline: base }).conflict, true);
  keepNoteDraft(draft, 'Conflict');
  t.after(() => forgetNoteDraft(base.id));
  const backup = notesForBackup([base]);
  assert.equal(backup.length, 2);
  assert.equal(backup[0].folder, 'Incoming');
  assert.equal(backup[1].text, 'My draft');
  assert.notEqual(backup[1].id, base.id);
  const write = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (key === HISTORY_KEY) throw new Error('QuotaExceededError');
    write(key, value);
  };
  assert.equal(recordRevision(base).recorded, false);
  assert.equal(saveNoteWithHistory(draft, { force: true }).ok, false);
  assert.equal(loadAnswerNotes()[0].folder, 'Incoming');
  const [fresh] = loadAnswerNotes();
  const result = saveNoteWithHistory(editNote(fresh, { text: 'Save ordinary edits first' }), { baseline: fresh });
  assert.equal(result.ok, true);
  assert.equal(result.historyFailed, true);
  assert.equal(result.revisionRecorded, false);
  assert.equal(loadAnswerNotes()[0].text, 'Save ordinary edits first');
  assert.equal(saveAnswerNotes([], loadAnswerNotes()).ok, true);
  assert.equal(saveNoteWithHistory(draft, { force: true }).conflict, true);
  assert.equal(saveNoteWithHistory(draft, { baseline: base }).conflict, true);
  assert.equal(loadAnswerNotes().length, 0);
});

test('citation limits and disallowed URLs return honest validation errors', () => {
  const note = makeNote(1);
  for (const url of ['https://username:password@example.org/', 'http://127.0.0.1/', 'file:///etc/passwd']) {
    assert.equal(addCitation(note, { url }).ok, false);
  }
  for (let i = 1; i <= 8; i++) {
    const result = addCitation(note, { url: 'https://example.org/page-' + i });
    assert.equal(result.ok, true);
    note.sources = result.sources;
  }
  assert.equal(addCitation(note, { url: 'https://example.net/' }).ok, false);
});

test('an unreadable revision store survives attempts to save history', t => {
  useStorage(t);
  localStorage.setItem(HISTORY_KEY, 'incomplete JSON');
  const result = recordRevision(makeNote(1));
  assert.equal(result.ok, false);
  assert.equal(result.recorded, false);
  assert.equal(localStorage.getItem(HISTORY_KEY), 'incomplete JSON');
});
