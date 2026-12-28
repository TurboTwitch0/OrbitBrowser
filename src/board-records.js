// The home search can inspect board records without loading the Canvas editor,
// image decoding, geometry or the history store.
export const BOARD_STORE = 'orbit.boards.v1';
export const MAX_NODES = 600;
export const MAX_TASKS = 24;
export const NODE_KINDS = Object.freeze(['note', 'sticky', 'task', 'website', 'image', 'text', 'frame']);
export const BOARD_ID = /^board-[\w-]{4,80}$/;
export const NODE_ID = /^node-[\w-]{4,80}$/;
export const TASK_ID = /^task-[\w-]{4,60}$/;
