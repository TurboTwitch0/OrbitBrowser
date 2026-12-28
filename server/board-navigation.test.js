import test from 'node:test';
import assert from 'node:assert/strict';
import { boardToMarkdown, boardToSvg, createNode, emptyBoard, normalizeBoard } from '../src/board-system.js';
import { boardMap, findBoardItems, revealBoardItem } from '../src/board-navigation.js';

test('Canvas keeps legacy addresses intact without publishing credential links in previews or exports', () => {
  const board = emptyBoard();
  board.nodes = [
    createNode('website', { title: 'Old link', url: 'https://example.org/view?token=hidden' }),
    createNode('website', { title: 'Public', url: 'https://example.org/fern_(plant)' }),
  ];
  const saved = normalizeBoard(board);
  assert.equal(saved.nodes[0].url, board.nodes[0].url);
  assert.equal(findBoardItems(saved.nodes, 'hidden').length, 0);
  assert.doesNotMatch(boardToMarkdown(saved), /token=hidden/);
  assert.doesNotMatch(boardToSvg(saved), /token=hidden/);
  assert.match(boardToMarkdown(saved), /\(https:\/\/example\.org\/fern_%28plant%29\)/);
});

test('board search ranks titles first and finds card details, URLs, frames and incomplete tasks', () => {
  const items = [
    createNode('note', { title: 'Notes', text: 'x'.repeat(500) + ' Our café schedule' }),
    createNode('frame', { title: 'Café schedule' }),
    createNode('website', { title: 'Source', url: 'https://example.org/itinerary' }),
    createNode('task', { title: 'Shopping', tasks: [{ title: 'Mint tea', done: true }, { title: 'Lemon juice' }] }),
    createNode('image', { title: 'Photo', imageUrl: 'https://example.net/private-preview' }),
  ];
  const found = findBoardItems(items, 'Cafe SCHEDULE');
  assert.deepEqual(found.map(row => row.node.title), ['Café schedule', 'Notes']);
  assert.match(found[1].detail, /café schedule/);
  assert.equal(findBoardItems(items, 'scheudle')[0].node.kind, 'frame');
  assert.equal(findBoardItems(items, 'itinerary')[0].node.kind, 'website');
  assert.equal(findBoardItems(items, 'private-preview').length, 0);
  assert.equal(findBoardItems(items, 'shopping lemon', true)[0].detail, 'Lemon juice');
  assert.equal(findBoardItems(items, 'mint tea', true).length, 0);
  assert.equal(findBoardItems(items, '', true).length, 1);
  assert.equal(findBoardItems(items, '   ').length, items.length);
});

test('jumping to a remote item restores readable zoom and selecting an already visible one preserves position', () => {
  const node = { x: -48000, y: 1800, w: 200, h: 170 };
  const area = { width: 340, height: 300 };
  const view = revealBoardItem(node, { x: 0, y: 0, zoom: 0.12 }, area, true);
  assert.equal(view.zoom, 1);
  assert.equal(view.x + node.x + 100, 170);
  assert.equal(view.y + node.y + 85, 150);
  assert.equal(revealBoardItem(node, view, area), view);
  const smaller = revealBoardItem(node, view, { ...area, height: 160 });
  assert.ok(smaller.zoom < view.zoom);
  assert.ok(smaller.y + (node.y + node.h) * smaller.zoom <= 149);
});

test('the map hides while everything fits and clicks invert its actual scale on large and offset boards', () => {
  const one = createNode('note', { x: 20, y: 40 });
  const view = { x: 0, y: 0, zoom: 1 };
  const size = { width: 700, height: 400 };
  assert.equal(boardMap([one], view, size), null);
  assert.equal(boardMap([], view, size), null);
  for (const [x, y] of [[-44000, 55], [5, 50000], [1250, -160]]) {
    const distant = createNode('task', { x, y });
    const map = boardMap([one, distant], view, size);
    const card = map.cards[1];
    const hit = map.point((card.x + card.w / 2) / 156, (card.y + card.h / 2) / 96);
    assert.ok(Math.abs(hit.x - x - distant.w / 2) < 0.001);
    assert.ok(Math.abs(hit.y - y - distant.h / 2) < 0.001);
    assert.ok(map.viewport.x >= 0 && map.viewport.y >= 0);
  }
});
