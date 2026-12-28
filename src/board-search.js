import { BOARD_STORE, BOARD_ID, NODE_ID, TASK_ID, NODE_KINDS, MAX_NODES, MAX_TASKS, recordId } from './board-records.js';
import { hasCredentials } from './private-input.js';

const safe = (value, max) => typeof value === 'string' && !hasCredentials(value)
  ? value.slice(0, max).trim() : '';

// A burst of keystrokes should only parse and sanitize a large board once.
// Check the actual stored string on every read, including same-window edits.
let recent;
let expire;
export function clearBoardSearch() {
  clearTimeout(expire);
  recent = undefined;
}

// Called only for a Canvas filter. Board data is workspace-wide. Never
// index attachment addresses, undo snapshots, hidden metadata or image data.
export function boardDocuments(kind) {
  let raw, state;
  try {
    raw = localStorage.getItem(BOARD_STORE);
    if (raw && recent?.kind === kind && raw === recent.raw) return recent.docs;
    clearBoardSearch();
    state = JSON.parse(raw);
  } catch {
    clearBoardSearch();
    return [];
  }
  if (!Array.isArray(state?.boards) || state.version != null && state.version !== 1) return [];
  const docs = [];
  for (const board of state.boards) {
    const title = safe(board?.title, 80);
    if (!title || typeof board.id !== 'string' || !BOARD_ID.test(board.id) || !Array.isArray(board.nodes)) continue;
    const common = { type: 'board', boardId: board.id, boardTitle: title,
      updatedAt: Number.isFinite(board.updatedAt) ? board.updatedAt : 0 };
    if (kind === 'board' || kind === 'canvas') {
      docs.push({ ...common, kind: 'board', id: board.id, title, text: '', count: board.nodes.length });
      if (kind === 'board') continue;
    }
    for (const node of board.nodes.slice(0, MAX_NODES)) {
      if (typeof node?.id !== 'string' || !NODE_ID.test(node.id) || !NODE_KINDS.includes(node.kind)) continue;
      const name = safe(node.title, 120);
      if (!name) continue;
      const shared = { ...common, nodeId: node.id, folder: title };
      const tasks = node.kind === 'task' && Array.isArray(node.tasks)
        ? node.tasks.slice(0, MAX_TASKS).map((task, i) => task && task.id == null ?
          { ...task, id: recordId(node.tasks, i, 'task') } : task)
          .filter(task => typeof task?.id === 'string' && TASK_ID.test(task.id)) : [];
      if (kind === 'task') {
        for (const task of tasks) {
          const taskTitle = safe(task?.title ?? task?.text, 180);
          if (!taskTitle || task.done === true) continue;
          docs.push({ ...shared, id: board.id + ':' + node.id + ':' + task.id, taskId: task.id,
            kind, title: taskTitle, text: name });
        }
      } else {
        const text = [safe(node.text, 4000), ...tasks.map(task => safe(task?.title ?? task?.text, 180))].filter(Boolean).join('\n');
        docs.push({ ...shared, id: board.id + ':' + node.id, kind: 'card', title: name, text });
      }
    }
  }
  if (raw.length <= 1_500_000 && docs.length <= 5000) {
    recent = { kind, raw, docs };
    expire = setTimeout(clearBoardSearch, 5000);
    expire.unref?.();
  }
  return docs;
}
