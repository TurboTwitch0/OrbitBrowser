import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_STORE, emptyBoard, createNode, createTask } from '../src/board-system.js';
import { clearBoardSearch } from '../src/board-search.js';
import { suggestions } from '../src/intent.js';
import { parseSearchQuery, saveSearch, searchWorkspace, semanticDocuments } from '../src/search-engine.js';

const spaces = [{ id: 'home', label: 'Home', tabs: [{ id: 'old', title: 'Old canvas tab', category: 'canvas-card' }] }];
const matches = query => suggestions(query, spaces, []).groups.flatMap(group => group.items);

function setup(t) {
  const store = new Map();
  const reads = [];
  globalThis.localStorage = {
    getItem(key) { reads.push(key); return store.get(key) ?? null; },
    setItem(key, value) { store.set(key, String(value)); },
  };
  t.after(() => { clearBoardSearch(); delete globalThis.localStorage; });
  const board = emptyBoard({ title: 'Garden project' });
  const other = emptyBoard({ title: 'Study plans' });
  const open = createTask({ title: 'Check soil temperature' });
  const tasks = createNode('task', { title: 'Spring planting', tasks: [open, createTask({ title: 'Order seeds', done: true })] });
  const note = createNode('sticky', { title: 'Watering plan', text: 'Read the weather forecast before watering.' });
  board.nodes = [tasks, note];
  const state = { version: 1, activeId: other.id, boards: [other, board] };
  const persist = () => store.set(BOARD_STORE, JSON.stringify(state));
  persist();
  return { state, store, reads, board, tasks, note, open, persist };
}

test('Canvas filters search all boards by title, phrase, fuzzy match and folder without replacing legacy tabs', t => {
  const { board, note } = setup(t);
  assert.deepEqual(matches('is:board garden').map(i => i.boardId), [board.id]);
  for (const query of ['is:card folder:"Garden project" "weather forecast"', 'find my canvas cards about forecast',
    'is:cards waterng', 'is:card title:watering']) {
    const items = matches(query);
    assert.deepEqual(items.map(i => i.nodeId), [note.id], query);
    assert.equal(items[0].boardId, board.id);
    assert.match(items[0].description, /forecast/);
  }
  assert.deepEqual(matches('is:card "forecast weather"'), []);
  assert.deepEqual(matches('is:card folder:Study forecast'), []);
  assert.deepEqual(matches('is:canvas in:home').map(item => item.tabId), ['old']);
  assert.equal(matches('is:canvas').length, 5);
  assert.equal(matches('show my boards').length, 2);
});

test('open task results carry three stable identifiers and stop matching immediately after a save', t => {
  const { board, tasks, open, persist } = setup(t);
  for (const query of ['is:task', 'show my unfinished canvas tasks', 'find my canvas tasks about soil']) {
    const [result, ...extra] = matches(query);
    assert.equal(extra.length, 0);
    assert.deepEqual([result.boardId, result.nodeId, result.taskId], [board.id, tasks.id, open.id]);
    assert.equal(result.title, open.title);
    assert.equal(result.description, tasks.title);
  }
  tasks.tasks[0].done = true;
  persist();
  const empty = suggestions('is:task', spaces, []);
  assert.deepEqual(empty.groups, []);
  assert.match(empty.error, /No matching open tasks/);
  assert.equal(matches('is:card seeds')[0].nodeId, tasks.id);
});

test('a matching card stays discoverable for every typed prefix without listing unrelated cards', t => {
  const { note } = setup(t);
  for (const query of ['f', 'fo', 'for', 'fore', 'forecast']) {
    assert.deepEqual(matches('is:card ' + query).map(item => item.nodeId), [note.id]);
  }
  assert.deepEqual(matches('is:card x'), []);
});

test('missing legacy task IDs are shared with the editor as soon as a result is picked', t => {
  const { tasks, persist } = setup(t);
  tasks.tasks = [{ text: 'Legacy task' }];
  persist();
  const result = matches('is:task Legacy')[0];
  assert.equal(result.taskId, createNode('task', tasks).tasks[0].id);
});

test('unscoped searches and space or site restrictions never read the board store', t => {
  const { reads } = setup(t);
  for (const query of ['watering', 'is:all watering', 'is:note watering', 'is:task in:home', 'is:card site:example.com']) {
    assert.ok(!matches(query).some(i => i.boardId));
    assert.deepEqual(searchWorkspace(query, spaces).results.filter(i => i.boardId), []);
    const { filters } = parseSearchQuery(query, { spaces });
    assert.deepEqual(semanticDocuments(spaces, filters).filter(i => i.choice.boardId), []);
  }
  assert.equal(reads.includes(BOARD_STORE), false);
});

test('board search omits unsafe fields, malformed targets and stale cached records after a failed read', t => {
  const { board, state, tasks, persist, note, store } = setup(t);
  state.boards.push({ ...board, id: ['board-invalid'], title: 'Hidden invalid board' });
  board.nodes.push({ ...note, id: ['node-invalid'], title: 'Hidden invalid node' },
    createNode('image', { imageUrl: 'https://example.org/hidden' }),
    createNode('website', { title: 'Page', text: 'password: hidden', url: 'https://example.org/hidden' }));
  tasks.tasks.push({ id: ['task-invalid'], title: 'Hidden invalid task' }, createTask({ title: 'token=hidden' }));
  note.external = 'hidden';
  persist();
  for (const kind of ['board', 'card', 'task', 'canvas']) {
    const docs = semanticDocuments(spaces, { kind });
    assert.doesNotMatch(JSON.stringify([docs, matches('is:' + kind)]), /hidden|example\.org|invalid/i);
  }
  assert.deepEqual(matches('is:card hidden'), []);
  assert.equal(matches('is:card weather').length, 1);
  const raw = store.get(BOARD_STORE);
  for (const invalid of ['{', 'null', '{"boards":[null]}', JSON.stringify({ ...state, version: 99 })]) {
    store.set(BOARD_STORE, invalid);
    assert.deepEqual(matches('is:card weather'), []);
  }
  store.set(BOARD_STORE, raw);
  assert.equal(matches('is:card weather').length, 1);
  globalThis.localStorage.getItem = () => { throw new Error('Blocked'); };
  assert.deepEqual(matches('is:card weather'), []);
});

test('private Canvas terms stay in workspace search and saved natural filters return to local results', t => {
  const { note, persist } = setup(t);
  note.text = 'Contact team@example.com';
  persist();
  assert.deepEqual(matches('is:card team@example.com').map(i => i.nodeId), [note.id]);
  const empty = suggestions('is:card reviewer@elsewhere.net', spaces, []);
  assert.deepEqual(empty.groups, []);
  assert.equal(empty.request, undefined);
  assert.deepEqual(matches('is:card api_key=hidden'), []);
  assert.ok(saveSearch('find my canvas cards about forecast').ok);
  assert.ok(saveSearch('find an article about canvas painting').ok);
  assert.deepEqual(matches('show my saved filters').map(item => item.title), ['find my canvas cards about forecast']);
  assert.equal(matches('show my saved searches').find(item => item.title.endsWith('painting')).filter, false);
});
