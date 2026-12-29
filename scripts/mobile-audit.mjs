// Mobile layout audit. Checks phone, tablet, landscape, large text, long
// conversations and large notes for horizontal overflow, off-screen buttons and
// inputs that the keyboard can hide.
//
// Run the production build first: npm run build && node scripts/mobile-audit.mjs
// Set ORBIT_TEST_BROWSER to firefox or webkit to run another engine.
// ORBIT_AUDIT_OUT can direct each run to a separate JSON report.
// ORBIT_SEARCH_SHOTS also saves the search, Reader links and video controls at every viewport.
// Pass --browser-pane for only those checks, without the rest of the workspace.

import { launchCheckBrowser, touchContext } from './browser-checks.mjs';
import { dirname } from 'node:path';
import { preview } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';

const SIZES = [
  { width: 320, height: 568, name: '320 phone' },
  { width: 360, height: 640, name: '360 phone' },
  { width: 375, height: 667, name: '375 phone' },
  { width: 390, height: 844, name: '390 phone' },
  { width: 412, height: 915, name: '412 phone' },
  { width: 430, height: 932, name: '430 phone' },
  { width: 768, height: 1024, name: '768 tablet' },
  { width: 1024, height: 768, name: '1024 tablet landscape' },
  { width: 1440, height: 900, name: '1440 desktop' },
  { width: 1920, height: 1080, name: '1920 desktop' },
];
const SHORT = [
  { width: 568, height: 320, name: '568 landscape' },
  { width: 390, height: 370, name: '390 keyboard height' },
  { width: 390, height: 420, name: '390 short height' },
  { width: 844, height: 390, name: '844 landscape' },
  { width: 932, height: 430, name: '932 landscape' },
  { width: 1024, height: 600, name: '1024 short landscape' },
];

// Runs inside the page. Returns only real, visible defects.
function scanPage() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const describe = element => {
    const name = element.tagName.toLowerCase();
    const cls = typeof element.className === 'string' ? element.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    const text = (element.getAttribute('aria-label') || element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return name + (element.id ? '#' + element.id : '') + (cls ? '.' + cls : '') + (text ? ' "' + text + '"' : '');
  };
  const insideScroller = element => {
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (/auto|scroll/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) return true;
      if (/auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) return true;
    }
    return false;
  };
  const visible = element => {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    if (element.closest('[hidden], [aria-hidden="true"], svg, .skip-link')) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const overflow = [];
  const small = [];
  for (const element of document.querySelectorAll('body *')) {
    if (element instanceof SVGElement) continue;
    if (!visible(element)) continue;
    const rect = element.getBoundingClientRect();
    // The Canvas world is a pan and zoom surface. Cards are meant to sit
    // outside the visible part; the viewport clips them.
    if (element.closest('.cb-viewport')) continue;
    if ((rect.right > width + 1 || rect.left < -1) && !insideScroller(element)) {
      overflow.push(describe(element) + ' [' + Math.round(rect.left) + '..' + Math.round(rect.right) + ']');
    }
    if (element.matches('button, [role="button"], a.primary-button, input, select, textarea')) {
      if (element.closest('.turbo-md, p, li')) continue;
      if (rect.height < 24 || rect.width < 24) small.push(describe(element) + ' [' + Math.round(rect.width) + '×' + Math.round(rect.height) + ']');
    }
  }

  const fixed = [...document.querySelectorAll('.orbit-offline-banner, .toast, dialog[open]')].filter(visible);
  return {
    width, height,
    documentOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - width,
    overflow: [...new Set(overflow)].slice(0, 10),
    small: [...new Set(small)].slice(0, 10),
    fixedOverflow: fixed.filter(element => {
      const rect = element.getBoundingClientRect();
      return rect.right > width + 1 || rect.left < -1;
    }).map(describe),
  };
}

const results = [];
function record(size, label, scan) {
  const problems = [];
  if (scan.documentOverflow > 1) problems.push('document is ' + scan.documentOverflow + 'px wider than the screen');
  if (scan.overflow.length) problems.push('outside the screen: ' + scan.overflow.join(' | '));
  if (scan.small.length) problems.push('tap targets under 24px: ' + scan.small.join(' | '));
  if (scan.fixedOverflow.length) problems.push('fixed layer outside the screen: ' + scan.fixedOverflow.join(' | '));
  results.push({ size: size.name, step: label, ok: problems.length === 0, problems });
}

const longTurns = Array.from({ length: 14 }, (_, index) => ({
  id: 'turn-' + index,
  question: 'Question ' + (index + 1) + ' about a very long topic with a heading, a table and a code block to check wrapping on small screens.',
  result: {
    kind: 'local', private: false,
    text: '## Answer ' + (index + 1) + '\n\n' + 'A long paragraph of saved text that must wrap without moving the page sideways. '.repeat(6) +
      '\n\n| One | Two |\n| --- | --- |\n| a very long cell value that keeps going | another long value |\n\n```\nconst value = "' + 'x'.repeat(80) + '";\n```',
    sources: [{ title: 'Example source with a long title', url: 'https://example.com/' + index }],
  },
}));
const longNote = {
  id: 'note-11111111-2222-3333-4444-' + '5'.repeat(12),
  spaceId: 'study', category: 'answer-note', origin: 'user',
  title: 'A very long study note about chromatography and reaction rates with extra words',
  text: ('Chromatography separates mixtures by how strongly each part sticks to the paper. '.repeat(120)) + '\n\n#'.repeat(1) + ' Long heading ' + 'word '.repeat(40),
  sources: [], tasks: [], tags: ['revision', 'exam'], folder: 'Biology',
  createdAt: Date.now(), updatedAt: Date.now(),
};

// Wait on the drawer itself. A timer can expire between WebKit's first
// composited frame and the end of its transition under load.
async function drawerSettled(page) {
  await page.waitForFunction(() => {
    const sidebar = document.querySelector('.sidebar.sidebar-open');
    if (!sidebar) return false;
    const box = sidebar.getBoundingClientRect();
    return box.width > 0 && box.left >= -1 && box.right <= innerWidth + 1 &&
      sidebar.getAnimations().every(animation => animation.playState === 'finished');
  }, null, { timeout: 5000 });
}

async function audit(browser, size) {
  console.log('Checking ' + size.name);
  const context = await touchContext(browser, size, { deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.shell', { timeout: 20000 });
  record(size, 'home', await page.evaluate(scanPage));

  // Sidebar drawer and its tab list.
  const toggle = page.locator('#sidebar-toggle');
  const drawer = size.width <= 900;
  if (drawer && await toggle.isVisible()) {
    await toggle.click();
    await drawerSettled(page);
    record(size, 'spaces drawer', await page.evaluate(scanPage));
  }

  // Settings dialog.
  await page.locator('#settings-toggle').click();
  await page.waitForSelector('#settings-dialog[open]');
  await page.waitForTimeout(150);
  record(size, 'settings dialog', await page.evaluate(scanPage));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // Bottom navigation and long-press menu.
  const nav = page.locator('.orbit-bottom-nav');
  const navVisible = await nav.isVisible().catch(() => false);
  if (size.width > 900) {
    results.push({ size: size.name, step: 'bottom nav', ok: !navVisible, problems: navVisible ? ['bottom bar shows on a wide screen'] : [] });
  } else if (navVisible) {
    // Settings can leave Spaces open. Begin with it closed so that the
    // navigation button is exercised at every phone width.
    const spaces = page.locator('.orbit-bottom-nav [data-mobile="spaces"]');
    if (await page.locator('.sidebar.sidebar-open').count()) {
      await spaces.click();
      await page.locator('.sidebar.sidebar-open').waitFor({ state: 'detached' });
    }
    await spaces.click();
    if (await toggle.isVisible()) await drawerSettled(page);
    else await page.waitForFunction(() => document.querySelector('.sidebar')?.contains(document.activeElement));
    record(size, 'bottom nav spaces', await page.evaluate(scanPage));
    const tabs = await page.locator('.visual-tab').count().catch(() => 0);
    if (tabs) {
      await page.evaluate(() => {
        const tab = document.querySelector('.visual-tab');
        tab?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 40, clientY: 220 }));
      });
      await page.waitForTimeout(700);
      if (await page.locator('.orbit-context-menu').count()) {
        record(size, 'long-press menu', await page.evaluate(scanPage));
        await page.keyboard.press('Escape');
      } else {
        results.push({ size: size.name, step: 'long-press menu', ok: false, problems: ['long-press did not open the tab menu'] });
      }
    }
    if (await page.locator('.sidebar.sidebar-open').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
  } else {
    results.push({ size: size.name, step: 'bottom nav', ok: false, problems: ['bottom navigation is not visible'] });
  }

  // Virtual keyboard: narrow height, focused field, bottom bar hidden.
  if (await page.locator('.sidebar.sidebar-open').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
  await page.locator('#command-input').focus();
  // A real phone keyboard changes visualViewport. Headless browsers have no
  // keyboard, so set the same class and variable the keyboard listener sets.
  await page.evaluate(() => {
    document.documentElement.classList.add('kb-open');
    document.documentElement.style.setProperty('--orbit-vv-height', Math.max(240, Math.round(innerHeight * 0.55)) + 'px');
  });
  await page.waitForTimeout(200);
  const keyboard = await page.evaluate(() => {
    const field = document.activeElement;
    const rect = field.getBoundingClientRect();
    const nav = document.querySelector('.orbit-bottom-nav');
    return { navHidden: !nav || getComputedStyle(nav).display === 'none',
      visible: field.id === 'command-input' && rect.top >= 0 && rect.bottom <= window.innerHeight + 1, rect: [Math.round(rect.top), Math.round(rect.bottom)] };
  });
  results.push({ size: size.name, step: 'keyboard', ok: keyboard.navHidden && keyboard.visible,
    problems: [keyboard.navHidden ? '' : 'bottom navigation covers the keyboard space',
      keyboard.visible ? '' : 'focused field is not visible at ' + keyboard.rect.join('-')].filter(Boolean) });
  await page.evaluate(() => { document.documentElement.classList.remove('kb-open'); document.documentElement.style.removeProperty('--orbit-vv-height'); });
  if (await page.locator('.sidebar.sidebar-open').count()) await toggle.click();

  // Opening the real input also opens its suggestion list. Dismiss it
  // with the keyboard before trying to use the bottom navigation again.
  await page.keyboard.press('Escape');
  await page.locator('#command-input-suggestions').waitFor({ state: 'hidden' });
  if (await toggle.isVisible()) await page.locator('#workspace-sidebar').waitFor({ state: 'hidden', timeout: 5000 });

  // Large text at 200%.
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  record(size, 'text 200%', await page.evaluate(scanPage));
  await page.evaluate(() => { document.documentElement.style.removeProperty('font-size'); });

  // Canvas.
  await page.locator('#canvas-toggle:visible, [data-mobile="canvas"]:visible').first().click();
  await page.getByRole('button', { name: 'Tabs view' }).waitFor();
  record(size, 'canvas', await page.evaluate(scanPage));

  await context.close();
}

async function auditLongChat(browser, size) {
  const context = await touchContext(browser, size);
  await context.addInitScript(turns => {
    localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({ browse: 'off', draft: 'A saved draft question that must survive', workflow: 'auto', turns }));
  }, longTurns);
  const page = await context.newPage();
  await page.goto(BASE + '/#orbit-dashboard', { waitUntil: 'networkidle' });
  await page.waitForSelector('.orbit-agent-turn', { timeout: 20000 });
  record(size, 'long chat', await page.evaluate(scanPage));
  await page.locator('#orbit-dashboard-query').focus();
  await page.evaluate(() => { document.documentElement.classList.add('kb-open'); });
  record(size, 'long chat keyboard', await page.evaluate(scanPage));
  await context.close();
}

const article = {
  url: 'https://example.com/long-article', title: 'A long article for reader controls',
  paragraphs: Array.from({ length: 40 }, (_, index) => 'Paragraph ' + (index + 1) + '. ' + 'Reader text must wrap on a small screen without moving the page sideways. '.repeat(4)),
  truncated: false, savedAt: Date.now(),
};

async function auditReader(browser, size) {
  const context = await touchContext(browser, size);
  await context.addInitScript(saved => localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([saved])), article);
  const page = await context.newPage();
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-reading-url]');
  await page.locator('[data-reading-url]').first().evaluate(element => element.click());
  await page.waitForSelector('.orbit-remote-reader', { timeout: 20000 });
  // The controls render before the dock has its final width. Include
  // the grid transition and font layout in the readiness check.
  await page.waitForFunction(() => {
    const dock = document.querySelector('.orbit-split[data-dock="true"]');
    return dock && dock.getAnimations().every(animation => animation.playState === 'finished');
  }, null, { timeout: 5000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  record(size, 'reader', await page.evaluate(scanPage));
  const buttons = await page.evaluate(() => [...document.querySelectorAll('.orbit-remote-mode-row button')]
    .filter(button => button.offsetParent).map(button => [button.textContent.trim(), Math.round(button.getBoundingClientRect().height)]));
  results.push({ size: size.name, step: 'reader controls', ok: buttons.length >= 3 && buttons.every(([, height]) => height >= 32),
    problems: buttons.length >= 3 ? buttons.filter(([, height]) => height < 32).map(([label, height]) => label + ' is ' + height + 'px tall') : ['Reader controls are missing'] });
  await page.locator('.orbit-reader-find input').fill('Reader');
  await page.locator('.orbit-reader-find-status').filter({ hasText: /\d+ of \d+/ }).waitFor({ timeout: 5000 });
  const found = await page.locator('.orbit-reader-find-status').innerText();
  results.push({ size: size.name, step: 'reader find', ok: /\d+ of \d+/.test(found), problems: /\d+ of \d+/.test(found) ? [] : ['find in Reader did not report a match: ' + found] });
  await page.locator('.orbit-reader-find input').focus();
  await page.evaluate(() => { document.documentElement.classList.add('kb-open'); });
  const keyboard = await page.evaluate(() => {
    const rect = document.activeElement.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= window.innerHeight + 1;
  });
  results.push({ size: size.name, step: 'reader keyboard', ok: keyboard, problems: keyboard ? [] : ['Reader find field is not visible with the keyboard open'] });
  await context.close();
}

async function auditSearch(browser, size) {
  const context = await touchContext(browser, size, { reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  const resultsList = Array.from({ length: 8 }, (_, index) => ({
    url: 'https://garden.example.org/articles/' + index,
    title: 'Garden guide ' + (index + 1) + ' — Growing tomatoes on a small balcony',
    snippet: 'Planting season, light and watering. ' + (index ? 'A'.repeat(115) : 'Choosing a pot that leaves enough room for roots.'),
  }));
  await page.route('**/api/orbit-search', route => route.fulfill({ json: { provider: 'mwmbl', results: resultsList } }));
  await page.goto(BASE + '/');
  const input = page.locator('#command-input');
  await input.fill('growing tomatoes on a balcony');
  await input.press('Enter');
  const region = page.getByRole('region', { name: 'Web results' });
  await region.locator('[data-result]').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  record(size, 'web results', await page.evaluate(scanPage));
  if (process.env.ORBIT_SEARCH_SHOTS) {
    const path = process.env.ORBIT_SEARCH_SHOTS + '/' + size.width + 'x' + size.height + '.png';
    mkdirSync(dirname(path), { recursive: true });
    await page.screenshot({ path, animations: 'disabled' });
  }
  await region.locator('[data-result]').last().focus();
  const problems = await region.evaluate(list => {
    const issues = [];
    const box = list.getBoundingClientRect();
    const last = document.activeElement.getBoundingClientRect();
    if (list.scrollWidth > list.clientWidth + 1) issues.push('results scroll horizontally');
    if (list.clientHeight < 130) issues.push('results pane is too short');
    if (last.bottom > box.bottom + 1 || last.top < box.top - 1) issues.push('keyboard focus is clipped');
    const center = document.elementFromPoint(last.left + last.width / 2, last.top + last.height / 2);
    if (!document.activeElement.contains(center)) issues.push('result covered by a floating element');
    if ([...list.querySelectorAll('.web-engines a, .web-site a')].some(link => link.offsetHeight < 32)) issues.push('small search controls');
    return issues;
  });
  results.push({ size: size.name, step: 'scroll to last web result', ok: !problems.length, problems });
  await auditMedia(page, size);
  await context.close();
}

async function auditMedia(page, size) {
  const snapshot = async label => {
    if (!process.env.ORBIT_SEARCH_SHOTS) return;
    const path = process.env.ORBIT_SEARCH_SHOTS + '/media/' + size.width + 'x' + size.height + '-' + label + '.png';
    mkdirSync(dirname(path), { recursive: true });
    await page.screenshot({ path, animations: 'disabled' });
  };
  const url = 'https://garden.example.org/directory';
  const links = Array.from({ length: 8 }, (_, i) => ({
    title: 'Growing tomatoes in small spaces ' + (i + 1) + (i === 6 ? 'T'.repeat(100) : ''),
    url: i === 7 ? 'https://youtu.be/M7lc1UVf-VE' : 'https://garden.example.org/crops/' + i,
  }));
  await page.route('**/api/orbit-reader', route => route.fulfill({
    json: { url, title: 'Video directory', paragraphs: [], links, blockedBy: 'x-frame-options' },
  }));
  await page.route('https://www.youtube-nocookie.com/**', route => route.fulfill({
    contentType: 'text/html', body: '<body style="background:#16151d;color:#fff">Player layout test</body>',
  }));
  const address = page.locator('.orbit-remote-address input');
  await address.fill(url);
  await address.press('Enter');
  const last = page.locator('.orbit-page-links a').last();
  await last.waitFor();
  record(size, 'Reader links', await page.evaluate(scanPage));
  await snapshot('links');
  await last.focus();
  await last.press('Enter');
  const load = page.getByRole('button', { name: 'Load YouTube player' });
  await load.waitFor();
  record(size, 'video controls', await page.evaluate(scanPage));
  await snapshot('video');
  await load.focus();
  await load.press('Enter');
  await page.frameLocator('iframe.orbit-media-frame').getByText('Player layout test').waitFor();
  const focused = await page.locator('.orbit-media-frame').evaluate(el => el === document.activeElement);
  const close = page.getByRole('button', { name: 'Close player' });
  await close.focus();
  const problems = await page.locator('.orbit-video').evaluate(view => {
    const issues = [];
    const frame = view.querySelector('iframe').getBoundingClientRect();
    if (frame.width < 200 || frame.height < 200) issues.push('player is smaller than 200 × 200');
    if (view.scrollWidth > view.clientWidth + 1) issues.push('video controls scroll horizontally');
    const box = view.getBoundingClientRect();
    const active = document.activeElement.getBoundingClientRect();
    const front = document.elementFromPoint(active.left + active.width / 2, active.top + active.height / 2);
    if (active.bottom > box.bottom + 1 || active.top < box.top - 1 || !document.activeElement.contains(front)) issues.push('Close player is hidden');
    return issues;
  });
  await snapshot('frame');
  await close.press('Enter');
  await load.waitFor();
  if (!focused) problems.push('keyboard focus did not move into the player');
  if (!await load.evaluate(el => el === document.activeElement)) problems.push('keyboard focus did not return to Load');
  results.push({ size: size.name, step: 'video frame and keyboard', ok: !problems.length, problems });
}

async function auditDraft(browser, size) {
  const context = await touchContext(browser, size);
  const page = await context.newPage();
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.locator('#sidebar-toggle').click();
  await drawerSettled(page);
  await page.locator('#add-note').click();
  await page.waitForSelector('#note-dialog[open]');
  await page.locator('#note-title').fill('Unsaved note title');
  await page.locator('#note-body').fill('Initial draft');
  await page.waitForFunction(() => localStorage.getItem('orbit.draft.note.v1')?.includes('Initial draft'), null, { timeout: 5000 });
  const revised = 'A final edit just before closing.';
  await page.locator('#note-body').fill(revised);
  await page.locator('#note-dialog [aria-label="Close note editor"]').click();
  await page.locator('#note-dialog').waitFor({ state: 'hidden' });
  await page.locator('#add-note').click();
  await page.waitForSelector('#note-dialog[open]');
  const restored = await page.evaluate(() => ({ title: document.querySelector('#note-title').value, body: document.querySelector('#note-body').value }));
  results.push({ size: size.name, step: 'note draft', ok: restored.title === 'Unsaved note title' && restored.body === revised, problems: [
    restored.title === 'Unsaved note title' ? '' : 'title was not restored',
    restored.body === revised ? '' : 'final edit was not restored',
  ].filter(Boolean) });
  await page.keyboard.press('Escape');
  await context.close();
}

async function auditSwipe(browser) {
  const context = await touchContext(browser, { width: 390, height: 844 });
  const page = await context.newPage();
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    const workspace = document.querySelector('#workspace');
    const point = (x, y) => new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: x, clientY: y, button: 0 });
    workspace.dispatchEvent(point(8, 400));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', clientX: 210, clientY: 404, button: 0 }));
  });
  await page.waitForTimeout(600);
  const opened = await page.locator('.sidebar.sidebar-open').count();
  results.push({ size: '390 phone', step: 'edge swipe', ok: opened === 1, problems: opened ? [] : ['edge swipe did not open Spaces'] });
  await page.evaluate(() => {
    const workspace = document.querySelector('#workspace');
    workspace.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 250, clientY: 400, button: 0 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', clientX: 80, clientY: 404, button: 0 }));
  });
  await page.waitForTimeout(600);
  const closed = await page.locator('.sidebar.sidebar-open').count();
  results.push({ size: '390 phone', step: 'swipe closed', ok: closed === 0, problems: closed ? ['swipe left did not close Spaces'] : [] });
  await context.close();
}

async function auditLargeNote(browser, size) {
  const context = await touchContext(browser, size);
  await context.addInitScript(note => {
    localStorage.setItem('orbit.answer-notes.v1', JSON.stringify([note]));
    localStorage.setItem('orbit.navigation', JSON.stringify({ visits: [{ spaceId: 'study', tabId: note.id }], index: 0 }));
  }, longNote);
  const page = await context.newPage();
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.getByRole('textbox', { name: 'Note text' }).waitFor();
  record(size, 'large note', await page.evaluate(scanPage));
  const textarea = page.locator('.ns-textarea, textarea[aria-label="Note text"]').first();
  await textarea.focus();
  await page.evaluate(() => { document.documentElement.classList.add('kb-open'); });
  record(size, 'large note keyboard', await page.evaluate(scanPage));
  await context.close();
}

const output = process.env.ORBIT_AUDIT_OUT || 'evals/mobile-audit.json';
mkdirSync(dirname(output), { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
const BASE = 'http://127.0.0.1:' + server.httpServer.address().port;
let browser;
try {
  browser = await launchCheckBrowser();
  for (const size of [...SIZES, ...SHORT]) await auditSearch(browser, size);
  if (!process.argv.includes('--browser-pane')) {
    for (const size of [...SIZES, ...SHORT]) await audit(browser, size);
    for (const size of [{ width: 320, height: 568, name: '320 phone' }, { width: 390, height: 844, name: '390 phone' }, { width: 768, height: 1024, name: '768 tablet' }]) {
      await auditLongChat(browser, size);
      await auditLargeNote(browser, size);
      await auditReader(browser, size);
    }
    await auditDraft(browser, { width: 320, height: 568, name: '320 phone' });
    await auditSwipe(browser);
  }
} finally {
  await browser?.close();
  await server.close();
}

const failures = results.filter(item => !item.ok);
writeFileSync(output, JSON.stringify({ date: new Date().toISOString(), browser: browser.browserType().name(), version: browser.version(), results }, null, 2));
for (const item of results) {
  console.log((item.ok ? 'PASS' : 'FAIL') + ' · ' + item.size + ' · ' + item.step + (item.ok ? '' : '\n  ' + item.problems.join('\n  ')));
}
console.log('\n' + (results.length - failures.length) + ' passed, ' + failures.length + ' failed');
process.exit(failures.length ? 1 : 0);
