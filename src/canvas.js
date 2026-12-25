import './canvas.css';
import { canvasToMarkdown } from './note-tools.js';

const STORAGE_KEY = 'orbit-canvas-positions-v1';
const VIEW_STORAGE_KEY = 'orbit-canvas-view-v1';
const CARD_WIDTH = 230;
const CARD_HEIGHT = 112;
const CARD_GAP = 12;
const GROUP_WIDTH = 266;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.75;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const escapeMarkup = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

const icon = (name) => {
  const paths = {
    minus: '<path d="M5 10h10"/>',
    plus: '<path d="M5 10h10m-5-5v10"/>',
    fit: '<path d="M7 4H4v3m9-3h3v3m0 6v3h-3m-9-3v3h3"/><circle cx="10" cy="10" r="1"/>',
    arrow: '<path d="M5 15 15 5m-7 0h7v7"/>',
    search: '<circle cx="8.5" cy="8.5" r="4.25"/><path d="m12 12 3.5 3.5"/>',
    reset: '<path d="M4 9a6 6 0 1 1 1 5m-1-9v4h4"/>',
    empty: '<rect x="3.5" y="4" width="7" height="5.5" rx="1"/><rect x="9.5" y="10.5" width="7" height="5.5" rx="1"/><path d="M6.5 12v3m-1.5-1.5h3m5-8h2m-1-1v2"/>',
  };
  return `<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
};

function readStorage(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A restricted storage setting can still use this canvas for the current session.
  }
}

function categoryFor(tab) {
  const name = String(tab.category || tab.kind || tab.type || '').toLowerCase();
  const key = `${name} ${tab.id}`;
  if (/home|brief|dashboard|start/.test(key)) return 'home';
  if (/radio|music|sound|focus/.test(key)) return 'audio';
  if (/code|terminal|editor/.test(key)) return 'code';
  if (/palette|color|design/.test(key)) return 'palette';
  if (/check|task|board/.test(key)) return 'checklist';
  if (/schedule|calendar/.test(key)) return 'schedule';
  if (/library|journal/.test(key)) return 'library';
  if (/bookmark|article|reading/.test(key)) return 'bookmark';
  if (/studio|ideas/.test(key)) return 'studio';
  if (/gallery|photo|image|sky/.test(key)) return 'gallery';
  return 'document';
}

function cardMarkup(tab, space, activeTabId) {
  const category = categoryFor(tab);
  const label = tab.category === 'canvas-card' && tab.tasks?.length
    ? 'Plan · ' + tab.tasks.filter(task => task.done).length + ' / ' + tab.tasks.length
    : (tab.category || tab.type || 'Page').replaceAll('-', ' ');
  const current = tab.id === activeTabId ? ' aria-current="page"' : '';
  return `
    <button type="button" class="atlas-card" data-canvas-card="${escapeMarkup(tab.id)}" data-canvas-space="${escapeMarkup(space.id)}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"${current}>
      <span class="atlas-card-preview" data-style="${category}" aria-hidden="true">
        <i></i><i></i><i></i><i></i><i></i><i></i>
      </span>
      <span class="atlas-card-info">
        <span class="atlas-card-category">${escapeMarkup(label)}</span>
        <strong>${escapeMarkup(tab.title)}</strong>
        <span class="atlas-card-launch">${icon('arrow')}</span>
      </span>
    </button>`;
}

function getLayout(spaces, viewportWidth) {
  const narrow = viewportWidth < 640;
  const single = spaces.length === 1;
  const cardColumns = single && !narrow ? 2 : 1;
  const columns = narrow ? 1 : Math.max(1, spaces.length);
  const groupGap = 26;
  const groupWidth = cardColumns * CARD_WIDTH + (cardColumns - 1) * CARD_GAP + 36;
  let bottom = 0;

  const groups = spaces.map((space, index) => {
    const x = (index % columns) * (groupWidth + groupGap);
    const y = narrow && index ? bottom + groupGap : 0;
    const height = 67 + Math.ceil(space.tabs.length / cardColumns) * (CARD_HEIGHT + CARD_GAP);
    bottom = Math.max(bottom, y + height);
    return { space, x, y, width: groupWidth, height, cardColumns };
  });
  return {
    groups,
    width: Math.max(GROUP_WIDTH, columns * groupWidth + (columns - 1) * groupGap),
    height: Math.max(1, bottom),
    scrollToFit: narrow && !single,
  };
}

/** Mount the tab canvas in an empty pane. Call the result before removing the pane. */
export function mountCanvas(container, { spaces, activeSpaceId, activeTabId, openTab, notify, focusCard, onSwitchBoard }) {
  const activeSpace = spaces.find((space) => space.id === activeSpaceId) || spaces[0];
  let positions = readStorage(STORAGE_KEY);
  let viewSettings = readStorage(VIEW_STORAGE_KEY);
  const history = { past: [], future: [] };
  const MAX_HISTORY = 25;
  const motion = { x: 0, y: 0, scale: 1, fitScale: 1, fitX: 0, fitY: 0 };
  let scope = viewSettings.scope === 'current' && activeSpace ? 'current' : 'all';
  let search = !focusCard && typeof viewSettings.search === 'string' ? viewSettings.search.slice(0, 128) : '';
  if (focusCard) viewSettings.search = '';
  let layout;
  let hold = null;
  let suppressClick = false;
  let saveTimer;
  let noticeTimer;

  container.innerHTML = `
    <section class="atlas" aria-label="Tab canvas" data-canvas>
      <header class="atlas-toolbar">
        <div class="atlas-heading"><h2>Canvas</h2><span data-atlas-count aria-live="polite"></span></div>
        <div class="atlas-toolbar-actions">
          <label class="atlas-search">${icon('search')}<input type="search" placeholder="Find tabs" aria-label="Find tabs on canvas" data-canvas-search></label>
          <div class="atlas-filter" role="group" aria-label="Visible spaces">
            <button type="button" data-canvas-filter="all" aria-pressed="${scope === 'all'}">All spaces</button>
            ${activeSpace ? `<button type="button" data-canvas-filter="current" aria-pressed="${scope === 'current'}">${escapeMarkup(activeSpace.label)}</button>` : ''}
          </div>
        </div>
      </header>
      <div class="atlas-viewport" tabindex="0" aria-label="Spatial tab overview" aria-describedby="atlas-hint">
        <div class="atlas-world" data-canvas-world></div>
        <div class="atlas-empty" data-canvas-empty hidden>
          ${icon('empty')}
          <h3 data-atlas-empty-title></h3><p data-atlas-empty-text></p>
          <button type="button" data-canvas-clear-search>Clear search</button>
        </div>
      </div>
      <div class="atlas-controls">
        <div class="atlas-control-copy"><p id="atlas-hint">Drag to move <b aria-hidden="true">·</b> Scroll to zoom</p><p data-atlas-notice role="status"></p></div>
        <div class="atlas-control-actions">
          <div class="atlas-history-group">
            <button type="button" class="atlas-history" data-canvas-undo title="Undo layout change (Ctrl+Z)" aria-label="Undo canvas change" disabled>Undo</button>
            <button type="button" class="atlas-history" data-canvas-redo title="Redo layout change (Ctrl+Shift+Z)" aria-label="Redo canvas change" disabled>Redo</button>
          </div>
          <button type="button" class="atlas-export" data-canvas-export title="Export canvas as Markdown" aria-label="Export canvas">Export</button>
          <button type="button" class="atlas-export" data-canvas-board title="Open the visual board" aria-label="Board view">Board</button>
          <button type="button" class="atlas-reset" data-canvas-reset title="Reset layout" aria-label="Reset layout">${icon('reset')}<span>Reset layout</span></button>
          <div class="atlas-zoom" role="group" aria-label="Canvas zoom">
            <button type="button" data-canvas-zoom="out" aria-label="Zoom out" title="Zoom out (−)">${icon('minus')}</button>
            <output aria-label="Zoom level" data-atlas-zoom-display>100%</output>
            <button type="button" data-canvas-zoom="in" aria-label="Zoom in" title="Zoom in (+)">${icon('plus')}</button>
            <button type="button" data-canvas-zoom="fit" aria-label="Fit to view" title="Fit to view (0)">${icon('fit')}</button>
          </div>
        </div>
      </div>
    </section>`;

  const root = container.querySelector('[data-canvas]');
  const viewport = root.querySelector('.atlas-viewport');
  const world = root.querySelector('[data-canvas-world]');
  const count = root.querySelector('[data-atlas-count]');
  const searchField = root.querySelector('[data-canvas-search]');
  const empty = root.querySelector('[data-canvas-empty]');
  const emptyTitle = root.querySelector('[data-atlas-empty-title]');
  const emptyText = root.querySelector('[data-atlas-empty-text]');
  const clearSearch = root.querySelector('[data-canvas-clear-search]');
  const notice = root.querySelector('[data-atlas-notice]');
  const reset = root.querySelector('[data-canvas-reset]');
  const zoomFit = root.querySelector('[data-canvas-zoom="fit"]');
  const hint = root.querySelector('#atlas-hint');
  const zoomOutput = root.querySelector('[data-atlas-zoom-display]');
  const zoomOut = root.querySelector('[data-canvas-zoom="out"]');
  const zoomIn = root.querySelector('[data-canvas-zoom="in"]');
  const undoButton = root.querySelector('[data-canvas-undo]');
  const redoButton = root.querySelector('[data-canvas-redo]');
  const markers = new Map();
  const controls = new AbortController();
  const options = { signal: controls.signal };
  const positionPrefix = () => scope === 'current' ? `current/${activeSpace.id}/` : 'all/';
  const viewKey = () => scope === 'current' ? `space=${activeSpace.id}` : 'all';

  function updateView() {
    world.style.transform = `translate(${motion.x}px, ${motion.y}px) scale(${motion.scale})`;
    const tile = motion.scale * 24;
    viewport.style.backgroundSize = `${tile}px ${tile}px, cover`;
    viewport.style.backgroundPosition = `${motion.x % tile}px ${motion.y % tile}px, center`;
    zoomOutput.value = `${Math.round(100 * motion.scale / motion.fitScale)}%`;
    zoomOut.disabled = !empty.hidden || motion.scale <= motion.fitScale * MIN_ZOOM + 0.005;
    zoomIn.disabled = !empty.hidden || motion.scale >= motion.fitScale * MAX_ZOOM - 0.005;
    zoomFit.disabled = !empty.hidden;
    undoButton.disabled = !history.past.length;
    redoButton.disabled = !history.future.length;
  }

  function snapshot() {
    return { positions: JSON.parse(JSON.stringify(positions)), viewSettings: JSON.parse(JSON.stringify(viewSettings)) };
  }

  function recordHistory(before) {
    history.past.push(before || snapshot());
    if (history.past.length > MAX_HISTORY) history.past.shift();
    history.future = [];
    updateView();
  }

  function applyHistory(state) {
    const focused = world.contains(document.activeElement)
      ? document.activeElement.closest('[data-canvas-card]')?.dataset.canvasCard : undefined;
    positions = state.positions;
    viewSettings = state.viewSettings;
    writeStorage(STORAGE_KEY, positions);
    writeStorage(VIEW_STORAGE_KEY, viewSettings);
    render();
    if (focused) {
      // Rebuilding the cards must not drop keyboard focus after an undo or redo.
      const card = [...markers.values()].find(marker => marker.button.dataset.canvasCard === focused);
      card?.button.focus({ preventScroll: true });
    }
  }

  function undo() {
    if (!history.past.length) return;
    history.future.push(snapshot());
    applyHistory(history.past.pop());
    noticeText('Undid the last layout change.');
  }

  function redo() {
    if (!history.future.length) return;
    history.past.push(snapshot());
    applyHistory(history.future.pop());
    noticeText('Redid the layout change.');
  }

  function noticeText(message) {
    if (notify) notify(message, 'success');
    else {
      notice.textContent = message;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => { notice.textContent = ''; }, 2400);
    }
  }

  function exportOutline() {
    try {
      const blob = new Blob([canvasToMarkdown(spaces)], { type: 'text/markdown' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'orbit-canvas.md';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      noticeText('Canvas exported as Markdown.');
    } catch {
      noticeText('Could not export Canvas in this browser.');
    }
  }

  function rememberView(immediate = false) {
    if (search || !empty.hidden) return;
    const zoomLevel = motion.scale / motion.fitScale;
    viewSettings[viewKey()] = {
      level: zoomLevel,
      x: (motion.x - viewport.clientWidth / 2) / motion.scale - (motion.fitX - viewport.clientWidth / 2) / motion.fitScale,
      y: (motion.y - viewport.clientHeight / 2) / motion.scale - (motion.fitY - viewport.clientHeight / 2) / motion.fitScale,
    };
    clearTimeout(saveTimer);
    if (immediate) writeStorage(VIEW_STORAGE_KEY, viewSettings);
    else saveTimer = setTimeout(() => writeStorage(VIEW_STORAGE_KEY, viewSettings), 180);
  }

  function fit(restore = false) {
    const margin = viewport.clientWidth < 640 ? 36 : 52;
    const widthRatio = (viewport.clientWidth - margin) / layout.width;
    const heightRatio = (viewport.clientHeight - margin) / layout.height;
    motion.fitScale = Math.max(0.2, Math.min(1.18, widthRatio, layout.scrollToFit ? Infinity : heightRatio));
    motion.fitX = (viewport.clientWidth - layout.width * motion.fitScale) / 2;
    motion.fitY = Math.max(16, (viewport.clientHeight - layout.height * motion.fitScale) / 2);
    const saved = restore && !search ? viewSettings[viewKey()] : null;
    const level = Number.isFinite(saved?.level) ? clamp(saved.level, MIN_ZOOM, MAX_ZOOM) : 1;
    motion.scale = motion.fitScale * level;
    const centerX = viewport.clientWidth / 2;
    const centerY = viewport.clientHeight / 2;
    motion.x = centerX + (motion.fitX - centerX) * level + (Number.isFinite(saved?.x) ? saved.x * motion.scale : 0);
    motion.y = centerY + (motion.fitY - centerY) * level + (Number.isFinite(saved?.y) ? saved.y * motion.scale : 0);
    updateView();
  }

  function fitEverything() {
    fit();
    let left = 0;
    let top = 0;
    let right = layout.width;
    let bottom = layout.height;
    for (const marker of markers.values()) {
      left = Math.min(left, marker.x);
      top = Math.min(top, marker.y);
      right = Math.max(right, marker.x + CARD_WIDTH);
      bottom = Math.max(bottom, marker.y + CARD_HEIGHT);
    }
    const margin = viewport.clientWidth < 640 ? 36 : 52;
    const width = right - left;
    const height = bottom - top;
    motion.scale = clamp(
      Math.min((viewport.clientWidth - margin) / width, (viewport.clientHeight - margin) / height),
      MIN_ZOOM * motion.fitScale,
      motion.fitScale,
    );
    motion.x = (viewport.clientWidth - width * motion.scale) / 2 - left * motion.scale;
    motion.y = (viewport.clientHeight - height * motion.scale) / 2 - top * motion.scale;
    updateView();
    rememberView();
  }

  function setMarkerPosition(marker, x, y) {
    marker.x = x;
    marker.y = y;
    marker.button.style.left = `${x}px`;
    marker.button.style.top = `${y}px`;
  }

  function persist(marker) {
    positions[marker.key] = { x: marker.x - marker.baseX, y: marker.y - marker.baseY };
    writeStorage(STORAGE_KEY, positions);
  }

  function render() {
    const visibleSpaces = scope === 'all' ? spaces : [activeSpace];
    const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = terms.length ? visibleSpaces.map((space) => ({
      ...space,
      tabs: space.tabs.filter((tab) => {
        const content = [tab.title, tab.category, tab.address, tab.url, space.label].join(' ').toLowerCase();
        return terms.every((term) => content.includes(term));
      }),
    })).filter((space) => space.tabs.length) : visibleSpaces;
    const shownCount = shown.reduce((total, space) => total + space.tabs.length, 0);
    layout = getLayout(shown, viewport.clientWidth);
    markers.clear();
    world.style.width = `${layout.width}px`;
    world.style.height = `${layout.height}px`;
    world.innerHTML = '';
    world.hidden = !shownCount;
    empty.hidden = Boolean(shownCount);
    if (!shownCount) {
      emptyTitle.textContent = search ? 'No matching tabs' : 'Canvas is empty';
      emptyText.textContent = search ? 'Try a different title, address or space.' : 'Open a tab and it will appear here.';
      clearSearch.hidden = !search;
    }
    count.textContent = `${shownCount} ${search ? (shownCount === 1 ? 'match' : 'matches') : (shownCount === 1 ? 'open tab' : 'open tabs')}`;
    reset.disabled = !shownCount && !search;

    for (const group of layout.groups) {
      const { space } = group;
      const rail = document.createElement('section');
      rail.className = 'atlas-group';
      rail.style.setProperty('--space-color', space.color || '#ff8556');
      rail.style.left = `${group.x}px`;
      rail.style.top = `${group.y}px`;
      rail.style.width = `${group.width}px`;
      rail.style.height = `${group.height}px`;
      rail.innerHTML = `<header class="atlas-group-title"><h3><span></span>${escapeMarkup(space.label)}</h3><small>${space.tabs.length} ${space.tabs.length === 1 ? 'tab' : 'tabs'}</small></header>`;
      world.append(rail);

      space.tabs.forEach((tab, index) => {
        const frame = document.createElement('template');
        frame.innerHTML = cardMarkup(tab, space, activeTabId).trim();
        const button = frame.content.firstElementChild;
        if (search) button.removeAttribute('aria-keyshortcuts');
        button.style.setProperty('--space-color', space.color || '#ff8556');
        const baseX = group.x + 18 + (index % group.cardColumns) * (CARD_WIDTH + CARD_GAP);
        const baseY = group.y + 55 + Math.floor(index / group.cardColumns) * (CARD_HEIGHT + CARD_GAP);
        const key = `${positionPrefix()}${scope === 'all' ? `${space.id}/` : ''}${tab.id}`;
        const marker = { key, button, baseX, baseY, x: baseX, y: baseY };
        const previous = search ? null : positions[key];
        if (Number.isFinite(previous?.x) && Number.isFinite(previous?.y)) {
          setMarkerPosition(marker, baseX + previous.x, baseY + previous.y);
        } else {
          setMarkerPosition(marker, baseX, baseY);
        }
        markers.set(button, marker);
        world.append(button);
      });
    }
    fit(true);
    if (focusCard && viewport.clientWidth && viewport.clientHeight) {
      const card = [...markers.values()].find(marker => marker.button.dataset.canvasCard === focusCard);
      if (!card) return;
      focusCard = null;
      motion.scale = Math.min(Math.max(motion.scale, .9), motion.fitScale * MAX_ZOOM, viewport.clientWidth / (CARD_WIDTH + 20));
      motion.x = viewport.clientWidth / 2 - (card.x + CARD_WIDTH / 2) * motion.scale;
      motion.y = viewport.clientHeight / 2 - (card.y + CARD_HEIGHT / 2) * motion.scale;
      updateView();
      rememberView(true);
      card.button.focus({ preventScroll: true });
    }
  }

  function setSearch(value) {
    const next = value.trim().slice(0, 128);
    if (search === next) return;
    search = next;
    viewSettings.search = next;
    writeStorage(VIEW_STORAGE_KEY, viewSettings);
    root.classList.toggle('atlas-filtered', Boolean(search));
    hint.firstChild.textContent = search ? 'Drag to pan ' : 'Drag to move ';
    render();
  }

  function clearQuery() {
    searchField.value = '';
    setSearch('');
    searchField.focus();
  }

  function resetLayout() {
    recordHistory();
    const prefix = positionPrefix();
    for (const key of Object.keys(positions)) {
      if (key.startsWith(prefix)) delete positions[key];
    }
    delete viewSettings[viewKey()];
    writeStorage(STORAGE_KEY, positions);
    writeStorage(VIEW_STORAGE_KEY, viewSettings);
    render();
    const message = 'Canvas layout reset';
    if (notify) notify(message, 'success');
    else {
      notice.textContent = message;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => { notice.textContent = ''; }, 2400);
    }
  }

  function zoom(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
    if (!empty.hidden || hold?.dragging) return;
    const next = clamp(motion.scale * factor, motion.fitScale * MIN_ZOOM, motion.fitScale * MAX_ZOOM);
    const ratio = next / motion.scale;
    motion.x = x - (x - motion.x) * ratio;
    motion.y = y - (y - motion.y) * ratio;
    motion.scale = next;
    updateView();
    rememberView();
  }

  function releasePointer(event) {
    if (!hold || event.pointerId !== hold.id) return;
    if (hold.dragging) {
      if (hold.marker) {
        hold.marker.button.classList.remove('atlas-card-dragging');
        if (hold.history) recordHistory(hold.history);
        persist(hold.marker);
      } else rememberView(true);
      viewport.classList.remove('atlas-panning');
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    }
    hold = null;
  }

  root.addEventListener('click', (event) => {
    if (suppressClick) return;
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.canvasFilter && target.dataset.canvasFilter !== scope) {
      scope = target.dataset.canvasFilter;
      viewSettings.scope = scope;
      writeStorage(VIEW_STORAGE_KEY, viewSettings);
      for (const button of root.querySelectorAll('[data-canvas-filter]')) {
        button.setAttribute('aria-pressed', String(button === target));
      }
      render();
    }
    if (target.hasAttribute('data-canvas-clear-search')) clearQuery();
    if (target.hasAttribute('data-canvas-reset')) resetLayout();
    if (target.hasAttribute('data-canvas-undo')) undo();
    if (target.hasAttribute('data-canvas-redo')) redo();
    if (target.hasAttribute('data-canvas-export')) exportOutline();
    if (target.hasAttribute('data-canvas-board')) onSwitchBoard?.();
    if (target.dataset.canvasZoom === 'in') zoom(1.2);
    if (target.dataset.canvasZoom === 'out') zoom(1 / 1.2);
    if (target.dataset.canvasZoom === 'fit') fitEverything();
    if (target.dataset.canvasCard) openTab(target.dataset.canvasSpace, target.dataset.canvasCard);
  }, options);

  searchField.addEventListener('input', () => setSearch(searchField.value), options);
  searchField.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && searchField.value) {
      event.preventDefault();
      event.stopPropagation();
      clearQuery();
    }
    if (event.key === 'Enter') {
      const firstMatch = markers.keys().next().value;
      if (firstMatch && search) {
        event.preventDefault();
        firstMatch.click();
      }
    }
    if (event.key === 'ArrowDown') {
      const firstMatch = markers.keys().next().value;
      if (firstMatch) {
        event.preventDefault();
        firstMatch.focus({ preventScroll: true });
      }
    }
  }, options);

  viewport.addEventListener('wheel', (event) => {
    if (!empty.hidden) return;
    event.preventDefault();
    const bounds = viewport.getBoundingClientRect();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    zoom(Math.exp(-Math.max(-80, Math.min(delta, 80)) * 0.005), event.clientX - bounds.left, event.clientY - bounds.top);
  }, { ...options, passive: false });

  viewport.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || hold || !empty.hidden) return;
    const marker = search ? null : markers.get(event.target.closest('[data-canvas-card]'));
    hold = { id: event.pointerId, marker, history: marker ? snapshot() : null, startX: event.clientX, startY: event.clientY, x: marker?.x ?? motion.x, y: marker?.y ?? motion.y, dragging: false };
  }, options);

  viewport.addEventListener('pointermove', (event) => {
    if (!hold || event.pointerId !== hold.id) return;
    const dx = event.clientX - hold.startX;
    const dy = event.clientY - hold.startY;
    if (!hold.dragging) {
      if (Math.hypot(dx, dy) < 5) return;
      hold.dragging = true;
      viewport.setPointerCapture(event.pointerId);
      (hold.marker?.button || viewport).classList.add(hold.marker ? 'atlas-card-dragging' : 'atlas-panning');
    }
    if (hold.marker) {
      setMarkerPosition(hold.marker, hold.x + dx / motion.scale, hold.y + dy / motion.scale);
    } else {
      motion.x = hold.x + dx;
      motion.y = hold.y + dy;
      updateView();
    }
  }, options);

  window.addEventListener('pointerup', releasePointer, options);
  window.addEventListener('pointercancel', releasePointer, options);
  window.addEventListener('pagehide', () => writeStorage(VIEW_STORAGE_KEY, viewSettings), options);
  viewport.addEventListener('lostpointercapture', releasePointer, options);

  world.addEventListener('focusin', (event) => {
    const marker = markers.get(event.target);
    if (!marker || !event.target.matches(':focus-visible')) return;
    const focusPadding = 12;
    const x = motion.x + marker.x * motion.scale;
    const y = motion.y + marker.y * motion.scale;
    const maxX = viewport.clientWidth - CARD_WIDTH * motion.scale - focusPadding;
    const maxY = viewport.clientHeight - CARD_HEIGHT * motion.scale - focusPadding;
    motion.x += clamp(x, focusPadding, Math.max(focusPadding, maxX)) - x;
    motion.y += clamp(y, focusPadding, Math.max(focusPadding, maxY)) - y;
    viewport.scrollTop = 0;
    viewport.scrollLeft = 0;
    updateView();
    rememberView();
  }, options);

  root.addEventListener('keydown', (event) => {
    if (event.target === searchField) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z' && !search && empty.hidden) {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (event.metaKey || event.ctrlKey || !empty.hidden) return;
    const marker = markers.get(event.target.closest('[data-canvas-card]'));
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (direction && marker && event.altKey && !search) {
      event.preventDefault();
      recordHistory();
      setMarkerPosition(marker, marker.x + direction[0] * 16, marker.y + direction[1] * 16);
      persist(marker);
    } else if (direction && event.target === viewport) {
      event.preventDefault();
      motion.x -= direction[0] * 56;
      motion.y -= direction[1] * 56;
      updateView();
      rememberView();
    } else if (event.key === '=' || event.key === '+' || event.key === '-' || event.key === '0') {
      event.preventDefault();
      if (event.key === '0') fitEverything();
      else zoom(event.key === '-' ? 1 / 1.2 : 1.2);
    }
  }, options);

  searchField.maxLength = 128;
  searchField.value = search;
  root.classList.toggle('atlas-filtered', Boolean(search));
  if (search) hint.firstChild.textContent = 'Drag to pan ';
  render();
  let priorWidth = viewport.clientWidth;
  let priorHeight = viewport.clientHeight;
  const resizing = new ResizeObserver(() => {
    if (priorWidth === viewport.clientWidth && priorHeight === viewport.clientHeight) return;
    priorWidth = viewport.clientWidth;
    priorHeight = viewport.clientHeight;
    if (hold) releasePointer({ pointerId: hold.id });
    render();
  });
  resizing.observe(viewport);

  return () => {
    clearTimeout(saveTimer);
    clearTimeout(noticeTimer);
    writeStorage(VIEW_STORAGE_KEY, viewSettings);
    controls.abort();
    resizing.disconnect();
  };
}
