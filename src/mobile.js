// Phone and tablet layer: bottom navigation, touch gestures, long-press menus,
// keyboard-aware sizing, drafts, install prompt and the offline banner.
// Every gesture has a visible button alternative.

import { icon } from './icons.js';
import { hasCredentials, hasCredentialLink } from './private-input.js';
import { canPersist } from './privacy.js';

const NOTE_DRAFT = 'orbit.draft.note.v1';
const LINK_DRAFT = 'orbit.draft.link.v1';
const NAV_ITEMS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'spaces', label: 'Spaces', icon: 'menu' },
  { id: 'canvas', label: 'Canvas', icon: 'canvas' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'ask', label: 'Ask', icon: 'sparkles' },
];

const escape = (value = '') => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function draftFields(dialog, names) {
  const values = {};
  for (const name of names) values[name] = dialog.querySelector('[name="' + name + '"]')?.value ?? '';
  return values;
}

function hasText(values) {
  return Object.values(values).some(value => String(value).trim().length > 0);
}

export function mountMobile({ app, actions }) {
  let bottomNav = true;
  let installPrompt = null;
  let menu = null;
  let menuRestore = null;
  let pressTimer = null;
  let press = null;
  let swipe = null;
  let suppressClick = false;
  let lastAnnouncement = '';
  let draft;
  let draftTimer = null;

  // ---------- shared elements ----------
  const help = document.createElement('p');
  help.id = 'orbit-mobile-help';
  help.className = 'orbit-visually-hidden';
  help.textContent = 'Swipe right from the left edge to open Spaces, or use the Spaces button. Swipe left or right on a page to go back or forward, or use Back and Forward in the Spaces panel. Press and hold a tab to open its actions.';
  document.body.appendChild(help);

  const announcement = document.createElement('p');
  announcement.id = 'orbit-mobile-announcement';
  announcement.className = 'orbit-visually-hidden';
  announcement.setAttribute('aria-live', 'polite');
  document.body.appendChild(announcement);

  const offline = document.createElement('div');
  offline.className = 'orbit-offline-banner';
  offline.setAttribute('role', 'status');
  offline.innerHTML = '<span><strong>Offline</strong> · Saved pages and local tools are available</span>' +
    '<button type="button" class="orbit-offline-dismiss" aria-label="Hide offline message" data-offline-hide>' + icon('close', 14) + '</button>';
  let connected = navigator.onLine !== false;
  offline.hidden = connected;
  document.body.prepend(offline);

  // After an offline reload Firefox can change navigator.onLine without an
  // online event. Recheck that local flag only while offline and visible.
  // Repeated checks must leave a dismissed banner dismissed.
  let offlineCheck;
  function syncOnline() {
    clearTimeout(offlineCheck);
    const next = navigator.onLine !== false;
    if (connected !== next) {
      connected = next;
      offline.hidden = next;
      window.dispatchEvent(new Event('orbit:connection-change'));
    }
    if (!connected && !document.hidden) offlineCheck = setTimeout(syncOnline, 2000);
  }
  window.addEventListener('online', syncOnline);
  window.addEventListener('offline', syncOnline);
  window.addEventListener('pageshow', syncOnline);
  document.addEventListener('visibilitychange', syncOnline);
  syncOnline();
  offline.querySelector('[data-offline-hide]').addEventListener('click', () => { offline.hidden = true; });

  // ---------- app install ----------
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    updateInstall();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    updateInstall('Orbit is installed on this device.');
  });

  function installed() {
    return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  }

  function updateInstall(message) {
    const button = app.querySelector('#install-app');
    const status = app.querySelector('#install-status');
    if (!button) return;
    if (installed()) {
      button.hidden = true;
      if (status) status.textContent = message || 'Orbit already runs as an installed app.';
      return;
    }
    button.hidden = false;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    button.textContent = installPrompt ? 'Install Orbit' : ios ? 'Add to Home Screen' : 'Install Orbit';
    if (status && !message) {
      status.textContent = installPrompt ? 'Install the app for a full-screen window and faster start.'
        : ios ? 'In Safari, open Share, then choose Add to Home Screen.'
        : 'Use your browser menu to install this app.';
    } else if (status && message) status.textContent = message;
  }

  function ensureInstallSection() {
    const form = app.querySelector('#settings-form');
    if (!form || form.querySelector('#settings-install')) return updateInstall();
    const section = document.createElement('section');
    section.id = 'settings-install';
    section.className = 'settings-group';
    section.setAttribute('aria-labelledby', 'settings-install-title');
    section.innerHTML = '<h3 id="settings-install-title">App and offline</h3>' +
      '<div class="settings-backup"><span>Install on this device</span>' +
      '<div><button type="button" class="utility-button" id="install-app">Install Orbit</button></div>' +
      '<p id="install-status" class="dialog-copy" role="status"></p></div>' +
      '<p class="dialog-copy">Saved pages, notes, chats and the app shell open without a connection after one online visit.</p>';
    form.querySelector('.settings-footer')?.before(section);
    updateInstall();
  }

  async function install() {
    const status = app.querySelector('#install-status');
    if (!installPrompt) {
      if (status) status.textContent = /iphone|ipad|ipod/i.test(navigator.userAgent)
        ? 'In Safari, open Share, then choose Add to Home Screen.'
        : 'Use your browser menu and choose Install app or Add to Home screen.';
      return;
    }
    const prompt = installPrompt;
    installPrompt = null;
    prompt.prompt();
    const result = await prompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
    updateInstall(result?.outcome === 'accepted' ? 'Installing Orbit…' : 'Install cancelled. You can install later from this panel.');
  }

  // ---------- long-press menus ----------
  function closeMenu() {
    if (!menu) return;
    menu.scrim.remove();
    menu.box.remove();
    menu = null;
    menuRestore?.focus?.({ preventScroll: true });
    menuRestore = null;
    document.removeEventListener('keydown', menuKey, true);
  }

  function menuKey(event) {
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(); }
    if (event.key !== 'Tab') return;
    const buttons = [...menu.box.querySelectorAll('button')];
    if (!buttons.length) return;
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  function openMenu(title, items, point) {
    closeMenu();
    menuRestore = document.activeElement;
    const openedAt = Date.now();
    const scrim = document.createElement('button');
    scrim.type = 'button';
    scrim.className = 'orbit-context-scrim';
    scrim.setAttribute('aria-label', 'Close tab actions');
    // The finger that opened the menu lifts on the scrim. Ignore that click.
    scrim.addEventListener('click', () => { if (Date.now() - openedAt > 350) closeMenu(); });
    const box = document.createElement('div');
    box.className = 'orbit-context-menu';
    box.setAttribute('role', 'menu');
    box.setAttribute('aria-label', title);
    box.innerHTML = '<p class="orbit-context-title">' + escape(title) + '</p>' +
      items.map((item, index) => '<button type="button" role="menuitem" data-context-index="' + index + '"' +
        (item.danger ? ' class="is-danger"' : '') + '>' + icon(item.icon || 'chevron', 16) +
        '<span>' + escape(item.label) + '</span></button>').join('');
    box.addEventListener('click', event => {
      const button = event.target.closest('[data-context-index]');
      if (!button) return;
      const item = items[Number(button.dataset.contextIndex)];
      closeMenu();
      item?.run?.();
    });
    document.body.append(scrim, box);
    const boxBounds = box.getBoundingClientRect();
    const left = Math.min(Math.max(8, point.x - 20), Math.max(8, innerWidth - boxBounds.width - 8));
    const top = Math.min(Math.max(8, point.y - 20), Math.max(8, innerHeight - boxBounds.height - 8));
    box.style.left = left + 'px';
    box.style.top = top + 'px';
    menu = { box, scrim };
    document.addEventListener('keydown', menuKey, true);
    box.querySelector('button')?.focus({ preventScroll: true });
  }

  function sourceMenu(element, point) {
    const title = element.querySelector('button span')?.textContent?.trim() || 'Source tab';
    const open = element.querySelector('button');
    const pin = element.querySelector('[aria-label^="Pin tab"],[aria-label^="Unpin tab"]');
    const duplicate = element.querySelector('[aria-label^="Duplicate tab"]');
    const close = element.querySelector('[aria-label^="Close tab"]');
    const items = [{ label: 'Open tab', icon: 'globe', run: () => open?.click() }];
    if (pin) items.push({ label: pin.getAttribute('aria-pressed') === 'true' ? 'Unpin tab' : 'Pin tab', icon: 'pin', run: () => pin.click() });
    if (duplicate) items.push({ label: 'Duplicate tab', icon: 'copy', run: () => duplicate.click() });
    if (close) items.push({ label: 'Close tab', icon: 'close', danger: true, run: () => close.click() });
    openMenu(title, items, point);
  }

  function visualMenu(element, point) {
    const title = element.querySelector('.visual-tab-title > span')?.textContent?.trim() || 'Tab';
    const tab = actions.findTab(element.dataset.tabSpace, element.dataset.tab);
    const items = [
      { label: 'Open', icon: 'diagonal', run: () => element.click() },
      { label: 'Filter tabs by this name', icon: 'search', run: () => actions.filter(title) },
    ];
    if (tab && (tab.category === 'answer-note' || tab.category === 'bookmark')) {
      items.push({ label: tab.category === 'bookmark' ? 'Remove saved link' : 'Remove saved note', icon: 'close', danger: true,
        run: () => actions.remove(tab) });
    }
    openMenu(title, items, point);
  }

  // ---------- gestures ----------
  function cancelPress() {
    clearTimeout(pressTimer);
    pressTimer = null;
  }

  app.addEventListener('pointerdown', event => {
    if (event.button !== 0 || menu) return;
    suppressClick = false;
    press = { x: event.clientX, y: event.clientY };
    const source = event.target.closest('.orbit-source-tab');
    const visual = event.target.closest('.visual-tab');
    if (source || visual) {
      cancelPress();
      const point = { x: event.clientX, y: event.clientY };
      pressTimer = setTimeout(() => {
        pressTimer = null;
        suppressClick = true;
        if (source) sourceMenu(source, point);
        else visualMenu(visual, point);
      }, 480);
    }
    if (event.pointerType === 'mouse' || actions.isCanvas()) { swipe = null; return; }
    if (event.target.closest('input, textarea, select, iframe, .cb-viewport, .orbit-remote-frame, .orbit-reader-find')) { swipe = null; return; }
    if (app.querySelector('dialog[open]')) { swipe = null; return; }
    swipe = { x: event.clientX, y: event.clientY, drawer: actions.isDrawerOpen() };
  }, { passive: true });

  window.addEventListener('pointermove', event => {
    if (pressTimer && press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelPress();
  }, { passive: true });

  window.addEventListener('pointerup', event => {
    cancelPress();
    press = null;
    if (!swipe) return;
    const start = swipe;
    swipe = null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) < 64 || Math.abs(dy) > 60 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    if (start.drawer) {
      if (dx < -50) actions.closeSpaces();
      return;
    }
    if (start.x < 30 && dx > 0) { actions.openSpaces(); return; }
    if (dx > 0) actions.back();
    else actions.forward();
  });

  window.addEventListener('pointercancel', () => { cancelPress(); swipe = null; press = null; });

  app.addEventListener('contextmenu', event => {
    const source = event.target.closest('.orbit-source-tab');
    const visual = event.target.closest('.visual-tab');
    if (!source && !visual) return;
    event.preventDefault();
    const point = { x: event.clientX, y: event.clientY };
    if (source) sourceMenu(source, point);
    else visualMenu(visual, point);
  });

  app.addEventListener('click', event => {
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.target.closest('.orbit-context-scrim')) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const nav = event.target.closest('[data-mobile]');
    if (nav) {
      event.preventDefault();
      event.stopPropagation();
      const id = nav.dataset.mobile;
      if (id === 'home') actions.home();
      else if (id === 'spaces') actions.isDrawerOpen() ? actions.closeSpaces() : actions.openSpaces(nav);
      else if (id === 'canvas') actions.canvas();
      else if (id === 'search') actions.search();
      else if (id === 'ask') actions.ask();
      return;
    }
    if (event.target.closest('#install-app')) { event.preventDefault(); void install(); }
  }, true);

  // ---------- keyboard and viewport ----------
  function updateViewport() {
    const viewport = window.visualViewport;
    const height = viewport ? viewport.height : window.innerHeight;
    const inset = viewport ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0;
    const keyboard = inset > 120 && innerWidth <= 900;
    // Keep 100dvh when the visual viewport already fills the layout.
    // Setting an inherited property here would restyle the entire page.
    const style = document.documentElement.style;
    if (Math.round(height) === window.innerHeight) style.removeProperty('--orbit-vv-height');
    else style.setProperty('--orbit-vv-height', Math.round(height) + 'px');
    document.documentElement.classList.toggle('kb-open', keyboard);
  }

  // CSS uses 100dvh on first paint. Wait for a real viewport change before
  // reading geometry, and merge overlapping resize, scroll and keyboard events.
  let viewportFrame;
  function scheduleViewport() {
    if (viewportFrame) return;
    viewportFrame = requestAnimationFrame(() => { viewportFrame = 0; updateViewport(); });
  }
  window.visualViewport?.addEventListener('resize', scheduleViewport);
  window.visualViewport?.addEventListener('scroll', scheduleViewport);
  window.addEventListener('resize', scheduleViewport);
  window.addEventListener('pageshow', scheduleViewport);
  window.addEventListener('orientationchange', () => setTimeout(scheduleViewport, 250));

  // A focused field must stay above the keyboard, not behind it.
  app.addEventListener('focusin', event => {
    if (!document.documentElement.classList.contains('kb-open')) return;
    if (!event.target.matches('input, textarea, select')) return;
    setTimeout(() => event.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 140);
  });

  // ---------- drafts ----------
  // Restore as part of opening the dialog. A later animation frame can
  // otherwise overwrite the user's first edit or run after a second opening.
  function beginDraft(dialog, { prefilled = false } = {}) {
    const note = dialog.id === 'note-dialog';
    const key = note ? NOTE_DRAFT : LINK_DRAFT;
    if (!canPersist(key)) return;
    const names = note ? ['title', 'body', 'folder', 'tags'] : ['url', 'title', 'folder'];
    draft = { dialog, key, names, dirty: false };
    try {
      const raw = localStorage.getItem(key);
      if (prefilled && raw) {
        // A link offered by the address field must not replace a different draft.
        draft = null;
        return;
      }
      const values = raw && JSON.parse(raw);
      if (values && (typeof values !== 'object' || Array.isArray(values))) return;
      draft.base = raw;
      for (const name of names) {
        if (typeof values?.[name] === 'string') dialog.querySelector('[name="' + name + '"]').value = values[name];
      }
    } catch { /* Keep editing. Do not overwrite unreadable storage. */ }
  }

  function flushDraft(saved = false) {
    if (!draft?.dialog.open || (!draft.dirty && !saved) || !canPersist(draft.key)) return;
    const { dialog, names, key, base } = draft;
    const failure = 'Browser storage could not keep this draft.';
    try {
      if (base === undefined) return failure;
      if (localStorage.getItem(key) !== base) return 'Another window changed this draft.';
      const values = draftFields(dialog, names);
      if (!saved && Object.values(values).some(field => hasCredentials(field) || hasCredentialLink(field))) return;
      const next = !saved && hasText(values) ? JSON.stringify(values) : null;
      if (next !== base) {
        if (next === null) localStorage.removeItem(key);
        else localStorage.setItem(key, next);
        if (localStorage.getItem(key) !== next) return failure;
        draft.base = next;
      }
      draft.dirty = false;
    } catch { return failure; }
  }

  function endDraft(dialog, saved) {
    if (dialog !== draft?.dialog) return true;
    clearTimeout(draftTimer);
    const error = flushDraft(saved);
    if (error && !saved && !window.confirm(error + ' Close and discard your unsaved changes?')) return false;
    draft = null;
    return true;
  }

  app.addEventListener('input', event => {
    if (!draft?.dialog.contains(event.target)) return;
    draft.dirty = true;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => flushDraft(), 250);
  });

  window.addEventListener('pagehide', () => flushDraft());
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushDraft(); });

  // ---------- render sync ----------
  function navMarkup() {
    return '<nav class="orbit-bottom-nav" aria-label="Main navigation" aria-describedby="orbit-mobile-help">' +
      NAV_ITEMS.map(item => '<button type="button" data-mobile="' + item.id + '"' +
        (item.id === 'spaces' ? ' aria-controls="workspace-sidebar"' : '') +
        '>' + icon(item.icon, 20) + '<span>' + item.label + '</span></button>').join('') + '</nav>';
  }

  function sync(state) {
    const shell = app.querySelector('.shell');
    if (!shell) return;
    bottomNav = state.bottomNav !== false;
    shell.classList.toggle('has-bottom-nav', bottomNav);
    document.documentElement.dataset.bottomNav = bottomNav ? 'on' : 'off';
    if (bottomNav && !shell.querySelector('.orbit-bottom-nav')) {
      shell.querySelector('.statusbar')?.insertAdjacentHTML('beforebegin', navMarkup());
    }
    const nav = shell.querySelector('.orbit-bottom-nav');
    if (nav) {
      nav.setAttribute('aria-describedby', 'orbit-mobile-help');
      const home = nav.querySelector('[data-mobile="home"]');
      if (home) home.setAttribute('aria-current', !state.canvas && state.tab?.id === 'today' ? 'page' : 'false');
      const canvas = nav.querySelector('[data-mobile="canvas"]');
      if (canvas) canvas.setAttribute('aria-pressed', String(state.canvas === true));
    }
    const message = (state.space?.label || '') + ' space. ' + (state.canvas ? 'Canvas view.' : (state.tab?.title || '') + '.');
    if (message !== lastAnnouncement) {
      lastAnnouncement = message;
      announcement.textContent = message;
    }
  }

  return { sync, closeMenu, ensureInstallSection, beginDraft, endDraft };
}
