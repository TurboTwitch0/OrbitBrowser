import '@fontsource-variable/inter';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import './styles.css';
import './pages.css';
import './canvas.css';
import './motion.css';
import { icon } from './icons.js';
import { SPACES, renderPage, bindPageActions, addStudioNote } from './pages.js';
import { mountCanvas } from './canvas.js';
import { getAudioState, subscribeAudio, toggleAudio } from './audio.js';
import { mountAmbient } from './ambient.js';
import { mountTurbo } from './turbo.js';
import { registerTurboOffline } from './turbo-ai.js';
import { read, save, objectFromStorage, parseWebAddress } from './state.js';
import { mountOrbitApp } from './App.jsx';

const orbitWorkspace = mountOrbitApp(document.querySelector('#orbit-root'));
const app = orbitWorkspace.legacy;
const ambient = mountAmbient();
const toast = document.querySelector('#toast');
const escape = (value = '') => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const storedSettings = objectFromStorage('orbit.settings');
const settings = {
  name: typeof storedSettings.name === 'string' ? storedSettings.name.slice(0, 32) : '',
  engine: storedSettings.engine === 'google' ? 'google' : 'duckduckgo',
  motion: storedSettings.motion === 'off' ? 'off' : 'system'
};
const pageState = objectFromStorage('orbit.pages');
const lastTabs = objectFromStorage('orbit.tabs');
const storedLinks = read('orbit.links', []);
let links = Array.isArray(storedLinks) ? storedLinks.filter(link =>
  typeof link?.id === 'string' && /^link-[a-z0-9-]+$/.test(link.id) &&
  typeof link.title === 'string' && SPACES.some(space => space.id === link.spaceId) &&
  typeof link.url === 'string' && parseWebAddress(link.url)
) : [];
const spaces = () => SPACES.map(space => ({
  ...space,
  tabs: [...space.tabs, ...links.filter(link => link.spaceId === space.id)
    .map(link => ({ ...link, category: 'bookmark' }))]
}));
const savedNavigation = objectFromStorage('orbit.navigation');
const visits = [{
  spaceId: 'home', tabId: 'today'
}];
let visitIndex = 0;
if (Array.isArray(savedNavigation.visits)) {
  const valid = savedNavigation.visits.filter(visit => spaces().some(space =>
    space.id === visit?.spaceId && space.tabs.some(tab => tab.id === visit?.tabId))).slice(-60);
  if (valid.length) {
    visits.splice(0, 1, ...valid);
    visitIndex = Number.isInteger(savedNavigation.index) ?
      Math.max(0, Math.min(savedNavigation.index, valid.length - 1)) : valid.length - 1;
  }
}

let canvas = savedNavigation.canvas === true;
const requestedMode = location.hash.toLowerCase();
let turboEntryAgent = { '#turbo-search': 'search', '#turbo-ai': 'general' }[requestedMode];
if (turboEntryAgent || requestedMode === '#turboagents' || requestedMode !== '#orbit-dashboard' && /^\/orbitbrowser\/?$/.test(location.pathname)) {
  const destination = { spaceId: 'home', tabId: 'turboagents' };
  if (visits[visitIndex]?.tabId !== destination.tabId) {
    visits.splice(visitIndex + 1, Infinity, destination);
    visitIndex = visits.length - 1;
  }
  canvas = false;
}
let mobileSidebar = false;
let tabFilter = typeof savedNavigation.filter === 'string' ? savedNavigation.filter.slice(0, 128) : '';
let disposeCanvas;
let disposePage;
let commandIndex = 0;
let commandChoices = [];
let restoreFocus;
let toastTimer;
let linkEditId;
let previousView;

const current = () => visits[visitIndex];
const currentSpace = () => spaces().find(space => space.id === current().spaceId);
const currentTab = () => currentSpace().tabs.find(tab => tab.id === current().tabId);
const isDashboard = tab => tab.category === 'dashboard' || tab.id === 'today';
const entry = (spaceId, tabId) => ({ spaceId, tabId });

function persistNavigation() {
  save('orbit.tabs', lastTabs);
  save('orbit.navigation', { visits, index: visitIndex, canvas, filter: tabFilter });
}

function selectTab(spaceId, tabId) {
  if (!spaces().find(space => space.id === spaceId)?.tabs.some(tab => tab.id === tabId)) return;
  if (current().spaceId !== spaceId) tabFilter = '';
  canvas = false;
  mobileSidebar = false;
  lastTabs[spaceId] = tabId;
  if (current().spaceId !== spaceId || current().tabId !== tabId) {
    visits.splice(visitIndex + 1, Infinity, entry(spaceId, tabId));
    if (visits.length > 60) visits.shift();
    visitIndex = visits.length - 1;
  }
  persistNavigation();
  render();
  app.querySelector('#workspace').focus({ preventScroll: true });
}

function selectSpace(spaceId) {
  const space = spaces().find(item => item.id === spaceId);
  if (!space) return;
  const tab = space.tabs.find(item => item.id === lastTabs[spaceId]) ?? space.tabs[0];
  const wasDrawer = mobileSidebar;
  selectTab(spaceId, tab.id);
  if (!wasDrawer) app.querySelector('[data-space][aria-current="true"]')?.focus({ preventScroll: true });
}

function traverse(delta) {
  const destination = visitIndex + delta;
  if (destination < 0 || destination >= visits.length) return;
  if (current().spaceId !== visits[destination].spaceId) tabFilter = '';
  visitIndex = destination;
  lastTabs[current().spaceId] = current().tabId;
  canvas = false;
  persistNavigation();
  render();
  app.querySelector('#workspace').focus({ preventScroll: true });
}

const categories = {
  dashboard: 'Start page', journal: 'Personal notes', radio: 'Focus audio',
  reading: 'Reading list', article: 'Reading list', notes: 'Notes', document: 'Notes',
  checklist: 'Checklist', palette: 'Color palette', links: 'Bookmarks', bookmarks: 'Bookmarks',
  bookmark: 'Saved link', schedule: 'Study planner', library: 'Library', studio: 'Idea board',
  agents: 'TurboUniverse chat and app directory'
};
const categoryIcon = tab => tab.category === 'agents' ? 'sparkles' : tab.category === 'radio' ? 'headphones' : /reading|article|links|bookmark/.test(tab.category) ? 'globe' : isDashboard(tab) ? 'orbit' : 'note';
const categoryLabel = tab => categories[tab.category] ?? tab.category ?? 'Page';

function miniature(tab) {
  if (tab.category === 'agents') return `<span class="mini-art mini-turbo">${icon('sparkles', 33)}</span>`;
  if (isDashboard(tab)) return `<span class="mini-art mini-dawn"><span>Orbit Today</span></span>`;
  if (tab.category === 'radio') return `<span class="mini-art mini-audio"><span class="wave" aria-hidden="true">${'<i></i>'.repeat(19)}</span></span>`;
  if (/reading|article|links|bookmark/.test(tab.category)) return `<span class="mini-art mini-atlas">${icon('globe', 37)}</span>`;
  if (tab.category === 'palette') return '<span class="mini-art mini-palette"><i></i><i></i><i></i></span>';
  if (tab.category === 'checklist') return '<span class="mini-art mini-list"><span><i></i><i></i><i></i></span></span>';
  return '<span class="mini-art mini-paper"><span><i></i><i></i><i></i><i></i></span></span>';
}

function header(tab) {
  const address = isDashboard(tab) ? 'Search the web or enter a URL' : tab.url || `orbit://${current().spaceId}/${tab.id}`;
  return `<header class="topbar">
    <div class="brand-area">
      <button type="button" class="icon-button sidebar-toggle" id="sidebar-toggle" aria-label="Toggle sidebar" aria-controls="workspace-sidebar" aria-expanded="${mobileSidebar}">${icon('menu')}</button>
      <button type="button" class="brand" data-action="home" aria-label="Orbit home">
        <span class="brand-symbol">${icon('orbit', 22)}</span><span>orbit<span class="brand-period">.</span></span>
      </button>
    </div>
    <div class="toolbar">
      <div class="history-controls">
        <button type="button" class="icon-button" data-action="back" aria-label="Back" title="Back" ${visitIndex === 0 ? 'disabled' : ''}>${icon('left', 17)}</button>
        <button type="button" class="icon-button" data-action="forward" aria-label="Forward" title="Forward" ${visitIndex === visits.length - 1 ? 'disabled' : ''}>${icon('right', 17)}</button>
        <button type="button" class="icon-button" data-action="reload" aria-label="Reload workspace" title="Reload workspace">${icon('refresh', 16)}</button>
      </div>
      <button type="button" class="address" id="command" aria-label="Search, open a tab, or go to a URL">
        ${icon(isDashboard(tab) ? 'search' : 'link', 16)}<span>${escape(address)}</span><kbd>Ctrl K</kbd>
      </button>
      <button type="button" id="canvas-toggle" class="canvas-button" aria-pressed="${canvas}" title="Canvas · Ctrl Shift K">${icon('canvas', 15)}<span>Canvas</span></button>
    </div>
  </header>`;
}

function matchingTabs(space) {
  const words = tabFilter.trim().toLowerCase().split(/\s+/);
  return space.tabs.filter(tab => words.every(word =>
    `${tab.title} ${categoryLabel(tab)} ${tab.url || ''}`.toLowerCase().includes(word)));
}

function filterStatus(space) {
  const count = matchingTabs(space).length;
  return `${count} ${count === 1 ? 'tab' : 'tabs'} shown`;
}

function visualTabs(space, activeTab) {
  const matches = matchingTabs(space);
  if (!matches.length) return '<p class="tabs-empty">No matching tabs. Try another search.</p>';
  return matches.map(tab => `<button type="button" class="visual-tab${tab.id === activeTab.id ? ' current-tab' : ''}" data-tab="${tab.id}" data-tab-space="${space.id}" ${tab.id === activeTab.id ? 'aria-current="page"' : ''}>
    ${miniature(tab)}<span class="visual-tab-title"><span>${escape(tab.title)}</span>${tab.id === activeTab.id ? '<i></i>' : ''}</span>
  </button>`).join('');
}

function updateTabFilter(value) {
  tabFilter = value.slice(0, 128);
  const space = currentSpace();
  app.querySelector('#tab-filter').value = tabFilter;
  app.querySelector('.visual-tabs').innerHTML = visualTabs(space, currentTab());
  app.querySelector('.tab-filter-status').textContent = tabFilter ? filterStatus(space) : '';
  app.querySelector('#clear-tab-filter').hidden = !tabFilter;
  persistNavigation();
}

function savedLinkPage(tab) {
  const url = parseWebAddress(tab.url);
  return `<section class="saved-link-view" aria-labelledby="saved-link-title">
    <div class="saved-link-mark">${icon('globe', 31)}</div>
    <p class="section-caption">Saved link · ${escape(currentSpace().label)}</p>
    <h1 id="saved-link-title">${escape(tab.title)}</h1>
    <p class="saved-link-address">${escape(url.href)}</p>
    <div class="saved-link-actions">
      <a class="primary-button" id="open-link" href="${escape(url.href)}" target="_blank" rel="noopener noreferrer">Open website ${icon('diagonal', 15)}</a>
      <button class="utility-button" type="button" id="edit-link">Edit link</button>
      <button class="utility-button" type="button" id="remove-link">Remove link</button>
    </div>
  </section>`;
}

function sidebar(space, tab) {
  return `<aside class="sidebar${mobileSidebar ? ' sidebar-open' : ''}" id="workspace-sidebar" aria-label="Workspaces">
    <div class="sidebar-scroll">
      <div class="section-caption">Spaces</div>
      <nav class="space-list" aria-label="Switch space">
        ${spaces().map(item => `<button type="button" class="space-button${item.id === space.id ? ' selected' : ''}" data-space="${item.id}" style="--space-color:${item.color}" ${item.id === space.id ? 'aria-current="true"' : ''}>
          <span class="space-icon">${icon(item.id, 16)}</span><span>${escape(item.label)}</span><span class="space-count">${item.tabs.length}</span>
        </button>`).join('')}
      </nav>
      <div class="tabs-heading"><div class="section-caption">${escape(space.label)} tabs</div><button type="button" id="add-link" class="icon-button" aria-label="Add a saved link" title="Add a saved link">${icon('plus', 17)}</button></div>
      <div class="tab-filter">${icon('search', 14)}
        <input type="search" id="tab-filter" aria-label="Filter tabs" maxlength="128" placeholder="Filter tabs" value="${escape(tabFilter)}">
        <button type="button" id="clear-tab-filter" aria-label="Clear tab filter" ${tabFilter ? '' : 'hidden'}>${icon('close', 13)}</button>
      </div>
      <nav class="visual-tabs" aria-label="${escape(space.label)} tabs" style="--space-color:${space.color}">${visualTabs(space, tab)}</nav>
      <p class="tab-filter-status" role="status">${tabFilter ? filterStatus(space) : ''}</p>
    </div>
    <div class="sidebar-bottom">
      <div class="focus-player">
        <span class="focus-icon">${icon('headphones', 18)}</span>
        <div><strong>Focus radio</strong><span id="focus-status">Ambient audio</span></div>
        <button type="button" class="focus-toggle" id="focus-toggle" aria-label="Play focus radio">${icon('play', 16)}</button>
      </div>
      <button type="button" class="profile" id="settings-toggle" aria-label="Workspace settings">
        <span class="profile-avatar">${escape((settings.name.trim()[0] || 'O').toUpperCase())}</span><span class="profile-name"><strong>${escape(settings.name.trim() || 'Personal workspace')}</strong><small>Settings</small></span>${icon('settings', 17)}
      </button>
    </div>
  </aside>`;
}

function dashboard(space) {
  const now = new Date();
  const dateKey = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
  const date = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(now);
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const title = settings.name.trim() ? `${greeting}, ${escape(settings.name.trim().split(/\s+/)[0])}.` : `${greeting}.`;
  return `<div class="dashboard">
    <section class="hero">
      <div class="hero-copy">
        <div class="hero-date"><span></span><time datetime="${dateKey}">${escape(date)}</time></div>
        <h1>${title}</h1>
        <button type="button" data-action="orbit-dashboard" class="hero-search" id="open-orbit-dashboard">
          ${icon('search', 19)}<span>Search or go anywhere</span><span class="hero-go">${icon('right', 17)}</span>
        </button>
        <div class="hero-turbo-actions">
          <button type="button" id="open-turbo" class="hero-turbo" data-tab="turboagents" data-tab-space="home">${icon('sparkles', 16)} Open TurboAgents ${icon('diagonal', 14)}</button>
          <button type="button" id="open-turbo-ai" class="hero-turbo" data-action="turbo-ai">${icon('bolt', 16)} Ask Turbo AI</button>
          <button type="button" id="open-turbo-search" class="hero-turbo" data-action="turbo-search">${icon('search', 16)} Search with sources</button>
        </div>
      </div>
    </section>
    <section class="quick-access" aria-labelledby="quick-title">
      <div class="quick-heading"><h2 id="quick-title">Quick access</h2>
        <button type="button" data-action="canvas" class="quick-canvas">Open canvas ${icon('diagonal', 14)}</button>
      </div>
      <div class="quick-grid">
        ${space.tabs.filter(tab => !isDashboard(tab) && tab.id !== 'turboagents').map((tab, index) => `<button type="button" class="quick-card" style="--entry-index:${Math.min(index, 5)}" data-tab="${tab.id}" data-tab-space="${space.id}">
          ${miniature(tab)}
          <span class="quick-card-text"><span class="quick-card-icon">${icon(categoryIcon(tab), 17)}</span><span><strong>${escape(tab.title)}</strong><small>${escape(categoryLabel(tab))}</small></span>${icon('diagonal', 15)}</span>
        </button>`).join('')}
      </div>
    </section>
  </div>`;
}

function dialogs() {
  return `<dialog id="command-dialog" class="command-dialog" aria-label="Search and navigation">
    <div class="command-field">${icon('search', 21)}<input id="command-input" type="search" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="command-results" maxlength="2048" autocomplete="off" placeholder="Find a tab, search, or enter a URL" aria-label="Find a tab, search, or enter a URL"><button type="button" data-action="close-dialog" aria-label="Close search"><kbd>Esc</kbd></button></div>
    <div id="command-results" class="command-results" role="listbox" aria-label="Suggestions"></div>
    <p id="command-status" role="status"></p>
    <div class="command-help"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>↵</kbd> Open</span></div>
  </dialog>
  <dialog id="settings-dialog" class="settings-dialog" aria-labelledby="settings-title">
    <form id="settings-form">
      <div class="settings-heading"><h2 id="settings-title">Workspace settings</h2><button type="button" class="icon-button" data-action="close-dialog" aria-label="Close settings">${icon('close')}</button></div>
      <label for="settings-name">Display name</label><input id="settings-name" name="name" maxlength="32" placeholder="Your name" value="${escape(settings.name)}">
      <label for="settings-engine">Search engine</label><select id="settings-engine" name="engine"><option value="duckduckgo" ${settings.engine === 'duckduckgo' ? 'selected' : ''}>DuckDuckGo</option><option value="google" ${settings.engine === 'google' ? 'selected' : ''}>Google</option></select>
      <label for="settings-motion">Ambient background motion</label><select id="settings-motion" name="motion"><option value="system" ${settings.motion === 'system' ? 'selected' : ''}>Follow device settings</option><option value="off" ${settings.motion === 'off' ? 'selected' : ''}>Off</option></select>
      <button type="submit" class="primary-button">Save settings</button>
    </form>
  </dialog>
  <dialog id="link-dialog" class="settings-dialog" aria-labelledby="link-dialog-title">
    <form id="link-form">
      <div class="settings-heading"><h2 id="link-dialog-title">Add a saved link</h2><button type="button" class="icon-button" data-action="close-dialog" aria-label="Close link editor">${icon('close')}</button></div>
      <p class="dialog-copy">Save a website as a tab in ${escape(currentSpace().label)}.</p>
      <label for="link-url">Website address</label><input id="link-url" name="url" type="text" inputmode="url" autocomplete="url" maxlength="2048" placeholder="https://example.com" required aria-describedby="link-error">
      <label for="link-title">Tab name <span class="dialog-optional">(optional)</span></label><input id="link-title" name="title" maxlength="60">
      <p id="link-error" class="form-error" role="alert" hidden></p>
      <button type="submit" class="primary-button">Save link</button>
    </form>
  </dialog>
  <dialog id="remove-link-dialog" class="settings-dialog" aria-labelledby="remove-title">
    <form id="remove-link-form">
      <div class="settings-heading"><h2 id="remove-title">Remove saved link?</h2></div>
      <p class="dialog-copy">This removes the link from this workspace.</p>
      <div class="dialog-actions"><button type="button" data-action="close-dialog" class="utility-button" autofocus>Cancel</button><button type="submit" class="primary-button" id="confirm-remove-link">Remove</button></div>
    </form>
  </dialog>`;
}

function renderWorkspace(tab) {
  disposePage?.();
  disposePage = undefined;
  const workspace = app.querySelector('#workspace');
  if (canvas) return;
  if (isDashboard(tab)) workspace.innerHTML = dashboard(currentSpace());
  else if (tab.category === 'bookmark') workspace.innerHTML = savedLinkPage(tab);
  else if (tab.category === 'agents') {
    disposePage = mountTurbo(workspace, {
      notify: showToast,
      initialAgent: turboEntryAgent,
      webSearch: searchDestination,
      navigation: {
        spaces,
        openTab: selectTab,
        openSpace: selectSpace,
        openCanvas: () => { if (!canvas) toggleCanvas(); },
        saveNote(text) {
          addStudioNote(pageState, text);
          return save('orbit.pages', pageState);
        }
      }
    });
    turboEntryAgent = undefined;
  }
  else {
    let container = workspace.querySelector('.page-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'page-container';
      workspace.replaceChildren(container);
    }
    container.innerHTML = renderPage(tab, pageContext);
    disposePage = bindPageActions(container, pageContext);
  }
}

function render() {
  disposeCanvas?.();
  disposePage?.();
  disposeCanvas = undefined;
  disposePage = undefined;
  const space = currentSpace();
  const tab = currentTab();
  const view = canvas ? 'canvas' : tab.id;
  const changed = previousView !== view;
  previousView = view;
  document.title = `${canvas ? 'Canvas' : tab.title} · Orbit Browser`;
  app.innerHTML = `<div class="shell${mobileSidebar ? ' drawer-open' : ''}"${changed ? ' data-shell-transition' : ''}>
    ${header(tab)}
    ${sidebar(space, tab)}
    <button type="button" class="mobile-scrim" data-action="close-sidebar" aria-label="Close sidebar"></button>
    <main class="workspace${canvas ? ' workspace-canvas' : ''}${changed ? ' workspace-enter' : ''}" id="workspace" aria-label="${canvas ? 'Tab canvas' : escape(tab.title)}" tabindex="-1"></main>
    <footer class="statusbar"><span><i style="--space-color:${space.color}"></i>${escape(space.label)} space</span><span>${canvas ? 'Canvas view' : `${space.tabs.length} ${space.tabs.length === 1 ? 'tab' : 'tabs'}`}</span></footer>
  </div>${dialogs()}`;
  if (canvas) disposeCanvas = mountCanvas(app.querySelector('#workspace'), { spaces: spaces(), activeSpaceId: space.id, activeTabId: tab.id, openTab: selectTab, notify: showToast });
  else renderWorkspace(tab);
  ambient.setMode(settings.motion);
  ambient.setTheme(space.id);
  syncFocusRadio();
}

function syncFocusRadio() {
  const button = app.querySelector('#focus-toggle');
  if (!button) return;
  const { playing, title, error, loading } = getAudioState();
  button.innerHTML = icon(playing ? 'pause' : 'play', 16);
  button.setAttribute('aria-label', playing ? 'Pause focus radio' : 'Play focus radio');
  button.setAttribute('aria-busy', String(loading));
  button.disabled = loading;
  app.querySelector('#focus-status').textContent = loading ? 'Tuning in…' : error ? 'Audio unavailable' : playing ? title : 'Ambient audio';
}

const pageContext = {
  pageState,
  navigate: selectTab,
  notify: showToast,
  onChange(options = {}) {
    const persisted = save('orbit.pages', pageState);
    if (options.render !== false) {
      const workspace = app.querySelector('#workspace');
      const scrollTop = workspace.scrollTop;
      const target = document.activeElement?.dataset;
      renderWorkspace(currentTab());
      workspace.scrollTop = scrollTop;
      if (target?.pageAction) {
        [...workspace.querySelectorAll('[data-page-action]')].find(element =>
          Object.entries(target).every(([key, value]) => element.dataset[key] === value)
        )?.focus({ preventScroll: true });
      }
    }
    if (options.kind === 'error') showToast(options.message, 'error');
    else if (!persisted) showToast('Changes are available for this session. Browser storage is unavailable.', 'error');
    else if (options.message) showToast(options.message, options.kind);
  }
};

function showToast(message, kind = 'success') {
  if (!message) return;
  clearTimeout(toastTimer);
  toast.dataset.kind = kind;
  toast.hidden = false;
  toast.querySelector('.toast-icon').innerHTML = icon(kind === 'error' ? 'close' : 'check', 16);
  toast.querySelector('.toast-message').textContent = message;
  toastTimer = setTimeout(hideToast, 4000);
}

function hideToast() {
  clearTimeout(toastTimer);
  toast.hidden = true;
  toast.querySelector('.toast-message').textContent = '';
}

function searchDestination(query) {
  const base = settings.engine === 'google' ? 'https://www.google.com/search?q=' : 'https://duckduckgo.com/?q=';
  return base + encodeURIComponent(query);
}

function openDialog(id, focusSelector) {
  const dialog = app.querySelector(id);
  if (app.querySelector('dialog[open]')) return false;
  restoreFocus = document.activeElement;
  dialog.showModal();
  if (focusSelector) dialog.querySelector(focusSelector)?.focus();
  return true;
}

function closeDialog(dialog) {
  if (!dialog?.open) return;
  dialog.close();
  restoreFocus?.focus({ preventScroll: true });
}

function pickCommand(choice) {
  if (!choice) return;
  const dialog = app.querySelector('#command-dialog');
  if (choice.type === 'tab') {
    closeDialog(dialog);
    selectTab(choice.space.id, choice.tab.id);
  } else if (choice.type === 'save') {
    closeDialog(dialog);
    openLinkEditor(null, choice.url);
  } else {
    app.querySelector(`#command-choice-${commandChoices.indexOf(choice)}`)?.click();
  }
}

function highlightCommand() {
  const input = app.querySelector('#command-input');
  const options = app.querySelectorAll('[data-command-index]');
  options.forEach((option, index) => {
    const active = index === commandIndex;
    option.classList.toggle('highlighted', active);
    option.setAttribute('aria-selected', String(active));
  });
  if (options.length) input.setAttribute('aria-activedescendant', `command-choice-${commandIndex}`);
  else input.removeAttribute('aria-activedescendant');
}

function renderCommandResults() {
  const input = app.querySelector('#command-input');
  const results = app.querySelector('#command-results');
  const query = input.value.trim();
  const words = query.toLowerCase().split(/\s+/);
  const matches = spaces().flatMap(space => space.tabs.map(tab => ({ type: 'tab', tab, space })))
    .filter(({ tab, space }) => {
      const label = `${tab.title} ${space.label} ${tab.category} ${categoryLabel(tab)} ${tab.url || ''}`.toLowerCase();
      return words.every(word => label.includes(word));
    });
  const address = parseWebAddress(query);
  const internal = /^orbit:\/\//i.test(query);
  const offline = !navigator.onLine;
  const web = query && !internal && !offline ? [{
    type: 'web', url: address?.href ?? searchDestination(query), query: address?.protocol === 'https:' ? address.href : query,
    label: address ? `Open ${address.hostname}` : `Search the web for “${query}”`
  }] : [];
  const saveOption = address ? [{ type: 'save', url: address.href, label: `Save link in ${currentSpace().label}` }] : [];
  commandChoices = address ? [...web, ...saveOption, ...matches] : [...matches, ...web];
  commandIndex = 0;
  results.innerHTML = commandChoices.map((choice, index) => {
    const tab = choice.type === 'tab';
    const label = tab ? choice.tab.title : choice.label;
    const sub = tab ? choice.space.label : choice.type === 'save' ? 'Saved tab' : 'Orbit dashboard';
    const content = `${icon(tab ? categoryIcon(choice.tab) : choice.type === 'save' ? 'plus' : 'diagonal', 17)}<span>${escape(label)}</span><small>${escape(sub)}</small>`;
    const attrs = `id="command-choice-${index}" class="command-result" role="option" aria-selected="false" data-command-index="${index}" tabindex="-1"`;
    return choice.type === 'web'
      ? `<a ${attrs} href="${escape(choice.url)}" target="_blank" rel="noopener noreferrer">${content}</a>`
      : `<button type="button" ${attrs}>${content}</button>`;
  }).join('');
  const status = app.querySelector('#command-status');
  status.textContent = query
    ? [matches.length ? '' : 'No matching workspace tabs.', offline ? 'You’re offline. Local tabs are still available.' : ''].filter(Boolean).join(' ')
    : '';
  status.hidden = !status.textContent;
  input.setAttribute('aria-expanded', String(commandChoices.length > 0));
  highlightCommand();
  results.scrollTop = 0;
}

function openCommand() {
  if (app.querySelector('dialog[open]')) return;
  app.querySelector('#command-input').value = '';
  renderCommandResults();
  openDialog('#command-dialog', '#command-input');
}

function openLinkEditor(link = null, prefill = '') {
  const dialog = app.querySelector('#link-dialog');
  linkEditId = link?.id;
  dialog.querySelector('#link-dialog-title').textContent = link ? 'Edit saved link' : 'Add a saved link';
  dialog.querySelector('#link-url').value = link?.url ?? prefill;
  dialog.querySelector('#link-url').removeAttribute('aria-invalid');
  dialog.querySelector('#link-title').value = link?.title ?? '';
  dialog.querySelector('#link-error').hidden = true;
  openDialog('#link-dialog', link || prefill ? '#link-title' : '#link-url');
}

function finishLink(form) {
  const fields = new FormData(form);
  const url = parseWebAddress(fields.get('url'));
  if (!url) {
    const error = form.querySelector('#link-error');
    error.textContent = 'Enter a valid HTTP or HTTPS website address.';
    error.hidden = false;
    const input = form.querySelector('#link-url');
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  const existing = links.find(link => link.id === linkEditId);
  const duplicate = links.find(link => link.spaceId === current().spaceId && link.url === url.href && link.id !== existing?.id);
  if (duplicate) {
    const error = form.querySelector('#link-error');
    error.textContent = 'This address is already saved in this space.';
    error.hidden = false;
    form.querySelector('#link-url').focus();
    return;
  }
  const link = {
    id: existing?.id ?? `link-${crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
    spaceId: current().spaceId, title: fields.get('title').trim() || url.hostname, url: url.href
  };
  links = existing ? links.map(item => item.id === link.id ? link : item) : [...links, link];
  const persisted = save('orbit.links', links);
  closeDialog(form.closest('dialog'));
  tabFilter = '';
  selectTab(link.spaceId, link.id);
  showToast(persisted ? (existing ? 'Link updated' : 'Link saved') : 'Link stored for this session only.', persisted ? 'success' : 'error');
}

function removeLink(form) {
  const tab = currentTab();
  if (tab.category !== 'bookmark') return;
  closeDialog(form.closest('dialog'));
  links = links.filter(link => link.id !== tab.id);
  const persisted = save('orbit.links', links);
  const fallback = currentSpace().tabs[0].id;
  for (let index = visits.length - 1; index >= 0; index--) {
    if (visits[index].tabId !== tab.id) continue;
    visits.splice(index, 1);
    if (index <= visitIndex) visitIndex--;
  }
  if (!visits.length) {
    visits.push(entry(tab.spaceId, fallback));
    visitIndex = 0;
  } else {
    visitIndex = Math.max(0, visitIndex);
  }
  selectTab(tab.spaceId, fallback);
  showToast(persisted ? 'Link removed' : 'Link removed for this session only.', persisted ? 'success' : 'error');
}

function toggleCanvas() {
  canvas = !canvas;
  mobileSidebar = false;
  persistNavigation();
  render();
  app.querySelector('#canvas-toggle').focus({ preventScroll: true });
}

function setDrawer(open) {
  mobileSidebar = open;
  app.querySelector('.shell').classList.toggle('drawer-open', open);
  app.querySelector('.sidebar').classList.toggle('sidebar-open', open);
  app.querySelector('#sidebar-toggle').setAttribute('aria-expanded', String(open));
  if (open) app.querySelector('.space-button.selected')?.focus({ preventScroll: true });
  else app.querySelector('#sidebar-toggle').focus({ preventScroll: true });
}

app.addEventListener('click', async event => {
  if (event.target instanceof HTMLDialogElement) {
    const bounds = event.target.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeDialog(event.target);
    return;
  }
  const link = event.target.closest('a[href]');
  if (link && event.button === 0 && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    const index = link.dataset.commandIndex;
    const choice = index !== undefined && commandChoices[Number(index)];
    if (choice?.type === 'web') {
      event.preventDefault();
      closeDialog(link.closest('dialog'));
      orbitWorkspace.ask(choice.query);
      return;
    }
    const card = link.closest('.turbo-search-card');
    if (orbitWorkspace.open({ url: link.href, title: link.textContent.trim(), excerpt: card?.querySelector('p')?.textContent })) {
      event.preventDefault();
      return;
    }
  }
  const control = event.target.closest('button, a[data-command-index]');
  if (!control || control.disabled || control.hasAttribute('data-page-action')) return;
  const { space, tab, tabSpace, action, commandIndex: choiceIndex } = control.dataset;
  if (space) selectSpace(space);
  else if (tab && tabSpace) selectTab(tabSpace, tab);
  else if (choiceIndex !== undefined) {
    if (control instanceof HTMLAnchorElement) {
      const dialog = control.closest('dialog');
      setTimeout(() => closeDialog(dialog), 0);
    } else pickCommand(commandChoices[Number(choiceIndex)]);
  } else if (control.id === 'command' || action === 'search') openCommand();
  else if (action === 'orbit-dashboard') orbitWorkspace.show();
  else if (action === 'turbo-search' || action === 'turbo-ai') {
    turboEntryAgent = action === 'turbo-ai' ? 'general' : 'search';
    selectTab('home', 'turboagents');
    app.querySelector('#turbo-input')?.focus();
  }
  else if (control.id === 'canvas-toggle' || action === 'canvas') toggleCanvas();
  else if (control.id === 'sidebar-toggle' || action === 'close-sidebar') setDrawer(!mobileSidebar);
  else if (control.id === 'focus-toggle') {
    await toggleAudio();
    const { error } = getAudioState();
    if (error) showToast(error, 'error');
  } else if (control.id === 'settings-toggle') openDialog('#settings-dialog', '#settings-name');
  else if (control.id === 'add-link') openLinkEditor();
  else if (control.id === 'edit-link') openLinkEditor(currentTab());
  else if (control.id === 'remove-link') openDialog('#remove-link-dialog');
  else if (control.id === 'clear-tab-filter') {
    updateTabFilter('');
    app.querySelector('#tab-filter').focus();
  } else if (action === 'close-dialog') closeDialog(control.closest('dialog'));
  else if (action === 'home') selectTab('home', 'today');
  else if (action === 'back') traverse(-1);
  else if (action === 'forward') traverse(1);
  else if (action === 'reload') location.reload();
});

app.addEventListener('cancel', event => {
  if (!event.target.matches('#command-dialog, #settings-dialog, #link-dialog, #remove-link-dialog')) return;
  event.preventDefault();
  closeDialog(event.target);
}, true);

app.addEventListener('input', event => {
  if (event.target.id === 'command-input') renderCommandResults();
  else if (event.target.id === 'tab-filter') updateTabFilter(event.target.value);
  else if (event.target.id === 'link-url') {
    event.target.removeAttribute('aria-invalid');
    app.querySelector('#link-error').hidden = true;
  }
});

app.addEventListener('submit', event => {
  const form = event.target;
  if (form.id === 'link-form') {
    event.preventDefault();
    finishLink(form);
  } else if (form.id === 'remove-link-form') {
    event.preventDefault();
    removeLink(form);
  } else if (form.id === 'settings-form') {
    event.preventDefault();
    const values = new FormData(form);
    settings.name = values.get('name').trim();
    settings.engine = values.get('engine');
    settings.motion = values.get('motion');
    const persisted = save('orbit.settings', settings);
    closeDialog(form.closest('dialog'));
    render();
    app.querySelector('#settings-toggle').focus({ preventScroll: true });
    showToast(persisted ? 'Settings saved' : 'Settings apply for this session only.', persisted ? 'success' : 'error');
  }
});

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing) return;
  if (app.hidden) {
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      document.querySelector('#orbit-dashboard-query')?.focus();
    }
    return;
  }
  const command = app.querySelector('#command-dialog');
  const modal = app.querySelector('dialog[open]');
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !modal) {
    event.preventDefault();
    if (event.shiftKey) toggleCanvas();
    else openCommand();
    return;
  }
  if (command.open && event.target.id === 'command-input') {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (commandChoices.length) {
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        commandIndex = (commandIndex + direction + commandChoices.length) % commandChoices.length;
        highlightCommand();
        app.querySelector('.highlighted')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pickCommand(commandChoices[commandIndex]);
    }
  }
  if (event.key === 'Escape' && !modal) {
    if (event.target.id === 'tab-filter' && tabFilter) {
      event.preventDefault();
      updateTabFilter('');
    } else if (mobileSidebar) setDrawer(false);
    else if (canvas && !event.target.matches('input, textarea, select')) toggleCanvas();
  }
});

function updateNetworkState() {
  if (app.querySelector('#command-dialog')?.open) renderCommandResults();
}

window.addEventListener('online', updateNetworkState);
window.addEventListener('offline', updateNetworkState);
toast.querySelector('#dismiss-toast').addEventListener('click', hideToast);
subscribeAudio(syncFocusRadio);
render();
if (import.meta.env.PROD) {
  void registerTurboOffline();
  window.addEventListener('online', () => void registerTurboOffline());
}
