import { fold, matchScore } from './match.js';
import { publicAddress } from './state.js';
import { nodeBounds } from './board-system.js';

export const CARD_LABELS = {
  note: 'Note', sticky: 'Sticky', task: 'Tasks', website: 'Website', image: 'Image', text: 'Text', frame: 'Frame',
};

// Search the board data, including cards outside the rendered viewport. Don't
// include image URLs, which may contain long, private access parameters.
export function findBoardItems(nodes, query = '', openTasks = false) {
  const needle = fold(query).slice(0, 100);
  const terms = needle.split(' ').filter(Boolean);
  const items = [];
  for (const node of nodes) {
    const tasks = node.tasks?.filter(task => !openTasks || !task.done) || [];
    if (openTasks && !tasks.length) continue;
    const kind = CARD_LABELS[node.kind];
    const fields = [...tasks.map(task => task.title), node.text, node.url && publicAddress(node.url)?.href].filter(Boolean);
    const title = matchScore(node.title, needle);
    let score = title >= 80 ? title + 30 : title;
    let detail = fields[0] || kind;
    if (needle) {
      const direct = fields.find(value => fold(value).includes(needle));
      if (direct) {
        detail = direct;
        score = Math.max(score, 85);
      } else if (!title) {
        const content = fold([kind, node.title, ...fields].join(' '));
        if (!terms.every(term => content.includes(term))) continue;
        detail = fields.find(value => terms.some(term => fold(value).includes(term))) || kind;
        score = 40;
      }
    }
    const clean = detail.replace(/\s+/g, ' ').trim();
    const start = needle ? Math.max(0, fold(clean).indexOf(needle) - 22) : 0;
    items.push({ node, score, detail: (start ? '…' : '') + clean.slice(start, start + 124) });
  }
  return needle ? items.sort((a, b) => b.score - a.score) : items;
}

// Preserve a manually chosen zoom when selecting a card. A deliberate jump
// from the outline should make the destination readable even on huge boards.
export function revealBoardItem(node, view, { width, height }, jump = false) {
  if (!node || width < 48 || height < 48) return view;
  const zoom = Math.max(0.12, Math.min(
    jump ? Math.max(1, view.zoom) : view.zoom, (width - 24) / node.w, (height - 24) / node.h,
  ));
  function position(origin, start, length, available) {
    const center = available / 2 - (start + length / 2) * zoom;
    if (jump || length * zoom > available - 24) return center;
    return Math.min(available - 12 - (start + length) * zoom, Math.max(12 - start * zoom, origin));
  }
  const x = position(view.x, node.x, node.w, width);
  const y = position(view.y, node.y, node.h, height);
  return x === view.x && y === view.y && zoom === view.zoom ? view : { x, y, zoom };
}

// The map and its pointer handler share one projection. Include both the
// board and viewport so even a pan into blank space has a way back.
export function boardMap(nodes, view, { width, height }) {
  if (!width || !height || !nodes.length) return null;
  const bounds = nodeBounds(nodes);
  const x = -view.x / view.zoom, y = -view.y / view.zoom;
  const w = width / view.zoom, h = height / view.zoom;
  if (x <= bounds.left && y <= bounds.top && x + w >= bounds.right && y + h >= bounds.bottom) return null;
  const left = Math.min(bounds.left, x), top = Math.min(bounds.top, y);
  const right = Math.max(bounds.right, x + w), bottom = Math.max(bounds.bottom, y + h);
  const scale = Math.min(146 / (right - left), 86 / (bottom - top));
  const dx = 78 - (left + right) / 2 * scale;
  const dy = 48 - (top + bottom) / 2 * scale;
  function rect(item) {
    return { x: item.x * scale + dx, y: item.y * scale + dy, w: item.w * scale, h: item.h * scale };
  }
  return {
    viewport: rect({ x, y, w, h }),
    cards: nodes.filter(node => node.kind !== 'frame').map(node => ({ id: node.id, ...rect(node) })),
    point: (u, v) => ({ x: (u * 156 - dx) / scale, y: (v * 96 - dy) / scale }),
  };
}
