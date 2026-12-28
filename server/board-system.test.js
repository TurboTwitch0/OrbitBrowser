import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARD_STORE, BOARD_HISTORY_STORE, BOARD_TEMPLATES, GRID, addNode, applyTemplate,
  boardFileName, boardFromNotes, boardFromSources, boardFromTabs, boardToMarkdown, boardToSvg,
  connectNodes, createNode, createTask, declutter, duplicateSelection, edgeCrossings, emptyBoard,
  fitBoardView, flowLayout, groupNodes, historyFor, intelligentLayout, loadBoardState, mindMapLayout, moveNodes,
  nodeBounds, normalizeBoard, overlapScore, recordHistory, redoBoard, removeNodes, saveBoardEdit, saveBoardState, saveNewBoard,
  undoBoard, updateNode, upsertBoard,
} from '../src/board-system.js';
import { boardAiAnswer, boardAiRequest } from '../src/board-ai.js';

test('Fit uses the visible area to the left of the inspector and centers empty boards', () => {
  const nodes = [
    { x: -200, y: -80, w: 200, h: 150 },
    { x: 800, y: 120, w: 200, h: 160 },
  ];
  const area = { width: 1024, height: 640, inspectorWidth: 300 };
  const view = fitBoardView(nodes, area);
  const left = view.x - 200 * view.zoom;
  const right = view.x + 1000 * view.zoom;
  assert.ok(left >= 24 && right <= 724 - 24);
  assert.ok(Math.abs((left + right) / 2 - 362) < 0.001);
  assert.equal(view.y + 100 * view.zoom, 320);
  const full = fitBoardView(nodes, { ...area, inspectorWidth: 0 });
  assert.ok(full.zoom > view.zoom);
  assert.equal(full.x + 400 * full.zoom, 512);
  assert.deepEqual(fitBoardView([], area), { x: 362, y: 320, zoom: 1 });
});

test('phone fit ignores a bottom sheet and keeps the first cards readable until explicit Fit', () => {
  const nodes = [{ x: 10, y: 20, w: 1200, h: 500 }];
  for (const width of [320, 568, 640]) {
    const viewport = { width, height: 240, inspectorWidth: width, readable: true };
    const start = fitBoardView(nodes, viewport);
    assert.equal(start.zoom, 0.72);
    assert.deepEqual(start, fitBoardView(nodes, { ...viewport, inspectorWidth: 0 }));
    const fit = fitBoardView(nodes, { ...viewport, readable: false });
    assert.ok(fit.zoom < start.zoom);
    assert.ok(fit.x + 1210 * fit.zoom <= width);
  }
  // A desktop sidebar can leave a narrow board even in a wide window.
  const split = fitBoardView(nodes, { width: 600, height: 600, sidePanel: true, inspectorWidth: 300, readable: true });
  assert.equal(split.x + 610 * split.zoom, 150);
});

function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: key => map.has(key) ? map.get(key) : null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
    dump: () => Object.fromEntries(map),
  };
}

function chain() {
  let board = emptyBoard({ title: 'Flow' });
  const a = createNode('sticky', { x: 0, y: 0, title: 'A' });
  const b = createNode('sticky', { x: 0, y: 0, title: 'B' });
  const c = createNode('task', { x: 0, y: 0, title: 'C', tasks: [createTask({ title: 'Do it' })] });
  board.nodes = [a, b, c];
  board.edges = [connectNodes(board, a.id, b.id).edge, connectNodes(board, b.id, c.id).edge].filter(Boolean);
  return { board, a, b, c };
}

test('board normalization rejects bad cards and unsafe links, and rebuilds frames', () => {
  const frameId = 'node-11111111-1111-1111-1111-111111111111';
  const raw = {
    id: 'board-22222222-2222-2222-2222-222222222222', title: '  Plans  ',
    nodes: [
      { id: frameId, kind: 'frame', x: 0, y: 0, w: 100, h: 100, title: 'Group' },
      { id: 'node-33333333-3333-3333-3333-333333333333', kind: 'website', title: 'Bad', url: 'javascript:alert(1)', frameId, x: 10, y: 10 },
      { id: 'node-44444444-4444-4444-4444-444444444444', kind: 'image', imageUrl: 'data:image/png;base64,xx', x: 30, y: 40, frameId },
      { id: 'node-bad', kind: 'sticky', title: 'Ignored' },
      { id: 'node-55555555-5555-5555-5555-555555555555', kind: 'sticky', title: 'Outside', frameId: 'node-missing' },
    ],
    edges: [
      { id: 'edge-1', from: 'node-33333333-3333-3333-3333-333333333333', to: 'node-44444444-4444-4444-4444-444444444444' },
      { from: 'node-missing', to: 'node-44444444-4444-4444-4444-444444444444' },
    ],
  };
  const board = normalizeBoard(raw);
  assert.equal(board.title, 'Plans');
  assert.equal(board.nodes.length, 4);
  assert.equal(board.nodes.find(node => node.kind === 'website').url, '');
  assert.equal(board.nodes.find(node => node.kind === 'image').imageUrl, '');
  assert.equal(board.nodes.find(node => node.title === 'Outside').frameId, '');
  assert.equal(board.edges.length, 1);
  const frame = board.nodes.find(node => node.kind === 'frame');
  assert.ok(frame.w > 100 && frame.h > 100);
});

test('cards, connections and groups stay editable and moving a frame moves its children', () => {
  const { board, a, b, c } = chain();
  const grouped = groupNodes(board, [a.id, b.id]);
  assert.ok(grouped.frame);
  const child = grouped.board.nodes.find(node => node.id === a.id);
  assert.equal(child.frameId, grouped.frame.id);
  const before = { ...grouped.board.nodes.find(node => node.id === a.id) };
  const moved = moveNodes(grouped.board, [grouped.frame.id, a.id, b.id], GRID * 3, GRID * 2);
  const after = moved.nodes.find(node => node.id === a.id);
  assert.equal(after.x, before.x + GRID * 3);
  assert.equal(after.y, before.y + GRID * 2);

  const connected = connectNodes(board, a.id, c.id);
  assert.ok(connected.edge);
  assert.equal(connectNodes(connected.board, a.id, c.id).edge, null);
  assert.equal(connectNodes(connected.board, a.id, a.id).edge, null);

  const removed = removeNodes(connected.board, [b.id]);
  assert.equal(removed.nodes.length, 2);
  assert.equal(removed.edges.length, 1);

  const duplicated = duplicateSelection(board, [a.id, b.id]);
  assert.equal(duplicated.ids.length, 2);
  assert.equal(duplicated.board.nodes.length, 5);
  assert.equal(duplicated.board.edges.length, 3);
});

test('flow layout reduces connector crossings and mind maps put the hub at the centre', () => {
  const board = emptyBoard({ title: 'Cross' });
  const a = createNode('sticky', { x: 0, y: 0, title: 'A' });
  const b = createNode('sticky', { x: 0, y: 300, title: 'B' });
  const c = createNode('sticky', { x: 400, y: 0, title: 'C' });
  const d = createNode('sticky', { x: 400, y: 300, title: 'D' });
  board.nodes = [a, b, c, d];
  board.edges = [connectNodes(board, a.id, d.id).edge, connectNodes(board, c.id, b.id).edge].filter(Boolean);
  const before = edgeCrossings(board);
  const laid = flowLayout(board);
  assert.ok(before > 0);
  assert.equal(edgeCrossings(laid), 0);
  assert.equal(overlapScore(laid), 0);

  const hub = createNode('sticky', { x: 500, y: 500, title: 'Hub' });
  const leaves = [1, 2, 3, 4, 5].map(index => createNode('sticky', { x: 0, y: 0, title: 'Leaf ' + index }));
  board.nodes = [hub, ...leaves];
  board.edges = leaves.map(leaf => connectNodes(board, hub.id, leaf.id).edge).filter(Boolean);
  const map = mindMapLayout(board);
  assert.equal(map.nodes.find(node => node.id === hub.id).x, 0);
  assert.equal(map.nodes.find(node => node.id === hub.id).y, 0);
  assert.ok(map.nodes.filter(node => node.id !== hub.id).every(node => Number.isFinite(node.x) && Number.isFinite(node.y)));
  assert.equal(overlapScore(map), 0);
});

test('declutter removes overlaps and respects the grid', () => {
  const board = emptyBoard({ title: 'Mess' });
  board.nodes = Array.from({ length: 8 }, (_, index) => createNode('sticky', { x: index * 20, y: index * 10, title: 'Card ' + index }));
  assert.ok(overlapScore(board) > 0);
  const tidy = declutter(board);
  assert.equal(overlapScore(tidy), 0);
  for (const node of tidy.nodes) {
    assert.equal(Math.abs(node.x % GRID), 0);
    assert.equal(Math.abs(node.y % GRID), 0);
  }
});

test('intelligent layout picks a clear layout for a hub and keeps every card visible', () => {
  const board = emptyBoard({ title: 'Hub' });
  const hub = createNode('sticky', { x: 0, y: 0, title: 'Main' });
  const leaves = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map(title => createNode('note', { x: 0, y: 0, title }));
  board.nodes = [hub, ...leaves];
  board.edges = leaves.map(leaf => connectNodes(board, hub.id, leaf.id).edge).filter(Boolean);
  const tidy = intelligentLayout(board);
  assert.equal(overlapScore(tidy), 0);
  assert.equal(tidy.nodes.length, 7);
  assert.ok(edgeCrossings(tidy) <= 2);
});

test('undo and redo survive a reload through persistent history', () => {
  const storage = memoryStorage();
  const { board, a } = chain();
  recordHistory(board, 'Add card', storage);
  const changed = updateNode(board, a.id, { title: 'Changed' });
  assert.equal(changed.nodes.find(node => node.id === a.id).title, 'Changed');
  assert.deepEqual(historyFor(board.id, storage), { canUndo: true, canRedo: false, count: 1 });
  const undone = undoBoard(changed, storage);
  assert.equal(undone.board.nodes.find(node => node.id === a.id).title, 'A');
  assert.deepEqual(historyFor(board.id, storage), { canUndo: false, canRedo: true, count: 0 });
  const redone = redoBoard(undone.board, storage);
  assert.equal(redone.board.nodes.find(node => node.id === a.id).title, 'Changed');
  assert.ok(storage.getItem(BOARD_HISTORY_STORE));
});

test('boards and the active board round-trip through storage', () => {
  const storage = memoryStorage();
  const { board } = chain();
  const state = upsertBoard({ version: 1, boards: [], activeId: '' }, board);
  assert.equal(saveBoardState(state, storage), true);
  const loaded = loadBoardState(storage);
  assert.equal(loaded.boards.length, 1);
  assert.equal(loaded.activeId, board.id);
  assert.equal(loaded.boards[0].nodes.length, 3);
  assert.ok(storage.getItem(BOARD_STORE));
});

test('every template builds a usable board with cards', () => {
  for (const template of BOARD_TEMPLATES) {
    const board = applyTemplate(template.id, emptyBoard({ title: template.label }));
    assert.ok(board.nodes.length >= 3, template.id);
    assert.ok(board.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y)), template.id);
  }
});

test('Markdown and SVG exports describe real cards, tasks and links and escape markup', () => {
  const board = emptyBoard({ title: '<Unsafe & board>' });
  const task = createNode('task', { x: 0, y: 0, title: 'Tasks', tasks: [createTask({ title: 'Read <source>' })] });
  const site = createNode('website', { x: 300, y: 0, title: 'Source', url: 'https://example.com/page' });
  board.nodes = [task, site];
  board.edges = [connectNodes(board, task.id, site.id, { label: 'then' }).edge].filter(Boolean);
  const markdown = boardToMarkdown(board);
  assert.match(markdown, /^# <Unsafe & board>/);
  assert.match(markdown, /- \[ \] Read <source>/);
  assert.match(markdown, /\[https:\/\/example\.com\/page\]/);
  assert.match(markdown, /Tasks\*\* → \*\*Source/);
  const svg = boardToSvg(board);
  assert.match(svg, /^<svg /);
  assert.match(svg, /&lt;Unsafe &amp; board&gt;/);
  assert.match(svg, /marker-end/);
  assert.doesNotMatch(svg, /<script/i);
  assert.equal(boardFileName({ title: 'My Plan?' }, 'md'), 'my-plan.md');
});

test('note, tab and source boards copy real saved content', () => {
  const notes = [
    { id: 'note-11111111-1111-1111-1111-111111111111', title: 'Cells', text: 'Cells need glucose. [[Energy]]', updatedAt: 2 },
    { id: 'note-22222222-2222-2222-2222-222222222222', title: 'Energy', text: 'Energy comes from food.', updatedAt: 1 },
    { id: 'note-33333333-3333-3333-3333-333333333333', title: 'Other', text: 'Nothing shared.', updatedAt: 3 },
  ];
  const mapped = boardFromNotes(notes, { topic: '' });
  assert.equal(mapped.nodes.filter(node => node.kind === 'note').length, 3);
  assert.ok(mapped.edges.length >= 3);
  const filtered = boardFromNotes(notes, { topic: 'cells' });
  assert.equal(filtered.nodes.filter(node => node.kind === 'note').length, 1);

  const tabs = boardFromTabs([
    { id: 'home', label: 'Home', tabs: [{ id: 'browser', title: 'Example', category: 'web', url: 'https://example.com/' }] },
    { id: 'study', label: 'Study', tabs: [{ id: 'note-11111111-1111-1111-1111-111111111111', title: 'Cells', category: 'answer-note' }] },
  ]);
  assert.equal(tabs.nodes.filter(node => node.kind === 'frame').length, 2);
  assert.equal(tabs.nodes.filter(node => node.kind === 'website').length, 1);

  const sources = boardFromSources([{ title: 'Source', url: 'https://example.com/a', excerpt: 'Useful text' }], { topic: 'Topic', plan: ['First', 'Second'] });
  assert.equal(sources.nodes.filter(node => node.kind === 'website').length, 1);
  assert.equal(sources.nodes.filter(node => node.kind === 'task').length, 2);
});

test('a board with hundreds of cards lays out quickly and without overlap', () => {
  const board = emptyBoard({ title: 'Large board' });
  board.nodes = Array.from({ length: 400 }, (_, index) => createNode(index % 4 === 0 ? 'task' : 'sticky', {
    x: (index % 20) * 250, y: Math.floor(index / 20) * 210, title: 'Card ' + index,
    tasks: index % 4 === 0 ? [createTask({ title: 'Task ' + index })] : [],
  }));
  const started = performance.now();
  const laid = intelligentLayout(board);
  const elapsed = performance.now() - started;
  assert.equal(laid.nodes.length, 400);
  assert.equal(overlapScore(laid), 0);
  assert.ok(elapsed < 2000, 'layout took ' + Math.round(elapsed) + ' ms');
  assert.ok(boardToSvg(laid).length > 10000);
  assert.ok(boardToMarkdown(laid).includes('Card 399'));
});

test('Canvas AI parses visual requests and builds a real editable board from notes', () => {
  assert.deepEqual(boardAiRequest('Create a mind map from my notes about cells'), { mode: 'notes', topic: 'cells' });
  assert.deepEqual(boardAiRequest('Map my open tabs'), { mode: 'tabs', topic: '' });
  assert.deepEqual(boardAiRequest('Turn that into a diagram'), { mode: 'results', topic: '' });

  const storage = memoryStorage();
  const previous = globalThis.localStorage;
  globalThis.localStorage = storage;
  try {
    storage.setItem('orbit.answer-notes.v1', JSON.stringify([
      { id: 'note-11111111-1111-1111-1111-111111111111', title: 'Cells', text: 'Cells need glucose.', spaceId: 'home', category: 'answer-note', createdAt: 1, updatedAt: 1, tags: [] },
    ]));
    const answer = boardAiAnswer('Create a mind map from my notes about cells', { spaces: [] });
    assert.ok(answer.boardId);
    assert.match(answer.text, /Created/);
    const state = loadBoardState(storage);
    assert.ok(state.boards.some(board => board.id === answer.boardId));
    const empty = boardAiAnswer('Create a mind map from my notes about volcanoes', { spaces: [] });
    assert.match(empty.heading, /No notes about/);
    assert.match(empty.text, /Nothing was invented/);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test('adding a 61st board preserves every earlier board, including the first', () => {
  const storage = memoryStorage();
  const boards = Array.from({ length: 61 }, (_, i) => emptyBoard({ title: 'Board ' + i }));
  for (const board of boards) assert.ok(saveNewBoard(board, storage));
  const roundTrip = loadBoardState(storage);
  assert.deepEqual(roundTrip.boards.map(board => board.id), boards.map(board => board.id));
  assert.equal(roundTrip.activeId, boards.at(-1).id);
  assert.equal(saveNewBoard(boards[0], storage), null);
});

test('legacy tasks and connections get stable IDs without mutating storage until a real edit', () => {
  const { board, c } = chain();
  c.tasks = [{ text: 'Legacy reminder' }, { id: 'task-legacy-0', title: 'Existing reminder' }];
  for (const edge of board.edges) delete edge.id;
  const raw = JSON.stringify({ boards: [board] });
  const storage = memoryStorage({ [BOARD_STORE]: raw });
  const saved = loadBoardState(storage).boards[0];
  const tasks = saved.nodes.find(node => node.id === c.id).tasks;
  assert.notEqual(tasks[0].id, tasks[1].id);
  assert.equal(tasks[0].title, 'Legacy reminder');
  assert.deepEqual(saved, loadBoardState(storage).boards[0]);
  assert.equal(storage.getItem(BOARD_STORE), raw);
  assert.equal(saveBoardEdit({ ...saved, title: 'Renamed' }, saved, storage).status, 'saved');
  assert.deepEqual(loadBoardState(storage).boards[0].edges, saved.edges);
});

test('an unreadable card, duplicate ID or missing connection cannot disappear through an unrelated save', () => {
  const { board } = chain();
  for (const bad of [
    { ...board, nodes: [...board.nodes, { id: 'node-future', kind: 'new-kind', title: 'Keep this' }] },
    { ...board, nodes: [...board.nodes, board.nodes[0]] },
    { ...board, edges: [{ from: board.nodes[0].id, to: 'node-gone' }] },
  ]) {
    const raw = JSON.stringify({ boards: [bad] });
    const storage = memoryStorage({ [BOARD_STORE]: raw });
    const state = loadBoardState(storage);
    const saved = state.boards[0];
    assert.ok(state.incomplete.has(saved.id));
    assert.equal(saveBoardEdit({ ...saved, title: 'Renamed' }, saved, storage).status, 'incomplete');
    assert.equal(saveBoardState(state, storage), false);
    assert.equal(storage.getItem(BOARD_STORE), raw);
    const copy = { ...saved, id: emptyBoard().id };
    assert.ok(saveNewBoard(copy, storage));
    const [original, recovered] = JSON.parse(storage.getItem(BOARD_STORE)).boards;
    assert.deepEqual(original, bad);
    assert.equal(recovered.nodes.length, saved.nodes.length);
    assert.equal(new Set(recovered.nodes.map(node => node.id)).size, saved.nodes.length);
  }
});

test('an edit to one board preserves other windows and rejects a stale or deleted original', () => {
  const storage = memoryStorage();
  const { board, a } = chain();
  const other = emptyBoard({ title: 'Parallel' });
  saveNewBoard(board, storage);
  saveNewBoard(other, storage);
  const original = loadBoardState(storage).boards[0];
  assert.equal(saveBoardEdit({ ...other, title: 'Second window' }, other, storage).status, 'saved');
  const first = updateNode(original, a.id, { title: 'First window' });
  assert.equal(saveBoardEdit(first, original, storage).status, 'saved');
  const before = storage.dump();
  assert.equal(saveBoardEdit({ ...original, title: 'Late' }, original, storage).status, 'conflict');
  assert.deepEqual(storage.dump(), before);
  assert.equal(loadBoardState(storage).boards[1].title, 'Second window');
  storage.removeItem(BOARD_STORE);
  assert.equal(saveBoardEdit(first, first, storage).status, 'conflict');
  assert.equal(storage.getItem(BOARD_STORE), null);
});

test('a corrupt store, refused write or oversized board cannot replace a workspace', () => {
  const { board, a } = chain();
  for (const raw of ['{', '{}', '{"version":12,"boards":[]}']) {
    const blocked = memoryStorage({ [BOARD_STORE]: raw });
    assert.equal(saveNewBoard(board, blocked), null);
    assert.equal(blocked.getItem(BOARD_STORE), raw);
  }
  const storage = memoryStorage();
  const huge = { ...board, nodes: Array.from({ length: 600 }, () => createNode()) };
  assert.ok(duplicateSelection(huge, [huge.nodes[0].id]).error);
  assert.ok(groupNodes(huge, [huge.nodes[0].id]).error);
  assert.equal(saveNewBoard({ ...huge, nodes: [...huge.nodes, a] }, storage), null);
  storage.setItem = () => false;
  assert.equal(saveBoardEdit(board, null, storage).status, 'error');
  assert.equal(storage.getItem(BOARD_STORE), null);
});

test('undo and redo transfer the current snapshot and leave history alone after a blocked save', () => {
  const storage = memoryStorage();
  const { board, a } = chain();
  const edited = updateNode(board, a.id, { title: 'New name' });
  recordHistory(board, 'Rename', storage);
  const before = storage.dump();
  assert.equal(undoBoard(edited, storage, () => false), null);
  assert.deepEqual(storage.dump(), before);
  const first = undoBoard(edited, storage).board;
  const second = redoBoard(first, storage).board;
  assert.equal(second.nodes[0].title, 'New name');
  assert.equal(undoBoard(second, storage).board.nodes[0].title, 'A');
});
