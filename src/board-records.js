// The home search can inspect board records without loading the Canvas editor,
// image decoding, geometry or the history store.
export const BOARD_STORE = 'orbit.boards.v1';
export const MAX_NODES = 600;
export const MAX_EDGES = 1200;
export const MAX_TASKS = 24;
export const NODE_KINDS = Object.freeze(['note', 'sticky', 'task', 'website', 'image', 'text', 'frame']);
export const BOARD_ID = /^board-[\w-]{4,80}$/;
export const NODE_ID = /^node-[\w-]{4,80}$/;
export const TASK_ID = /^task-[\w-]{4,60}$/;
export const EDGE_ID = /^edge-[\w-]{4,80}$/;

// Old task and connection records can lack an ID. Use the same identity for
// search, display and save comparisons until an actual edit persists it.
export function recordId(items, index, prefix) {
  if (items[index]?.id != null) return items[index].id;
  const base = prefix + '-legacy-' + index;
  let id = base;
  for (let n = 1; items.some(item => item?.id === id); n++) id = base + '-' + n;
  return id;
}

function unique(ids, pattern, value) {
  if (typeof value !== 'string' || !pattern.test(value) || ids.has(value)) return false;
  ids.add(value);
  return true;
}
const fits = (value, limit) => typeof value === 'string' && value.length <= limit;

// Validate before normalizing. Silently dropping unknown cards or dangling
// connections is unsafe when replacing a board or restoring an undo snapshot.
export function validBoardRecord(board) {
  if (typeof board?.id !== 'string' || !BOARD_ID.test(board.id) || !fits(board.title, 80) ||
      (board.version != null && board.version !== 1) ||
      !Array.isArray(board.nodes) || board.nodes.length > MAX_NODES ||
      !Array.isArray(board.edges) || board.edges.length > MAX_EDGES) return false;
  const nodes = new Set();
  for (const card of board.nodes) {
    if (!unique(nodes, NODE_ID, card?.id) || !NODE_KINDS.includes(card.kind) ||
        !fits(card.title ?? '', 120) || !fits(card.text ?? '', 4000)) return false;
    if (card.tasks == null) continue;
    if (!Array.isArray(card.tasks) || card.tasks.length > MAX_TASKS) return false;
    const ids = new Set();
    for (const task of card.tasks) {
      const title = task?.title ?? task?.text;
      if (!fits(title, 180) || !title.trim() || (task.id != null && !unique(ids, TASK_ID, task.id))) return false;
    }
  }
  const edges = new Set();
  return board.edges.every(edge => nodes.has(edge?.from) && nodes.has(edge.to) && edge.from !== edge.to &&
    fits(edge.label ?? '', 80) && (edge.id == null || unique(edges, EDGE_ID, edge.id)));
}

export function validBoardStore(data) {
  const ids = new Set();
  return (data?.version == null || data.version === 1) && Array.isArray(data?.boards) &&
    data.boards.every(board => unique(ids, BOARD_ID, board?.id) && validBoardRecord(board));
}
