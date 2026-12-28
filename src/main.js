import { privacyRecovery } from './privacy-bootstrap.js';
import '@fontsource-variable/inter';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import './styles.css';
import './pages.css';
import './motion.css';
import './themes.css';
import { icon } from './icons.js';
import { SPACES, renderPage, pageReference, bindPageActions, addStudioNote, libraryShelf } from './pages.js';
import { getAudioState, subscribeAudio, toggleAudio } from './audio.js';
import { mountAmbient } from './ambient.js';
import { registerTurboOffline } from './offline-shell.js';
import { read, save, objectFromStorage, parseWebAddress, publicAddress } from './state.js';
import { hasCredentialLink, hasCredentials, privacyNotice } from './private-input.js';
import { clearStudyProgress } from './study-progress.js';
import { mountOrbitApp } from './workspace-shell.js';
import { bindSearchField, searchBox } from './search-field.js';
import { rememberSearch } from './intent.js';
import { searchDestination as engineDestination, searchVisit } from './search-request.js';
import { openSavedAnswer } from './saved-answer.js';
import { isAnswer, loadAnswerNotes, noteEditor, notesForBackup, planTasks, saveAnswerNotes } from './notes.js';
import { todayOverview } from './today.js';
import { nextStudyStep } from './study-next.js';
import { studyWeek } from './study-report.js';
import { fold, matchScore } from './match.js';
import { markRecent, quickAccess, trackWorkspace } from './workspace-session.js';
import { highlightText } from './highlight.js';
import { MAX_BACKUP_BYTES, MAX_IMPORT_NOTE_CHARS, NOTE_TEMPLATES, exportNotesJson, importNotesJson, normalizeFolder, parseTags, templateById } from './note-tools.js';
import { loadReadings } from './readings.js';
import { loadHighlights } from './highlights.js';
import { ACCENTS, AMBIENT_MOODS, CONTRASTS, applyAccent, applyContrast, normalizeAccent, normalizeContrast, normalizeMood } from './themes.js';
import { deviceCacheSummary, deviceData, deviceSummary } from './device-data.js';
import { mountMobile } from './mobile.js';
import { setPrivacyNotifier, applyPrivacyIndicator } from './privacy.js';
import { downloadText, downloadWorkspaceBackup } from './backup-download.js';
import './design-system.css';
import './mobile.css';
import './privacy.css';

const escape = (value = '') => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const storedSettings = objectFromStorage('orbit.settings');
const settings = {
  name: typeof storedSettings.name === 'string' ? storedSettings.name.slice(0, 32) : '',
  engine: storedSettings.engine === 'google' ? 'google' : 'duckduckgo',
  motion: storedSettings.motion === 'off' ? 'off' : 'system',
  accent: normalizeAccent(storedSettings.accent),
  mood: normalizeMood(storedSettings.mood),
  contrast: normalizeContrast(storedSettings.contrast),
  bottomNav: storedSettings.bottomNav === 'hide' ? 'hide' : 'show'
};
const pageState = objectFromStorage('orbit.pages');
const readings = new Map();
const lastTabs = objectFromStorage('orbit.tabs');
const notes = loadAnswerNotes();
const storedLinks = read('orbit.links', []);
let links = Array.isArray(storedLinks) ? storedLinks.filter(link =>
  typeof link?.id === 'string' && /^link-[a-z0-9-]+$/.test(link.id) &&
  typeof link.title === 'string' && SPACES.some(space => space.id === link.spaceId) &&
  typeof link.url === 'string' && parseWebAddress(link.url)
).map(link => ({ ...link, folder: normalizeFolder(link.folder) })) : [];
// Orbit Today is a view of the selected space. Its Study and Workshop
// shortcuts are virtual so they don't create duplicate Canvas cards.
const startTabs = space => space.id === 'home' || space.id === 'research' ? space.tabs : [
  { ...SPACES[0].tabs[0], virtual: true, url: 'orbit://' + space.id + '/today' }, ...space.tabs,
];
const withTabs = space => ({
  ...space,
  tabs: [...startTabs(space), ...links.filter(link => link.spaceId === space.id)
    .map(link => ({ ...link, category: 'bookmark' })), ...notes.filter(note => note.spaceId === space.id)]
});
const spaces = () => SPACES.map(withTabs);
const spaceById = id => {
  const space = SPACES.find(item => item.id === id);
  return space && withTabs(space);
};
const savedNavigation = objectFromStorage('orbit.navigation');
const visits = [{
  spaceId: 'home', tabId: 'today'
}];
let visitIndex = 0;
if (Array.isArray(savedNavigation.visits) && savedNavigation.visits.length) {
  // Validate the whole session against one snapshot. Rebuilding every
  // space for each history entry was expensive with many saved notes.
  const tabs = new Map(spaces().map(space => [space.id, new Set(space.tabs.map(tab => tab.id))]));
  const target = Number.isInteger(savedNavigation.index) ? savedNavigation.index : Infinity;
  const retained = [];
  let newer = 0;
  for (let i = savedNavigation.visits.length - 1; i >= 0 && retained.length < 60; i--) {
    const visit = savedNavigation.visits[i];
    if (!tabs.get(visit?.spaceId)?.has(visit.tabId)) continue;
    retained.push({ spaceId: visit.spaceId, tabId: visit.tabId });
    if (i > target) newer++;
  }
  if (retained.length) {
    visits.splice(0, 1, ...retained.reverse());
    // A removed bookmark before the selected tab must not move it forward.
    visitIndex = Math.max(0, retained.length - 1 - newer);
  }
}

let canvas = savedNavigation.canvas === true;
const requestedMode = location.hash.toLowerCase();
let turboEntryAgent = { '#turbo-search': 'search', '#turbo-ai': 'general' }[requestedMode];
const opensChat = Boolean(turboEntryAgent || requestedMode === '#turboagents' ||
  requestedMode !== '#orbit-dashboard' && /^\/orbitbrowser\/?$/.test(location.pathname));
if (opensChat) {
  const destination = { spaceId: 'home', tabId: 'turboagents' };
  if (visits[visitIndex]?.tabId !== destination.tabId) {
    visits.splice(visitIndex + 1, Infinity, destination);
    visitIndex = visits.length - 1;
  }
  canvas = false;
}
let drawerLayout = matchMedia('(max-width: 730px)').matches;
// Preserve a drawer on an ordinary reload. An explicit chat link takes
// priority, otherwise the drawer makes the requested composer inert.
let mobileSidebar = !opensChat && requestedMode !== '#orbit-dashboard' && savedNavigation.drawer === true && drawerLayout;
let drawerOpener = '#sidebar-toggle';
let tabFilter = typeof savedNavigation.filter === 'string' ? savedNavigation.filter.slice(0, 128) : '';
let disposeCanvas;
let disposePage;
let headerSearch;
let heroSearch;
let restoreFocus;
let toastTimer;
let linkEditId;
let previousView;
let focusCard;
let boardTarget;
let privacyCenter;

const current = () => visits[visitIndex];
const currentSpace = () => spaceById(current().spaceId);
const currentTab = (space = currentSpace()) => space.tabs.find(tab => tab.id === current().tabId);
const isDashboard = tab => tab.category === 'dashboard' || tab.id === 'today';
const entry = (spaceId, tabId) => ({ spaceId, tabId });

const orbitWorkspace = mountOrbitApp(document.querySelector('#orbit-root'), {
  snapshot: workspaceSnapshot,
  // Headers and simple commands need only the active space identity. The
  // full snapshot also extracts built-in readings and scans saved tabs.
  activeSpace: () => SPACES.find(space => space.id === current().spaceId),
  capture() {
    return { ...current(), canvas, drawer: mobileSidebar, filter: tabFilter, scroll: tracker.capture(),
      view: canvas ? objectFromStorage('orbit-canvas-view-v1') : undefined };
  },
  resume(place) {
    const space = spaceById(place?.spaceId);
    if (!space) return;
    const tab = space.tabs.find(item => item.id === place.tabId);
    if (!tab) showToast('The previous tab was removed. Opening Orbit Today.', 'error');
    selectTab(space.id, tab?.id || 'today', place.canvas === true, place);
  },
  sourcesChanged(active) {
    if (active) markRecent(active.spaceId, active.id);
    refreshToday();
  },
  openTab(spaceId, tabId, quote) {
    if (!spaces().some(space => space.id === spaceId && space.tabs.some(tab => tab.id === tabId))) {
      showToast('That tab is no longer available.', 'error');
      return false;
    }
    tabFilter = '';
    selectTab(spaceId, tabId);
    if (quote) revealQuote(quote);
    return true;
  },
  saveNote: saveAnswer,
  notify: showToast,
});
const app = orbitWorkspace.legacy;
const tracker = trackWorkspace(app);
const ambient = mountAmbient();
const toast = document.querySelector('#toast');
const mobile = mountMobile({
  app,
  actions: {
    home: () => selectTab(current().spaceId, 'today'),
    openSpaces: trigger => setDrawer(true, trigger),
    closeSpaces: () => setDrawer(false),
    isDrawerOpen: () => mobileSidebar,
    canvas: () => { if (!canvas) toggleCanvas(); else app.querySelector('#canvas-toggle')?.focus({ preventScroll: true }); },
    isCanvas: () => canvas,
    search: () => openCommand(),
    ask: () => orbitWorkspace.show('ask'),
    back: () => { if (visitIndex <= 0) return false; traverse(-1); return true; },
    forward: () => { if (visitIndex >= visits.length - 1) return false; traverse(1); return true; },
    findTab: (spaceId, tabId) => spaceById(spaceId)?.tabs.find(tab => tab.id === tabId),
    filter: title => {
      if (!title) return;
      updateTabFilter(title);
      app.querySelector('#tab-filter')?.focus({ preventScroll: true });
    },
    remove: tab => removeSavedTab(tab),
  },
});

function persistNavigation() {
  save('orbit.tabs', lastTabs);
  save('orbit.navigation', { visits, index: visitIndex, canvas, drawer: mobileSidebar, filter: tabFilter });
}

function selectTab(spaceId, tabId, showCanvas = false, resume) {
  if (!spaceById(spaceId)?.tabs.some(tab => tab.id === tabId)) return;
  if (current().spaceId !== spaceId) tabFilter = '';
  canvas = showCanvas === true;
  mobileSidebar = resume?.drawer === true && drawerLayout;
  if (resume) tabFilter = typeof resume.filter === 'string' ? resume.filter.slice(0, 128) : '';
  lastTabs[spaceId] = tabId;
  markRecent(spaceId, tabId);
  if (current().spaceId !== spaceId || current().tabId !== tabId) {
    visits.splice(visitIndex + 1, Infinity, entry(spaceId, tabId));
    if (visits.length > 60) visits.shift();
    visitIndex = visits.length - 1;
  }
  persistNavigation();
  render(resume);
  app.querySelector('#workspace').focus({ preventScroll: true });
}

function selectSpace(spaceId) {
  const space = spaceById(spaceId);
  if (!space) return;
  const tab = isDashboard(currentTab()) && !canvas ? space.tabs[0] : space.tabs.find(item => item.id === lastTabs[spaceId]) ?? space.tabs[0];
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
  markRecent(current().spaceId, current().tabId);
  canvas = false;
  persistNavigation();
  render();
  app.querySelector('#workspace').focus({ preventScroll: true });
}

const categories = {
  'canvas-card': 'Canvas card', 'answer-tab': 'Turbo AI answer', web: 'Browser tab',
  dashboard: 'Start page', journal: 'Personal notes', radio: 'Focus audio',
  reading: 'Reading list', article: 'Reading list', notes: 'Notes', document: 'Notes',
  checklist: 'Checklist', palette: 'Color palette', links: 'Bookmarks', bookmarks: 'Bookmarks',
  'answer-note': 'Turbo AI note', bookmark: 'Saved link', schedule: 'Study planner', library: 'Library', studio: 'Idea board',
  agents: 'TurboUniverse chat and app directory', research: 'Research project'
};
const categoryIcon = tab => tab.category === 'canvas-card' ? 'canvas' : tab.category === 'agents' ? 'sparkles' : tab.category === 'radio' ? 'headphones' : /reading|article|links|bookmark|web/.test(tab.category) ? 'globe' : isDashboard(tab) ? 'orbit' : 'note';
const categoryLabel = tab => tab.category === 'answer-note' && tab.origin !== 'assistant' ? 'Note' : categories[tab.category] ?? tab.category ?? 'Page';

function miniature(tab) {
  if (tab.category === 'notes') return '<span class="mini-art mini-science" aria-hidden="true">' +
    '<svg viewBox="0 0 152 88" fill="none" stroke="currentColor" stroke-width="1.5">' +
    '<g transform="translate(76 44)"><circle r="5" fill="currentColor"/>' +
    [0, 60, 120].map(angle => '<g transform="rotate(' + angle + ')"><ellipse rx="45" ry="15"/><circle cx="45" r="3" fill="#ffbf90" stroke="none"/></g>').join('') +
    '</g></svg></span>';
  if (tab.category === 'schedule') return '<span class="mini-art mini-planner" aria-hidden="true"><span>' + '<i></i>'.repeat(15) + '</span></span>';
  if (tab.category === 'library') return '<span class="mini-art mini-books" aria-hidden="true"><span>' + '<i></i>'.repeat(5) + '</span></span>';
  if (tab.category === 'canvas-card' || tab.category === 'answer-tab') {
    return '<span class="mini-art mini-turbo" aria-hidden="true">' + icon(tab.category === 'canvas-card' ? 'canvas' : 'sparkles', 33) + '</span>';
  }
  if (tab.category === 'web') {
    const host = new URL(tab.url).hostname.replace(/^www\./, '');
    return '<span class="mini-art mini-source" aria-hidden="true"><span>' + escape(host.charAt(0).toUpperCase()) + '</span></span>';
  }
  if (tab.category === 'agents') return `<span class="mini-art mini-turbo">${icon('sparkles', 33)}</span>`;
  if (isDashboard(tab)) return `<span class="mini-art mini-dawn"><span>Orbit Today</span></span>`;
  if (tab.category === 'radio') return `<span class="mini-art mini-audio"><span class="wave" aria-hidden="true">${'<i></i>'.repeat(19)}</span></span>`;
  if (/reading|article|links|bookmark|web/.test(tab.category)) return `<span class="mini-art mini-atlas">${icon('globe', 37)}</span>`;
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
      ${searchBox({ placeholder: address })}
      <button type="button" id="canvas-toggle" class="canvas-button" aria-label="Canvas" aria-pressed="${canvas}" title="Canvas · Ctrl Shift K">${icon('canvas', 15)}<span>Canvas</span></button>
    </div>
  </header>`;
}

function matchingTabs(space) {
  const filter = fold(tabFilter);
  const words = filter.split(' ');
  return space.tabs.filter(tab => matchScore(tab.title, filter) || words.every(word =>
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
    <p class="section-caption">Saved link · ${escape(currentSpace().label)}${tab.folder ? ' · ' + escape(tab.folder) : ''}</p>
    <h1 id="saved-link-title">${escape(tab.title)}</h1>
    <p class="saved-link-address">${escape(url.href)}</p>
    ${tab.folder ? `<p class="saved-link-folder">${icon('folder', 14)} ${escape(tab.folder)}</p>` : ''}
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
      <div class="sidebar-quicknav" role="group" aria-label="Page history">
        <button type="button" data-action="back" ${visitIndex === 0 ? 'disabled' : ''}>${icon('left', 15)} Back</button>
        <button type="button" data-action="forward" ${visitIndex === visits.length - 1 ? 'disabled' : ''}>Forward ${icon('right', 15)}</button>
        <button type="button" data-action="home">${icon('home', 15)} Home</button>
      </div>
      <div class="section-caption">Spaces</div>
      <nav class="space-list" aria-label="Switch space">
        ${spaces().map(item => `<button type="button" class="space-button${item.id === space.id ? ' selected' : ''}" data-space="${item.id}" style="--space-color:${item.color}" ${item.id === space.id ? 'aria-current="true"' : ''}>
          <span class="space-icon">${icon(item.id, 16)}</span><span>${escape(item.label)}</span><span class="space-count">${item.tabs.length}</span>
        </button>`).join('')}
      </nav>
      <div class="tabs-heading"><div class="section-caption">${escape(space.label)} tabs</div><div class="tabs-heading-actions"><button type="button" id="add-note" class="icon-button" aria-label="New note" title="New note">${icon('note', 16)}</button><button type="button" id="add-link" class="icon-button" aria-label="Add a saved link" title="Add a saved link">${icon('plus', 17)}</button></div></div>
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

function fastLink(tab, space) {
  return tab.sourceId ? 'data-source-id="' + escape(tab.sourceId) + '"' : 'data-tab="' + escape(tab.id) + '" data-tab-space="' + space.id + '"';
}

function todayContent(space) {
  const { picks, latest } = quickAccess(space, orbitWorkspace.sources());
  const cards = picks.map((tab, index) => {
    const detail = tab.sourceId ? new URL(tab.url).hostname : categoryLabel(tab);
    return '<button type="button" class="quick-card" style="--entry-index:' + index + '" ' + fastLink(tab, space) + '>' +
      miniature(tab) + '<span class="quick-card-text"><span class="quick-card-icon">' + icon(categoryIcon(tab), 17) +
      '</span><span><strong>' + escape(tab.title) + '</strong><small>' +
      (tab === latest ? 'Recent · ' : '') + escape(detail) + '</small></span>' + icon('diagonal', 15) + '</span></button>';
  }).join('');
  const resume = latest ? '<button type="button" class="today-continue" ' + fastLink(latest, space) + '>' +
    icon('clock', 14) + '<span>Continue <strong>' + escape(latest.title) + '</strong></span>' + icon('right', 14) + '</button>' : '';
  return { cards, resume };
}

function refreshToday() {
  const grid = app.querySelector('.quick-grid');
  if (!grid || !isDashboard(currentTab())) return;
  const { cards, resume } = todayContent(currentSpace());
  const link = app.querySelector('.today-recent');
  if (grid.innerHTML !== cards) grid.innerHTML = cards;
  if (link.innerHTML !== resume) link.innerHTML = resume;
}

function studyHubPanels(overview, savedReadings, savedHighlights, savedNotes = []) {
  const progress = overview.progress;
  const forecast = overview.reviews;
  const now = new Date();
  const todayKey = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
  const todayPlans = overview.upcoming.filter(item => item.date === todayKey);
  const step = nextStudyStep({ progress, reviews: forecast, todayPlans,
    notes: savedNotes.filter(note => typeof note?.text === 'string' && note.text.trim()).length,
    highlights: savedHighlights.length });
  const action = (iconName, title, note, question, workflow) =>
    '<button type="button" class="today-action" data-ask="' + escape(question) + '" data-ask-workflow="' + escape(workflow) + '">' +
    icon(iconName, 16) + '<span><strong>' + escape(title) + '</strong><small>' + escape(note) + '</small></span></button>';
  const focus = '<div class="today-focus" data-tone="' + escape(step.tone) + '">' +
    '<div class="today-focus-copy"><span class="today-focus-label">' + icon('sparkles', 13) + ' Next step</span>' +
    '<strong>' + escape(step.title) + '</strong><small>' + escape(step.detail) + '</small></div>' +
    '<button type="button" class="today-focus-button" data-ask="' + escape(step.question) + '" data-ask-workflow="' + escape(step.workflow) + '">' +
    escape(step.action) + icon('arrow', 13) + '</button></div>';
  const tools = '<section class="today-panel today-study-actions" aria-labelledby="today-study-tools-title">' +
    '<h3 id="today-study-tools-title">Study tools</h3>' + focus + '<div class="today-action-grid">' +
    action('sparkles', 'Ask the study coach', 'Plan from your real progress', 'What should I study today?', 'study') +
    action('bolt', 'Review due questions', 'Practice saved questions now', 'Review my due questions', 'study') +
    action('clock', 'Review schedule', 'See the next seven days', 'Show my review schedule', 'study') +
    action('note', 'Quiz my notes', 'Make questions from saved notes', 'Quiz me on my notes', 'study') +
    action('bookmark', 'Quiz my highlights', 'Practice saved Reader quotes', 'Quiz me on my highlights', 'study') +
    action('refresh', 'Explain a mistake', 'See why a saved answer was wrong', 'Explain my mistake', 'study') +
    action('search', 'Search my notes', 'Find what you saved on a topic', 'What do my notes say?', 'study') +
    action('orbit', 'Study report', 'Your week in real numbers', 'How was my study week?', 'study') +
    action('play', '30-minute session', 'Make room to focus', 'Create a 30-minute study session', 'tabs') +
    '<button type="button" class="today-action" data-tab="study-plan" data-tab-space="study">' + icon('note', 16) + '<span><strong>Open planner</strong><small>Edit this week’s plans</small></span></button>' +
    '<button type="button" class="today-action" data-tab="chemistry" data-tab-space="study">' + icon('study', 16) + '<span><strong>Open notes</strong><small>Reaction rates field guide</small></span></button>' +
    '</div></section>';
  const week = studyWeek(now);
  const reportStat = (value, label) => '<span><strong>' + escape(String(value)) + '</strong><small>' + escape(label) + '</small></span>';
  const reportPanel = '<section class="today-panel today-report-panel" aria-labelledby="today-report-title">' +
    '<h3 id="today-report-title">This week</h3><div class="today-study-stats">' +
    reportStat(week.attempts, 'answers') + reportStat(week.accuracy + '%', 'accuracy') + reportStat(week.activeDays + '/7', 'active days') +
    (week.change !== null && week.change !== 0 ? reportStat((week.change > 0 ? '+' : '') + week.change, 'points vs last week') : '') + '</div>' +
    (week.best || week.focus ? '<p class="today-report-line">' +
      (week.best ? 'Strongest: <strong>' + escape(week.best.subject) + '</strong> ' + week.best.accuracy + '%' : '') +
      (week.best && week.focus ? ' · ' : '') +
      (week.focus ? 'Focus: <strong>' + escape(week.focus.subject) + '</strong> ' + week.focus.accuracy + '%' : '') + '</p>' : '') +
    (week.attempts ? '' : '<p class="today-weak-empty">No quiz answers saved this week yet. Ask “Quiz me on …” to start.</p>') +
    '<button type="button" class="today-report-open" data-ask="How was my study week?" data-ask-workflow="study">' +
    'Open weekly report' + icon('right', 11) + '</button></section>';
  const plan = todayPlans.length ? '<section class="today-panel today-plan-panel" aria-labelledby="today-plan-title">' +
    '<h3 id="today-plan-title">Today’s plan <span>' + todayPlans.length + '</span></h3><ul class="today-plan-list">' +
    todayPlans.map(item => '<li><button type="button" data-tab="study-plan" data-tab-space="study">' +
      '<span class="today-plan-time">' + escape((item.time || '') + (item.end ? '–' + item.end : '')) + '</span>' +
      '<span><strong>' + escape(item.task) + '</strong>' + (item.subject ? '<small>' + escape(item.subject) + '</small>' : '') + '</span></button></li>').join('') +
    '</ul></section>' : '';
  const subjects = progress.subjects || [];
  const subjectPanel = '<section class="today-panel today-subject-panel" aria-labelledby="today-subjects-title">' +
    '<h3 id="today-subjects-title">Subjects <span>' + subjects.length + '</span></h3>' +
    (subjects.length ? '<ul class="today-subject-list">' + subjects.slice(0, 5).map(row =>
      '<li><div class="today-subject-head"><strong>' + escape(row.subject) + '</strong><small>' + row.correct + ' of ' + row.attempts + ' correct</small></div>' +
      '<div class="today-subject-track" role="img" aria-label="' + row.accuracy + '% accuracy"><i style="width:' + row.accuracy + '%"></i></div>' +
      '<div class="today-subject-foot"><span>' + row.accuracy + '%</span>' +
      (row.due ? '<em class="today-subject-tag is-due">' + row.due + ' due</em>' : '') +
      (row.weak ? '<em class="today-subject-tag is-weak">' + row.weak + ' missed</em>' : '') +
      '<button type="button" class="today-subject-practice" data-ask="' + escape('Practice my ' + row.subject + ' questions') + '" data-ask-workflow="study" aria-label="' +
      escape('Practice ' + row.subject) + '">Practice' + icon('right', 11) + '</button></div></li>').join('') + '</ul>'
      : '<p class="today-weak-empty">No quiz results yet. Ask “Quiz me on …” in Ask Turbo AI to start your first subject.</p>') + '</section>';
  const reviewRow = (when, count, subjectNames, kind, question) => '<li class="today-review-row' + (kind ? ' is-' + kind : '') + '">' +
    '<button type="button" data-ask="' + escape(question) + '" data-ask-workflow="study">' +
    '<span class="today-review-when">' + escape(when) + '</span><span><strong>' + count + (count === 1 ? ' question' : ' questions') + '</strong>' +
    '<small>' + escape(subjectNames.join(' · ')) + '</small></span></button></li>';
  const reviewRows = [];
  if (forecast.dueNow.length) reviewRows.push(reviewRow('Now', forecast.dueNow.length, [...new Set(forecast.dueNow.map(item => item.subject))].slice(0, 3), 'due', 'Review my due questions'));
  for (const day of forecast.days.slice(0, 4)) reviewRows.push(reviewRow(day.label, day.items.length, [...new Set(day.items.map(item => item.subject))].slice(0, 3), '', 'Show my review schedule'));
  if (forecast.later.length) reviewRows.push(reviewRow('Later', forecast.later.length, ['more than 7 days away'], 'later', 'Show my review schedule'));
  const reviewPanel = '<section class="today-panel today-review-panel" aria-labelledby="today-reviews-title">' +
    '<h3 id="today-reviews-title">Coming reviews <span>' + forecast.total + '</span></h3>' +
    (forecast.total ? '<ul class="today-review-list">' + reviewRows.join('') + '</ul>'
      : '<p class="today-weak-empty">No reviews scheduled yet. Finish a quiz to add questions here.</p>') + '</section>';
  const shelf = libraryShelf();
  const savedBooks = Object.values(pageState.savedBooks || {}).filter(Boolean).length;
  const shelfPanel = '<section class="today-panel today-shelf-panel" aria-labelledby="today-shelf-title">' +
    '<h3 id="today-shelf-title">Study shelf</h3><ul class="today-resource-list">' +
    shelf.slice(0, 3).map(book => '<li><button type="button" data-tab="library" data-tab-space="study">' + icon('bookmark', 15) +
      '<span><strong>' + escape(book.title) + '</strong><small>' + escape(book.sub || book.description) + '</small></span></button></li>').join('') +
    '</ul><p class="today-shelf-counts">' + shelf.length + ' books in the library' + (savedBooks ? ' · ' + savedBooks + ' saved' : '') +
    ' · ' + savedReadings.length + ' offline ' + (savedReadings.length === 1 ? 'reading' : 'readings') +
    ' · ' + savedHighlights.length + ' ' + (savedHighlights.length === 1 ? 'highlight' : 'highlights') + '</p></section>';
  return { tools, extras: reportPanel + plan + subjectPanel + reviewPanel + shelfPanel };
}

function todayInsight(space) {
  const overview = todayOverview(space, {
    pageState, notes, webTabs: orbitWorkspace.sources(),
    recent: objectFromStorage('orbit.recent-tabs.v1'),
  });
  const taskRows = space.id === 'study' ? overview.tasks.filter(task => task.category !== 'schedule') : overview.tasks;
  const tasks = taskRows.length ? '<section class="today-panel" aria-labelledby="today-tasks-title">' +
    '<h3 id="today-tasks-title">Unfinished tasks <span>' + taskRows.length + '</span></h3><ul class="today-task-list">' +
    taskRows.map(task => '<li><button type="button" data-tab="' + escape(task.tabId) + '" data-tab-space="' + escape(task.spaceId) + '">' +
      '<span class="today-task-dot" aria-hidden="true"></span><span><strong>' + escape(task.task) + '</strong>' +
      (task.detail && task.detail !== task.task ? '<small>' + escape(task.detail) + '</small>' : '') + '</span></button></li>').join('') +
    '</ul></section>' : '';
  const upcomingPanel = overview.upcoming.length ? '<section class="today-panel" aria-labelledby="today-upcoming-title">' +
    '<h3 id="today-upcoming-title">Coming up <span>' + overview.counts.upcoming + '</span></h3><ul class="today-upcoming-list">' +
    overview.upcoming.slice(0, 4).map(task => {
      const when = new Date(task.date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
      const timeRange = task.time ? task.time + (task.end ? '–' + task.end : '') : '';
      const meta = task.category === 'schedule'
        ? [timeRange, task.subject, task.note].filter(Boolean).join(' · ')
        : [timeRange, task.detail].filter(Boolean).join(' · ');
      return '<li><button type="button" data-tab="' + escape(task.tabId) + '" data-tab-space="' + escape(task.spaceId) + '">' +
        '<span class="today-upcoming-date">' + escape(when) + '</span><span><strong>' + escape(task.task) + '</strong>' +
        (meta ? '<small>' + escape(meta) + '</small>' : '') + '</span></button></li>';
    }).join('') + '</ul></section>' : '';
  const notePanel = overview.notes.length ? '<section class="today-panel" aria-labelledby="today-notes-title">' +
    '<h3 id="today-notes-title">Recent notes</h3><ul class="today-note-list">' +
    overview.notes.map(note => '<li><button type="button" data-tab="' + escape(note.id) + '" data-tab-space="' + escape(note.spaceId) + '">' +
      icon('note', 15) + '<span><strong>' + escape(note.title) + '</strong><small>' + escape(note.category === 'canvas-card' ? 'Canvas item' : note.category === 'answer-tab' ? 'Turbo AI answer' : 'Saved note') + '</small></span></button></li>').join('') +
    '</ul></section>' : '';
  const study = overview.study ? '<section class="today-panel today-progress-panel" aria-labelledby="today-study-title">' +
    '<h3 id="today-study-title">Study progress</h3><div class="today-study-stats">' +
    '<span><strong>' + overview.study.accuracy + '%</strong><small>accuracy</small></span>' +
    '<span><strong>' + overview.study.streak + '</strong><small>day streak</small></span>' +
    '<span><strong>' + overview.study.attempted + '</strong><small>answers</small></span>' +
    (overview.study.due > 0 ? '<span><strong>' + overview.study.due + '</strong><small>due to review</small></span>' : '') + '</div>' +
    '<div class="today-study-week" role="img" aria-label="' + escape('Last 7 days: ' + (overview.study.activity.some(day => day.active)
      ? 'studied on ' + overview.study.activity.filter(day => day.active).map(day => day.label + ' ' + day.day.slice(5)).join(', ')
      : 'no quiz answers yet')) + '">' +
    overview.study.activity.map(day => '<span class="today-study-day' + (day.active ? ' is-active' : '') + (day.current ? ' is-today' : '') +
      '" title="' + escape(day.day + (day.active ? ' · studied' : ' · no activity')) + '" aria-hidden="true"><i></i><small>' + escape(day.label) + '</small></span>').join('') + '</div>' +
    (overview.study.weak.length ? '<p class="today-weak-label">Weak topics</p><ul class="today-weak-list">' +
      overview.study.weak.slice(0, 3).map(item => '<li>' + escape(item.question.replace(/^Fill in the blank · /, '').slice(0, 90)) + '</li>').join('') +
      '</ul>' : '<p class="today-weak-empty">No weak topics yet. Start a quiz to track progress.</p>') + '</section>' : '';
  const savedReadings = loadReadings();
  const readingsPanel = savedReadings.length ? '<section class="today-panel" aria-labelledby="today-readings-title">' +
    '<h3 id="today-readings-title">Saved readings <span>' + savedReadings.length + '</span></h3><ul class="today-reading-list">' +
    savedReadings.slice(0, 4).map(item => '<li><button type="button" data-reading-url="' + escape(item.url) + '" data-reading-title="' + escape(item.title) + '">' +
      icon('bookmark', 15) + '<span><strong>' + escape(item.title) + '</strong><small>' + escape(new URL(item.url).hostname) + ' · ' +
      item.paragraphs.length + (item.paragraphs.length === 1 ? ' paragraph' : ' paragraphs') + ' offline</small></span></button></li>').join('') +
    '</ul></section>' : '';
  const savedHighlights = loadHighlights();
  const highlightsPanel = savedHighlights.length ? '<section class="today-panel" aria-labelledby="today-highlights-title">' +
    '<h3 id="today-highlights-title">Reader highlights <span>' + savedHighlights.length + '</span></h3><ul class="today-highlight-list">' +
    savedHighlights.slice(0, 4).map(item => '<li><button type="button" data-reading-url="' + escape(item.url) + '" data-reading-title="' + escape(item.title) + '" data-reading-quote="' + escape(item.quote) + '">' +
      '<span><strong>' + escape(item.quote) + '</strong><small>' + escape(item.title) + ' · ' + escape(new URL(item.url).hostname) +
      (item.note ? ' · Note: ' + escape(item.note.slice(0, 120)) : '') + '</small></span></button></li>').join('') +
    '</ul></section>' : '';
  const studyHub = space.id === 'study' ? studyHubPanels(overview, savedReadings, savedHighlights, notes) : { tools: '', extras: '' };
  const panelBody = space.id === 'study'
    ? studyHub.tools + study + studyHub.extras + tasks + upcomingPanel + notePanel + readingsPanel + highlightsPanel
    : tasks + upcomingPanel + notePanel + study + readingsPanel + highlightsPanel;
  const panels = panelBody ? '<div class="today-panels">' + panelBody + '</div>' : '';
  const asks = overview.suggestions.length ? '<section class="today-asks" aria-label="Suggested questions">' +
    '<span class="today-asks-label">' + icon('sparkles', 14) + 'Ask Turbo AI</span><div role="group" aria-label="Suggested questions">' +
    overview.suggestions.map(item => '<button type="button" data-ask="' + escape(item.question) + '" data-ask-workflow="' + escape(item.workflow) + '">' +
      escape(item.label) + icon('arrow', 13) + '</button>').join('') + '</div></section>' : '';
  return panels + asks;
}

function dashboard(space) {
  const { cards, resume } = todayContent(space);
  const now = new Date();
  const dateKey = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
  const date = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(now);
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const title = settings.name.trim() ? `${greeting}, ${escape(settings.name.trim().split(/\s+/)[0])}.` : `${greeting}.`;
  return `<div class="dashboard" data-today-space="${space.id}" style="--space-color:${space.color}">
    <section class="hero">
      <div class="hero-copy">
        <div class="hero-date"><span></span>${space.id !== 'home' ? escape(space.label) + ' · ' : ''}<time datetime="${dateKey}">${escape(date)}</time></div>
        <h1>${title}</h1>
        <p class="hero-purpose">Search the web, ask about a page, and keep your notes and study progress in one place.</p>
        ${searchBox({ hero: true })}
        <div class="hero-turbo-actions">
          <button type="button" id="open-turbo" class="hero-turbo" data-tab="turboagents" data-tab-space="home">${icon('sparkles', 16)} Open TurboAgents ${icon('diagonal', 14)}</button>
          <button type="button" id="open-turbo-ai" class="hero-turbo" data-action="turbo-ai">${icon('bolt', 16)} Ask Turbo AI</button>
          <button type="button" id="open-turbo-search" class="hero-turbo" data-action="turbo-search">${icon('search', 16)} Search with sources</button>
        </div>
      </div>
      <div class="today-recent">${resume}</div>
    </section>
    <section class="quick-access" aria-labelledby="quick-title">
      <div class="quick-heading"><h2 id="quick-title">Quick access</h2>
        <button type="button" data-action="canvas" class="quick-canvas">Open canvas ${icon('diagonal', 14)}</button>
      </div>
      <div class="quick-grid">${cards}</div>
    </section>
    <div class="today-insight">${todayInsight(space)}</div>
  </div>`;
}

function deviceDataHtml(persisted) {
  return `<p class="dialog-copy">${escape(deviceSummary(persisted))}</p>
        ${persisted.rows.length > 1 ? '<input type="search" id="device-data-filter" class="device-data-filter" placeholder="Find an item" aria-label="Find a saved item" maxlength="40">' : ''}
        <ul>${persisted.rows.map(row => `<li><span>${escape(row.label)}</span><em>${row.text}</em></li>`).join('')}</ul>
        <p id="device-data-none" class="dialog-copy" role="status" hidden>No saved item matches that word.</p>
        <p id="device-storage-total" class="dialog-copy" hidden></p>
        <p class="dialog-copy">Orbit keeps no passwords, payment card numbers or access tokens.</p>`;
}

// Most visits never open a dialog. Avoid rebuilding hidden forms or reading
// every stored record during a page switch. Delegated events work on insert.
function ensureDialogs() {
  if (app.querySelector('#settings-dialog')) return;
  app.insertAdjacentHTML('beforeend', dialogs());
  mobile.ensureInstallSection();
}

function dialogs() {
  return `<dialog id="settings-dialog" class="settings-dialog" aria-labelledby="settings-title">
    <form id="settings-form">
      <div class="settings-heading"><h2 id="settings-title">Workspace settings</h2><button type="button" class="icon-button" data-action="close-dialog" aria-label="Close settings">${icon('close')}</button></div>
      <section class="settings-group" aria-labelledby="settings-group-workspace">
        <h3 id="settings-group-workspace">Workspace</h3>
        <label for="settings-name">Display name</label><input id="settings-name" name="name" maxlength="32" placeholder="Your name" value="${escape(settings.name)}">
        <label for="settings-engine">Search engine</label><select id="settings-engine" name="engine"><option value="duckduckgo" ${settings.engine === 'duckduckgo' ? 'selected' : ''}>DuckDuckGo</option><option value="google" ${settings.engine === 'google' ? 'selected' : ''}>Google</option></select>
      </section>
      <section class="settings-group" aria-labelledby="settings-group-appearance">
        <h3 id="settings-group-appearance">Appearance</h3>
        <label for="settings-accent">Accent color</label><select id="settings-accent" name="accent">${ACCENTS.map(item => `<option value="${item.id}" ${settings.accent === item.id ? 'selected' : ''}>${escape(item.label)}</option>`).join('')}</select>
        <label for="settings-mood">Ambient background</label><select id="settings-mood" name="mood">${AMBIENT_MOODS.map(item => `<option value="${item.id}" ${settings.mood === item.id ? 'selected' : ''}>${escape(item.label)}</option>`).join('')}</select>
        <label for="settings-motion">Ambient background motion</label><select id="settings-motion" name="motion"><option value="system" ${settings.motion === 'system' ? 'selected' : ''}>Follow device settings</option><option value="off" ${settings.motion === 'off' ? 'selected' : ''}>Off</option></select>
        <label for="settings-bottom-nav">Bottom navigation</label><select id="settings-bottom-nav" name="bottomNav"><option value="show" ${settings.bottomNav !== 'hide' ? 'selected' : ''}>Show on small screens</option><option value="hide" ${settings.bottomNav === 'hide' ? 'selected' : ''}>Hide</option></select>
        <p class="dialog-copy">The bottom bar gives one-handed reach to Home, Spaces, Canvas, Search and Ask on phones and tablets.</p>
      </section>
      <section class="settings-group" aria-labelledby="settings-group-access">
        <h3 id="settings-group-access">Access and shortcuts</h3>
        <label for="settings-contrast">Interface contrast</label><select id="settings-contrast" name="contrast">${CONTRASTS.map(item => `<option value="${item.id}" ${settings.contrast === item.id ? 'selected' : ''}>${escape(item.label)}</option>`).join('')}</select>
        <details class="settings-shortcuts"><summary>Keyboard shortcuts</summary><ul>
          <li><span><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd></span><em>Search or run a command</em></li>
          <li><span><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>K</kbd></span><em>Toggle Canvas</em></li>
          <li><span><kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>T</kbd></span><em>Reopen a closed source tab</em></li>
          <li><span><kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>M</kbd></span><em>Manage source tabs</em></li>
          <li><span><kbd>Esc</kbd></span><em>Clear a filter or close an overlay</em></li>
          <li><span><kbd>@</kbd></span><em>Mention an agent in Turbo AI</em></li>
        </ul></details>
      </section>
      <section class="settings-group" aria-labelledby="settings-group-data">
        <h3 id="settings-group-data">Data and backup</h3>
        <div class="settings-backup workspace-backup">
          <span>${icon('screen', 18)} Full workspace backup</span>
          <p class="dialog-copy">Saved on this device only. Orbit does not sync your work to a cloud account.</p>
          <p class="dialog-copy" id="full-backup-info">Includes saved chats, notes, boards and settings. Excludes private activity, session drafts and downloaded models. Keep this unencrypted file safe.</p>
          <div class="workspace-backup-actions">
            <button type="button" class="utility-button" id="export-workspace" aria-describedby="full-backup-info">${icon('download', 16)} Download full backup</button>
            <button type="button" class="utility-button" id="restore-workspace" aria-describedby="restore-workspace-info">${icon('history', 16)} Restore from file</button>
          </div>
          <input type="file" accept=".json,application/json" id="restore-workspace-file" hidden aria-label="Choose a full workspace backup">
          <p class="dialog-copy" id="restore-workspace-info">Choose what to restore or add only missing records. Nothing changes until you confirm.</p>
          <p id="workspace-backup-status" class="dialog-copy" role="status"></p>
        </div>
        <div class="settings-backup"><span>Notes backup</span><div><button type="button" class="utility-button" id="export-notes">Export notes</button><button type="button" class="utility-button" id="import-notes">Import notes</button></div><input id="import-notes-file" type="file" accept=".json,application/json" hidden aria-label="Import notes file"><p id="notes-backup-status" class="dialog-copy" role="status"></p></div>
        <div class="settings-backup"><span>Study progress</span><div><button type="button" class="utility-button" id="clear-study-progress">Reset study progress</button></div><p id="study-progress-status" class="dialog-copy" role="status"></p></div>
        <div class="settings-backup"><span>Browsing sessions</span><div><button type="button" class="utility-button" id="open-tab-manager">Manage source tabs</button></div><p class="dialog-copy">Group pages, reopen recently closed tabs or save a set of sources.</p></div>
        <div class="settings-backup"><span>Privacy</span><div><button type="button" class="utility-button" id="open-privacy-center">Open Privacy Center</button></div><p class="dialog-copy">See what is stored, what can leave this device, and remove saved data.</p></div>
        <details class="settings-device" id="device-data"><summary>Saved in this browser</summary>
        </details>
      </section>
      <div class="settings-footer">
        <button type="submit" class="primary-button">Save settings</button>
      </div>
    </form>
  </dialog>
  <dialog id="privacy-dialog" class="settings-dialog" aria-label="Privacy Center"><div id="privacy-center"></div></dialog>
  <dialog id="link-dialog" class="settings-dialog" aria-labelledby="link-dialog-title">
    <form id="link-form">
      <div class="settings-heading"><h2 id="link-dialog-title">Add a saved link</h2><button type="button" class="icon-button" data-action="close-dialog" aria-label="Close link editor">${icon('close')}</button></div>
      <p class="dialog-copy">Save a website as a tab in ${escape(currentSpace().label)}.</p>
      <label for="link-url">Website address</label><input id="link-url" name="url" type="text" inputmode="url" autocomplete="url" maxlength="2048" placeholder="https://example.com" required aria-describedby="link-error">
      <label for="link-title">Tab name <span class="dialog-optional">(optional)</span></label><input id="link-title" name="title" maxlength="60">
      <label for="link-folder">Folder <span class="dialog-optional">(optional)</span></label><input id="link-folder" name="folder" maxlength="40" list="link-folders" placeholder="e.g. Research">
      <datalist id="link-folders">${[...new Set(links.map(link => link.folder).filter(Boolean))].map(folder => `<option value="${escape(folder)}"></option>`).join('')}</datalist>
      <p id="link-error" class="form-error" role="alert" hidden></p>
      <button type="submit" class="primary-button">Save link</button>
    </form>
  </dialog>
  <dialog id="note-dialog" class="settings-dialog" aria-labelledby="note-dialog-title">
    <form id="note-form">
      <div class="settings-heading"><h2 id="note-dialog-title">New note</h2><button type="button" class="icon-button" data-action="close-dialog" aria-label="Close note editor">${icon('close')}</button></div>
      <p class="dialog-copy">Create a note in ${escape(currentSpace().label)}. Markdown is supported.</p>
      <label for="note-template">Template</label><select id="note-template">${NOTE_TEMPLATES.map(template => `<option value="${template.id}">${escape(template.label)}</option>`).join('')}</select>
      <label for="note-title">Title</label><input id="note-title" name="title" maxlength="72" required placeholder="e.g. Cell division review">
      <label for="note-body">Note text</label><textarea id="note-body" name="body" rows="7" placeholder="Write a note. Use # headings, lists and **bold** text."></textarea>
      <div class="note-dialog-row"><div><label for="note-folder">Folder <span class="dialog-optional">(optional)</span></label><input id="note-folder" name="folder" maxlength="40" list="note-folders" placeholder="e.g. Biology"></div><div><label for="note-tags">Tags <span class="dialog-optional">(comma separated)</span></label><input id="note-tags" name="tags" maxlength="160" placeholder="revision, exam"></div></div>
      <datalist id="note-folders">${[...new Set(notes.map(note => note.folder).filter(Boolean))].map(folder => `<option value="${escape(folder)}"></option>`).join('')}</datalist>
      <p id="note-error" class="form-error" role="alert" hidden></p>
      <div class="dialog-actions"><button type="button" class="utility-button" data-action="close-dialog">Cancel</button><button type="submit" class="primary-button">Create note</button></div>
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

// Refresh the shell without remounting the editor or moving its cursor.
function syncNotebook(fresh, active, { exit = false } = {}) {
  const previous = current();
  const ids = new Set(fresh.map(item => item.id));
  const changed = notes.length !== fresh.length || notes.some((item, index) =>
    item.id !== fresh[index].id || item.title !== fresh[index].title || item.folder !== fresh[index].folder);
  notes.splice(0, notes.length, ...fresh);
  const space = currentSpace();
  const fallback = entry(previous.spaceId, space.tabs[0].id);
  const missing = item => item.tabId.startsWith('note-') && !ids.has(item.tabId);
  for (let index = visits.length - 1; index >= 0; index--) {
    if (!missing(visits[index])) continue;
    if (index === visitIndex) {
      visits[index] = active ? entry(active.spaceId, active.id) : fallback;
    } else {
      visits.splice(index, 1);
      if (index < visitIndex) visitIndex--;
    }
  }
  if (active && (active.spaceId !== previous.spaceId || active.category !== 'answer-note')) {
    queueMicrotask(() => selectTab(active.spaceId, active.id));
    return;
  }
  if (!active && exit) {
    queueMicrotask(() => selectTab(fallback.spaceId, fallback.tabId));
    return;
  }
  if (active && current().tabId !== active.id) {
    visits.splice(visitIndex + 1, Infinity, entry(active.spaceId, active.id));
    if (visits.length > 60) visits.shift();
    visitIndex = visits.length - 1;
  }
  if (previous.tabId !== current().tabId) {
    lastTabs[current().spaceId] = current().tabId;
    // A rename, a sidebar refresh or a note disappearing in another window
    // must not replace that window's newer search destination on reload.
    if (active) {
      markRecent(current().spaceId, current().tabId);
      persistNavigation();
    }
    for (const button of app.querySelectorAll('[data-action="back"]')) button.disabled = visitIndex === 0;
    for (const button of app.querySelectorAll('[data-action="forward"]')) button.disabled = visitIndex === visits.length - 1;
    app.querySelector('#command-input').placeholder = active?.url || 'Search the web or enter a URL';
  }
  if (changed || previous.tabId !== current().tabId || tabFilter) {
    const tab = currentTab();
    const title = active?.title || 'Notes studio';
    document.title = title + ' · Orbit Browser';
    app.querySelector('#workspace').setAttribute('aria-label', title);
    app.querySelector('.visual-tabs').innerHTML = visualTabs(space, tab);
    app.querySelector('.tab-filter-status').textContent = tabFilter ? filterStatus(space) : '';
    for (const item of spaces()) {
      const label = app.querySelector('[data-space="' + item.id + '"] .space-count');
      if (label) label.textContent = item.tabs.length;
    }
    app.querySelector('.statusbar span:last-child').textContent = space.tabs.length + ' tabs';
  }
}

function renderWorkspace(tab, space = currentSpace()) {
  disposePage?.();
  disposePage = undefined;
  const workspace = app.querySelector('#workspace');
  if (canvas) return;
  if (isDashboard(tab)) workspace.innerHTML = dashboard(space);
  else if (isAnswer(tab) && tab.category === 'answer-note') {
    // The notes studio loads on demand so the rest of the app stays light.
    let canceled = false;
    let unmount;
    disposePage = () => { canceled = true; unmount?.(); };
    workspace.innerHTML = '<p class="orbit-turbo-wait" role="status">Opening notes studio…</p>';
    import('./NoteStudio.jsx').then(({ openNoteStudio }) => {
      if (canceled) return;
      unmount = openNoteStudio(workspace, {
        noteId: tab.id, spaceId: tab.spaceId, onOpenSource: source => orbitWorkspace.open(source), notify: showToast,
        onLibrary(fresh, active, options) {
          if (canceled) notes.splice(0, notes.length, ...fresh);
          else syncNotebook(fresh, active, options);
        },
      });
    }).catch(() => {
      if (!canceled) workspace.innerHTML = '<p class="orbit-turbo-wait" role="alert">The notes studio could not open. Reload Orbit and try again.</p>';
    });
  }
  else if (isAnswer(tab)) {
    disposePage = noteEditor(workspace, tab, {
      onChange: () => saveAnswerNotes([tab]),
      onRemove: () => removeSavedTab(tab),
      onOpen: source => orbitWorkspace.open(source),
      onJump: ({ sourceId, spaceId, tabId, quote, url, title }) => {
        if (sourceId) {
          if (url && !orbitWorkspace.sources().some(tab => tab.id === sourceId && tab.url === url)) {
            return orbitWorkspace.open({ url, title, quote, ...(quote ? { view: { mode: 'reader', scrollTop: 0 } } : {}) });
          }
          return orbitWorkspace.selectSource(sourceId, quote, url);
        }
        if (spaces().some(space => space.id === spaceId && space.tabs.some(tab => tab.id === tabId))) {
          selectTab(spaceId, tabId);
          if (quote) revealQuote(quote);
        }
        else showToast('That tab has been removed.', 'error');
      },
      notify: showToast,
    });
  }
  else if (tab.category === 'research') {
    // The research lab loads only on this page. Its data stays on this device.
    let canceled = false;
    let unmount;
    disposePage = () => { canceled = true; unmount?.(); };
    workspace.innerHTML = '<p class="orbit-turbo-wait" role="status">Opening research lab…</p>';
    import('./ResearchLab.jsx').then(({ openResearchLab }) => {
      if (canceled || !workspace.isConnected) return;
      unmount = openResearchLab(workspace, {
        onOpenSource: source => orbitWorkspace.open(source),
        notify: showToast,
      });
    }).catch(() => {
      if (!canceled) workspace.innerHTML = '<p class="orbit-turbo-wait" role="alert">The research lab could not open. Reload Orbit and try again.</p>';
    });
  }
  else if (tab.category === 'bookmark') workspace.innerHTML = savedLinkPage(tab);
  else if (tab.category === 'agents') {
    const options = {
      notify: showToast,
      initialAgent: turboEntryAgent,
      webSearch: searchDestination,
      navigation: {
        spaces,
        ask: (question, workflow) => orbitWorkspace.ask({ question, workflow }),
        summarize: result => orbitWorkspace.ask({
          question: result.sources.length ? 'Summarize these sources' : 'Summarize this answer',
          workflow: 'summarize', previous: { result },
        }),
        openSources: sources => orbitWorkspace.openMany(sources),
        openSearch: question => {
          const entry = searchVisit(question, settings.engine);
          return entry && orbitWorkspace.open(entry);
        },
        saveAnswer: (question, text, sources, destination) => saveAnswer({ question, text, sources, destination }),
        openTab: selectTab,
        openSpace: selectSpace,
        openCanvas: () => { if (!canvas) toggleCanvas(); },
        saveNote(text) {
          addStudioNote(pageState, text);
          return save('orbit.pages', pageState);
        }
      }
    };
    let canceled = false;
    let unmount;
    disposePage = () => { canceled = true; unmount?.(); };
    workspace.innerHTML = '<p class="orbit-turbo-wait" role="status">Opening TurboAgents…</p>';
    import('./turbo.js').then(({ mountTurbo }) => {
      if (!canceled) unmount = mountTurbo(workspace, options);
    }).catch(() => {
      if (canceled) return;
      workspace.innerHTML = '<div class="orbit-turbo-wait"><p role="alert">TurboAgents couldn’t open. Check your connection and try again.</p>' +
        '<button type="button" class="utility-button" data-action="reload">Retry</button></div>';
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

function render(resume) {
  tracker.leave();
  headerSearch?.dispose();
  heroSearch?.dispose();
  disposeCanvas?.();
  disposePage?.();
  if (resume?.canvas && resume.view && typeof resume.view === 'object') save('orbit-canvas-view-v1', resume.view);
  disposeCanvas = undefined;
  disposePage = undefined;
  // The workspace below replaces the dialogs as well. Release the old
  // controller so a subsequent visit mounts into the current dialog.
  privacyCenter = undefined;
  const space = currentSpace();
  const tab = currentTab(space);
  const view = space.id + '/' + (canvas ? 'canvas' : tab.id);
  const changed = previousView !== view;
  previousView = view;
  document.title = `${canvas ? 'Canvas' : tab.title} · Orbit Browser`;
  app.innerHTML = `<a class="skip-link" href="#workspace">Skip to workspace</a><div class="shell${mobileSidebar ? ' drawer-open' : ''}"${changed ? ' data-shell-transition' : ''}>
    ${header(tab)}
    ${sidebar(space, tab)}
    <button type="button" class="mobile-scrim" data-action="close-sidebar" aria-label="Close sidebar"></button>
    <main class="workspace${canvas ? ' workspace-canvas' : ''}${changed ? ' workspace-enter' : ''}" id="workspace" aria-label="${canvas ? 'Tab canvas' : escape(tab.title)}" tabindex="-1"></main>
    <footer class="statusbar"><span><i style="--space-color:${space.color}"></i>${escape(space.label)} space</span><span>${canvas ? 'Canvas view' : `${space.tabs.length} ${space.tabs.length === 1 ? 'tab' : 'tabs'}`}</span></footer>
  </div>`;
  if (canvas) {
    const all = searchableSpaces(true);
    const container = app.querySelector('#workspace');
    const target = boardTarget;
    boardTarget = undefined;
    // The board studio and the tab overview load only on this view, and only
    // the chosen one is mounted at a time.
    void import('./canvas-workspace.js').then(({ mountCanvasWorkspace }) => {
      if (!canvas || !container.isConnected) return;
      disposeCanvas = mountCanvasWorkspace(container, {
        spaces: all, activeSpaceId: space.id, activeTabId: tab.id, focusCard, notify: showToast,
        boardTarget: target, searchBoards: query => headerSearch.showFilter(query),
        openTab: (spaceId, tabId) => {
          const sourceId = all.find(item => item.id === spaceId)?.tabs.find(item => item.id === tabId)?.sourceId;
          if (sourceId) orbitWorkspace.selectSource(sourceId);
          else selectTab(spaceId, tabId);
        },
        openNote: noteId => {
          const found = all.flatMap(item => (item.tabs || []).map(tab => ({ spaceId: item.id, tab })))
            .find(({ tab }) => tab.id === noteId);
          if (found) selectTab(found.spaceId, noteId);
          else showToast('That note is no longer saved.', 'error');
        },
        openUrl: url => orbitWorkspace.open({ url, title: 'Canvas website card' }),
        openSpace: selectSpace,
      });
      focusCard = undefined;
    }).catch(() => {
      if (container.isConnected) showToast('Canvas could not open. Try again.', 'error');
    });
  }
  else renderWorkspace(tab, space);
  const searchOptions = { spaces: searchableSpaces, choose: chooseIntent, related: orbitWorkspace.related, engine: settings.engine, notify: showToast };
  headerSearch = bindSearchField(app.querySelector('#command'), searchOptions);
  const hero = app.querySelector('#open-orbit-dashboard');
  heroSearch = hero ? bindSearchField(hero, searchOptions) : undefined;
  mobile.sync({ space, tab, canvas, bottomNav: settings.bottomNav !== 'hide' });
  syncDrawerControls();
  tracker.enter(view, resume?.scroll);
  ambient.setMode(settings.motion);
  ambient.setMood(settings.mood);
  ambient.setTheme(space.id);
  applyAccent(settings.accent);
  applyContrast(settings.contrast);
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
      const scrollTop = (workspace.querySelector('.orbit-page') || workspace).scrollTop;
      const target = document.activeElement?.dataset;
      renderWorkspace(currentTab());
      (workspace.querySelector('.orbit-page') || workspace).scrollTop = scrollTop;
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
  return engineDestination(query, settings.engine);
}

// The dialog stays in the page between visits. Refill it from saved settings and
// fresh storage sizes on every open, so cancelled edits and old sizes disappear.
function syncSettingsForm() {
  const form = app.querySelector('#settings-form');
  if (!form) return;
  form.querySelector('#settings-name').value = settings.name;
  for (const key of ['engine', 'accent', 'mood', 'motion', 'contrast', 'bottomNav']) {
    const field = form.querySelector('#settings-' + key);
    if (field) field.value = settings[key];
  }
  for (const status of form.querySelectorAll('#notes-backup-status, #workspace-backup-status')) status.textContent = '';
  disarmReset(form);
  const panel = form.querySelector('#device-data');
  if (!panel) return;
  const open = panel.open;
  panel.innerHTML = '<summary>Saved in this browser</summary>' + deviceDataHtml(deviceData());
  panel.open = open;
}

function openPrivacyCenter(backupFile) {
  ensureDialogs();
  const dialog = app.querySelector('#privacy-dialog');
  if (!dialog) return;
  closeDialog(app.querySelector('#settings-dialog'));
  if (app.querySelector('#settings-dialog[open]')) return;
  dialog.showModal();
  const ready = () => {
    if (backupFile) void privacyCenter.reviewBackup(backupFile);
    else dialog.querySelector('[data-privacy-close]')?.focus({ preventScroll: true });
  };
  if (privacyCenter) {
    privacyCenter.refresh();
    ready();
    return;
  }
  import('./privacy-center.js').then(({ mountPrivacyCenter }) => {
    if (!dialog.isConnected || !dialog.open || privacyCenter) return;
    privacyCenter = mountPrivacyCenter(dialog.querySelector('#privacy-center'), { notify: showToast });
    ready();
  }).catch(() => {
    dialog.querySelector('#privacy-center').innerHTML = '<p class="dialog-copy" role="alert">The Privacy Center could not open. Reload Orbit and try again.</p>';
  });
}

function openDialog(id, focusSelector) {
  if (app.querySelector('dialog[open]')) return false;
  ensureDialogs();
  const dialog = app.querySelector(id);
  if (id === '#settings-dialog') syncSettingsForm();
  restoreFocus = document.activeElement;
  dialog.showModal();
  if (focusSelector) dialog.querySelector(focusSelector)?.focus();
  if (id === '#settings-dialog') {
    void fillDeviceStorage();
  }
  return true;
}

function closeDialog(dialog, { saved = false } = {}) {
  if (!dialog?.open || !mobile.endDraft(dialog, saved)) return;
  dialog.close();
  disarmReset(dialog);
  restoreFocus?.focus({ preventScroll: true });
}

// A two-step button must not stay armed after its dialog closes, or the next
// visit can wipe progress with one press.
function disarmReset(scope) {
  const button = scope?.querySelector?.('#clear-study-progress');
  if (button) {
    delete button.dataset.confirm;
    button.textContent = 'Reset study progress';
  }
  const status = scope?.querySelector?.('#study-progress-status');
  if (status) status.textContent = '';
}

// Built-in readings are fixed. Extract their text once without touching the
// visible workspace. User-written text and Reader pages always come from state.
function readTab(tab) {
  if (!['article', 'notes'].includes(tab.category)) return pageReference(tab.category, pageState);
  if (readings.has(tab.category)) return readings.get(tab.category);
  const template = document.createElement('template');
  template.innerHTML = renderPage(tab, { pageState: {} });
  const content = template.content.querySelector('article') || template.content;
  for (const br of content.querySelectorAll('br')) br.replaceWith('\n');
  const parts = Array.from(content.querySelectorAll(tab.category === 'notes' ? 'section p' : 'p, li'), node => {
    const label = node.previousElementSibling?.matches('h3') ? node.previousElementSibling.textContent + ' · ' : '';
    return label + node.textContent.trim();
  });
  const text = parts.filter(Boolean).join('\n');
  readings.set(tab.category, text);
  return text;
}

function revealQuote(quote) {
  const root = app.querySelector('#workspace');
  requestAnimationFrame(() => {
    if (!root?.isConnected) return;
    const panel = root.querySelector('.orbit-page') || root;
    tracker.release();
    highlightText(panel, quote);
  });
}

function workspaceSnapshot() {
  return {
    spaceId: current().spaceId,
    tabId: current().tabId,
    spaces: spaces().map(space => ({ ...space, tabs: space.tabs.map(searchDetails) })),
    canvas: { positions: objectFromStorage('orbit-canvas-positions-v1'), scope: objectFromStorage('orbit-canvas-view-v1').scope },
    recent: objectFromStorage('orbit.recent-tabs.v1'),
    pageState,
    readTab,
  };
}

function searchDetails(tab) {
  if (tab.category === 'journal') return { ...tab, alias: pageState.journalTitle, searchText: pageState.journalBody ?? readTab(tab) };
  return tab.text || tab.virtual ? tab : { ...tab, searchText: readTab(tab) };
}

function searchableSpaces(onCanvas = false) {
  const sources = orbitWorkspace.sources();
  const list = spaces();
  if (!onCanvas) list.sort((a, b) => Number(b.id === current().spaceId) - Number(a.id === current().spaceId));
  return list.map(space => ({
    ...space,
    tabs: [...space.tabs.filter(tab => !tab.virtual || !onCanvas && space.id === current().spaceId).map(searchDetails),
      ...sources.filter(tab => tab.spaceId === space.id)],
  }));
}

function chooseIntent(choice, query) {
  if (choice.type === 'board') return openBoard(choice);
  if (choice.type === 'manage-tabs') return orbitWorkspace.manageTabs(choice.command);
  if (choice.type === 'space') return selectSpace(choice.spaceId);
  if (choice.type === 'tab') {
    if (choice.sourceId) return orbitWorkspace.selectSource(choice.sourceId, choice.quote, choice.url);
    selectTab(choice.spaceId, choice.tabId);
    if (choice.quote) revealQuote(choice.quote);
    return;
  }
  if (choice.type === 'website') {
    const address = new URL(choice.url);
    if (address.origin === location.origin) {
      if (address.hash === '#orbit-dashboard') return orbitWorkspace.show('ask');
      if (/^\/orbitbrowser\/?$/.test(address.pathname)) return selectTab('home', 'turboagents');
      if (address.pathname === '/') return selectTab('home', 'today');
    }
    if (orbitWorkspace.open({ url: choice.url, direct: true })) return;
    showToast('This address could not open in Orbit.', 'error');
    return false;
  }
  if (choice.type === 'save') return openLinkEditor(null, choice.url);
  if (choice.type === 'reading') {
    if (orbitWorkspace.open({ url: choice.url, title: choice.title, quote: choice.quote, saved: true, view: { mode: 'reader', scrollTop: 0 } })) return;
    showToast('This saved reading could not open in Orbit.', 'error');
    return false;
  }
  if (choice.type === 'conversation') {
    return openSavedAnswer(app, choice, showToast);
  }
  if (choice.type === 'highlight') {
    if (orbitWorkspace.open({ url: choice.url, title: choice.title, quote: choice.quote, view: { mode: 'reader', scrollTop: 0 } })) return;
    showToast('This highlight could not open in Orbit.', 'error');
    return false;
  }
  const question = choice.type === 'recent' || choice.type === 'saved' || choice.type === 'correction' ? choice.title : query;
  if (question.length > 1200) {
    showToast('Keep questions under 1,201 characters.', 'error');
    return false;
  }
  if (choice.type === 'search' || (choice.workflow === 'auto' && ['recent', 'saved', 'correction'].includes(choice.type))) {
    const visit = searchVisit(question, settings.engine);
    if (visit) {
      if (!orbitWorkspace.open(visit)) return false;
      return;
    }
    if (choice.type === 'search') {
      showToast('Use a shorter public search without private details.', 'error');
      return false;
    }
  }
  if (choice.workflow === 'web') {
    const url = searchDestination(question);
    if (!publicAddress(url)) {
      showToast('Shorten your search and try again.', 'error');
      return false;
    }
    // Search engines block embedded pages, so a wider search opens in a real browser tab.
    // Use window.open so the app's link handler does not send it to the Orbit source pane.
    window.open(url, '_blank', 'noopener,noreferrer');
    rememberSearch(question, 'web');
    return;
  }
  orbitWorkspace.ask({ question, workflow: choice.workflow, webFallback: choice.webFallback === true });
}

function saveAnswer({ question, text, sources = [], spaceId = current().spaceId, destination = 'notes', result }) {
  if (!text.trim() || !SPACES.some(space => space.id === spaceId)) return false;
  const id = 'note-' + crypto.randomUUID();
  const category = destination === 'canvas' ? 'canvas-card' : destination === 'tab' ? 'answer-tab' : 'answer-note';
  const plan = destination === 'canvas' && result?.plan;
  const now = Date.now();
  const note = {
    id, spaceId, category, origin: 'assistant', url: 'orbit://' + spaceId + '/' + id,
    createdAt: now, updatedAt: now,
    title: (plan ? result.heading : question).trim().replace(/\s+/g, ' ').slice(0, 72) || 'Turbo AI answer',
    text: text.trim(), sources, tasks: plan ? planTasks(result.items) : [],
  };
  if (!saveAnswerNotes([note]).ok) {
    showToast('Your answer could not be saved. Check browser storage.', 'error');
    return false;
  }
  notes.push(note);
  markRecent(spaceId, id);
  if (destination === 'canvas' || destination === 'tab') {
    tabFilter = '';
    if (destination === 'canvas') focusCard = id;
    selectTab(spaceId, id, destination === 'canvas');
    return note;
  }
  if (canvas || isDashboard(currentTab())) render();
  else {
    const active = currentSpace();
    app.querySelector('.visual-tabs').innerHTML = visualTabs(active, currentTab());
    const count = app.querySelector('[data-space="' + spaceId + '"] .space-count');
    if (count) count.textContent = spaces().find(space => space.id === spaceId).tabs.length;
    app.querySelector('.statusbar span:last-child').textContent = active.tabs.length + ' tabs';
  }
  showToast('Saved to ' + SPACES.find(space => space.id === spaceId).label + ' notes.');
  return note;
}

function applyNoteTemplate(id) {
  const dialog = app.querySelector('#note-dialog');
  const template = templateById(id);
  if (!dialog) return;
  dialog.querySelector('#note-title').value = template.title;
  dialog.querySelector('#note-body').value = template.body;
}

function openNoteDialog() {
  ensureDialogs();
  const dialog = app.querySelector('#note-dialog');
  if (!dialog) return;
  dialog.querySelector('form').reset();
  dialog.querySelector('#note-template').value = 'blank';
  applyNoteTemplate('blank');
  dialog.querySelector('#note-title').value = '';
  dialog.querySelector('#note-body').value = '';
  dialog.querySelector('#note-title').removeAttribute('aria-invalid');
  dialog.querySelector('#note-error').hidden = true;
  if (openDialog('#note-dialog', '#note-title')) mobile.beginDraft(dialog);
}

function finishNote(form) {
  const fields = new FormData(form);
  const body = String(fields.get('body') || '');
  let title = String(fields.get('title') || '').replace(/\s+/g, ' ').trim().slice(0, 72);
  const error = form.querySelector('#note-error');
  if (body.length > MAX_IMPORT_NOTE_CHARS) {
    error.textContent = 'Each note can contain up to 200,000 characters. Split this text into shorter notes.';
    error.hidden = false;
    form.querySelector('#note-body').focus();
    return;
  }
  if (!title && !body.trim()) {
    error.textContent = 'Add a title or some note text.';
    error.hidden = false;
    form.querySelector('#note-title').focus();
    return;
  }
  if (!title) title = body.trim().split(/\r?\n/)[0].slice(0, 72);
  const id = 'note-' + crypto.randomUUID();
  const now = Date.now();
  const tags = parseTags(fields.get('tags'));
  const folder = normalizeFolder(fields.get('folder'));
  const note = {
    id, spaceId: current().spaceId, category: 'answer-note', origin: 'user', url: 'orbit://' + current().spaceId + '/' + id,
    title, text: body, sources: [], tasks: [], tags, folder,
    createdAt: now, updatedAt: now, searchText: [title, body, ...tags, folder].filter(Boolean).join('\n'),
  };
  if (!saveAnswerNotes([note]).ok) {
    error.textContent = 'This note could not be saved. Check browser storage.';
    error.hidden = false;
    return;
  }
  notes.push(note);
  closeDialog(form.closest('dialog'), { saved: true });
  tabFilter = '';
  selectTab(note.spaceId, note.id);
  // The new editor has its own visible save status on phones.
  if (!matchMedia('(max-width: 900px)').matches) showToast('Note created in ' + SPACES.find(space => space.id === note.spaceId).label + ' notes.');
}

function exportNotesFile() {
  const status = app.querySelector('#notes-backup-status');
  try {
    const backup = notesForBackup(notes);
    downloadText('orbit-notes.json', exportNotesJson(backup));
    if (status) status.textContent = 'Download requested for ' + backup.length + (backup.length === 1 ? ' note.' : ' notes.') + ' Nothing was uploaded.';
  } catch {
    if (status) status.textContent = 'Could not export notes in this browser.';
  }
}

async function importNotesFile(file) {
  const status = app.querySelector('#notes-backup-status');
  if (!file) return;
  if (file.size > MAX_BACKUP_BYTES) { if (status) status.textContent = 'Keep the notes file under 16 MB.'; return; }
  let result;
  try { result = importNotesJson(await file.text(), { targetSpaceId: current().spaceId, existing: notesForBackup(notes) }); }
  catch { result = { ok: false, error: 'That notes file could not be read.' }; }
  if (!result.ok) { if (status) status.textContent = result.error; return; }
  if (!result.added.length) { if (status) status.textContent = 'No new notes were found. ' + result.skipped + ' skipped.'; return; }
  const saved = saveAnswerNotes(result.added);
  if (!saved.ok) {
    if (status) status.textContent = saved.error + ' Notes were not imported.';
    return;
  }
  notes.push(...result.added);
  closeDialog(app.querySelector('#settings-dialog'));
  render();
  showToast('Imported ' + result.added.length + (result.added.length === 1 ? ' note' : ' notes') + (result.skipped ? ' · skipped ' + result.skipped : '') + '.');
}

let resetConfirmTimer;
function resetStudyProgress() {
  const status = app.querySelector('#study-progress-status');
  const button = app.querySelector('#clear-study-progress');
  if (!button) return;
  clearTimeout(resetConfirmTimer);
  // A second press confirms, and the first says what will go. No browser
  // confirm: it can be blocked and cannot explain the effect in place.
  if (button.dataset.confirm !== 'yes') {
    button.dataset.confirm = 'yes';
    button.textContent = 'Confirm reset';
    if (status) status.textContent = 'This removes all saved quiz progress on this device. Notes, highlights and chats stay. Press Confirm reset to continue.';
    resetConfirmTimer = setTimeout(() => {
      disarmReset(app.querySelector('#settings-dialog'));
    }, 10000);
    return;
  }
  delete button.dataset.confirm;
  button.textContent = 'Reset study progress';
  if (!clearStudyProgress()) {
    if (status) status.textContent = 'This browser could not reset study progress.';
    return;
  }
  closeDialog(app.querySelector('#settings-dialog'));
  render();
  showToast('Study progress was reset.');
}

function openCommand() {
  if (app.querySelector('dialog[open]')) return;
  headerSearch.focus();
}

function openLinkEditor(link = null, prefill = '') {
  ensureDialogs();
  const dialog = app.querySelector('#link-dialog');
  linkEditId = link?.id;
  dialog.querySelector('#link-dialog-title').textContent = link ? 'Edit saved link' : 'Add a saved link';
  dialog.querySelector('#link-url').value = link?.url ?? prefill;
  for (const field of dialog.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
  dialog.querySelector('#link-title').value = link?.title ?? '';
  dialog.querySelector('#link-folder').value = link?.folder ?? '';
  dialog.querySelector('#link-error').hidden = true;
  if (openDialog('#link-dialog', link || prefill ? '#link-title' : '#link-url') && !link) {
    mobile.beginDraft(dialog, { prefilled: Boolean(prefill) });
  }
}

// Merge one change into the latest collection. The current window can keep
// showing its own open tabs without writing those stale copies back to disk.
function changeBookmark(previous, next) {
  const failed = 'Could not save link changes. Check site storage and try again.';
  let stored;
  try {
    const raw = localStorage.getItem('orbit.links');
    stored = raw === null ? [] : JSON.parse(raw);
  } catch { return failed; }
  if (!Array.isArray(stored)) return failed;
  if (previous) {
    const original = stored.find(item => item?.id === previous.id);
    if (!original || original.title !== previous.title || original.url !== previous.url ||
        original.spaceId !== previous.spaceId || normalizeFolder(original.folder) !== normalizeFolder(previous.folder)) {
      return 'Another tab changed or removed this link. Reload Orbit to see the latest bookmarks.';
    }
  }
  if (next && stored.some(item => item?.spaceId === next.spaceId && item.url === next.url && item.id !== previous?.id)) {
    return 'This address is already saved in this space.';
  }
  const change = items => !previous ? [...items, next]
    : next ? items.map(item => item?.id === previous.id ? next : item)
      : items.filter(item => item?.id !== previous.id);
  if (!save('orbit.links', change(stored))) return failed;
  links = change(links);
  return null;
}

function finishLink(form) {
  const fields = new FormData(form);
  function showError(message, field) {
    const error = form.querySelector('#link-error');
    error.textContent = message;
    error.hidden = false;
    if (field) {
      const input = form.elements.namedItem(field);
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    }
  }
  if (hasCredentialLink(fields.get('url'))) return showError(privacyNotice, 'url');
  for (const field of ['title', 'folder']) {
    if (hasCredentials(fields.get(field))) return showError(privacyNotice, field);
  }
  const url = publicAddress(fields.get('url'));
  if (!url) return showError('Enter a public HTTPS website address.', 'url');
  const existing = links.find(link => link.id === linkEditId);
  const folder = normalizeFolder(fields.get('folder'));
  const link = {
    id: existing?.id ?? `link-${crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
    spaceId: current().spaceId, title: fields.get('title').trim() || url.hostname, url: url.href,
    ...(folder ? { folder } : {}),
  };
  const error = changeBookmark(existing, link);
  if (error) return showError(error);
  closeDialog(form.closest('dialog'), { saved: true });
  tabFilter = '';
  selectTab(link.spaceId, link.id);
  showToast(existing ? 'Link updated' : 'Link saved', 'success');
}

function removeLink(form) {
  const tab = currentTab();
  if (tab.category !== 'bookmark') return;
  closeDialog(form.closest('dialog'));
  removeSavedTab(tab);
}

function removeSavedTab(tab) {
  const isNote = isAnswer(tab);
  if (isNote) {
    const index = notes.findIndex(note => note.id === tab.id);
    if (index < 0) return;
    const result = saveAnswerNotes([], [notes[index]]);
    if (!result.ok) { showToast(result.error, 'error'); return; }
    notes.splice(index, 1);
  } else {
    const error = changeBookmark(tab, null);
    if (error) { showToast(error, 'error'); return; }
  }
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
  const label = tab.category === 'canvas-card' ? 'Card' : tab.category === 'answer-tab' ? 'Tab' : isNote ? 'Note' : 'Link';
  showToast(label + ' removed', 'success');
}

function toggleCanvas() {
  canvas = !canvas;
  mobileSidebar = false;
  persistNavigation();
  render();
  app.querySelector('#canvas-toggle').focus({ preventScroll: true });
}

function syncDrawerControls() {
  app.querySelector('.shell').classList.toggle('drawer-open', mobileSidebar);
  const sidebar = app.querySelector('.sidebar');
  sidebar.classList.toggle('sidebar-open', mobileSidebar);
  // During its exit animation a closing drawer is still painted.
  sidebar.inert = drawerLayout && !mobileSidebar;
  app.querySelector('#workspace').inert = mobileSidebar;
  for (const control of app.querySelectorAll('[aria-controls="workspace-sidebar"]')) {
    if (drawerLayout) control.setAttribute('aria-expanded', String(mobileSidebar));
    else control.removeAttribute('aria-expanded');
  }
}

function setDrawer(open, trigger) {
  if (drawerLayout) {
    if (open) drawerOpener = trigger?.dataset.mobile === 'spaces' ? '[data-mobile="spaces"]' : '#sidebar-toggle';
    mobileSidebar = open;
    persistNavigation();
    syncDrawerControls();
  }
  if (open) app.querySelector('.space-button.selected')?.focus({ preventScroll: true });
  else if (drawerLayout) {
    const target = app.querySelector(drawerOpener);
    (target?.getClientRects().length ? target : app.querySelector('#sidebar-toggle')).focus({ preventScroll: true });
  }
}

// The sidebar follows its container, including moves of the source divider.
const primaryPane = app.closest('.orbit-split-primary');
function updateDrawerLayout(width, lostRailFocus = false) {
  if (!width || drawerLayout === (width <= 730)) return;
  drawerLayout = width <= 730;
  if (mobileSidebar) {
    mobileSidebar = false;
    persistNavigation();
  }
  const moveFocus = drawerLayout && (lostRailFocus || app.querySelector('.sidebar').contains(document.activeElement));
  syncDrawerControls();
  if (moveFocus) {
    app.querySelector('#sidebar-toggle').focus({ preventScroll: true });
  }
}
new ResizeObserver(([entry]) => updateDrawerLayout(entry.contentRect.width)).observe(primaryPane);
// When the container query hides the rail, Chromium can clear focus before
// ResizeObserver runs. Handle that blur as well, without intercepting ordinary
// focus changes or a blur on a rail that is still visible.
app.addEventListener('focusout', event => {
  if (drawerLayout || event.relatedTarget || !event.target.closest('#workspace-sidebar')) return;
  updateDrawerLayout(primaryPane.getBoundingClientRect().width, true);
});

app.addEventListener('click', async event => {
  if (event.target.closest('.skip-link')) {
    event.preventDefault();
    app.querySelector('#workspace')?.focus();
    return;
  }
  if (event.target instanceof HTMLDialogElement) {
    const bounds = event.target.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeDialog(event.target);
    return;
  }
  const link = event.target.closest('a[href]');
  if (link && !link.matches('.turbo-web-link') && event.button === 0 && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    const card = link.closest('.turbo-search-card');
    if (orbitWorkspace.open({ url: link.href, title: link.textContent.trim(), excerpt: card?.querySelector('p')?.textContent })) {
      event.preventDefault();
      return;
    }
  }
  const control = event.target.closest('button');
  if (!control || control.disabled || control.hasAttribute('data-page-action')) return;
  if (control.dataset.ask) {
    event.preventDefault();
    orbitWorkspace.ask({ question: control.dataset.ask, workflow: control.dataset.askWorkflow || 'auto' });
    return;
  }
  if (control.hasAttribute('data-reading-url')) {
    orbitWorkspace.open({ url: control.dataset.readingUrl, title: control.dataset.readingTitle, quote: control.dataset.readingQuote,
      view: { mode: 'reader', scrollTop: 0 } });
    return;
  }
  const { space, tab, tabSpace, action } = control.dataset;
  if (control.dataset.sourceId) orbitWorkspace.selectSource(control.dataset.sourceId);
  else if (space) selectSpace(space);
  else if (tab && tabSpace) selectTab(tabSpace, tab);
  else if (action === 'search') openCommand();
  else if (action === 'turbo-search' || action === 'turbo-ai') {
    orbitWorkspace.show(action === 'turbo-ai' ? 'ask' : 'research');
  }
  else if (control.id === 'canvas-toggle' || action === 'canvas') toggleCanvas();
  else if (control.id === 'sidebar-toggle' || action === 'close-sidebar') setDrawer(!mobileSidebar);
  else if (control.id === 'focus-toggle') {
    await toggleAudio();
    const { error } = getAudioState();
    if (error) showToast(error, 'error');
  }   else if (control.id === 'settings-toggle') openDialog('#settings-dialog', '#settings-name');
  else if (control.id === 'add-note') openNoteDialog();
  else if (control.id === 'open-privacy-center') openPrivacyCenter();
  else if (control.id === 'open-tab-manager') {
    closeDialog(app.querySelector('#settings-dialog'));
    orbitWorkspace.manageTabs();
  }
  else if (control.id === 'export-workspace') {
    app.querySelector('#workspace-backup-status').textContent = downloadWorkspaceBackup();
  }
  else if (control.id === 'restore-workspace') app.querySelector('#restore-workspace-file')?.click();
  else if (control.id === 'export-notes') exportNotesFile();
  else if (control.id === 'import-notes') app.querySelector('#import-notes-file')?.click();
  else if (control.id === 'clear-study-progress') resetStudyProgress();
  else if (control.id === 'add-link') openLinkEditor();
  else if (control.id === 'edit-link') openLinkEditor(currentTab());
  else if (control.id === 'remove-link') openDialog('#remove-link-dialog');
  else if (control.id === 'clear-tab-filter') {
    updateTabFilter('');
    app.querySelector('#tab-filter').focus();
  } else if (action === 'close-dialog') closeDialog(control.closest('dialog'));
  else if (action === 'home') selectTab(current().spaceId, 'today');
  else if (action === 'back') traverse(-1);
  else if (action === 'forward') traverse(1);
  else if (action === 'reload') location.reload();
});

app.addEventListener('cancel', event => {
  if (!event.target.matches('#settings-dialog, #privacy-dialog, #link-dialog, #note-dialog, #remove-link-dialog')) return;
  event.preventDefault();
  closeDialog(event.target);
}, true);

app.addEventListener('change', event => {
  if (event.target.id === 'note-template') applyNoteTemplate(event.target.value);
  else if (event.target.id === 'restore-workspace-file') {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (selected) openPrivacyCenter(selected);
  }
  else if (event.target.id === 'import-notes-file') {
    const file = event.target.files?.[0];
    event.target.value = '';
    void importNotesFile(file);
  }
});

app.addEventListener('input', event => {
  if (event.target.id === 'tab-filter') updateTabFilter(event.target.value);
  else if (event.target.matches('#link-url, #link-title, #link-folder')) {
    event.target.removeAttribute('aria-invalid');
    app.querySelector('#link-error').hidden = true;
  }
  else if (event.target.id === 'device-data-filter') filterDeviceData(event.target.value);
});

// Keep the saved-items list short: hide the rows that do not match the word.
function filterDeviceData(value) {
  const panel = app.querySelector('#device-data');
  if (!panel) return;
  const query = value.trim().toLowerCase();
  let shown = 0;
  for (const row of panel.querySelectorAll('li')) {
    const match = !query || row.textContent.toLowerCase().includes(query);
    row.hidden = !match;
    if (match) shown += 1;
  }
  const none = panel.querySelector('#device-data-none');
  if (none) none.hidden = shown > 0 || !query;
}

// Cache Storage is asynchronous, so the size line fills in after the dialog opens.
async function fillDeviceStorage() {
  const line = app.querySelector('#device-storage-total');
  if (!line) return;
  const text = await deviceCacheSummary();
  if (text && line.isConnected) {
    line.textContent = text;
    line.hidden = false;
  }
}

app.addEventListener('submit', event => {
  const form = event.target;
  if (form.id === 'link-form') {
    event.preventDefault();
    finishLink(form);
  } else if (form.id === 'note-form') {
    event.preventDefault();
    finishNote(form);
  } else if (form.id === 'remove-link-form') {
    event.preventDefault();
    removeLink(form);
  } else if (form.id === 'settings-form') {
    event.preventDefault();
    const values = new FormData(form);
    settings.name = String(values.get('name') || '').trim();
    settings.engine = values.get('engine') === 'google' ? 'google' : 'duckduckgo';
    settings.motion = values.get('motion') === 'off' ? 'off' : 'system';
    settings.accent = normalizeAccent(values.get('accent'));
    settings.mood = normalizeMood(values.get('mood'));
    settings.contrast = normalizeContrast(values.get('contrast'));
    settings.bottomNav = values.get('bottomNav') === 'hide' ? 'hide' : 'show';
    const persisted = save('orbit.settings', settings);
    closeDialog(form.closest('dialog'));
    render();
    app.querySelector('#settings-toggle').focus({ preventScroll: true });
    showToast(persisted ? 'Settings saved' : 'Settings apply for this session only.', persisted ? 'success' : 'error');
  }
});

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing) return;
  if (app.closest('[inert]')) {
    // On short phones the source address is the only visible address bar.
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      const address = document.querySelector('.orbit-remote-address input');
      address?.focus();
      address?.select();
    }
    return;
  }
  if (app.hidden) {
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      // The dashboard chunk can still be loading, so ask the app to open and focus it.
      window.dispatchEvent(new CustomEvent('orbit:show-dashboard'));
    }
    return;
  }
  const modal = app.querySelector('dialog[open]');
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !modal) {
    event.preventDefault();
    if (event.shiftKey) toggleCanvas();
    else openCommand();
    return;
  }
  if (event.key === 'Escape' && !modal) {
    if (event.target.id === 'tab-filter' && tabFilter) {
      event.preventDefault();
      updateTabFilter('');
    } else if (mobileSidebar) setDrawer(false);
    else if (canvas && !event.target.matches('input, textarea, select')) toggleCanvas();
  }
});

toast.querySelector('#dismiss-toast').addEventListener('click', hideToast);
setPrivacyNotifier(showToast);
function requestWorkspaceReload() {
  if (document.querySelector('.orbit-reload-data')) return;
  const notice = document.createElement('div');
  notice.className = 'orbit-reload-data';
  notice.setAttribute('role', 'status');
  notice.innerHTML = '<span>Saved data changed. Reload to use the updated records. Copy unsaved work first.</span><button type="button" class="utility-button">Reload Orbit</button>';
  notice.querySelector('button').onclick = () => location.reload();
  document.body.prepend(notice);
}
window.addEventListener('orbit:workspace-changed', requestWorkspaceReload);
if (privacyRecovery?.recovered === false) requestWorkspaceReload();
window.addEventListener('orbit:privacy-change', event => {
  applyPrivacyIndicator();
  if (event.detail?.external && app.querySelector('#privacy-dialog[open]')) privacyCenter?.refresh('Privacy settings changed in another window.');
});
window.addEventListener('orbit:storage-failed', () => showToast('Browser storage is full. Export a backup, then remove old chats, research or cached files in the Privacy Center.', 'error'));
try {
  const privacyNotice = sessionStorage.getItem('orbit.privacy.notice');
  if (privacyNotice) { sessionStorage.removeItem('orbit.privacy.notice'); showToast(privacyNotice, 'success'); }
} catch { /* session storage is optional */ }
if (privacyRecovery?.recovered) showToast('Orbit found an interrupted restore and put back your earlier data.', 'success');
if (privacyRecovery?.recovered === false) showToast('Recovery is incomplete. Free storage space and reload to retry. Orbit kept the recovery copy.', 'error');
subscribeAudio(syncFocusRadio);
function openBoard({ boardId, nodeId, taskId }) {
  if (!boardId) return false;
  boardTarget = { boardId, nodeId, taskId };
  focusCard = undefined;
  if (!canvas) toggleCanvas();
  else render();
}

// Turbo AI and both search bars can target a specific saved board.
window.addEventListener('orbit-open-board', event => {
  openBoard({ boardId: event.detail?.id });
});
render();

// A hash link can arrive after the page is open, from Back and Forward too.
// The module reads the hash once at load, so route later changes here.
window.addEventListener('hashchange', () => {
  const hash = location.hash.toLowerCase();
  if (hash === '#orbit-dashboard') return orbitWorkspace.show('ask');
  if (hash === '#turbo-ai' || hash === '#turbo-search' || hash === '#turboagents') {
    turboEntryAgent = hash === '#turbo-search' ? 'search' : hash === '#turbo-ai' ? 'general' : undefined;
    // Do not remount a chat that is already open; a remount would drop the thread.
    const here = current();
    if (canvas || here.spaceId !== 'home' || here.tabId !== 'turboagents') selectTab('home', 'turboagents');
    else {
      if (mobileSidebar) setDrawer(false);
      if (turboEntryAgent) window.dispatchEvent(new CustomEvent('orbit:turbo-agent', { detail: turboEntryAgent }));
    }
  }
});
if (import.meta.env.PROD) {
  // Offline files are useful later, so warm them only when the page is idle.
  // This keeps the first load and the first click fast.
  const startOffline = () => void registerTurboOffline();
  if ('requestIdleCallback' in window) requestIdleCallback(startOffline, { timeout: 4000 });
  else setTimeout(startOffline, 2500);
  window.addEventListener('online', startOffline);
}
