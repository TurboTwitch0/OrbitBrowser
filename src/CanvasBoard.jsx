import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BOARD_STORE, BOARD_TEMPLATES, GRID, NODE_COLORS, activateBoard, addNode, applyTemplate, boardFileName, boardId,
  boardToMarkdown, boardToSvg, connectNodes, createTask, duplicateSelection,
  emptyBoard, fitBoardView, groupNodes, historyFor, intelligentLayout, loadBoardState, loadView,
  moveNodes, redoBoard, recordHistory, removeEdges, removeNodes,
  sameBoard, saveBoardEdit, saveView, taskCounts, undoBoard, ungroupNodes, updateEdge, updateNode, upsertBoard,
} from './board-system.js';
import { BoardOutline } from './BoardOutline.jsx';
import { downloadText } from './backup-download.js';
import { isPrivateSession } from './privacy.js';
import { publicAddress } from './state.js';
import { CARD_LABELS as KIND_LABEL, boardMap, revealBoardItem } from './board-navigation.js';
import './canvas-board.css';

// A wide, short phone still has room for an editor beside its cards.
const usesSidePanel = () => window.matchMedia('(min-width: 641px), (min-width: 500px) and (max-height: 530px)').matches;

// A virtual keyboard can resize the workspace without moving focus. Scroll
// only the editor, leaving the board position and the text selection intact.
function revealField(field) {
  if (!field?.matches('input, textarea, select')) return;
  const fields = field.closest('.cb-fields');
  if (!fields) return;
  const box = fields.getBoundingClientRect();
  const rect = field.getBoundingClientRect();
  if (rect.top < box.top + 5 || rect.bottom > box.bottom - 5) {
    fields.scrollTop += rect.top - box.top - Math.max(5, (box.height - rect.height) / 2);
  }
}

const MIN_ZOOM = 0.12;
const MAX_ZOOM = 3;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = value => Math.round(value);

const ICONS = {
  find: 'M14.5 8.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM13 13l4.5 4.5',
  select: 'M5 3l14 8-6 1.6L10 19z',
  hand: 'M8 11V5.5a1.5 1.5 0 0 1 3 0V10m0-5.5a1.5 1.5 0 0 1 3 0V10m0-4.5a1.5 1.5 0 0 1 3 0V12m0-3a1.5 1.5 0 0 1 3 0v6.5c0 3.5-2.5 6-6 6h-2.5c-2.5 0-4.2-1.6-5.2-3.8L4 13.5a1.6 1.6 0 0 1 2.8-1.5L8 14',
  sticky: 'M4 4h16v10l-6 6H4zM14 20v-6h6',
  note: 'M5 3h9l5 5v13H5zM14 3v5h5M8 13h8M8 17h6',
  task: 'M4 5h3v3H4zM4 11h3v3H4zM4 17h3v3H4zM10 6.5h10M10 12.5h10M10 18.5h7',
  website: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M9 9.5a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z',
  frame: 'M3 5h18v14H3zM3 9h18M7 5v4',
  connect: 'M6 17l4-4m4-4 4-4M5 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm14 14a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  undo: 'M4 9a6 6 0 1 1 1 5m-1-9v4h4',
  redo: 'M20 9a6 6 0 1 0-1 5m1-9v4h-4',
  tidy: 'M4 4h7v7H4zM13 13h7v7h-7zM13 4h7M4 13v7M13 8h4v2',
  fit: 'M7 4H4v3m13-3h3v3m0 10v3h-3M4 17v3h3M9 9h6v6H9z',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  close: 'M5 5l10 10M15 5L5 15',
  trash: 'M4 6h12M7 6V4h6v2M6 6l1 11h6l1-11',
  duplicate: 'M7 7V4h9v9h-3M4 8h9v9H4z',
  group: 'M3 3h6v6H3zM11 11h6v6h-6zM3 13v4h4M17 7V3h-4',
  template: 'M3 4h14v4H3zM3 10h6v6H3zM11 10h6v6h-6z',
  export: 'M10 13V3m-4 4 4-4 4 4M3 12v5h14v-5',
  tabs: 'M3 5h6v6H3zM11 5h6v6h-6zM3 13h6v6H3zM11 13h6v6h-6z',
  zoomFit: 'M3 7V3h4M13 3h4v4M3 13v4h4m6 0h4v-4',
  chevron: 'M5 8l5 5 5-5',
};

const addTools = [
  ['sticky', 'Add sticky note', 'Sticky', 'S'], ['note', 'Add note card', 'Note', 'N'],
  ['task', 'Add task card', 'Task', 'T'], ['website', 'Add website card', 'Site', 'W'],
  ['image', 'Add image card', 'Image', 'I'], ['frame', 'Add frame', 'Frame', 'F'],
];

function Icon({ name, size = 16 }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name] || ICONS.select} /></svg>;
}

function edgeGeometry(from, to) {
  const horizontal = Math.abs((to.x + to.w / 2) - (from.x + from.w / 2)) >= Math.abs((to.y + to.h / 2) - (from.y + from.h / 2));
  if (horizontal) {
    const right = to.x + to.w / 2 >= from.x + from.w / 2;
    const x1 = right ? from.x + from.w : from.x;
    const y1 = from.y + from.h / 2;
    const x2 = right ? to.x : to.x + to.w;
    const y2 = to.y + to.h / 2;
    const bend = Math.max(40, Math.abs(x2 - x1) / 2);
    return { d: `M ${x1} ${y1} C ${x1 + (right ? bend : -bend)} ${y1}, ${x2 + (right ? -bend : bend)} ${y2}, ${x2} ${y2}`, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
  }
  const down = to.y + to.h / 2 >= from.y + from.h / 2;
  const x1 = from.x + from.w / 2;
  const y1 = down ? from.y + from.h : from.y;
  const x2 = to.x + to.w / 2;
  const y2 = down ? to.y : to.y + to.h;
  const bend = Math.max(40, Math.abs(y2 - y1) / 2);
  return { d: `M ${x1} ${y1} C ${x1} ${y1 + (down ? bend : -bend)}, ${x2} ${y2 + (down ? -bend : bend)}, ${x2} ${y2}`, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
}

function intersects(a, b) {
  return a.x < b.right && a.x + a.w > b.left && a.y < b.bottom && a.y + a.h > b.top;
}

// Restored boards can contain links chosen by somebody else. Show the host
// first. Loading one card never grants permission to another card or URL.
function ImagePreview({ url, title }) {
  const [phase, setPhase] = useState('idle');
  const address = publicAddress(url);
  useEffect(() => {
    if (phase !== 'loading') return;
    const timeout = setTimeout(() => setPhase('failed'), 15000);
    return () => clearTimeout(timeout);
  }, [phase]);

  if (!address) return <span className="cb-image-empty"><Icon name="image" size={24} />
    {url ? 'Check the image address' : 'Add an image link'}</span>;
  return <>
    {(phase === 'loading' || phase === 'ready') && <img crossOrigin="anonymous" referrerPolicy="no-referrer"
      src={address.href} alt={title} draggable="false" onLoad={() => setPhase('ready')} onError={() => setPhase('failed')} />}
    {phase !== 'ready' && <div className="cb-image-prompt">
      <span className="cb-host">{address.hostname}</span>
      {phase === 'failed' && <span role="status">Image unavailable</span>}
      <button className="cb-card-link" type="button" onClick={event => {
        event.stopPropagation();
        setPhase(phase === 'loading' ? 'idle' : 'loading');
      }}>{phase === 'loading' ? 'Cancel loading' : phase === 'failed' ? 'Retry image' : 'Load image'}</button>
    </div>}
  </>;
}

function CardAddress({ node, onSave, onOpen, onError }) {
  const [draft, setDraft] = useState(null);
  const hint = React.useId();
  const field = node.kind === 'image' ? 'imageUrl' : 'url';
  const value = draft ?? node[field];
  const address = publicAddress(value);
  const invalid = Boolean(value.trim() && !address);
  function commit() {
    if (draft == null) return;
    if (invalid) onError('Address unchanged. Use a public HTTPS link without login details or access tokens.', 'error');
    else if (node[field] !== (address?.href || '')) onSave({ [field]: address?.href || '' });
    setDraft(null);
  }
  return <>
    <label>{field === 'url' ? 'Web address' : 'Image address'}
      <input data-card-address value={value} inputMode="url" placeholder="https://" autoComplete="off" spellCheck={false}
        aria-invalid={invalid} aria-describedby={invalid || field === 'imageUrl' ? hint : undefined}
        onChange={event => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          if (event.key === 'Escape') { event.stopPropagation(); setDraft(null); }
        }} />
    </label>
    {invalid ? <p className="cb-muted" id={hint}>Use a public HTTPS address without login details or access tokens.</p>
      : field === 'imageUrl' && <p className="cb-muted" id={hint}>Choose Load image on the card to contact the image host.</p>}
    {field === 'url' && address && <button type="button" className="cb-secondary" onClick={() => onOpen?.(address.href)}>
      <Icon name="website" size={14} />Open website</button>}
  </>;
}

const NodeCard = memo(function NodeCard({ node, selected, register, onPointerDown, onDoubleClick, onOpenNote, onOpenUrl, onToggleTask, onAddTask }) {
  const label = KIND_LABEL[node.kind] || 'Card';
  const address = node.url && publicAddress(node.url);
  return <article
    ref={element => register(node.id, element)}
    className={`cb-card cb-kind-${node.kind} cb-color-${node.color}${selected ? ' is-selected' : ''}`}
    style={{ left: node.x, top: node.y, width: node.w, height: Math.max(70, node.h) }}
    data-node-id={node.id} data-kind={node.kind}
    onPointerDown={event => onPointerDown(event, node)}
    onDoubleClick={event => { event.stopPropagation(); onDoubleClick(node); }}
    tabIndex={0}
    aria-label={label + ': ' + node.title}
  >
    <header className="cb-card-head">
      <span className="cb-card-kind"><Icon name={node.kind === 'sticky' ? 'sticky' : node.kind === 'task' ? 'task' : node.kind === 'website' ? 'website' : node.kind === 'image' ? 'image' : 'note'} size={12} />{label}</span>
      <h3>{node.title}</h3>
    </header>
    {node.kind === 'task' && <div className="cb-tasks">
      {node.tasks.slice(0, 5).map(task => <label key={task.id} className={task.done ? 'is-done' : ''} onPointerDown={event => event.stopPropagation()}>
        <input type="checkbox" checked={task.done} onChange={() => onToggleTask(node.id, task.id)} aria-label={task.title} />
        <span>{task.title}</span>
      </label>)}
      {!node.tasks.length && <p className="cb-muted">No tasks yet.</p>}
      <button type="button" className="cb-card-add" onClick={event => { event.stopPropagation(); onAddTask(node.id); }}>+ Task</button>
    </div>}
    {node.kind === 'website' && <div className="cb-website">
      <p className="cb-host">{address ? address.hostname.replace(/^www\./, '') : node.url ? 'Check the address' : 'No address'}</p>
      {node.text && <p className="cb-preview">{node.text.slice(0, 120)}</p>}
      {address && <button type="button" className="cb-card-link" onClick={event => { event.stopPropagation(); onOpenUrl(address.href); }}>Open site</button>}
    </div>}
    {node.kind === 'image' && <div className="cb-image">
      <ImagePreview key={node.imageUrl} url={node.imageUrl} title={node.title} />
    </div>}
    {(['sticky', 'note', 'text'].includes(node.kind)) && <div className="cb-card-body">
      <p>{node.text || 'Double-click to edit.'}</p>
      {node.noteId && <button type="button" className="cb-card-link" onClick={event => { event.stopPropagation(); onOpenNote(node.noteId); }}>Open note</button>}
    </div>}
  </article>;
});

const NodeLayer = memo(function NodeLayer(props) {
  const { node } = props;
  if (node.kind === 'frame') return null;
  return <NodeCard {...props} />;
});

// Keep rejected edits in this tab while the user makes space or changes
// views. Never persist a conflict over the newer board in another window.
let unsaved = null;
function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = true;
}
function keepDraft(value) {
  unsaved = value;
  if (value) window.addEventListener('beforeunload', warnBeforeLeaving);
  else window.removeEventListener('beforeunload', warnBeforeLeaving);
}

// Normalization trims whitespace and drops empty tasks. Let people clear a
// field while typing and commit only valid names. Blurring restores a blank.
function NameField({ value, onEdit, onBlur, allowEmpty = false, ...props }) {
  const [draft, setDraft] = useState(null);
  return <input {...props} value={draft ?? value}
    onChange={event => {
      const text = event.target.value;
      setDraft(text);
      if (allowEmpty || text.trim()) onEdit(text);
    }}
    onBlur={() => { setDraft(null); onBlur(); }}
    onKeyDown={event => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
    }} />;
}

export function CanvasBoard({
  onSwitchTabs, onOpenNote, onOpenUrl, notify, initialTarget, onSearchBoards,
}) {
  const initialBoardId = initialTarget?.boardId;
  const boot = useMemo(() => {
    const state = loadBoardState();
    if (unsaved && unsaved.private === isPrivateSession()) {
      return { ...unsaved, state: upsertBoard(state, unsaved.board) };
    }
    if (state.boards.length) {
      const active = state.boards.find(board => board.id === initialBoardId) || state.boards.find(board => board.id === state.activeId) || state.boards[0];
      return { state, board: active, saved: active, status: state.incomplete?.has(active.id) ? 'incomplete' : 'saved' };
    }
    const board = applyTemplate('brainstorm', emptyBoard({ title: 'My first board' }));
    const result = saveBoardEdit(board, null);
    return { state: upsertBoard(state, board), board, saved: result.board || null, status: result.status };
  }, [initialBoardId]);

  const [boards, setBoards] = useState(() => boot.state.boards);
  const [board, setBoard] = useState(() => boot.board);
  const boardRef = useRef(boot.board);
  const savedRef = useRef(boot.saved);
  const [selection, setSelection] = useState([]);
  const [selectedEdge, setSelectedEdge] = useState('');
  const [view, setViewState] = useState(() => loadView(boot.board.id));
  const viewRef = useRef(view);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tool, setTool] = useState('select');
  const [connectFrom, setConnectFrom] = useState('');
  const [snap, setSnap] = useState(true);
  const [guides, setGuides] = useState(null);
  const [marquee, setMarquee] = useState(null);
  const [menu, setMenu] = useState('');
  const [menuPos, setMenuPos] = useState({ left: 8, top: 64 });
  const [inspectorOpen, setInspectorOpen] = useState(() => (globalThis.innerWidth || 800) > 760);
  const [finding, setFinding] = useState(false);
  const [saveState, setSaveState] = useState(boot.status);
  const [status, setStatus] = useState('');
  const [historyInfo, setHistoryInfo] = useState(() => historyFor(boot.board.id));
  const [zoomNotice, setZoomNotice] = useState('');

  const rootRef = useRef(null);
  const viewportRef = useRef(null);
  const inspectorRef = useRef(null);
  const findRef = useRef(null);
  const searchRef = useRef(null);
  const fitMode = useRef(null);
  const panelWidth = useRef(0);
  const adjustAfterGesture = useRef(false);
  const jumpFrame = useRef(0);
  const worldRef = useRef(null);
  const nodeEls = useRef(new Map());
  const gesture = useRef(null);
  const pointers = useRef(new Map());
  const spaceDown = useRef(false);
  const editStarted = useRef(false);
  const viewTimer = useRef(0);
  const statusTimer = useRef(0);
  const keyHandler = useRef(null);
  const keyUpHandler = useRef(null);
  const actions = useRef({});

  const selectedId = selection.length === 1 ? selection[0] : '';
  const selectedNode = useMemo(() => board.nodes.find(node => node.id === selectedId) || null, [board.nodes, selectedId]);
  const selectedEdgeNode = useMemo(() => board.edges.find(edge => edge.id === selectedEdge) || null, [board.edges, selectedEdge]);
  // A dock or tablet sidebar can leave a wide window with a narrow board.
  // Show help only when it fits. Selecting a card still opens its editor.
  const showInspector = finding || (inspectorOpen && Boolean(selectedNode || selectedEdgeNode || selection.length > 1
    || (size.width >= 900 && size.height >= 400)));
  const outline = finding || (!selection.length && !selectedEdgeNode);
  const counts = useMemo(() => taskCounts(board), [board]);
  const frameList = useMemo(() => board.nodes.filter(node => node.kind === 'frame'), [board.nodes]);

  function showMenu(name, element) {
    if (menu === name) { setMenu(''); return; }
    const rect = element?.getBoundingClientRect?.();
    const workspace = rootRef.current.getBoundingClientRect();
    const width = Math.min(268, workspace.width - 16);
    const top = Math.round(Math.min(rect.bottom + 6, Math.max(workspace.top + 4, workspace.bottom - 165)));
    setMenuPos({
      left: Math.round(clamp(rect.right - width, workspace.left + 8, workspace.right - width - 8)),
      top, width, maxHeight: Math.max(64, workspace.bottom - top - 4), overflowY: 'auto',
    });
    setMenu(name);
  }

  function say(message, kind = 'info') {
    setStatus(message);
    clearTimeout(statusTimer.current);
    statusTimer.current = setTimeout(() => setStatus(''), 3200);
    if (kind === 'error') notify?.(message, 'error');
  }

  function setView(next, { persist = true, fit = null } = {}) {
    fitMode.current = fit;
    const safe = { x: Number(next.x) || 0, y: Number(next.y) || 0, zoom: clamp(Number(next.zoom) || 1, MIN_ZOOM, MAX_ZOOM) };
    viewRef.current = safe;
    setViewState(safe);
    if (persist) {
      clearTimeout(viewTimer.current);
      viewTimer.current = setTimeout(() => saveView(boardRef.current.id, safe), 160);
    }
  }

  function acceptSave(result) {
    savedRef.current = result.board;
    boardRef.current = result.board;
    setBoard(result.board);
    setBoards(result.state.boards.filter(item => typeof item?.id === 'string' && typeof item.title === 'string'));
    setSaveState('saved');
    keepDraft(null);
  }

  function apply(next, label, { group = false } = {}) {
    // After a quota error the visible draft can differ from the last commit.
    // Undo must return to the persisted version even after leaving Canvas.
    const previous = savedRef.current;
    const updated = { ...next, updatedAt: Date.now() };
    const result = saveBoardEdit(updated, savedRef.current);
    if (result.status !== 'saved') {
      boardRef.current = updated;
      setBoard(updated);
      setSaveState(result.status);
      keepDraft({ board: updated, saved: savedRef.current, status: result.status, private: isPrivateSession() });
      return;
    }
    acceptSave(result);
    // Record the start of a typing session only on its first actual change.
    // Merely focusing a field must not erase redo history.
    if (previous && (!group || !editStarted.current)) {
      recordHistory(previous, label);
      setHistoryInfo(historyFor(updated.id));
    }
    editStarted.current = group;
    return result.board;
  }

  useEffect(() => {
    function checkOtherWindow(event) {
      if (event.key !== BOARD_STORE && event.key !== null) return;
      const state = loadBoardState();
      const current = state.boards.find(item => item.id === boardRef.current.id);
      const changed = !sameBoard(current || null, savedRef.current);
      setBoards(state.boards);
      setSaveState(status => {
        if (status === 'conflict' || status === 'error' || unsaved) return status;
        if (state.incomplete?.has(boardRef.current.id)) return 'incomplete';
        return changed ? 'stale' : 'saved';
      });
    }
    window.addEventListener('storage', checkOtherWindow);
    return () => window.removeEventListener('storage', checkOtherWindow);
  }, []);

  function saveCopy() {
    const current = boardRef.current;
    const copy = { ...current, id: boardId(), title: current.title.slice(0, 72) + ' (copy)', createdAt: Date.now(), updatedAt: Date.now() };
    const result = saveBoardEdit(copy, null);
    if (!result.board) return say('Could not save a copy. Free storage or export this board first.', 'error');
    clearTimeout(viewTimer.current);
    acceptSave(result);
    saveView(copy.id, viewRef.current);
    setHistoryInfo(historyFor(copy.id));
    editStarted.current = false;
    say('Saved a separate copy. The original board is unchanged.');
  }

  function loadLatest() {
    const current = loadBoardState().boards.find(item => item.id === boardRef.current.id);
    if (!current) return say('The original is no longer available. Save a copy to keep this board.', 'error');
    if (unsaved && !window.confirm('Discard unsaved edits in this tab and load the latest saved board?')) return;
    if (switchBoard(current.id, { discard: true })) say('Loaded the latest saved board.');
  }

  function selectNode(id, additive = false) {
    setFinding(false);
    setSelectedEdge('');
    setSelection(current => {
      if (!additive) return current.length === 1 && current[0] === id ? current : [id];
      return current.includes(id) ? current.filter(item => item !== id) : [...current, id];
    });
    editStarted.current = false;
  }

  function clearSelection() {
    setSelection([]);
    setSelectedEdge('');
    editStarted.current = false;
  }

  // Stable card props: a zoom or pan changes only the world transform, so a
  // memoized card can skip rendering. Handlers read the latest render through
  // a ref, and the node list itself does not change during a gesture.
  const registerNode = useCallback((id, element) => {
    if (element) nodeEls.current.set(id, element);
    else nodeEls.current.delete(id);
  }, []);
  const chooseFromOutline = useCallback(node => actions.current.jump?.(node), []);
  const dismissOutline = useCallback(() => actions.current.dismiss?.(), []);
  const cardPointerDown = useCallback((event, node) => actions.current.pointer?.(event, node), []);
  const cardDoubleClick = useCallback(node => actions.current.double?.(node), []);
  const cardOpenNote = useCallback(id => actions.current.note?.(id), []);
  const cardOpenUrl = useCallback(url => actions.current.url?.(url), []);
  const cardToggleTask = useCallback((nodeId, taskId) => actions.current.toggle?.(nodeId, taskId), []);
  const cardAddTask = useCallback(nodeId => actions.current.add?.(nodeId), []);

  function visibleArea() {
    const viewport = viewportRef.current;
    const rect = viewport.getBoundingClientRect();
    const panel = inspectorRef.current?.getBoundingClientRect();
    const side = panel && usesSidePanel();
    const hud = viewport.querySelector('.cb-hud');
    return {
      width: Math.max(1, viewport.clientWidth - (side ? panel.width : 0)),
      height: Math.max(1, panel && !side ? panel.top - rect.top : viewport.clientHeight - hud.offsetHeight),
    };
  }

  function openFinder() {
    setMenu('');
    setFinding(true);
    if (searchRef.current) {
      searchRef.current.focus({ preventScroll: true });
      searchRef.current.select();
    }
  }

  function closePanel() {
    if (!finding) setInspectorOpen(false);
    setFinding(false);
    findRef.current?.focus({ preventScroll: true });
  }

  function jumpTo(node, edit = false, taskId) {
    setTool('select');
    setConnectFrom('');
    selectNode(node.id);
    // The mobile sheet would cover the match. Enter or a tap opens the editor.
    setInspectorOpen(edit || usesSidePanel());
    cancelAnimationFrame(jumpFrame.current);
    jumpFrame.current = requestAnimationFrame(() => {
      if (!viewportRef.current) return;
      setView(revealBoardItem(node, viewRef.current, visibleArea(), true));
      setZoomNotice('');
      say('Selected ' + node.title);
      // A distant card may be mounted only after applying the new viewport.
      jumpFrame.current = requestAnimationFrame(() => {
        const target = taskId ? inspectorRef.current?.querySelector('[data-task-id="' + CSS.escape(taskId) + '"]')
          : edit ? inspectorRef.current?.querySelector('input') : nodeEls.current.get(node.id);
        target?.focus({ preventScroll: true });
      });
    });
  }

  const fitView = useCallback((animate = false, readable = false) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    // Read the mounted panel here, including in callbacks scheduled before
    // React committed a board switch or a resize.
    setView(fitBoardView(boardRef.current.nodes, {
      width: viewport.clientWidth, height: viewport.clientHeight - viewport.querySelector('.cb-hud').offsetHeight, readable,
      inspectorWidth: inspectorRef.current?.offsetWidth || 0,
      sidePanel: usesSidePanel(),
    }), { fit: readable ? 'auto' : 'all' });
    if (!animate) setZoomNotice('Fit to view');
  }, []);

  // Refit only a fitted board. For a user-panned board, move just enough
  // to reveal the selection. Never change the transform under a moving pointer.
  function adjustSelection() {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const sideWidth = usesSidePanel() ? inspectorRef.current?.offsetWidth || 0 : 0;
    const changed = panelWidth.current !== sideWidth;
    panelWidth.current = sideWidth;
    if (changed && fitMode.current && boardRef.current.nodes.length) {
      fitView(false, fitMode.current === 'auto');
    }
    if (!selectedNode || finding || !showInspector) return;
    const next = revealBoardItem(selectedNode, viewRef.current, visibleArea());
    if (next !== viewRef.current) {
      setView(next);
      setZoomNotice('');
    }
  }
  useLayoutEffect(() => {
    if (gesture.current) adjustAfterGesture.current = true;
    else adjustSelection();
  }, [showInspector, finding, selectedId, size.width, size.height]);
  useLayoutEffect(() => {
    if (inspectorRef.current?.contains(document.activeElement)) revealField(document.activeElement);
  }, [size.width, size.height]);

  function zoomCenter(factor) {
    const area = visibleArea();
    zoomAt(factor, area.width / 2, area.height / 2);
  }

  const gestureTimer = useRef(0);
  const markGesture = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.classList.add('is-gesture');
    clearTimeout(gestureTimer.current);
    gestureTimer.current = setTimeout(() => viewport.classList.remove('is-gesture'), 180);
  }, []);
  useEffect(() => () => clearTimeout(gestureTimer.current), []);

  const zoomAt = useCallback((factor, cx, cy) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const current = viewRef.current;
    const zoom = clamp(current.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    const x = cx - (cx - current.x) * (zoom / current.zoom);
    const y = cy - (cy - current.y) * (zoom / current.zoom);
    setView({ x, y, zoom });
    setZoomNotice(round(zoom * 100) + '%');
  }, []);

  // Pinch zoom and wheel zoom both keep the point under the fingers still.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const wheel = event => {
      if (event.target.closest('.cb-save-warning')) return;
      event.preventDefault();
      markGesture();
      const bounds = viewport.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      zoomAt(Math.exp(-clamp(delta, -90, 90) * 0.005), event.clientX - bounds.left, event.clientY - bounds.top);
    };
    viewport.addEventListener('wheel', wheel, { passive: false });
    return () => viewport.removeEventListener('wheel', wheel);
  }, [zoomAt, markGesture]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let priorWidth = viewport.clientWidth;
    let priorHeight = viewport.clientHeight;
    let frame;
    const update = () => {
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      if (!width || !height) return;
      setSize({ width, height });
      if (width === priorWidth && height === priorHeight) return;
      // Fit once per frame, even during gradual window resizing. A software
      // keyboard changing only the phone's height should not reset a pan.
      const refit = width !== priorWidth || width > 640;
      priorWidth = width;
      priorHeight = height;
      if (refit && boardRef.current.nodes.length) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => fitView(false, true));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [fitView]);

  useEffect(() => {
    if (initialTarget) {
      if (unsaved) return say('Finish saving this draft before opening another search result.', 'error');
      if (boot.board.id !== initialBoardId) return say('That board is no longer saved. Search again.', 'error');
      if (boot.state.activeId !== initialBoardId && !isPrivateSession() && !activateBoard(initialBoardId)) {
        say('Opened this board, but could not save your place.', 'error');
      }
      const { nodeId, taskId } = initialTarget;
      if (nodeId) {
        const match = boot.board.nodes.find(node => node.id === nodeId);
        if (!match) return say('That card is no longer on this board.', 'error');
        if (taskId && !match.tasks.some(task => task.id === taskId && !task.done)) {
          return say('That task was removed or completed. Search again for open tasks.', 'error');
        }
        jumpTo(match, Boolean(taskId), taskId);
        return;
      }
    }
    const saved = loadView(boot.board.id);
    if (saved.zoom === 1 && saved.x === 0 && saved.y === 0) requestAnimationFrame(() => fitView(false, true));
    // The board stays mounted; only its first view needs fitting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.focus({ preventScroll: true });
  }, []);


  // Toolbar buttons can remove themselves from the page, which drops focus to
  // the body. Listen on the window so shortcuts keep working after any action.
  useEffect(() => {
    const down = event => keyHandler.current?.(event);
    const up = event => keyUpHandler.current?.(event);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    const close = event => {
      if (!event.target.closest?.('.cb-menu-wrap')) setMenu('');
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [menu]);

  useEffect(() => () => {
    clearTimeout(viewTimer.current);
    clearTimeout(statusTimer.current);
    cancelAnimationFrame(jumpFrame.current);
    saveView(boardRef.current.id, viewRef.current);
  }, []);

  function screenToWorld(clientX, clientY) {
    const bounds = viewportRef.current.getBoundingClientRect();
    const current = viewRef.current;
    return { x: (clientX - bounds.left - current.x) / current.zoom, y: (clientY - bounds.top - current.y) / current.zoom };
  }

  function addCard(kind, point) {
    const area = visibleArea();
    const rect = viewportRef.current.getBoundingClientRect();
    const center = point || screenToWorld(rect.left + area.width / 2, rect.top + area.height / 2);
    const values = { x: round(center.x - 110), y: round(center.y - 80) };
    if (kind === 'website') { values.title = 'Website card'; values.url = ''; values.text = 'Double-click to add a link.'; }
    if (kind === 'image') { values.title = 'Image card'; }
    if (kind === 'task') { values.title = 'Task list'; values.tasks = [createTask({ title: 'First task' })]; }
    if (kind === 'frame') { values.title = 'Frame'; values.w = 520; values.h = 360; }
    if (kind === 'sticky') { values.title = 'Sticky note'; values.color = 'peach'; }
    if (kind === 'note') { values.title = 'Note card'; values.color = 'mint'; }
    if (kind === 'text') { values.title = 'Text'; }
    const result = addNode(boardRef.current, kind, values);
    if (!result.node) { say(result.error, 'error'); return; }
    const next = apply(result.board, 'Add ' + KIND_LABEL[kind].toLowerCase());
    selectNode(result.node.id);
    setTool('select');
    setInspectorOpen(true);
    say(KIND_LABEL[kind] + ' added');
    return next;
  }

  function deleteSelection() {
    if (selectedEdge) {
      apply(removeEdges(boardRef.current, [selectedEdge]), 'Delete connection');
      setSelectedEdge('');
      return;
    }
    if (!selection.length) return;
    apply(removeNodes(boardRef.current, selection), 'Delete cards');
    clearSelection();
  }

  function duplicate() {
    if (!selection.length) return;
    const result = duplicateSelection(boardRef.current, selection);
    if (!result.ids.length) return result.error && say(result.error, 'error');
    apply(result.board, 'Duplicate cards');
    setSelection(result.ids);
    say('Copied ' + result.ids.length + (result.ids.length === 1 ? ' card' : ' cards'));
  }

  function groupSelection() {
    if (selection.filter(id => boardRef.current.nodes.find(node => node.id === id)?.kind !== 'frame').length < 1) return;
    const result = groupNodes(boardRef.current, selection);
    if (!result.frame) return result.error && say(result.error, 'error');
    apply(result.board, 'Group cards');
    setSelection([result.frame.id]);
    say('Grouped into a frame');
  }

  function ungroupSelection() {
    const frames = selection.filter(id => boardRef.current.nodes.find(node => node.id === id)?.kind === 'frame');
    if (!frames.length) return;
    apply(ungroupNodes(boardRef.current, frames), 'Ungroup');
    clearSelection();
  }

  function travel(redo) {
    if (saveState !== 'saved') return say('Resolve the save warning first.', 'error');
    const change = redo ? redoBoard : undoBoard;
    const result = change(boardRef.current, undefined, next => {
      const saved = saveBoardEdit(next, savedRef.current);
      if (saved.board) acceptSave(saved);
      else if (saved.status === 'conflict') setSaveState('stale');
      else say('Could not save this change. Free some storage and retry.', 'error');
      return Boolean(saved.board);
    });
    if (!result) return;
    setSelection(current => current.filter(id => result.board.nodes.some(node => node.id === id)));
    setSelectedEdge('');
    setHistoryInfo(historyFor(result.board.id));
    editStarted.current = false;
    if (!result.recorded) return say('Board saved. There was no room to update undo history.', 'error');
    say((redo ? 'Redid ' : 'Undid ') + result.label.toLowerCase());
  }

  function undo() { travel(false); }
  function redo() { travel(true); }

  function tidy() {
    const next = intelligentLayout(boardRef.current);
    apply(next, 'Tidy layout');
    requestAnimationFrame(() => fitView(false, true));
    say('Tidied the board. Overlap and crossings are reduced.');
  }

  function switchBoard(id, { discard = false } = {}) {
    if (unsaved && !discard) return say('Save a copy or resolve the unsaved edits before switching boards.', 'error');
    const state = loadBoardState();
    const next = state.boards.find(item => item.id === id);
    if (!next) return;
    if (state.activeId !== id && !activateBoard(id)) return say('Could not switch boards. Check site storage.', 'error');
    if (discard) keepDraft(null);
    editStarted.current = false;
    savedRef.current = next;
    setSaveState(state.incomplete?.has(next.id) ? 'incomplete' : 'saved');
    clearTimeout(viewTimer.current);
    saveView(boardRef.current.id, viewRef.current);
    boardRef.current = next;
    setBoards(state.boards);
    setBoard(next);
    setFinding(false);
    clearSelection();
    setHistoryInfo(historyFor(next.id));
    setInspectorOpen(false);
    const saved = loadView(next.id);
    setView(saved, { persist: false });
    requestAnimationFrame(() => {
      if (saved.zoom === 1 && saved.x === 0 && saved.y === 0) fitView(false, true);
    });
    return true;
  }

  function createBoardFromTemplate(templateId) {
    if (unsaved) return say('Resolve the unsaved edits before creating a board.', 'error');
    clearTimeout(viewTimer.current);
    saveView(boardRef.current.id, viewRef.current);
    const template = BOARD_TEMPLATES.find(item => item.id === templateId);
    const next = applyTemplate(templateId, emptyBoard({ title: template?.label || 'New board' }));
    const result = saveBoardEdit(next, null);
    if (!result.board) {
      setMenu('');
      return say('Could not save a new board. Check site storage. Your current board is unchanged.', 'error');
    }
    acceptSave(result);
    setFinding(false);
    clearSelection();
    setHistoryInfo(historyFor(next.id));
    setMenu('');
    setView({ x: 0, y: 0, zoom: 1 }, { persist: false });
    requestAnimationFrame(() => fitView(false, true));
    say('Created “' + next.title + '”');
  }

  function renameBoard(title) {
    const next = { ...boardRef.current, title };
    apply(next, 'Rename board', { group: true });
  }

  function updateSelectedNode(patch) {
    if (!selectedId) return;
    apply(updateNode(boardRef.current, selectedId, patch), 'Edit card', { group: true });
  }

  function toggleTask(nodeId, taskId) {
    const node = boardRef.current.nodes.find(item => item.id === nodeId);
    if (!node) return;
    const tasks = node.tasks.map(task => task.id === taskId ? { ...task, done: !task.done } : task);
    apply(updateNode(boardRef.current, nodeId, { tasks }), 'Change task');
  }

  function addTask(nodeId) {
    const node = boardRef.current.nodes.find(item => item.id === nodeId);
    if (!node || node.tasks.length >= 24) return;
    const tasks = [...node.tasks, createTask({ title: 'New task' })];
    apply(updateNode(boardRef.current, nodeId, { tasks }), 'Add task');
    selectNode(nodeId);
    setInspectorOpen(true);
  }

  function finishInspectorEdit() {
    editStarted.current = false;
  }

  function updateEdgeLabel(value) {
    if (!selectedEdge) return;
    apply(updateEdge(boardRef.current, selectedEdge, { label: value }), 'Edit connection', { group: true });
  }

  // ------------------------------------------------------------------ pointer

  function onCardPointerDown(event, node) {
    if (event.button !== 0 || event.target.closest('button, input, a')) return;
    setFinding(false);
    event.stopPropagation();
    // A second finger turns a card drag into a pinch, the same as on the
    // background. This keeps zoom usable on touch screens anywhere.
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size > 1) {
      for (const element of nodeEls.current.values()) element.style.transform = '';
      setGuides(null);
      beginPinch();
      return;
    }
    viewportRef.current?.setPointerCapture(event.pointerId);
    if (tool === 'connect') {
      if (!connectFrom) {
        setConnectFrom(node.id);
        setSelection([node.id]);
        say('Now click the target card');
      } else if (connectFrom !== node.id) {
        const result = connectNodes(boardRef.current, connectFrom, node.id);
        if (result.edge) {
          apply(result.board, 'Connect cards');
          setSelection([connectFrom, node.id]);
          say('Cards connected. Click the line to add a label.');
        } else say('Those cards are already connected.', 'error');
        setConnectFrom('');
        setTool('select');
      }
      return;
    }
    if (event.shiftKey) {
      selectNode(node.id, true);
      return;
    }
    const wasSelected = selection.includes(node.id);
    if (!wasSelected) selectNode(node.id);
    setInspectorOpen(true);
    editStarted.current = false;
    const moving = new Set(wasSelected ? selection : [node.id]);
    const origins = new Map();
    for (const item of boardRef.current.nodes) {
      if (moving.has(item.id) || moving.has(item.frameId)) origins.set(item.id, { x: item.x, y: item.y });
    }
    const ids = [...origins.keys()];
    gesture.current = {
      type: 'nodes', pointerId: event.pointerId, ids, primary: node, origins,
      startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, moved: false, grid: snap,
      // A plain click on one card in a multi-selection picks only that card,
      // unless the pointer starts a group drag.
      collapseTo: !event.shiftKey && wasSelected && selection.length > 1 ? node.id : '',
    };
    viewportRef.current?.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function beginPinch() {
    const points = [...pointers.current.values()].slice(0, 2);
    if (points.length < 2) return;
    const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    const distance = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
    gesture.current = { type: 'pinch', startView: { ...viewRef.current }, center, distance, world: screenToWorld(center.x, center.y), moved: false };
  }

  function onViewportPointerDown(event) {
    if (event.target.closest('.cb-minimap, .cb-inspector, .cb-toolbar, .cb-menu, .cb-hud')) return;
    if (event.target.closest('.cb-card, .cb-frame')) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    viewportRef.current?.setPointerCapture(event.pointerId);
    if (pointers.current.size === 2) { beginPinch(); return; }
    if (event.button === 1 || tool === 'hand' || spaceDown.current) {
      gesture.current = { type: 'pan', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, view: { ...viewRef.current } };
      return;
    }
    if (tool === 'connect') { setConnectFrom(''); return; }
    const world = screenToWorld(event.clientX, event.clientY);
    gesture.current = { type: 'marquee', pointerId: event.pointerId, start: world, current: world, x: event.clientX, y: event.clientY };
    setMarquee({ left: world.x, top: world.y, width: 0, height: 0 });
    if (!event.shiftKey) clearSelection();
  }

  function alignment(id, nx, ny, ids) {
    const node = boardRef.current.nodes.find(item => item.id === id);
    if (!node) return { dx: 0, dy: 0, guides: [] };
    const others = boardRef.current.nodes.filter(item => !ids.includes(item.id) && item.kind !== 'frame');
    const threshold = 7 / viewRef.current.zoom;
    let bestX = null;
    let bestY = null;
    for (const other of others) {
      const xs = [
        [nx, other.x], [nx + node.w / 2, other.x + other.w / 2], [nx + node.w, other.x + other.w],
        [nx, other.x + other.w], [nx + node.w, other.x],
      ];
      for (const [source, target] of xs) {
        const delta = target - source;
        if (Math.abs(delta) <= threshold && (!bestX || Math.abs(delta) < Math.abs(bestX.delta))) {
          bestX = { delta, value: target, from: Math.min(ny, other.y), to: Math.max(ny + node.h, other.y + other.h) };
        }
      }
      const ys = [
        [ny, other.y], [ny + node.h / 2, other.y + other.h / 2], [ny + node.h, other.y + other.h],
        [ny, other.y + other.h], [ny + node.h, other.y],
      ];
      for (const [source, target] of ys) {
        const delta = target - source;
        if (Math.abs(delta) <= threshold && (!bestY || Math.abs(delta) < Math.abs(bestY.delta))) {
          bestY = { delta, value: target, from: Math.min(nx, other.x), to: Math.max(nx + node.w, other.x + other.w) };
        }
      }
    }
    return { dx: bestX?.delta || 0, dy: bestY?.delta || 0, guides: [bestX, bestY].filter(Boolean) };
  }

  function onPointerMove(event) {
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const current = gesture.current;
    if (!current) return;
    if (current.type === 'pinch') {
      const points = [...pointers.current.values()].slice(0, 2);
      if (points.length < 2) return;
      const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      const distance = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
      if (!current.distance) return;
      markGesture();
      const zoom = clamp(current.startView.zoom * (distance / current.distance), MIN_ZOOM, MAX_ZOOM);
      setView({
        zoom,
        x: center.x - viewportRef.current.getBoundingClientRect().left - current.world.x * zoom,
        y: center.y - viewportRef.current.getBoundingClientRect().top - current.world.y * zoom,
      });
      current.moved = true;
      return;
    }
    if (current.type === 'pan') {
      markGesture();
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      setView({ x: current.view.x + dx, y: current.view.y + dy, zoom: current.view.zoom });
      current.moved = current.moved || Math.hypot(dx, dy) > 2;
      return;
    }
    if (current.type === 'marquee') {
      const world = screenToWorld(event.clientX, event.clientY);
      current.current = world;
      const rect = {
        left: Math.min(current.start.x, world.x), top: Math.min(current.start.y, world.y),
        width: Math.abs(world.x - current.start.x), height: Math.abs(world.y - current.start.y),
      };
      setMarquee(rect);
      current.moved = current.moved || rect.width > 3 || rect.height > 3;
      return;
    }
    if (current.type === 'nodes') {
      let dx = (event.clientX - current.startX) / viewRef.current.zoom;
      let dy = (event.clientY - current.startY) / viewRef.current.zoom;
      if (Math.hypot(dx * viewRef.current.zoom, dy * viewRef.current.zoom) < 3 && !current.moved) return;
      current.moved = true;
      const primaryOrigin = current.origins.get(current.primary.id);
      if (primaryOrigin) {
        const aligned = alignment(current.primary.id, primaryOrigin.x + dx, primaryOrigin.y + dy, current.ids);
        dx += aligned.dx;
        dy += aligned.dy;
        setGuides(aligned.guides.length ? aligned.guides : null);
      }
      if (current.grid && !guides) {
        dx = Math.round(dx / GRID) * GRID;
        dy = Math.round(dy / GRID) * GRID;
      }
      current.dx = dx;
      current.dy = dy;
      for (const id of current.ids) {
        const element = nodeEls.current.get(id);
        if (element) element.style.transform = `translate(${dx}px, ${dy}px)`;
      }
    }
  }

  function onPointerUp(event) {
    pointers.current.delete(event.pointerId);
    if (!pointers.current.size && adjustAfterGesture.current) {
      adjustAfterGesture.current = false;
      requestAnimationFrame(() => actions.current.adjust?.());
    }
    const current = gesture.current;
    if (!current) return;
    if (current.type === 'pinch') {
      if (pointers.current.size < 2 && current.moved) setView(viewRef.current);
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    if (current.type === 'pan') {
      if (current.moved) setView(viewRef.current);
      gesture.current = null;
      return;
    }
    if (current.type === 'marquee') {
      if (current.moved) {
        const rect = {
          left: Math.min(current.start.x, current.current.x), top: Math.min(current.start.y, current.current.y),
          right: Math.max(current.start.x, current.current.x), bottom: Math.max(current.start.y, current.current.y),
        };
        const hits = boardRef.current.nodes.filter(node => node.kind !== 'frame' && intersects(node, rect)).map(node => node.id);
        setSelection(event.shiftKey ? [...new Set([...selection, ...hits])] : hits);
      }
      setMarquee(null);
      gesture.current = null;
      return;
    }
    if (current.type === 'nodes') {
      for (const id of current.ids) {
        const element = nodeEls.current.get(id);
        if (element) element.style.transform = '';
      }
      setGuides(null);
      if (current.moved) {
        const next = moveNodes(boardRef.current, current.ids, current.dx, current.dy, { grid: current.grid && !guides ? GRID : 1 });
        apply(next, current.ids.length > 1 ? 'Move cards' : 'Move card');
      } else if (current.collapseTo) {
        setSelection([current.collapseTo]);
      }
      gesture.current = null;
    }
  }

  // ------------------------------------------------------------------ keyboard

  function onKeyDown(event) {
    if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    const target = event.target;
    if (target !== document.body && !rootRef.current?.contains(target)) return;
    if (event.key === ' ' && target.closest?.('button')) return;
    const typing = target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable);
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === 'z') {
      if (typing) return;
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
      return;
    }
    if (meta && event.key.toLowerCase() === 'y' && !typing) { event.preventDefault(); redo(); return; }
    if (typing) return;
    if (event.key === '/' || (meta && event.key.toLowerCase() === 'f')) {
      event.preventDefault();
      openFinder();
      return;
    }
    if (event.key === 'Enter' && target.matches?.('.cb-card, .cb-frame')) {
      const id = target.dataset.nodeId || target.dataset.frameId;
      const node = boardRef.current.nodes.find(card => card.id === id);
      if (node) { event.preventDefault(); jumpTo(node, true); }
      return;
    }
    if (meta && event.key.toLowerCase() === 'd') { event.preventDefault(); duplicate(); return; }
    if (meta && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelection(boardRef.current.nodes.filter(node => node.kind !== 'frame').map(node => node.id));
      setSelectedEdge('');
      return;
    }
    if (meta && event.key.toLowerCase() === 's') { event.preventDefault(); say('Canvas saves on this device automatically.'); return; }
    if (event.key === 'Escape') {
      if (menu) { setMenu(''); return; }
      setConnectFrom('');
      clearSelection();
      setTool('select');
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelection(); return; }
    if (event.key === ' ') { event.preventDefault(); spaceDown.current = true; viewportRef.current?.classList.add('is-panning'); return; }
    if (event.key === '=' || event.key === '+') { event.preventDefault(); zoomCenter(1.2); return; }
    if (event.key === '-') { event.preventDefault(); zoomCenter(1 / 1.2); return; }
    if (event.key === '0') { event.preventDefault(); fitView(); return; }
    if (event.key.startsWith('Arrow') && selection.length) {
      const step = event.shiftKey ? 32 : GRID;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (delta) {
        event.preventDefault();
        apply(moveNodes(boardRef.current, selection, delta[0], delta[1]), 'Nudge cards');
      }
      return;
    }
    const shortcuts = { v: 'select', h: 'hand', c: 'connect', n: 'note', s: 'sticky', t: 'task', w: 'website', i: 'image', f: 'frame' };
    const action = shortcuts[event.key.toLowerCase()];
    if (!action || meta) return;
    event.preventDefault();
    if (['note', 'sticky', 'task', 'website', 'image', 'frame'].includes(action)) addCard(action);
    else { setTool(action); setConnectFrom(''); }
  }

  function onKeyUp(event) {
    if (event.key === ' ') {
      spaceDown.current = false;
      viewportRef.current?.classList.remove('is-panning');
    }
  }

  // ------------------------------------------------------------------ export

  function download(name, content, type) {
    try {
      downloadText(name, content, type);
      say('Download requested for ' + name);
      setMenu('');
    } catch {
      say('Could not export the board in this browser.', 'error');
    }
  }

  function exportMarkdown() {
    download(boardFileName(boardRef.current, 'md'), boardToMarkdown(boardRef.current), 'text/markdown');
  }

  function exportSvg() {
    download(boardFileName(boardRef.current, 'svg'), boardToSvg(boardRef.current), 'image/svg+xml');
  }

  async function exportPng() {
    const svg = boardToSvg(boardRef.current);
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      try {
        const scale = 2;
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth * scale;
        canvas.height = image.naturalHeight * scale;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('no canvas');
        context.fillStyle = '#151725';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(png => {
          URL.revokeObjectURL(url);
          if (!png) { say('PNG export failed. Use SVG instead.', 'error'); return; }
          download(boardFileName(boardRef.current, 'png'), png, 'image/png');
        }, 'image/png');
      } catch {
        URL.revokeObjectURL(url);
        say('PNG export is not supported here. Use SVG instead.', 'error');
      }
    };
    image.onerror = () => { URL.revokeObjectURL(url); say('PNG export is not supported here. Use SVG instead.', 'error'); };
    image.src = url;
  }

  // ------------------------------------------------------------------ minimap

  const mapWidth = size.width - (showInspector ? 300 : 0);
  const minimap = useMemo(() => mapWidth >= 640 && size.height > 360
    ? boardMap(board.nodes, view, { width: mapWidth, height: size.height }) : null,
  [board.nodes, view, mapWidth, size.height]);

  function minimapPointer(event) {
    event.stopPropagation();
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const { x, y } = minimap.point((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    const area = visibleArea();
    const { zoom } = viewRef.current;
    setView({ zoom, x: area.width / 2 - x * zoom, y: area.height / 2 - y * zoom });
    setZoomNotice('');
  }

  const visibleNodes = useMemo(() => {
    if (!size.width || board.nodes.length < 120) return board.nodes;
    const pad = 600;
    const area = {
      left: (-view.x) / view.zoom - pad, top: (-view.y) / view.zoom - pad,
      right: (size.width - view.x) / view.zoom + pad,
      bottom: (size.height - view.y) / view.zoom + pad,
    };
    return board.nodes.filter(node => intersects(node, area));
  }, [board.nodes, view, size]);

  const edges = useMemo(() => {
    const byId = new Map(board.nodes.map(node => [node.id, node]));
    return board.edges.map(edge => {
      const from = byId.get(edge.from); const to = byId.get(edge.to);
      if (!from || !to) return null;
      return { ...edge, geometry: edgeGeometry(from, to) };
    }).filter(Boolean);
  }, [board.nodes, board.edges]);

  keyHandler.current = onKeyDown;
  keyUpHandler.current = onKeyUp;
  actions.current = {
    pointer: onCardPointerDown, toggle: toggleTask, add: addTask, adjust: adjustSelection,
    jump: jumpTo, dismiss: closePanel,
    double: node => { selectNode(node.id); setInspectorOpen(true); },
    note: id => onOpenNote?.(id), url: url => onOpenUrl?.(url),
  };
  const selectedSet = useMemo(() => new Set(selection), [selection]);

  const small = size.width > 0 && (size.width < 540 ||
    (size.width < 900 && window.matchMedia('(max-height: 530px)').matches));
  const historyButtons = <div className="cb-history-buttons" role="group" aria-label="Canvas history">
    <button type="button" className="cb-icon" onClick={undo} disabled={saveState !== 'saved' || !historyInfo.canUndo} aria-label="Undo canvas change" title="Undo (Ctrl+Z)"><Icon name="undo" /></button>
    <button type="button" className="cb-icon" onClick={redo} disabled={saveState !== 'saved' || !historyInfo.canRedo} aria-label="Redo canvas change" title="Redo (Ctrl+Shift+Z)"><Icon name="redo" /></button>
  </div>;
  const zoomPercent = round(view.zoom * 100);
  const toolButtons = [
    ['select', 'Select (V)', ICONS.select],
    ['hand', 'Pan (H)', ICONS.hand],
    ['connect', 'Connect (C)', ICONS.connect],
  ];

  return <section onPointerDownCapture={event => {
    // A card pointerdown can replace the entire inspector before blur fires.
    const field = document.activeElement;
    if (field !== event.target && field?.matches('[data-card-address]')) field.blur();
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || menu) return;
    if (finding) { event.preventDefault(); closePanel(); }
    else if (selection.length || selectedEdge || connectFrom || tool !== 'select') {
      event.preventDefault();
      clearSelection();
      setTool('select');
      setConnectFrom('');
      rootRef.current?.focus({ preventScroll: true });
    }
  }} className={`cb-root${showInspector ? ' has-inspector' : ''}`} ref={rootRef} data-small={small} data-layout={size.width < 740 ? 'compact' : size.width < 1100 ? 'medium' : 'wide'} tabIndex={-1} aria-label="Orbit Canvas visual workspace">
    <header className="cb-toolbar" onKeyDown={event => {
      if (event.key !== 'Escape' || !menu) return;
      event.preventDefault();
      event.currentTarget.querySelector('[aria-expanded="true"]')?.focus();
      setMenu('');
    }}>
      <div className="cb-toolbar-group cb-board-switcher">
        <label className="cb-board-select">
          <Icon name="tabs" size={15} /><span aria-hidden="true">Boards</span>
          <select value={board.id} onChange={event => switchBoard(event.target.value)} aria-label="Choose a board">
            {boards.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <div className="cb-board-name">
          <NameField key={board.id} className="cb-title-input" value={board.title} aria-label="Board title" maxLength={80}
            onEdit={renameBoard}
            onBlur={finishInspectorEdit} />
          <span className={`cb-save is-${saveState}`} role="status">
            {saveState === 'saved' ? <>Saved<span> on this device</span></> : saveState === 'stale' ? 'Newer version' : 'Not saved'}
          </span>
        </div>
        <button type="button" className="cb-icon cb-find" ref={findRef} onClick={openFinder}
          aria-label="Find on board" aria-keyshortcuts="/ Control+f Meta+f" title="Find on board (/)"><Icon name="find" size={18} /></button>
        {small && historyButtons}
      </div>
      <div className="cb-commands">
        <div className="cb-toolbar-group cb-tools" role="group" aria-label="Canvas tools">
          {toolButtons.map(([id, label]) => <button key={id} type="button" className={`cb-tool${tool === id ? ' is-active' : ''}`} onClick={() => { setTool(id); setConnectFrom(''); }} aria-pressed={tool === id} title={label} aria-label={label}><Icon name={id} /></button>)}
          {small ? <div className="cb-menu-wrap">
            <button type="button" className="cb-tool cb-insert" aria-label="Add card" aria-expanded={menu === 'add'}
              aria-haspopup="menu" onClick={event => showMenu('add', event.currentTarget)}><Icon name="plus" size={18} /><span>Add</span></button>
            {menu === 'add' && <div className="cb-menu cb-add-menu" role="menu" aria-label="Add to board" style={menuPos}>
              {addTools.map(([kind, label]) => <button key={kind} type="button" role="menuitem"
                onClick={() => { setMenu(''); addCard(kind); }}>
                <Icon name={kind} />{label}
              </button>)}
            </div>}
          </div> : <>
            <span className="cb-tool-sep" aria-hidden="true" />
            {addTools.map(([kind, label, short, shortcut]) => <button key={kind} type="button" className="cb-tool cb-add"
              onClick={() => addCard(kind)} aria-label={label} title={label + ' (' + shortcut + ')'}>
              <Icon name={kind} /><span>{short}</span>
            </button>)}
          </>}
        </div>
        <div className="cb-toolbar-group cb-actions">
          <div className="cb-menu-wrap">
            <button type="button" className="cb-action" aria-label="Templates" onClick={event => showMenu('templates', event.currentTarget)} aria-expanded={menu === 'templates'} aria-haspopup="menu"><Icon name="template" /><span>Templates</span></button>
            {menu === 'templates' && <div className="cb-menu" role="menu" aria-label="Canvas templates" style={menuPos}>
              <p className="cb-menu-title">New board from template</p>
              {BOARD_TEMPLATES.map(template => <button key={template.id} type="button" role="menuitem" onClick={() => createBoardFromTemplate(template.id)}>
                <strong>{template.label}</strong><small>{template.description}</small>
              </button>)}
            </div>}
          </div>
          <button type="button" className="cb-action" aria-label="Tidy" onClick={tidy} title="Tidy layout (reduces overlap and crossings)"><Icon name="tidy" /><span>Tidy</span></button>
          {!small && historyButtons}
          <div className="cb-menu-wrap">
            <button type="button" className="cb-action" aria-label="Export" onClick={event => showMenu('export', event.currentTarget)} aria-expanded={menu === 'export'} aria-haspopup="menu"><Icon name="export" /><span>Export</span><Icon name="chevron" size={11} /></button>
            {menu === 'export' && <div className="cb-menu cb-export-menu" role="menu" aria-label="Export board" style={menuPos}>
              <button type="button" role="menuitem" onClick={exportPng}><strong>PNG image</strong><small>Raster image for slides and chat.</small></button>
              <button type="button" role="menuitem" onClick={exportSvg}><strong>SVG vector</strong><small>Sharp at every size. Always supported.</small></button>
              <button type="button" role="menuitem" onClick={exportMarkdown}><strong>Markdown outline</strong><small>Cards, tasks and connections as text.</small></button>
            </div>}
          </div>
          <button type="button" className="cb-action cb-switch" onClick={() => onSwitchTabs?.()} aria-label="Tabs view" title="Open the tab overview"><Icon name="tabs" /><span>Tabs</span></button>
        </div>
      </div>
    </header>

    <div className={`cb-viewport${tool === 'hand' ? ' is-hand' : ''}${view.zoom < 0.55 ? ' is-far' : ''}`} ref={viewportRef}
      onPointerDown={onViewportPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp} onLostPointerCapture={event => { if (gesture.current?.pointerId === event.pointerId) gesture.current = null; }}
      aria-label="Infinite canvas. Drag the background to pan. Scroll to zoom.">
      {saveState !== 'saved' && <div className="cb-save-warning" role="alert" onPointerDown={event => event.stopPropagation()}>
        <span>{saveState === 'stale' ? 'This board changed in another window.'
          : saveState === 'incomplete' ? 'Some items could not be read. Save the visible cards as a copy to keep the original intact.'
          : saveState === 'conflict' ? 'Another window changed this board. Your edits are only in this tab.'
            : isPrivateSession() ? 'Private session. This board is temporary.' : 'Changes stay in this tab until Orbit can save them.'}</span>
        {saveState === 'error' ? <>
          {!isPrivateSession() && <button type="button" onClick={() => apply(boardRef.current, 'Retry save')}>Retry save</button>}
          <button type="button" onClick={exportMarkdown}>Export Markdown</button>
        </> : <>
          <button type="button" onClick={saveCopy}>Save a copy</button>
          {saveState === 'incomplete' ? <button type="button" onClick={exportMarkdown}>Export Markdown</button>
            : <button type="button" onClick={loadLatest}>Load latest</button>}
        </>}
      </div>}
      <div className="cb-world" ref={worldRef} style={{ '--cb-zoom': view.zoom, transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        {frameList.map(frame => <section key={frame.id}
          className={`cb-frame cb-color-${frame.color}${selection.includes(frame.id) ? ' is-selected' : ''}`}
          style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
          data-frame-id={frame.id} tabIndex={0} ref={element => registerNode(frame.id, element)}
          onPointerDown={event => onCardPointerDown(event, frame)}
          onDoubleClick={() => { selectNode(frame.id); setInspectorOpen(true); }}
          aria-label={'Frame: ' + frame.title}>
          <span className="cb-frame-title"><Icon name="frame" size={12} />{frame.title}</span>
        </section>)}

        <svg className="cb-edges" width="1" height="1" aria-hidden="true">
          <defs>
            <marker id="cb-arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#a9b2c8" />
            </marker>
          </defs>
          {edges.map(edge => <g key={edge.id} className={`cb-edge${selectedEdge === edge.id ? ' is-selected' : ''}`}>
            <path className="cb-edge-hit" d={edge.geometry.d} onPointerDown={event => { event.stopPropagation(); setFinding(false); setSelectedEdge(edge.id); setSelection([]); setInspectorOpen(true); }} />
            <path className="cb-edge-line" d={edge.geometry.d} markerEnd={edge.arrow ? 'url(#cb-arrowhead)' : undefined} />
            {edge.label && <text className="cb-edge-label" x={edge.geometry.cx} y={edge.geometry.cy - 8} textAnchor="middle">{edge.label}</text>}
          </g>)}
          {connectFrom && (() => {
            const from = board.nodes.find(node => node.id === connectFrom);
            if (!from) return null;
            return <circle className="cb-connect-dot" cx={from.x + from.w} cy={from.y + from.h / 2} r="7" />;
          })()}
        </svg>

        {guides?.map((guide, index) => index === 0
          ? <div key="gx" className="cb-guide cb-guide-x" style={{ left: guide.value, top: guide.from - 40, height: Math.max(20, guide.to - guide.from + 80) }} />
          : <div key="gy" className="cb-guide cb-guide-y" style={{ top: guide.value, left: guide.from - 40, width: Math.max(20, guide.to - guide.from + 80) }} />)}

        {visibleNodes.filter(node => node.kind !== 'frame').map(node => <NodeLayer key={node.id}
          node={node} selected={selectedSet.has(node.id)} register={registerNode}
          onPointerDown={cardPointerDown}
          onDoubleClick={cardDoubleClick}
          onOpenNote={cardOpenNote}
          onOpenUrl={cardOpenUrl}
          onToggleTask={cardToggleTask} onAddTask={cardAddTask}
        />)}
      </div>

      {marquee && <div className="cb-marquee" style={{ left: view.x + marquee.left * view.zoom, top: view.y + marquee.top * view.zoom, width: marquee.width * view.zoom, height: marquee.height * view.zoom }} />}

      {!board.nodes.length && <div className="cb-empty">
        <Icon name="frame" size={34} />
        <h2>Start a visual plan</h2>
        <p>Add a sticky note, map your notes with Turbo AI, or start from a template.</p>
        <div className="cb-empty-actions">
          <button type="button" onClick={() => addCard('sticky')}>Add sticky note</button>
          <button type="button" onClick={event => showMenu('templates', event.currentTarget)}>Choose a template</button>
        </div>
      </div>}

      {minimap && <aside className="cb-minimap" aria-label="Canvas minimap">
        <div className="cb-minimap-map" onPointerDown={minimapPointer} role="presentation">
          {minimap.cards.map(card => <i key={card.id} className={selection.includes(card.id) ? 'is-selected' : ''} style={{ left: card.x, top: card.y, width: card.w, height: card.h }} />)}
          <span className="cb-minimap-view" style={{ left: minimap.viewport.x, top: minimap.viewport.y, width: minimap.viewport.w, height: minimap.viewport.h }} />
        </div>
      </aside>}

      <div className="cb-hud">
        <div className="cb-hud-copy" role="status" aria-live="polite">
          <span>{board.nodes.filter(node => node.kind !== 'frame').length} cards · {board.edges.length} links{counts.total ? ' · ' + counts.done + '/' + counts.total + ' tasks' : ''}</span>
          {status && <strong>{status}</strong>}
          {zoomNotice && <em>{zoomNotice}</em>}
        </div>
        <div className="cb-zoom" role="group" aria-label="Canvas zoom">
          <button type="button" onClick={() => zoomCenter(1 / 1.2)} aria-label="Zoom out"><Icon name="minus" size={15} /></button>
          <output aria-label="Zoom level">{zoomPercent}%</output>
          <button type="button" onClick={() => zoomCenter(1.2)} aria-label="Zoom in"><Icon name="plus" size={15} /></button>
          <button type="button" onClick={() => fitView()} aria-label="Zoom to fit" title="Zoom to fit (0)"><Icon name="fit" size={15} /></button>
          <button type="button" className={`cb-snap${snap ? ' is-on' : ''}`} onClick={() => setSnap(value => !value)} aria-pressed={snap} aria-label="Snap to grid" title="Snap to grid">Snap</button>
        </div>
      </div>
    </div>

    {showInspector && <aside ref={inspectorRef} className="cb-inspector" aria-label="Card settings"
      onFocusCapture={event => revealField(event.target)}>
      <header>
        <strong>{outline ? 'Board outline' : selectedEdge ? 'Connection' : selectedNode ? KIND_LABEL[selectedNode.kind] : selection.length + ' cards'}</strong>
        <button type="button" className="cb-icon" onClick={closePanel} aria-label="Close card settings"><Icon name="close" size={14} /></button>
      </header>
      {outline ? <BoardOutline key={board.id} nodes={board.nodes} onChoose={chooseFromOutline} onDismiss={dismissOutline}
        searchRef={searchRef} autoFocus={finding} onSearchBoards={onSearchBoards} /> : selectedEdgeNode ? <div className="cb-fields">
        <label>Label<NameField key={selectedEdge} value={selectedEdgeNode.label} maxLength={80} allowEmpty
          onEdit={updateEdgeLabel}
          onBlur={finishInspectorEdit} placeholder="e.g. Yes" /></label>
        <label className="cb-check"><input type="checkbox" checked={selectedEdgeNode.arrow} onChange={event => {
          apply(updateEdge(boardRef.current, selectedEdge, { arrow: event.target.checked }), 'Edit connection');
        }} />Arrow head</label>
        <button type="button" className="cb-danger" onClick={() => { apply(removeEdges(boardRef.current, [selectedEdge]), 'Delete connection'); setSelectedEdge(''); }}><Icon name="trash" size={14} />Delete connection</button>
      </div> : selectedNode ? <div className="cb-fields">
        <label>Title<NameField key={selectedNode.id} value={selectedNode.title} maxLength={120}
          onEdit={title => updateSelectedNode({ title })}
          onBlur={finishInspectorEdit} /></label>
        {selectedNode.kind !== 'frame' && <label>Text<textarea value={selectedNode.text} rows={5} maxLength={4000}
          onChange={event => updateSelectedNode({ text: event.target.value })}
          onBlur={finishInspectorEdit} /></label>}
        {(selectedNode.kind === 'website' || selectedNode.kind === 'image') && <CardAddress key={selectedNode.id}
          node={selectedNode} onSave={patch => { updateSelectedNode(patch); finishInspectorEdit(); }} onOpen={onOpenUrl} onError={say} />}
        {selectedNode.noteId && <button type="button" className="cb-secondary" onClick={() => onOpenNote?.(selectedNode.noteId)}><Icon name="note" size={14} />Open note</button>}
        <label>Color<select value={selectedNode.color} onChange={event => { apply(updateNode(boardRef.current, selectedNode.id, { color: event.target.value }), 'Change color'); }}>
          {NODE_COLORS.map(color => <option key={color} value={color}>{color}</option>)}
        </select></label>
        {selectedNode.kind === 'task' && <div className="cb-task-editor">
          <span className="cb-field-title">Tasks</span>
          {selectedNode.tasks.map(task => <div key={task.id} className="cb-task-row">
            <input type="checkbox" data-task-id={task.id} checked={task.done} aria-label={task.title} onChange={() => toggleTask(selectedNode.id, task.id)} />
            <NameField value={task.title} aria-label="Task text" maxLength={180}
              onEdit={title => {
                const tasks = selectedNode.tasks.map(item => item.id === task.id ? { ...item, title } : item);
                apply(updateNode(boardRef.current, selectedNode.id, { tasks }), 'Edit task', { group: true });
              }}
              onBlur={finishInspectorEdit} />
            <button type="button" className="cb-icon" aria-label="Delete task" onClick={() => {
              apply(updateNode(boardRef.current, selectedNode.id, { tasks: selectedNode.tasks.filter(item => item.id !== task.id) }), 'Delete task');
            }}><Icon name="close" size={12} /></button>
          </div>)}
          {selectedNode.tasks.length < 24 && <button type="button" className="cb-secondary" onClick={() => addTask(selectedNode.id)}><Icon name="plus" size={13} />Add task</button>}
        </div>}
        <div className="cb-inspector-actions">
          <button type="button" className="cb-secondary" onClick={() => { selectNode(selectedNode.id); duplicate(); }}><Icon name="duplicate" size={14} />Duplicate</button>
          <button type="button" className="cb-danger" onClick={deleteSelection}><Icon name="trash" size={14} />Delete</button>
        </div>
      </div> : <div className="cb-fields">
        <p className="cb-muted">{selection.length > 1 ? 'Drag any selected card to move the group.' : 'Select a card, a connection or a frame to edit it.'}</p>
        {selection.length > 1 && <div className="cb-inspector-actions">
          <button type="button" className="cb-secondary" onClick={groupSelection}><Icon name="group" size={14} />Group in frame</button>
          <button type="button" className="cb-secondary" onClick={duplicate}><Icon name="duplicate" size={14} />Duplicate</button>
          <button type="button" className="cb-danger" onClick={deleteSelection}><Icon name="trash" size={14} />Delete</button>
        </div>}
        {selection.length === 1 && selectedNode?.kind === 'frame' && <div className="cb-inspector-actions">
          <button type="button" className="cb-secondary" onClick={ungroupSelection}>Ungroup frame</button>
          <button type="button" className="cb-danger" onClick={deleteSelection}><Icon name="trash" size={14} />Delete frame</button>
        </div>}
      </div>}
    </aside>}

  </section>;
}

export function openCanvasBoard(workspace, options = {}) {
  const root = createRoot(workspace);
  root.render(<CanvasBoard {...options} />);
  return () => root.unmount();
}
