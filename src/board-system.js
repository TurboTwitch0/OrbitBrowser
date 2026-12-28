import { BOARD_STORE, BOARD_ID, NODE_ID, TASK_ID, EDGE_ID, MAX_NODES, MAX_EDGES, MAX_TASKS, NODE_KINDS,
  recordId, validBoardRecord, validBoardStore } from './board-records.js';
export { BOARD_STORE, MAX_NODES, MAX_EDGES, NODE_KINDS } from './board-records.js';
import { parseWikiLinks } from './note-system.js';
import { publicAddress } from './state.js';

// Local-first visual board engine. The React studio is only a view: every
// layout, edit, export and history step is a pure function here, so it can be
// tested without a browser.
export const BOARD_HISTORY_STORE = 'orbit.board-history.v1';
export const BOARD_VIEW_STORE = 'orbit.board-view.v1';
export const GRID = 8;
export const HISTORY_LIMIT = 40;

export const NODE_COLORS = Object.freeze(['peach', 'mint', 'sky', 'lilac', 'rose', 'sand', 'slate']);
const KINDS = new Set(NODE_KINDS);
const COLORS = new Set(NODE_COLORS);
const SIZES = {
  note: [230, 158], sticky: [204, 158], task: [230, 206], website: [246, 158],
  image: [246, 206], text: [230, 120], frame: [520, 360],
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const number = (value, min, max, fallback = 0) => Number.isFinite(Number(value))
  ? clamp(Number(value), min, max) : fallback;
const text = (value, limit) => String(value ?? '').replace(/\u0000/g, '').slice(0, limit);
const oneLine = (value, limit) => text(value, limit).replace(/\s+/g, ' ').trim();
// Preserve old http(s) values when editing another card. Preview, navigation,
// search and export each require the stricter public address check.
const storedUrl = value => {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.slice(0, 2048) : '';
  } catch {
    return '';
  }
};

export function boardId() {
  return 'board-' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 12));
}

function newId(prefix) {
  return prefix + '-' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 10));
}

export function emptyBoard({ title = 'Untitled board' } = {}) {
  const now = Date.now();
  return {
    id: boardId(), version: 1, title: oneLine(title, 80) || 'Untitled board',
    createdAt: now, updatedAt: now, nodes: [], edges: [],
  };
}

export function createNode(kind = 'sticky', values = {}) {
  const safeKind = KINDS.has(kind) ? kind : 'sticky';
  const [width, height] = SIZES[safeKind];
  const node = {
    id: typeof values.id === 'string' && NODE_ID.test(values.id) ? values.id : newId('node'),
    kind: safeKind,
    x: Math.round(number(values.x, -50000, 50000, 0)),
    y: Math.round(number(values.y, -50000, 50000, 0)),
    w: Math.round(number(values.w, 120, 1600, width)),
    h: Math.round(number(values.h, 70, 1200, height)),
    title: oneLine(values.title, 120),
    text: text(values.text, 4000),
    color: COLORS.has(values.color) ? values.color : 'peach',
    url: storedUrl(values.url),
    imageUrl: storedUrl(values.imageUrl),
    noteId: typeof values.noteId === 'string' && /^note-[a-f0-9-]{36}$/.test(values.noteId) ? values.noteId : '',
    sourceId: typeof values.sourceId === 'string' ? oneLine(values.sourceId, 120) : '',
    frameId: typeof values.frameId === 'string' && NODE_ID.test(values.frameId) ? values.frameId : '',
    collapsed: values.collapsed === true,
    tasks: normalizeTasks(values.tasks),
  };
  if (!node.title) node.title = safeKind === 'sticky' ? 'Sticky note' : safeKind === 'task' ? 'Task list'
    : safeKind === 'website' ? node.url ? new URL(node.url).hostname : 'Website' : safeKind === 'frame' ? 'Frame' : 'Card';
  return node;
}

export function normalizeTasks(tasks) {
  if (!Array.isArray(tasks)) return [];
  return tasks.slice(0, MAX_TASKS).flatMap((task, index) => {
    const title = oneLine(task?.title ?? task?.text, 180);
    if (!title) return [];
    const id = recordId(tasks, index, 'task');
    return [{ id: typeof id === 'string' && TASK_ID.test(id) ? id : newId('task'),
      title, done: task.done === true }];
  });
}

export function createTask(values = {}) {
  return { id: newId('task'), title: oneLine(values.title, 180), done: values.done === true };
}

export function createEdge(board, from, to, values = {}) {
  const ids = new Set((board?.nodes || []).map(node => node.id));
  if (!ids.has(from) || !ids.has(to) || from === to) return null;
  const existing = (board.edges || []).some(edge => edge.from === from && edge.to === to);
  if (existing || (board.edges || []).length >= MAX_EDGES) return null;
  return {
    id: typeof values.id === 'string' && EDGE_ID.test(values.id) ? values.id : newId('edge'),
    from, to, label: oneLine(values.label, 80), arrow: values.arrow !== false,
    color: COLORS.has(values.color) ? values.color : 'slate',
  };
}

export function normalizeNode(node) {
  if (!node || typeof node !== 'object' || !KINDS.has(node.kind)) return null;
  if (typeof node.id !== 'string' || !NODE_ID.test(node.id)) return null;
  return createNode(node.kind, { ...node, tasks: normalizeTasks(node.tasks) });
}

export function normalizeEdge(edge, nodes) {
  if (!edge || typeof edge !== 'object' || typeof edge.from !== 'string' || typeof edge.to !== 'string') return null;
  if (!nodes.has(edge.from) || !nodes.has(edge.to) || edge.from === edge.to) return null;
  return {
    id: typeof edge.id === 'string' && EDGE_ID.test(edge.id) ? edge.id : newId('edge'),
    from: edge.from, to: edge.to, label: oneLine(edge.label, 80), arrow: edge.arrow !== false,
    color: COLORS.has(edge.color) ? edge.color : 'slate',
  };
}

export function normalizeBoard(input) {
  if (!input || typeof input !== 'object') return null;
  const nodes = Array.isArray(input.nodes) ? input.nodes.slice(0, MAX_NODES).map(normalizeNode).filter(Boolean) : [];
  const ids = new Set(nodes.map(node => node.id));
  const edges = Array.isArray(input.edges) ? input.edges.slice(0, MAX_EDGES).map((edge, i) =>
    normalizeEdge(edge && edge.id == null ? { ...edge, id: recordId(input.edges, i, 'edge') } : edge, ids)).filter(Boolean) : [];
  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const node of nodes) {
    if (node.frameId && (!byId.has(node.frameId) || byId.get(node.frameId)?.kind !== 'frame')) node.frameId = '';
  }
  const clean = {
    id: typeof input.id === 'string' && BOARD_ID.test(input.id) ? input.id : boardId(),
    version: 1, title: oneLine(input.title, 80) || 'Untitled board',
    createdAt: number(input.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    updatedAt: number(input.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    nodes, edges,
  };
  return recomputeFrames(clean);
}

export function readJson(storage, key, fallback) {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return fallback;
    const value = JSON.parse(raw);
    return value ?? fallback;
  } catch { return fallback; }
}

export function writeJson(storage, key, value) {
  try {
    return Boolean(storage) && storage.setItem(key, JSON.stringify(value)) !== false;
  } catch { return false; }
}

// Only for a damaged board's read-only source. Give every visible item its
// own editing target in the preview and any copy. The first occurrence keeps
// the old ID so existing connections still have a destination.
function distinguishDuplicates(items, prefix) {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) item.id = newId(prefix);
    seen.add(item.id);
  }
}

export function loadBoardState(storage = globalThis.localStorage) {
  const raw = readJson(storage, BOARD_STORE, null);
  const incomplete = new Set();
  const seen = new Set();
  const boards = Array.isArray(raw?.boards) ? raw.boards.map(item => {
    const board = normalizeBoard(item);
    if (board && (!validBoardRecord(item) || seen.has(board.id) || (raw.version != null && raw.version !== 1))) {
      incomplete.add(board.id);
      distinguishDuplicates(board.nodes, 'node');
      distinguishDuplicates(board.edges, 'edge');
      for (const card of board.nodes) distinguishDuplicates(card.tasks, 'task');
    }
    if (board) seen.add(board.id);
    return board;
  }).filter(Boolean) : [];
  const activeId = boards.some(board => board.id === raw?.activeId) ? raw.activeId : boards[0]?.id || '';
  return { version: 1, boards, activeId, ...(incomplete.size && { incomplete }) };
}

export function saveBoardState(state, storage = globalThis.localStorage) {
  if (state?.incomplete?.size || !validBoardStore(state)) return false;
  const boards = state.boards.map(normalizeBoard).filter(Boolean);
  return writeJson(storage, BOARD_STORE, { version: 1, boards, activeId: state?.activeId || boards[0]?.id || '' });
}

export function upsertBoard(state, board, { activate = true } = {}) {
  const clean = normalizeBoard(board);
  if (!clean) return state;
  const boards = (state.boards || []).filter(item => item.id !== clean.id).concat(clean);
  return { version: 1, boards, activeId: activate ? clean.id : state.activeId };
}

export function removeBoard(state, id) {
  const boards = (state.boards || []).filter(board => board.id !== id);
  return { version: 1, boards, activeId: state.activeId === id ? boards[0]?.id || '' : state.activeId };
}

// Keep untouched records byte-for-byte when possible. In particular, a parse
// failure must never turn an existing workspace into a new one-board store.
function storedBoards(storage) {
  const raw = storage.getItem(BOARD_STORE);
  if (raw === null) return { version: 1, boards: [], activeId: '' };
  const state = JSON.parse(raw);
  if (!Array.isArray(state?.boards) || (state.version != null && state.version !== 1)) throw new Error('Unreadable board data');
  return state;
}

export function sameBoard(a, b) {
  return a === b || Boolean(a && b && a.id === b.id && a.title === b.title &&
    JSON.stringify(a.nodes) === JSON.stringify(b.nodes) && JSON.stringify(a.edges) === JSON.stringify(b.edges));
}

// Compare the particular board the editor loaded, not just a timestamp or
// active tab. Edits to other boards in another window must survive this save.
export function saveBoardEdit(board, expected, storage = globalThis.localStorage) {
  try {
    const state = storedBoards(storage);
    const index = state.boards.findIndex(item => item?.id === board.id);
    const existing = index >= 0 ? state.boards[index] : null;
    if (existing && (!validBoardRecord(existing) || state.boards.some((item, i) => i !== index && item?.id === board.id))) {
      return { status: 'incomplete' };
    }
    if (!sameBoard(existing && normalizeBoard(existing), expected)) return { status: 'conflict' };
    if (!validBoardRecord(board)) return { status: 'error' };
    const clean = normalizeBoard(board);
    if (!clean || clean.id !== board.id || clean.nodes.length !== board.nodes.length ||
        clean.edges.length !== board.edges.length) return { status: 'error' };
    if (index < 0) state.boards.push(clean);
    else state.boards[index] = clean;
    state.activeId = clean.id;
    if (!writeJson(storage, BOARD_STORE, state)) return { status: 'error' };
    return { status: 'saved', board: clean, state };
  } catch {
    return { status: 'error' };
  }
}

export function activateBoard(id, storage = globalThis.localStorage) {
  try {
    const state = storedBoards(storage);
    if (!state.boards.some(board => board?.id === id)) return false;
    return writeJson(storage, BOARD_STORE, { ...state, activeId: id });
  } catch {
    return false;
  }
}

export function saveNewBoard(board, storage = globalThis.localStorage) {
  return saveBoardEdit(board, null, storage).state || null;
}

export function newBoardState({ title = 'Untitled board', template = 'blank' } = {}) {
  const board = applyTemplate(template, emptyBoard({ title }));
  return { board, state: upsertBoard(loadBoardState(), board) };
}

export function allNodeIds(board) {
  return (board?.nodes || []).map(node => node.id);
}

export function frameChildren(board, frameId) {
  return (board?.nodes || []).filter(node => node.frameId === frameId);
}

export function recomputeFrames(board) {
  const nodes = board.nodes.map(node => ({ ...node }));
  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const frame of nodes.filter(node => node.kind === 'frame')) {
    const children = nodes.filter(node => node.frameId === frame.id && node.id !== frame.id);
    if (!children.length) continue;
    const left = Math.min(...children.map(node => node.x)) - 28;
    const top = Math.min(...children.map(node => node.y)) - 68;
    const right = Math.max(...children.map(node => node.x + node.w)) + 28;
    const bottom = Math.max(...children.map(node => node.y + node.h)) + 28;
    frame.x = Math.round(left); frame.y = Math.round(top);
    frame.w = Math.round(right - left); frame.h = Math.round(bottom - top);
  }
  for (const node of nodes) if (node.frameId && !byId.has(node.frameId)) node.frameId = '';
  return { ...board, nodes };
}

export function addNode(board, kind, values = {}) {
  if (!board || board.nodes.length >= MAX_NODES) return { board, node: null, error: 'This board is full. Remove a card or make a new board.' };
  const node = createNode(kind, values);
  return { board: { ...board, nodes: [...board.nodes, node] }, node, error: '' };
}

export function updateNode(board, id, patch) {
  let changed = false;
  const nodes = board.nodes.map(node => {
    if (node.id !== id) return node;
    changed = true;
    return createNode(node.kind, { ...node, ...patch, id: node.id });
  });
  return changed ? recomputeFrames({ ...board, nodes }) : board;
}

export function updateNodes(board, ids, patch) {
  const set = new Set(ids);
  return recomputeFrames({ ...board, nodes: board.nodes.map(node => set.has(node.id) ? createNode(node.kind, { ...node, ...patch, id: node.id }) : node) });
}

export function removeNodes(board, ids) {
  const remove = new Set(ids);
  for (const node of board.nodes) if (node.kind === 'frame' && remove.has(node.id)) {
    for (const child of board.nodes) if (child.frameId === node.id) remove.add(child.id);
  }
  return {
    ...board,
    nodes: board.nodes.filter(node => !remove.has(node.id)),
    edges: board.edges.filter(edge => !remove.has(edge.from) && !remove.has(edge.to)),
  };
}

export function removeEdges(board, ids) {
  const remove = new Set(ids);
  return { ...board, edges: board.edges.filter(edge => !remove.has(edge.id)) };
}

export function updateEdge(board, id, patch) {
  return { ...board, edges: board.edges.map(edge => edge.id === id ? {
    ...edge, label: oneLine(patch.label ?? edge.label, 80), arrow: patch.arrow ?? edge.arrow,
    color: COLORS.has(patch.color) ? patch.color : edge.color,
  } : edge) };
}

export function connectNodes(board, from, to, values = {}) {
  const edge = createEdge(board, from, to, values);
  return edge ? { board: { ...board, edges: [...board.edges, edge] }, edge } : { board, edge: null };
}

export function groupNodes(board, ids) {
  if (board.nodes.length >= MAX_NODES) return { board, frame: null, error: 'No space for a frame. Remove a card first.' };
  const chosen = board.nodes.filter(node => ids.includes(node.id) && node.kind !== 'frame');
  if (chosen.length < 1) return { board, frame: null };
  const left = Math.min(...chosen.map(node => node.x)) - 34;
  const top = Math.min(...chosen.map(node => node.y)) - 74;
  const right = Math.max(...chosen.map(node => node.x + node.w)) + 34;
  const bottom = Math.max(...chosen.map(node => node.y + node.h)) + 34;
  const frame = createNode('frame', { x: left, y: top, w: right - left, h: bottom - top, title: 'Group', color: 'slate' });
  const set = new Set(chosen.map(node => node.id));
  return {
    board: { ...board, nodes: [{ ...frame }, ...board.nodes.map(node => set.has(node.id) ? { ...node, frameId: frame.id } : node)] },
    frame,
  };
}

export function ungroupNodes(board, ids) {
  const frames = new Set(board.nodes.filter(node => ids.includes(node.id) && node.kind === 'frame').map(node => node.id));
  if (!frames.size) return board;
  return { ...board, nodes: board.nodes.filter(node => !frames.has(node.id)).map(node => frames.has(node.frameId) ? { ...node, frameId: '' } : node) };
}

export function duplicateSelection(board, ids) {
  const chosen = board.nodes.filter(node => ids.includes(node.id));
  if (!chosen.length) return { board, ids: [] };
  if (board.nodes.length + chosen.length > MAX_NODES) {
    return { board, ids: [], error: 'Not enough space to duplicate those cards.' };
  }
  const map = new Map();
  const copies = chosen.map(node => {
    const copy = { ...node, id: newId('node'), x: node.x + 28, y: node.y + 28,
      tasks: node.tasks.map(task => ({ ...task, id: newId('task') })) };
    map.set(node.id, copy.id);
    return copy;
  });
  for (const copy of copies) if (copy.frameId && map.has(copy.frameId)) copy.frameId = map.get(copy.frameId);
  const edges = board.edges.filter(edge => map.has(edge.from) && map.has(edge.to)).map(edge => ({
    ...edge, id: newId('edge'), from: map.get(edge.from), to: map.get(edge.to),
  }));
  if (board.edges.length + edges.length > MAX_EDGES) {
    return { board, ids: [], error: 'Not enough space to duplicate those connections.' };
  }
  return { board: { ...board, nodes: [...board.nodes, ...copies], edges: [...board.edges, ...edges] }, ids: copies.map(node => node.id) };
}

export function moveNodes(board, ids, dx, dy, { grid = GRID } = {}) {
  const set = new Set(ids);
  const snap = value => Math.round(value / grid) * grid;
  return recomputeFrames({ ...board, nodes: board.nodes.map(node => set.has(node.id)
    ? { ...node, x: snap(node.x + dx), y: snap(node.y + dy) } : node) });
}

export function moveFrameWithChildren(board, frameId, dx, dy, { grid = GRID } = {}) {
  const ids = [frameId, ...frameChildren(board, frameId).map(node => node.id)];
  return moveNodes(board, ids, dx, dy, { grid });
}

export function taskCounts(board) {
  return (board?.nodes || []).reduce((total, node) => ({
    total: total.total + node.tasks.length,
    done: total.done + node.tasks.filter(task => task.done).length,
  }), { total: 0, done: 0 });
}

export function nodeBounds(nodes, { includeFrames = true } = {}) {
  const list = (nodes || []).filter(node => includeFrames || node.kind !== 'frame');
  if (!list.length) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  const left = Math.min(...list.map(node => node.x));
  const top = Math.min(...list.map(node => node.y));
  const right = Math.max(...list.map(node => node.x + node.w));
  const bottom = Math.max(...list.map(node => node.y + node.h));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

// The inspector overlays the viewport. Only a side panel reduces the
// horizontal area. A phone's bottom sheet must not shift the board left.
export function fitBoardView(nodes, {
  width, height, inspectorWidth = 0, sidePanel = width > 640, readable = false,
}) {
  const available = Math.max(1, width - (sidePanel ? Math.max(0, inspectorWidth) : 0));
  const center = { x: available / 2, y: height / 2 };
  if (!nodes?.length) return { ...center, zoom: 1 };

  const bounds = nodeBounds(nodes);
  const padding = height < 300 ? 12 : !readable && width <= 640 ? 32 : 80;
  const fit = Math.min(
    (available - 48) / (bounds.width + padding * 2),
    (height - (height < 300 ? 16 : 48)) / (bounds.height + padding * 2),
  );
  // Start a small screen at the first cards. Explicit Fit still shows the board.
  const startAtCorner = readable && width <= 640 && !(sidePanel && inspectorWidth);
  const zoom = clamp(fit, startAtCorner ? 0.72 : 0.12, 1.4);
  return {
    zoom,
    x: startAtCorner ? 8 - (bounds.left - padding) * zoom : center.x - (bounds.left + bounds.width / 2) * zoom,
    y: startAtCorner ? 8 - (bounds.top - padding) * zoom : center.y - (bounds.top + bounds.height / 2) * zoom,
  };
}

export function nodeCenter(node) {
  return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
}

function overlapArea(a, b, gap = 0) {
  const width = Math.min(a.x + a.w + gap, b.x + b.w + gap) - Math.max(a.x - gap, b.x - gap);
  const height = Math.min(a.y + a.h + gap, b.y + b.h + gap) - Math.max(a.y - gap, b.y - gap);
  return width > 0 && height > 0 ? width * height : 0;
}

export function overlapScore(board, gap = 0) {
  const nodes = (board?.nodes || []).filter(node => node.kind !== 'frame');
  let score = 0;
  for (let index = 0; index < nodes.length; index++) {
    for (let other = index + 1; other < nodes.length; other++) score += overlapArea(nodes[index], nodes[other], gap);
  }
  return score;
}

// Push overlapping cards apart along their shortest axis. A real grid snap
// keeps the result tidy, and frames are recomputed after the moves.
export function declutter(board, { gap = 22, attempts = 28, grid = GRID } = {}) {
  const nodes = board.nodes.map(node => ({ ...node }));
  const cards = nodes.filter(node => node.kind !== 'frame');
  const snap = value => Math.round(value / grid) * grid;
  for (let round = 0; round < attempts; round++) {
    let moved = false;
    for (let index = 0; index < cards.length; index++) {
      for (let other = index + 1; other < cards.length; other++) {
        const a = cards[index];
        const b = cards[other];
        if (!overlapArea(a, b, gap)) continue;
        const overlapX = Math.min(a.x + a.w + gap, b.x + b.w + gap) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h + gap, b.y + b.h + gap) - Math.max(a.y, b.y);
        if (overlapX < overlapY) {
          const push = Math.ceil((overlapX + grid) / grid / 2) * grid;
          if (a.x <= b.x) { a.x = snap(a.x - push); b.x = snap(b.x + push); }
          else { a.x = snap(a.x + push); b.x = snap(b.x - push); }
        } else {
          const push = Math.ceil((overlapY + grid) / grid / 2) * grid;
          if (a.y <= b.y) { a.y = snap(a.y - push); b.y = snap(b.y + push); }
          else { a.y = snap(a.y + push); b.y = snap(b.y - push); }
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const node of cards) {
    node.x = snap(node.x);
    node.y = snap(node.y);
  }
  return recomputeFrames({ ...board, nodes });
}

function orderLevels(board, levels) {
  const incoming = new Map();
  for (const edge of board.edges) {
    if (!incoming.has(edge.to)) incoming.set(edge.to, []);
    incoming.get(edge.to).push(edge.from);
  }
  const position = new Map();
  const order = new Map();
  for (const [index, level] of levels.entries()) {
    for (const node of level) position.set(node, { level: index, index: order.get(level)?.indexOf(node) ?? 0 });
  }
  // Barycenter ordering reduces crossings between neighbouring layers.
  for (let index = 1; index < levels.length; index++) {
    const previous = levels[index - 1];
    const previousIndex = new Map(previous.map((id, i) => [id, i]));
    levels[index].sort((a, b) => {
      const score = id => {
        const parents = (incoming.get(id) || []).filter(parent => previousIndex.has(parent));
        if (!parents.length) return previous.length;
        return parents.reduce((sum, parent) => sum + previousIndex.get(parent), 0) / parents.length;
      };
      return score(a) - score(b);
    });
  }
  return levels;
}

export function flowLayout(board, { gapX = 76, gapY = 86, direction = 'TB' } = {}) {
  const cards = board.nodes.filter(node => node.kind !== 'frame');
  if (!cards.length) return board;
  const ids = new Set(cards.map(node => node.id));
  const out = new Map(cards.map(node => [node.id, []]));
  const degree = new Map(cards.map(node => [node.id, 0]));
  for (const edge of board.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) continue;
    out.get(edge.from).push(edge.to);
    degree.set(edge.to, degree.get(edge.to) + 1);
  }
  const levelOf = new Map();
  const queue = cards.filter(node => degree.get(node.id) === 0).map(node => node.id);
  if (!queue.length) queue.push(cards[0].id);
  for (const id of queue) levelOf.set(id, 0);
  for (let index = 0; index < queue.length && index < MAX_NODES; index++) {
    const id = queue[index];
    for (const next of out.get(id) || []) {
      const level = Math.max(levelOf.get(next) ?? 0, (levelOf.get(id) ?? 0) + 1);
      if (level !== levelOf.get(next)) {
        levelOf.set(next, level);
        queue.push(next);
      }
    }
  }
  for (const id of ids) if (!levelOf.has(id)) levelOf.set(id, 0);
  const levels = [];
  for (const id of ids) {
    const level = levelOf.get(id);
    if (!levels[level]) levels[level] = [];
    levels[level].push(id);
  }
  orderLevels(board, levels.filter(Boolean));
  const byId = new Map(cards.map(node => [node.id, node]));
  const widest = Math.max(...levels.map(level => (level?.length || 0)));
  const maxWidth = Math.max(...cards.map(node => node.w));
  let top = 0;
  levels.forEach((level, levelIndex) => {
    if (!level?.length) return;
    const rowWidth = level.length * maxWidth + (level.length - 1) * gapX;
    let left = (widest * maxWidth + (widest - 1) * gapX - rowWidth) / 2;
    let rowHeight = 0;
    for (const id of level) {
      const node = byId.get(id);
      if (!node) continue;
      if (direction === 'LR') {
        node.x = levelIndex * (maxWidth + gapX);
        node.y = left;
        left += maxWidth + gapY;
        rowHeight = Math.max(rowHeight, node.w);
      } else {
        node.x = Math.round(left);
        node.y = Math.round(top);
        left += node.w + gapX;
        rowHeight = Math.max(rowHeight, node.h);
      }
    }
    top += rowHeight + gapY;
  });
  return recomputeFrames({ ...board, nodes: board.nodes.map(node => byId.get(node.id) || node) });
}

export function mindMapLayout(board, { rootId = '' } = {}) {
  const cards = board.nodes.filter(node => node.kind !== 'frame');
  if (!cards.length) return board;
  const ids = new Set(cards.map(node => node.id));
  const links = new Map(cards.map(node => [node.id, []]));
  for (const edge of board.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) continue;
    links.get(edge.from).push(edge.to);
    links.get(edge.to).push(edge.from);
  }
  const root = cards.find(node => node.id === rootId) ||
    cards.slice().sort((a, b) => links.get(b.id).length - links.get(a.id).length)[0];
  const children = cards.filter(node => node.id !== root.id);
  const rings = [[], [], []];
  children.forEach((node, index) => rings[Math.min(2, Math.floor(index / Math.max(6, Math.ceil(children.length / 3))))].push(node));
  const byId = new Map(cards.map(node => [node.id, node]));
  const rootNode = byId.get(root.id);
  rootNode.x = 0; rootNode.y = 0;
  const placeRing = (ring, radius, start = -Math.PI / 2) => {
    ring.forEach((node, index) => {
      const angle = start + (index / Math.max(1, ring.length)) * Math.PI * 2;
      node.x = Math.round(Math.cos(angle) * radius - node.w / 2);
      node.y = Math.round(Math.sin(angle) * radius - node.h / 2);
    });
  };
  if (rings[0].length) placeRing(rings[0], Math.max(320, (rootNode.w + rings[0][0].w) / 2 + 120));
  if (rings[1].length) placeRing(rings[1], 680, -Math.PI / 2 + 0.3);
  if (rings[2].length) placeRing(rings[2], 1020, -Math.PI / 2 + 0.2);
  return recomputeFrames({ ...board, nodes: board.nodes.map(node => byId.get(node.id) || node) });
}

export function gridLayout(board, { gap = 34 } = {}) {
  const cards = board.nodes.filter(node => node.kind !== 'frame');
  if (!cards.length) return board;
  const columns = Math.max(1, Math.ceil(Math.sqrt(cards.length)));
  const byId = new Map(cards.map(node => [node.id, node]));
  let x = 0; let y = 0; let rowHeight = 0;
  cards.forEach((node, index) => {
    if (index && index % columns === 0) { x = 0; y += rowHeight + gap; rowHeight = 0; }
    node.x = Math.round(x); node.y = Math.round(y);
    x += node.w + gap;
    rowHeight = Math.max(rowHeight, node.h);
  });
  return recomputeFrames({ ...board, nodes: board.nodes.map(node => byId.get(node.id) || node) });
}

export function edgeCrossings(board) {
  const nodes = new Map(board.nodes.map(node => [node.id, node]));
  const lines = board.edges.map(edge => {
    const a = nodes.get(edge.from); const b = nodes.get(edge.to);
    return a && b ? [nodeCenter(a).x, nodeCenter(a).y, nodeCenter(b).x, nodeCenter(b).y] : null;
  }).filter(Boolean);
  const cross = (a, b) => {
    const [x1, y1, x2, y2] = a; const [x3, y3, x4, y4] = b;
    const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
    if (!d) return false;
    const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d;
    const u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
    return t > 0 && t < 1 && u > 0 && u < 1;
  };
  let count = 0;
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) if (cross(lines[i], lines[j])) count++;
  return count;
}

// Pick a layout that suits the shape of the board, then remove overlaps.
export function intelligentLayout(board) {
  const cards = board.nodes.filter(node => node.kind !== 'frame');
  if (!cards.length) return board;
  const degree = new Map(cards.map(node => [node.id, 0]));
  for (const edge of board.edges) {
    degree.set(edge.from, (degree.get(edge.from) || 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) || 0) + 1);
  }
  const maxDegree = Math.max(...degree.values());
  const hasEdges = board.edges.length > 0;
  let next;
  if (hasEdges && maxDegree >= Math.max(3, Math.ceil(cards.length / 4))) {
    next = mindMapLayout(board);
  } else if (hasEdges) {
    next = flowLayout(board);
    if (edgeCrossings(next) > edgeCrossings(flowLayout(board, { direction: 'LR' }))) next = flowLayout(board, { direction: 'LR' });
  } else {
    next = gridLayout(board);
  }
  return declutter(next);
}

export function loadHistory(storage = globalThis.localStorage) {
  const raw = readJson(storage, BOARD_HISTORY_STORE, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

export function saveHistory(history, storage = globalThis.localStorage) {
  return writeJson(storage, BOARD_HISTORY_STORE, history);
}

export function recordHistory(board, label = 'Change', storage = globalThis.localStorage) {
  if (!board?.id) return loadHistory(storage);
  const history = loadHistory(storage);
  const entry = Array.isArray(history[board.id]?.past) ? history[board.id] : { past: [], future: [] };
  const snapshot = { board: snapshotBoard(board), label: oneLine(label, 60), at: Date.now() };
  entry.past = [...entry.past, snapshot].slice(-HISTORY_LIMIT);
  entry.future = [];
  history[board.id] = entry;
  saveHistory(history, storage);
  return history;
}

export function snapshotBoard(board) {
  return { id: board.id, title: board.title, nodes: JSON.parse(JSON.stringify(board.nodes)), edges: JSON.parse(JSON.stringify(board.edges)) };
}

export function historyFor(boardId, storage = globalThis.localStorage) {
  const entry = loadHistory(storage)[boardId];
  return { canUndo: Boolean(entry?.past?.length), canRedo: Boolean(entry?.future?.length), count: entry?.past?.length || 0 };
}

function travelHistory(board, storage, redo, commit) {
  const history = loadHistory(storage);
  const entry = history[board.id];
  if (!Array.isArray(entry?.past) || !Array.isArray(entry.future)) return null;
  const target = redo ? entry.future.shift() : entry.past.pop();
  if (!target?.board || target.board.id !== board.id || !validBoardRecord(target.board)) return null;
  const label = oneLine(target.label, 60) || 'Change';
  const next = normalizeBoard({ ...target.board, createdAt: board.createdAt, updatedAt: Date.now() });
  // If the board write fails or conflicts, leave the stored stacks untouched.
  if (commit && !commit(next)) return null;
  const current = { board: snapshotBoard(board), label, at: Date.now() };
  if (redo) entry.past = [...entry.past, current].slice(-HISTORY_LIMIT);
  else entry.future = [current, ...entry.future].slice(0, HISTORY_LIMIT);
  const recorded = saveHistory(history, storage);
  return { board: next, label, recorded };
}

export function undoBoard(board, storage = globalThis.localStorage, commit) {
  return travelHistory(board, storage, false, commit);
}

export function redoBoard(board, storage = globalThis.localStorage, commit) {
  return travelHistory(board, storage, true, commit);
}

export function clearHistory(boardId, storage = globalThis.localStorage) {
  const history = loadHistory(storage);
  delete history[boardId];
  saveHistory(history, storage);
}

export function loadView(boardId, storage = globalThis.localStorage) {
  const views = readJson(storage, BOARD_VIEW_STORE, {});
  const view = views?.[boardId];
  return {
    x: number(view?.x, -1e7, 1e7, 0), y: number(view?.y, -1e7, 1e7, 0),
    zoom: number(view?.zoom, 0.12, 3, 1),
  };
}

export function saveView(boardId, view, storage = globalThis.localStorage) {
  const views = readJson(storage, BOARD_VIEW_STORE, {});
  views[boardId] = { x: Math.round(view.x), y: Math.round(view.y), zoom: Number(view.zoom.toFixed(3)) };
  return writeJson(storage, BOARD_VIEW_STORE, views);
}

export function mindMapTemplate(title = 'Mind map') {
  const board = emptyBoard({ title });
  const root = createNode('sticky', { x: -100, y: -70, w: 200, h: 140, title: 'Central idea', text: 'Write the idea here.', color: 'peach' });
  const branches = [
    ['Branch one', 'Add detail', -430, -230, 'mint'],
    ['Branch two', 'Add detail', 270, -230, 'sky'],
    ['Branch three', 'Add detail', -430, 170, 'lilac'],
    ['Branch four', 'Add detail', 270, 170, 'rose'],
  ].map(([heading, body, x, y, color]) => createNode('sticky', { x, y, title: heading, text: body, color }));
  board.nodes = [root, ...branches];
  board.edges = branches.map(node => createEdge(board, root.id, node.id, { arrow: true })).filter(Boolean);
  return board;
}

export function flowchartTemplate(title = 'Flowchart') {
  const board = emptyBoard({ title });
  const nodes = [
    createNode('sticky', { x: 0, y: 0, w: 200, h: 100, title: 'Start', text: 'What begins here?', color: 'mint' }),
    createNode('sticky', { x: 0, y: 170, w: 220, h: 130, title: 'Step one', text: 'Describe the first action.', color: 'sky' }),
    createNode('sticky', { x: 0, y: 370, w: 220, h: 130, title: 'Decision', text: 'Yes or no?', color: 'sand' }),
    createNode('sticky', { x: 300, y: 370, w: 220, h: 130, title: 'Next step', text: 'What happens on yes?', color: 'lilac' }),
    createNode('sticky', { x: -300, y: 370, w: 220, h: 130, title: 'Other path', text: 'What happens on no?', color: 'rose' }),
  ];
  board.nodes = nodes;
  board.edges = [
    createEdge(board, nodes[0].id, nodes[1].id),
    createEdge(board, nodes[1].id, nodes[2].id),
    createEdge(board, nodes[2].id, nodes[3].id, { label: 'Yes' }),
    createEdge(board, nodes[2].id, nodes[4].id, { label: 'No' }),
  ].filter(Boolean);
  return board;
}

export function brainstormTemplate(title = 'Brainstorm') {
  const board = emptyBoard({ title });
  const colors = ['peach', 'mint', 'sky', 'lilac', 'rose', 'sand'];
  board.nodes = ['Idea one', 'Idea two', 'Idea three', 'Idea four', 'Idea five', 'Idea six'].map((heading, index) =>
    createNode('sticky', { x: (index % 3) * 240, y: Math.floor(index / 3) * 196, title: heading, text: 'Add a thought.', color: colors[index] }));
  return gridLayout(board);
}

export function taskTemplate(title = 'Project plan') {
  const board = emptyBoard({ title });
  board.nodes = [
    createNode('task', { x: 0, y: 0, title: 'Now', tasks: [createTask({ title: 'First action' }), createTask({ title: 'Second action' })], color: 'peach' }),
    createNode('task', { x: 270, y: 0, title: 'Next', tasks: [createTask({ title: 'Plan the next step' })], color: 'sky' }),
    createNode('task', { x: 540, y: 0, title: 'Later', tasks: [createTask({ title: 'Review the result' })], color: 'mint' }),
  ];
  board.edges = [createEdge(board, board.nodes[0].id, board.nodes[1].id), createEdge(board, board.nodes[1].id, board.nodes[2].id)].filter(Boolean);
  return board;
}

export function researchTemplate(title = 'Research board') {
  const board = emptyBoard({ title });
  const aim = createNode('sticky', { x: 0, y: 0, w: 240, h: 140, title: 'Research question', text: 'What do you want to find out?', color: 'sand' });
  const questions = createNode('task', { x: -300, y: 220, title: 'Questions', tasks: [createTask({ title: 'What is known?' }), createTask({ title: 'What is missing?' })], color: 'sky' });
  const sources = createNode('website', { x: 0, y: 220, title: 'Source', url: 'https://en.wikipedia.org/', color: 'mint' });
  const findings = createNode('sticky', { x: 300, y: 220, title: 'Findings', text: 'Add only checked findings.', color: 'peach' });
  board.nodes = [aim, questions, sources, findings];
  board.edges = [createEdge(board, aim.id, questions.id), createEdge(board, aim.id, sources.id), createEdge(board, aim.id, findings.id)].filter(Boolean);
  return board;
}

export const BOARD_TEMPLATES = Object.freeze([
  { id: 'brainstorm', label: 'Brainstorm', description: 'Six sticky notes in a tidy grid.', build: () => brainstormTemplate('Brainstorm') },
  { id: 'mind', label: 'Mind map', description: 'One central idea with four branches.', build: () => mindMapTemplate('Mind map') },
  { id: 'flow', label: 'Flowchart', description: 'Start, steps and a decision path.', build: () => flowchartTemplate('Flowchart') },
  { id: 'tasks', label: 'Project plan', description: 'Task cards in a simple flow.', build: () => taskTemplate('Project plan') },
  { id: 'research', label: 'Research', description: 'Question, sources, questions and findings.', build: () => researchTemplate('Research board') },
  { id: 'kanban', label: 'Kanban', description: 'Now, next and later columns.', build: () => taskTemplate('Kanban') },
]);

export function applyTemplate(id, board = emptyBoard()) {
  const template = BOARD_TEMPLATES.find(item => item.id === id);
  if (!template) return board;
  const built = template.build();
  return { ...built, id: board.id, createdAt: board.createdAt };
}

export function boardToMarkdown(board) {
  if (!board) return '# Orbit Canvas\n';
  const lines = ['# ' + oneLine(board.title, 80), ''];
  const frames = board.nodes.filter(node => node.kind === 'frame');
  const loose = board.nodes.filter(node => node.kind !== 'frame' && !node.frameId);
  const section = node => {
    const heading = node.title || node.kind;
    if (node.kind === 'task') {
      lines.push('### ' + heading, '');
      for (const task of node.tasks) lines.push('- [' + (task.done ? 'x' : ' ') + '] ' + task.title);
      lines.push('');
      return;
    }
    lines.push('### ' + heading, '');
    const url = publicAddress(node.url)?.href;
    if (url) lines.push('[' + url + '](' + url.replaceAll('(', '%28').replaceAll(')', '%29') + ')', '');
    if (node.text) lines.push(node.text.trim(), '');
  };
  if (loose.length) { lines.push('## Cards', ''); for (const node of loose) section(node); }
  for (const frame of frames) {
    lines.push('## ' + (frame.title || 'Group'), '');
    for (const node of board.nodes.filter(item => item.frameId === frame.id)) section(node);
  }
  const byId = new Map(board.nodes.map(node => [node.id, node]));
  if (board.edges.length) {
    lines.push('## Connections', '');
    for (const edge of board.edges) {
      const from = byId.get(edge.from); const to = byId.get(edge.to);
      if (from && to) lines.push('- **' + from.title + '** ' + (edge.arrow ? '→' : '↔') + ' **' + to.title + '**' + (edge.label ? ' — ' + edge.label : ''));
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

const svgEscape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

const COLOR_HEX = {
  peach: '#f3a47f', mint: '#8fd6bf', sky: '#89bfe0', lilac: '#b7a1e2',
  rose: '#e7a1b6', sand: '#dfc48b', slate: '#98a1b8',
};

export function boardToSvg(board) {
  const nodes = board?.nodes || [];
  const bounds = nodeBounds(nodes);
  const margin = 72;
  const width = Math.max(320, Math.ceil(bounds.width + margin * 2));
  const height = Math.max(240, Math.ceil(bounds.height + margin * 2));
  const ox = margin - bounds.left; const oy = margin - bounds.top;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${svgEscape(board?.title || 'Orbit Canvas')}">`,
    '<defs><marker id="cb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#a9b2c8"/></marker></defs>',
    `<rect width="${width}" height="${height}" fill="#151725"/>`,
  ];
  const frames = nodes.filter(node => node.kind === 'frame');
  for (const frame of frames) {
    parts.push(`<rect x="${frame.x + ox}" y="${frame.y + oy}" width="${frame.w}" height="${frame.h}" rx="18" fill="#202238" fill-opacity="0.72" stroke="${COLOR_HEX[frame.color] || COLOR_HEX.slate}" stroke-opacity="0.5"/>`);
    parts.push(`<text x="${frame.x + ox + 18}" y="${frame.y + oy + 28}" fill="#d9dcec" font-family="Inter, system-ui, sans-serif" font-size="14" font-weight="600">${svgEscape(frame.title)}</text>`);
  }
  const edges = board?.edges || [];
  for (const edge of edges) {
    const from = byId.get(edge.from); const to = byId.get(edge.to);
    if (!from || !to) continue;
    const x1 = from.x + from.w + ox; const y1 = from.y + from.h / 2 + oy;
    const x2 = to.x + ox; const y2 = to.y + to.h / 2 + oy;
    const bend = Math.max(34, Math.abs(x2 - x1) / 2);
    const path = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
    parts.push(`<path d="${path}" fill="none" stroke="#a9b2c8" stroke-width="2"${edge.arrow ? ' marker-end="url(#cb-arrow)"' : ''}/>`);
    if (edge.label) parts.push(`<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 8}" text-anchor="middle" fill="#c9cee0" font-family="Inter, system-ui, sans-serif" font-size="12">${svgEscape(edge.label)}</text>`);
  }
  for (const node of nodes.filter(item => item.kind !== 'frame')) {
    const fill = COLOR_HEX[node.color] || COLOR_HEX.peach;
    parts.push(`<rect x="${node.x + ox}" y="${node.y + oy}" width="${node.w}" height="${node.h}" rx="14" fill="#25283c" stroke="${fill}" stroke-width="2"/>`);
    parts.push(`<text x="${node.x + ox + 16}" y="${node.y + oy + 28}" fill="#f4f4fb" font-family="Inter, system-ui, sans-serif" font-size="14" font-weight="700">${svgEscape(node.title.slice(0, 42))}</text>`);
    const url = publicAddress(node.url)?.href;
    if (url) parts.push(`<text x="${node.x + ox + 16}" y="${node.y + oy + 50}" fill="#9fc6dc" font-family="Inter, system-ui, sans-serif" font-size="11">${svgEscape(url.slice(0, 46))}</text>`);
    else if (node.kind === 'task') {
      node.tasks.slice(0, 4).forEach((task, index) => parts.push(`<text x="${node.x + ox + 16}" y="${node.y + oy + 52 + index * 20}" fill="#cdd2e3" font-family="Inter, system-ui, sans-serif" font-size="12">${task.done ? '☑' : '☐'} ${svgEscape(task.title.slice(0, 34))}</text>`));
    } else if (node.text) {
      node.text.split(/\r?\n/).filter(Boolean).slice(0, 3).forEach((line, index) => parts.push(`<text x="${node.x + ox + 16}" y="${node.y + oy + 52 + index * 19}" fill="#cdd2e3" font-family="Inter, system-ui, sans-serif" font-size="12">${svgEscape(line.slice(0, 38))}</text>`));
    }
  }
  parts.push('</svg>');
  return parts.join('\n');
}

export function boardFileName(board, extension) {
  const base = oneLine(board?.title || 'orbit-canvas', 60).replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, '-').toLowerCase() || 'orbit-canvas';
  return base + '.' + extension;
}

export function boardFromNotes(notes, { topic = '', max = 14 } = {}) {
  const list = Array.isArray(notes) ? notes.filter(note => typeof note?.text === 'string' && note.text.trim()) : [];
  const term = oneLine(topic, 80).toLowerCase();
  const chosen = (term ? list.filter(note => (note.title + ' ' + note.text + ' ' + (note.folder || '')).toLowerCase().includes(term)) : list)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, max);
  const board = emptyBoard({ title: term ? 'Notes · ' + topic : 'My notes' });
  if (!chosen.length) return board;
  const root = createNode('sticky', { x: 0, y: 0, w: 230, h: 140, title: term ? topic : 'My notes', text: chosen.length + ' saved notes connected here.', color: 'sand' });
  board.nodes = [root];
  const titleToId = new Map();
  const cards = chosen.map((note, index) => {
    const line = note.text.split(/\r?\n/).find(item => item.replace(/[#>*_`\-[\]]/g, '').trim()) || note.text;
    const card = createNode('note', {
      x: 420, y: (index - (chosen.length - 1) / 2) * 190, title: note.title,
      text: line.replace(/^[#>*_`\-[\]]+\s*/, '').slice(0, 220), color: ['peach', 'mint', 'sky', 'lilac'][index % 4],
      noteId: note.id,
    });
    titleToId.set(note.title.toLowerCase(), card.id);
    board.nodes.push(card);
    board.edges.push(createEdge(board, root.id, card.id));
    return card;
  });
  for (const note of chosen) {
    const source = titleToId.get(note.title.toLowerCase());
    if (!source) continue;
    for (const link of parseWikiLinks(note.text || '')) {
      const target = titleToId.get(String(link.target || '').toLowerCase());
      if (target && target !== source) board.edges.push(createEdge(board, source, target, { arrow: false }));
    }
  }
  board.edges = board.edges.filter(Boolean);
  return flowLayout(board);
}

export function boardFromTabs(spaces, { spaceId = '', max = 40 } = {}) {
  const board = emptyBoard({ title: spaceId ? 'Open tabs · ' + spaceId : 'My open tabs' });
  const all = (Array.isArray(spaces) ? spaces : []).filter(space => !spaceId || space.id === spaceId);
  let index = 0;
  for (const space of all) {
    const tabs = (space.tabs || []).filter(tab => tab?.title).slice(0, max);
    if (!tabs.length) continue;
    const frame = createNode('frame', { x: (index % 2) * 620, y: Math.floor(index / 2) * 420, w: 560, h: 320, title: space.label || 'Space', color: 'slate' });
    board.nodes.push(frame);
    tabs.forEach((tab, tabIndex) => {
      const isWeb = tab.category === 'web' || tab.url?.startsWith('http');
      const card = createNode(isWeb ? 'website' : 'note', {
        x: 40 + tabIndex * 236, y: 80, title: tab.title,
        text: (tab.excerpt || tab.text || tab.category || '').slice(0, 220),
        url: isWeb ? tab.url : '', color: ['peach', 'mint', 'sky', 'lilac'][tabIndex % 4],
        noteId: /^note-[a-f0-9-]{36}$/.test(tab.id) ? tab.id : '',
        frameId: frame.id,
      });
      board.nodes.push(card);
    });
    index++;
  }
  return recomputeFrames(gridLayout(board));
}

export function boardFromSources(sources, { topic = 'Research', plan = [] } = {}) {
  const board = emptyBoard({ title: topic ? 'Research · ' + topic : 'Research board' });
  const root = createNode('sticky', { x: 0, y: 0, w: 250, h: 140, title: topic || 'Research', text: 'Built from the sources and steps in the answer.', color: 'sand' });
  board.nodes = [root];
  const valid = (Array.isArray(sources) ? sources : []).filter(source => publicAddress(source?.url)).slice(0, 14);
  valid.forEach((source, index) => {
    const card = createNode('website', { x: 420, y: (index - (valid.length - 1) / 2) * 190, title: source.title || source.url, url: source.url, text: (source.excerpt || '').slice(0, 200), color: ['mint', 'sky', 'lilac'][index % 3] });
    board.nodes.push(card);
    board.edges.push(createEdge(board, root.id, card.id));
  });
  const steps = (Array.isArray(plan) ? plan : []).map(step => oneLine(step?.task ?? step?.title ?? step, 160)).filter(Boolean).slice(0, 10);
  if (steps.length) {
    let previous = root.id;
    steps.forEach((step, index) => {
      const card = createNode('task', { x: 0, y: 300 + index * 230, title: 'Step ' + (index + 1), tasks: [createTask({ title: step })], color: 'peach' });
      board.nodes.push(card);
      board.edges.push(createEdge(board, previous, card.id));
      previous = card.id;
    });
  }
  board.edges = board.edges.filter(Boolean);
  return flowLayout(board);
}
