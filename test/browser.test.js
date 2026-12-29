import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { AGENT_MENU } from '../src/intent.js';
import { waitForBrowserCheck } from '../scripts/browser-checks.mjs';

let browser;
let server;
let origin;
before(async () => {
  server = await createServer({
    server: { host: '127.0.0.1', port: 0, hmr: false },
    cacheDir: 'node_modules/.vite-orbit-tests', logLevel: 'error',
  });
  await server.listen();
  origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const web = {
  url: 'https://example.com/', title: 'Example',
  paragraphs: ['An example of a readable page about moving through space.', 'The next section is about the atmosphere.'],
};

const references = ['Photosynthesis', 'Chlorophyll', 'Light reaction'].map((title, i) => ({
  id: 'wikipedia:' + (i + 1), title, url: 'https://en.wikipedia.org/?curid=' + (i + 1),
  excerpt: title + ' is a topic in plant biology. Plants absorb light to convert carbon dioxide into sugars.',
}));

// Deterministic online provider for standalone chat checks. No real network call.
function mockTurboCloud() {
  const realFetch = window.fetch.bind(window);
  window.__turboCalls = [];
  window.__turboSlow = true;
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('/api/turbo-chat')) return realFetch(input, init);
    const method = (init.method || 'GET').toUpperCase();
    window.__turboCalls.push({ method, body: init.body ? JSON.parse(init.body) : null });
    if (method === 'GET') {
      return new Response(JSON.stringify({ providers: [{ id: 'groq', label: 'Groq', available: true }] }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const encoder = new TextEncoder();
    if (window.__turboSlow) {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(JSON.stringify({ delta: 'Partial chunk.' }) + '\n'));
          if (window.__turboDisconnect) { controller.close(); return; }
          init.signal?.addEventListener('abort', () => {
            try { controller.error(new DOMException('Stopped', 'AbortError')); } catch { /* already closed */ }
          });
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } });
    }
    return new Response(JSON.stringify({ delta: 'Second reply.' }) + '\n' + JSON.stringify({ done: true }) + '\n', {
      headers: { 'Content-Type': 'application/x-ndjson' },
    });
  };
}

async function launch(t, path = '/', options = {}) {
  const { init, requests, ...contextOptions } = options;
  const context = await browser.newContext({
    viewport: { width: 1366, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block', ...contextOptions,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Attach before the first navigation, so a chunk loaded on the first paint counts.
  if (requests) page.on('request', request => requests.push(request.url()));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(6000);
  if (init) await page.addInitScript(init);
  const calls = [];
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/orbit-sources') {
      const body = req.postDataJSON();
      calls.push(body);
      const sources = body.kind === 'code' ? [{
        id: 'mdn:map', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map',
        title: 'Array.prototype.map()', excerpt: 'The map method creates a new array by calling a function on each element.',
      }] : references;
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: [{ type: 'step', text: 'Checking references' }, ...sources.map(source => ({ type: 'source', source })),
          { type: 'done' }].map(event => JSON.stringify(event) + '\n').join(''),
      });
    }
    if (url.pathname === '/api/orbit-reader') {
      const body = req.postDataJSON();
      calls.push(body);
      return route.fulfill({ json: { ...web, url: body.url, blockedBy: 'frame-ancestors' } });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
    return route.continue();
  });
  await page.goto(origin + path);
  await page.locator('.shell').waitFor({ state: 'attached', timeout: 30000 });
  const enter = async (selector, value) => {
    const input = page.locator(selector);
    await input.fill(value);
    await input.press('Enter');
  };
  return { page, calls, enter, button: name => page.getByRole('button', { name, exact: true }) };
}

function seedSearchBoards() {
  if (localStorage.getItem('orbit.boards.v1')) return;
  const start = { id: 'board-home', title: 'Ideas', nodes: [], edges: [] };
  const garden = { id: 'board-garden', title: 'Garden project', edges: [], nodes: [
    { id: 'node-task', kind: 'task', title: 'Spring planting', x: 3600, y: 1900, tasks: [
      { id: 'task-first', title: 'Order tomato seeds' },
      { id: 'task-done', title: 'Basil seedlings', done: true },
      { id: 'task-next', title: 'Check soil temperature' },
    ] },
    { id: 'node-note', kind: 'sticky', title: 'Watering plan', text: 'Check the forecast.', x: -2900, y: -700 },
  ] };
  localStorage.setItem('orbit.boards.v1', JSON.stringify({ version: 1, activeId: start.id, boards: [start, garden] }));
  localStorage.setItem('orbit.canvas-mode.v1', 'tabs');
}

test('both search bars locate Canvas tasks and cards on a phone without a lookup or recent search', async t => {
  const requests = [];
  const { page, calls, enter } = await launch(t, '/', {
    init: seedSearchBoards, requests, viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true,
  });
  const hero = page.locator('#hero-search-input');
  await hero.fill('is:task');
  const rows = page.locator('#hero-search-input-suggestions [role=option]');
  assert.equal(await rows.count(), 2);
  assert.match(await rows.nth(1).innerText(), /Check soil temperature/);
  assert.ok(await rows.nth(1).locator('strong').evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1));
  await hero.press('ArrowDown');
  await hero.press('Enter');
  const checkbox = page.locator('[data-task-id="task-next"]:focus');
  await checkbox.waitFor();
  assert.equal(await checkbox.getAttribute('aria-label'), 'Check soil temperature');
  assert.equal(await page.locator('.cb-title-input').inputValue(), 'Garden project');
  await page.keyboard.press('Space');
  await page.locator('#command-input').fill('is:task');
  assert.equal(await page.locator('#command-input-suggestions [role=option]').count(), 1);
  await enter('#command-input', 'find my canvas cards about forecast');
  await page.locator('[data-node-id="node-note"].is-selected:focus').waitFor();
  await page.reload();
  await page.locator('.cb-title-input').waitFor();
  assert.equal(await page.locator('.cb-title-input').inputValue(), 'Garden project');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.boards.v1')).boards
    .find(board => board.id === 'board-garden').nodes[0].tasks[2].done), true);
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1') || ''), /task|forecast/);
  assert.deepEqual(calls, []);
  assert.deepEqual(requests.filter(url => new URL(url).pathname.startsWith('/api/')), []);
});

test('Canvas search expands to all boards, refreshes after another window edits, and reopens saved filters locally', async t => {
  const { page, button, calls, enter } = await launch(t, '/', { init: seedSearchBoards });
  const other = await page.context().newPage();
  await other.goto(origin);
  await enter('#command-input', 'is:board Ideas');
  await button('Find on board').click();
  await page.getByRole('combobox', { name: 'Find a card or task' }).fill('forecast');
  await button('Search cards across boards').click();
  const input = page.locator('#command-input');
  assert.equal(await input.inputValue(), 'is:card forecast');
  const option = page.locator('#command-input-suggestions [role=option]');
  assert.match(await option.innerText(), /Watering plan/);
  await other.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('orbit.boards.v1'));
    saved.boards[1].nodes[1].title = 'Revised plan';
    localStorage.setItem('orbit.boards.v1', JSON.stringify(saved));
  });
  await page.getByRole('option', { name: /Revised plan/ }).waitFor();
  await input.press('Enter');
  await page.locator('[data-node-id="node-note"]:focus').waitFor();
  await enter('#command-input', 'save filter is:task');
  await input.fill('show my saved filters');
  await page.getByRole('option', { name: /is:task/ }).click();
  assert.equal(await input.inputValue(), 'is:task');
  assert.equal(await option.count(), 2);
  await input.fill('is:task nonexistent');
  await input.press('Enter');
  assert.match(await page.locator('#command-input-suggestions').innerText(), /No matching open tasks/);
  assert.deepEqual(calls, []);
  assert.equal(await page.locator('#orbit-dashboard-query').count(), 0);
});

test('Canvas does not contact image hosts on open or edit and can retry an explicitly requested preview', async t => {
  const { page, enter, button } = await launch(t);
  const host = 'https://media.example.org';
  await page.evaluate(host => {
    const board = { id: 'board-photo', title: 'Photos', edges: [], nodes: [
      { id: 'node-photo', kind: 'image', title: 'Landscape', x: 0, y: 0, imageUrl: host + '/spring.jpg' },
      { id: 'node-other', kind: 'sticky', title: 'Notes', x: 280, y: 0 },
    ] };
    localStorage.setItem('orbit.boards.v1', JSON.stringify({ version: 1, activeId: board.id, boards: [board] }));
  }, host);
  const images = [];
  await page.route(host + '/**', async route => {
    images.push({ url: route.request().url(), headers: await route.request().allHeaders() });
    if (images.length === 1) return route.abort();
    return route.fulfill({ contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' },
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><circle r="8"/></svg>' });
  });
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.boards.v1')).boards[0].nodes[0].imageUrl);
  await enter('#command-input', 'is:card Landscape');
  const field = page.getByLabel('Image address');
  await field.waitFor();
  assert.equal(await page.locator('.cb-image img').count(), 0);
  await field.fill(host + '/');
  await field.pressSequentially('garden.svg');
  assert.equal(await stored(), host + '/spring.jpg');
  await field.press('Enter');
  assert.equal(await stored(), host + '/garden.svg');
  await field.fill(host + '/garden.svg?token=private');
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
  await field.press('Tab');
  assert.equal(await field.inputValue(), host + '/garden.svg');
  assert.ok(!await page.evaluate(() => JSON.stringify(localStorage).includes('token=private')));
  assert.deepEqual(images, []);
  await button('Load image').click();
  await page.getByText('Image unavailable', { exact: true }).waitFor();
  await button('Retry image').click();
  await page.waitForFunction(() => document.querySelector('.cb-image img')?.naturalWidth === 30);
  assert.deepEqual(images.map(r => r.url), [host + '/garden.svg', host + '/garden.svg']);
  assert.ok(images.every(r => !r.headers.referer && !r.headers.cookie));
  await field.fill(host + '/new.jpg');
  await page.locator('[data-node-id="node-other"]').click();
  assert.equal(await stored(), host + '/new.jpg');
  await button('Load image').waitFor();
  assert.equal(await page.locator('.cb-image img').count(), 0);
  assert.equal(images.length, 2);
});

test('both search bars group results, switch spaces and tabs, and reject unsafe addresses', async t => {
  const { page, calls, enter } = await launch(t);
  await page.keyboard.press('Control+k');
  const input = page.locator('#command-input');
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  const menu = page.locator('#command-input-suggestions');
  assert.deepEqual(await menu.locator('[role=group]').evaluateAll(nodes => nodes.map(node => node.ariaLabel)),
    ['Spaces', 'Open tabs']);
  assert.equal(await page.locator('.orbit-input [data-mention]').count(), 0);
  await input.press('Escape');
  assert.equal(await menu.isVisible(), false);
  await enter('#hero-search-input', 'Study');
  assert.match(await page.locator('.statusbar').innerText(), /Study space/);
  await enter('#command-input', 'Ideas in the making');
  assert.match(await page.locator('.statusbar').innerText(), /Workshop space/);
  await enter('#command-input', 'Home');
  await enter('#command-input', 'javascript:alert(1)');
  await menu.getByRole('alert').waitFor();
  assert.equal(await page.locator('.orbit-remote').count(), 0);
  assert.deepEqual(calls, []);
  await input.fill('What is photosynthesis?');
  const current = menu.locator('[aria-selected=true]');
  assert.match(await current.innerText(), /Ask Turbo AI/);
  await input.press('ArrowDown');
  assert.match(await current.innerText(), /Search with sources/);
  await input.press('ArrowUp');
  assert.match(await current.innerText(), /Ask Turbo AI/);
});

test('both search bars find saved highlights and open the matching passage', async t => {
  const { page } = await launch(t);
  await page.evaluate(() => localStorage.setItem('orbit.reader-highlights.v1', JSON.stringify([{
    id: 'hl-11111111-1111-1111-1111-111111111111', url: 'https://example.org/leaf', title: 'Leaf energy',
    quote: 'A catalyst lowers activation energy during a reaction.', note: 'exam revision', createdAt: Date.now(),
  }])));
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  for (const selector of ['#command-input', '#hero-search-input']) {
    const input = page.locator(selector);
    const menu = page.locator(selector + '-suggestions');
    await input.fill('is:highlight catalyst');
    const option = menu.getByRole('option', { name: /Leaf energy/ });
    await option.waitFor();
    assert.match(await option.innerText(), /Highlight/);
    await input.press('Escape');
  }
  await page.route('**/api/orbit-reader', async route => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: { url: body.url, title: 'Leaf energy', blockedBy: 'x-frame-options',
      paragraphs: ['A catalyst lowers activation energy during a reaction.'] } });
  });
  await page.locator('#command-input').fill('is:highlight catalyst');
  await page.locator('#command-input-suggestions').getByRole('option', { name: /Leaf energy/ }).click();
  const reader = page.locator('.orbit-remote-reader');
  await reader.waitFor();
  assert.match(await reader.innerText(), /catalyst lowers activation energy/i);
});

test('both search inputs allow public book and post identifiers and reject private URL fields', async t => {
  const { page, calls, enter } = await launch(t);
  for (const selector of ['#hero-search-input', '#command-input']) {
    const input = page.locator(selector);
    const menu = page.locator(selector + '-suggestions');
    for (const url of ['openlibrary.org/isbn/9780140328721', 'https://example.org/news/status/1782891234567891234']) {
      await input.fill(url);
      await menu.getByRole('option', { name: /Open in Orbit/ }).waitFor();
      await enter(selector, url + '?card=4111%201111%201111%201111');
      await menu.getByRole('alert').filter({ hasText: /privacy/i }).waitFor();
      await input.press('Escape');
    }
  }
  assert.deepEqual(calls, []);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /4111(?:%20| )?1111/);
});

test('typed and clicked mentions route private workspace lookups and follow-ups without HTTP', async t => {
  const { page, calls, button } = await launch(t);
  const input = page.locator('#hero-search-input');
  await input.fill('@');
  const options = page.locator('#hero-search-input-suggestions [role=option]');
  assert.equal(await options.count(), AGENT_MENU.length);
  await input.press('ArrowUp');
  await input.press('Enter');
  await button('Remove @TabManager').waitFor();
  assert.equal(await input.inputValue(), '');
  await input.fill('Summarize my open tabs');
  await input.press('Enter');
  await page.locator('.or-tab-list').waitFor();
  assert.equal(await page.locator('.or-tab-list button').count(), 12);
  await page.locator('.or-tab-list button').filter({ hasText: /Research lab/ }).waitFor();
  await button('Find notes in Study').click();
  // The in-progress article can already contain the question and “Starting”.
  // Wait for this follow-up's completed turn before checking its contents.
  const answer = page.locator('.orbit-agent-turn[data-turn]').filter({
    has: page.locator('.orbit-agent-question', { hasText: /^Find notes in Study$/ }),
  });
  await answer.waitFor();
  assert.match(await answer.innerText(), /Reaction rates/);
  assert.match(await answer.innerText(), /1 note in Study/);
  await answer.locator('.or-tab-list button').click();
  await page.locator('.page-notes').waitFor();
  await page.locator('#command-input').fill('@');
  await page.locator('#command-input-suggestions').getByRole('option', { name: /@Study/ }).click();
  await button('Remove @Study').click();
  assert.deepEqual(calls, []);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), null);
});

function indexed(query, url = 'https://results.example.org/guide') {
  return { provider: 'mwmbl', results: [{ title: query + ' guide', url, snippet: 'An indexed excerpt about ' + query + '.' }] };
}

test('web results open inside Orbit from both fields, keep focus and scroll on Back and work in the source bar', async t => {
  const { page, enter, calls, button } = await launch(t);
  const searched = [];
  await page.route('**/api/orbit-search', route => {
    const body = route.request().postDataJSON();
    searched.push(body);
    const results = Array.from({ length: 12 }, (_, index) => ({
      title: body.query + ' result ' + index, snippet: 'An excerpt about ' + body.query, url: 'https://example.org/page/' + index,
    }));
    return route.fulfill({ json: { provider: 'mwmbl', results } });
  });
  const query = 'C++ tutorials & examples';
  await page.locator('#hero-search-input').fill(query);
  assert.deepEqual(searched, []);
  await page.locator('#hero-search-input').press('Enter');
  const row = page.locator('[data-result]').nth(8);
  await row.focus();
  await page.waitForFunction(() => document.querySelector('[data-search-results]').scrollTop > 0);
  const top = await page.locator('[data-search-results]').evaluate(el => el.scrollTop);
  assert.equal(await page.locator('.web-engines a').first().getAttribute('href'), 'https://duckduckgo.com/?q=C%2B%2B%20tutorials%20%26%20examples');
  await row.press('Enter');
  await page.locator('.orbit-remote-reader').waitFor();
  assert.deepEqual(calls, [{ url: 'https://example.org/page/8' }]);
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
  assert.equal(await page.locator('iframe, .orbit-recovery').count(), 0);
  await button('Back in browser').click();
  await page.waitForFunction(() => document.activeElement?.textContent.endsWith('result 8'));
  assert.equal(await page.locator('[data-search-results]').evaluate(el => el.scrollTop), top);
  assert.equal(await page.locator('.orbit-remote-address input').inputValue(), query);
  await enter('.orbit-remote-address input', 'pizza near me');
  await page.getByText('pizza near me result 0', { exact: true }).waitFor();
  assert.match(await page.locator('.web-direct').getAttribute('href'), /maps\/search\/.*pizza%20near%20me/);
  assert.equal(await button('Forward in browser').isDisabled(), true);
  await button('Close browser').click();
  await enter('#command-input', 'Minecraft videos');
  await page.getByText('Minecraft videos result 0', { exact: true }).waitFor();
  assert.equal(await page.locator('.web-direct').getAttribute('href'), 'https://www.youtube.com/results?search_query=Minecraft%20videos');
  assert.deepEqual(searched, [{ query }, { query: 'pizza near me' }, { query: 'Minecraft videos' }]);
  assert.equal(await page.locator('.orbit-agent-turn').count(), 0);
  const stored = await page.evaluate(() => localStorage.getItem('orbit.source-browser.v1'));
  assert.doesNotMatch(stored, /Minecraft videos result 0/);
  await page.reload();
  await page.getByText('Minecraft videos result 0', { exact: true }).waitFor();
  assert.equal(searched.length, 4);
});

test('a failed public question in the browser falls back to web results without making up an AI turn', async t => {
  const { page, enter } = await launch(t);
  const queries = [];
  await page.route('**/api/orbit-sources', route => route.fulfill({ status: 429, json: { error: 'provider details' } }));
  await page.route('**/api/orbit-search', route => {
    const { query } = route.request().postDataJSON();
    queries.push(query);
    return route.fulfill({ json: indexed(query) });
  });
  await enter('#command-input', 'What is an axolotl?');
  await page.locator('[data-result]').waitFor();
  assert.deepEqual(queries, ['What is an axolotl?']);
  assert.equal(await page.locator('.orbit-agent-turn[data-turn]').count(), 0);
  assert.equal(await page.locator('.orbit-recovery').count(), 0);
  assert.equal(await page.locator('.orbit-remote-address input').inputValue(), 'What is an axolotl?');
});

test('web refresh keeps usable links during a delay, an outage, an empty response and cancellation', async t => {
  const { page, button, enter } = await launch(t);
  const held = Promise.withResolvers();
  const started = Promise.withResolvers();
  const query = 'coastal walks';
  const outcomes = [
    { json: indexed('Initial') }, { status: 503, json: {} }, { json: { results: [] } },
    'hold', { json: indexed('Updated') },
  ];
  await page.route('**/api/orbit-search', async route => {
    const next = outcomes.shift();
    if (next === 'hold') {
      started.resolve();
      await held.promise;
      return route.fulfill({ json: indexed('Cancelled') }).catch(() => {});
    }
    await route.fulfill(next);
  });
  await enter('#command-input', query);
  const original = page.getByRole('link', { name: 'Initial guide', exact: true });
  const status = page.locator('.web-status [role=status]');
  await original.waitFor();
  await enter('.orbit-remote-address input', query);
  await status.filter({ hasText: /couldn’t reach/ }).waitFor();
  assert.ok(await original.isVisible());
  const retry = button('Retry web search');
  await retry.click();
  await status.filter({ hasText: /No matching pages/i }).waitFor();
  assert.ok(await original.isVisible());
  await retry.click();
  await started.promise;
  assert.ok(await original.isVisible());
  await button('Stop search').click();
  await status.filter({ hasText: /Search stopped/ }).waitFor();
  assert.ok(await original.isVisible());
  await retry.click();
  await page.getByRole('link', { name: 'Updated guide', exact: true }).waitFor();
  held.resolve();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('[data-result]').innerText(), 'Updated guide');
  assert.equal(outcomes.length, 0);
});

test('reconnecting keeps previous links, updates saved passages and never sends an offline search without a retry', async t => {
  const { page, enter, button, calls } = await launch(t, '/', {
    viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true,
  });
  const queries = [];
  await page.route('**/api/orbit-search', route => {
    const { query } = route.request().postDataJSON();
    queries.push(query);
    return route.fulfill({ json: indexed(query) });
  });
  const source = '.orbit-remote-address input';
  const previous = 'trail maps';
  const query = 'climbing roses';
  const status = page.locator('.web-status [role=status]');
  await enter('#hero-search-input', previous);
  const original = page.getByRole('link', { name: previous + ' guide', exact: true });
  await original.waitFor();
  const other = await page.context().newPage();
  await other.goto(origin);
  await page.context().setOffline(true);
  await enter(source, previous);
  await status.filter({ hasText: /offline/i }).waitFor();
  assert.ok(await original.isVisible());
  await enter(source, query);
  await page.locator('.web-inner h2').filter({ hasText: query }).waitFor();
  await status.filter({ hasText: /offline/i }).waitFor();
  assert.equal(await page.locator('.web-engines a, .web-retry a, [data-result]').count(), 0);
  await other.evaluate(() => localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([{
    url: 'https://example.org/garden', title: 'Plant care', paragraphs: ['Tie climbing roses to the trellis.'],
  }])));
  await page.locator('.web-saved').getByText(/to the trellis/).waitFor();
  await page.getByRole('link', { name: /Plant care.*Read offline/ }).click();
  await page.locator('.orbit-remote-excerpt').waitFor();
  assert.equal(await page.evaluate(() => [...CSS.highlights.get('orbit-reader-hit')][0].toString()), query);
  await button('Back in browser').click();
  await page.locator('.web-saved').waitFor();
  await other.evaluate(() => localStorage.removeItem('orbit.saved-readings.v1'));
  await page.locator('.web-saved').waitFor({ state: 'hidden' });
  await page.context().setOffline(false);
  await button('Retry web search').waitFor();
  assert.doesNotMatch(await status.innerText(), /offline/i);
  assert.deepEqual(queries, [previous]);
  assert.deepEqual(calls, []);
  await button('Retry web search').click();
  await page.getByRole('link', { name: query + ' guide', exact: true }).waitFor();
  await button('Back in browser').click();
  await original.waitFor();
  assert.deepEqual(queries, [previous, query]);
});

test('a search entered offline still waits for consent after a reload and explicit resubmission works', async t => {
  const { page, button, enter } = await launch(t);
  const queries = [];
  await page.route('**/api/orbit-search', route => {
    const { query } = route.request().postDataJSON();
    queries.push(query);
    return route.fulfill({ json: indexed(query) });
  });
  // Load deferred application code before disconnecting the test context.
  await enter('#command-input', 'cycle routes');
  await page.locator('[data-result]').waitFor();
  const status = page.locator('.web-status [role=status]');
  const term = 'river crossings';
  await page.context().setOffline(true);
  await enter('.orbit-remote-address input', term);
  await page.locator('.web-inner h2').filter({ hasText: term }).waitFor();
  await status.filter({ hasText: /offline/i }).waitFor();
  await page.context().setOffline(false);
  await button('Retry web search').waitFor();
  await page.reload();
  await page.locator('.web-inner h2').filter({ hasText: term }).waitFor();
  await button('Retry web search').waitFor();
  assert.deepEqual(queries, ['cycle routes']);
  const command = page.locator('#command-input');
  await command.fill(term);
  assert.match(await page.locator('#command-input-suggestions [role=option]').first().innerText(), /Search the web in Orbit/);
  await command.press('Enter');
  await page.getByRole('link', { name: term + ' guide', exact: true }).waitFor();
  assert.deepEqual(queries, ['cycle routes', term]);
  await button('Back in browser').click();
  await page.getByRole('link', { name: 'cycle routes guide', exact: true }).waitFor();
});

test('an offline launch notices a silent reconnect without a network probe or automatic search', async t => {
  const { page, button, enter } = await launch(t, '/', {
    init: () => {
      // Reproduce an engine changing navigator.onLine without an online event.
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    },
  });
  const lookups = [];
  page.on('request', req => { if (req.method() === 'POST') lookups.push(req.url()); });
  await enter('#command-input', 'holiday trains');
  const status = page.locator('.web-status [role=status]');
  await status.filter({ hasText: /offline/i }).waitFor();
  await button('Hide offline message').waitFor();
  await page.evaluate(() => { delete navigator.onLine; });
  await button('Retry web search').waitFor();
  assert.equal(await button('Hide offline message').count(), 0);
  assert.doesNotMatch(await status.innerText(), /offline/i);
  assert.deepEqual(lookups, []);
});

test('web search keeps a phone query through errors, shows real external destinations and can retry', async t => {
  const { page, button, enter, calls } = await launch(t, '/', {
    viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true,
    init: () => localStorage.setItem('orbit.settings', JSON.stringify({ engine: 'google' })),
  });
  const query = 'dogs & cats #1';
  const outcomes = [
    { status: 429, json: { error: 'internal details' } }, { status: 504, json: {} },
    { contentType: 'text/html', body: '<script>invalid</script>' }, { json: { results: [] } },
    { json: indexed(query) },
  ];
  await page.route('**/api/orbit-search', route => route.fulfill(outcomes.shift()));
  await enter('#hero-search-input', query);
  const list = page.locator('[data-search-results]');
  const retry = button('Retry web search');
  for (const phrase of [/busy/i, /too long/i, /unreadable/i, /No matching pages/i]) {
    await list.getByRole('status').filter({ hasText: phrase }).waitFor();
    assert.doesNotMatch(await list.innerText(), /unavailable|internal details/i);
    assert.ok(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.equal(await page.locator('.orbit-remote-address input').inputValue(), query);
    const engine = list.getByRole('link', { name: 'Search on Google' });
    assert.equal(await engine.getAttribute('href'), 'https://www.google.com/search?q=dogs%20%26%20cats%20%231');
    assert.equal(await engine.getAttribute('target'), '_blank');
    assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), null);
    await retry.click();
  }
  await page.locator('[data-result]').waitFor();
  assert.deepEqual(calls, []);
  assert.ok(await list.evaluate(el => el.clientHeight > innerHeight * .6));
  await button('Back to workspace').click();
  await button('Resume browser').click();
  await page.locator('[data-result]').waitFor();
  assert.equal(outcomes.length, 0);
});

test('index markup stays text, unsafe results drop out and a blocked destination keeps its excerpt', async t => {
  const { page, enter } = await launch(t);
  const payload = indexed('snow');
  payload.results[0].snippet = '<img src=x onerror="throw Error()"> A snowy day.';
  for (const url of ['javascript:alert(1)', 'https://127.0.0.1/', 'https://user@example.org/', 'http://example.com', origin]) {
    payload.results.push({ title: 'unsafe result', url });
  }
  await page.route('**/api/orbit-search', route => route.fulfill({ json: payload }));
  await page.route('**/api/orbit-reader', route => route.fulfill({ status: 502, json: { reason: 'signin', error: 'Sign-in is required.' } }));
  await enter('#command-input', 'snow guide');
  await page.locator('[data-result]').click();
  const reader = page.locator('.orbit-remote-reader');
  await reader.waitFor();
  assert.match(await reader.innerText(), /Source excerpt/);
  assert.match(await reader.innerText(), /A snowy day/);
  assert.equal(await page.locator('.orbit-remote img, iframe, .orbit-recovery').count(), 0);
  assert.equal(await reader.getByRole('link', { name: /Open results.example.org/ }).getAttribute('href'), payload.results[0].url);
});

test('a search stopped before completion cannot replace a subsequent query or persist a false success', async t => {
  const { page, enter, button } = await launch(t);
  const pending = Promise.withResolvers(), started = Promise.withResolvers();
  await page.route('**/api/orbit-search', async route => {
    const { query } = route.request().postDataJSON();
    if (query === 'slow latte recipes') { started.resolve(); await pending.promise; }
    return route.fulfill({ json: indexed(query) }).catch(() => {});
  });
  await enter('#command-input', 'slow latte recipes');
  await started.promise;
  await button('Stop search').click();
  await page.getByText('Search stopped.').waitFor();
  await enter('.orbit-remote-address input', 'tea recipes');
  await page.locator('[data-result]').waitFor();
  pending.resolve();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('[data-result]').innerText(), 'tea recipes guide');
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), /latte/);
});

test('web queries respect online search preferences, keep local filters local and open saved matches', async t => {
  const requests = [];
  const { page, enter, calls } = await launch(t, '/', { requests, init: () => {
    localStorage.setItem('orbit.privacy.v1', JSON.stringify({ features: { ai: false } }));
    localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([{
      title: 'Walking routes', url: 'https://example.org/walks', paragraphs: ['Look for brightly colored desert flowers.'],
    }]));
  } });
  await enter('#command-input', 'desert flowers');
  await page.getByText(/Online search is off/).first().waitFor();
  for (const text of ['is:note diary', 'my notes about exams', 'file:///secret', 'token=sample', 'localhost:8080']) {
    await enter('.orbit-remote-address input', text);
    await page.locator('.orbit-remote-address-error').waitFor();
  }
  await page.locator('.web-saved a').first().click();
  await page.locator('.orbit-remote-excerpt').filter({ hasText: /desert flowers/ }).waitFor();
  assert.deepEqual(requests.filter(value => value.includes('/api/')), []);
  assert.deepEqual(calls, []);
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.source-browser.v1')), /exams|token=sample|diary/);
});

test('saved searches and repeated submissions preserve punctuation, history and pinned result tabs', async t => {
  const { page, enter, button } = await launch(t);
  const queries = [];
  await page.route('**/api/orbit-search', route => {
    const { query } = route.request().postDataJSON();
    queries.push(query);
    return route.fulfill({ json: indexed(query) });
  });
  const first = "women's shoes";
  const second = 'tennis shoes';
  const third = '山の写真';
  for (const text of [first, second]) {
    await enter('#command-input', text);
    await page.getByText(text + ' guide', { exact: true }).waitFor();
  }
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
  await button('Back in browser').click();
  await page.getByText(first + ' guide', { exact: true }).waitFor();
  assert.equal(await page.locator('.orbit-remote-address input').inputValue(), first);
  await button('Forward in browser').click();
  await button('Pin tab ' + second).click();
  await enter('#hero-search-input', third);
  await page.getByText(third + ' guide', { exact: true }).waitFor();
  assert.equal(await page.locator('.orbit-source-tab').count(), 2);
  await button('Unpin tab ' + second).waitFor();
  assert.deepEqual(queries, [first, second, third]);
  await page.reload();
  await page.getByText(third + ' guide', { exact: true }).waitFor();
  await page.locator('.orbit-source-tab').getByTitle(second, { exact: true }).click();
  await button('Back in browser').click();
  await page.getByText(first + ' guide', { exact: true }).waitFor();
});

test('current browser topics go to real links, keep the original wording and explain date and location limits', async t => {
  const { page, enter, calls } = await launch(t);
  const searches = [];
  await page.route('**/api/orbit-search', route => {
    const { query } = route.request().postDataJSON();
    searches.push(query);
    return route.fulfill({ json: indexed(query) });
  });
  const cases = [
    ['what is the price of gold today?', 'www.google.com', /out of date/],
    ['Who won the latest World Cup?', 'news.google.com', /publication date/],
    ['Will it rain tomorrow?', 'www.google.com', /forecast/],
    ['Where is the nearest supermarket?', 'www.google.com', /location/],
  ];
  for (const [query, host, note] of cases) {
    await enter('#hero-search-input', query);
    await page.getByText(query + ' guide', { exact: true }).waitFor();
    const link = new URL(await page.locator('.web-direct').getAttribute('href'));
    assert.equal(link.hostname, host);
    assert.equal(link.searchParams.get('q') || link.searchParams.get('query'), query);
    assert.match(await page.locator('.web-hint').innerText(), note);
    assert.equal(await page.locator('.orbit-remote-address input').inputValue(), query);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(searches, cases.map(([query]) => query));
});

test('a typed web query can be summarized on device with links back to the results', async t => {
  const { page, enter, button, calls } = await launch(t, '/', { viewport: { width: 390, height: 844 }, hasTouch: true });
  const queries = [];
  await page.route('**/api/orbit-search', route => {
    queries.push(route.request().postDataJSON());
    return route.fulfill({ json: { provider: 'wiby', results: [
      { title: 'Cycling', url: 'https://example.org/bikes', snippet: 'The riverside cycle trail has a smooth paved surface.' },
      { title: 'East trail map', url: 'https://example.org/map' },
    ] } });
  });
  await enter('#command-input', 'cycling routes');
  await button('Summarize results').click();
  const digest = page.locator('.or-kind-digest');
  await digest.waitFor();
  assert.match(await digest.innerText(), /riverside cycle trail/);
  assert.match(await digest.innerText(), /East trail map/);
  assert.match(await digest.innerText(), /search titles and excerpts/);
  assert.equal(await digest.locator('.or-confidence').count(), 0);
  assert.deepEqual(queries, [{ query: 'cycling routes' }]);
  assert.deepEqual(calls, []);
  await button('Resume browser').click();
  await page.locator('[data-result]').first().waitFor();
  assert.equal(queries.length, 1);
});

test('video search is opt-in, preserves web results during provider errors and returns to the chosen clip', async t => {
  const { page, enter, button, calls } = await launch(t, '/', { viewport: { width: 320, height: 568 } });
  const requests = [];
  const clip = 'https://upload.wikimedia.org/wikipedia/commons/d/d2/Eclipse.webm';
  const info = { url: clip, size: 3700000, duration: 17.5, mime: 'video/webm' };
  const rows = [{ title: 'File:Eclipse.webm', ns: 6, imageinfo: [info] },
    { title: 'File:Other.webm', ns: 6, imageinfo: [{ ...info, url: 'https://untrusted.org/other.webm' }] }];
  await page.route('**/api/orbit-search', route => route.fulfill({ json: indexed('Eclipse') }));
  await page.route('https://commons.wikimedia.org/w/api.php*', route => {
    requests.push(route.request().url());
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' },
      json: requests.length === 1 ? { error: { code: 'cirrussearch-too-busy-error' } } : { query: { pages: rows } } });
  });
  await page.route('https://upload.wikimedia.org/**', route => {
    requests.push(route.request().url());
    return route.abort();
  });
  await enter('#hero-search-input', 'solar eclipse videos');
  await page.getByText('Eclipse guide', { exact: true }).waitFor();
  const webStatus = page.getByRole('region', { name: 'Web results' }).getByRole('status');
  assert.equal(await webStatus.count(), 1);
  assert.match(await webStatus.innerText(), /1 web result/);
  assert.deepEqual(requests, []);
  await button('Find videos on Wikimedia Commons').click();
  await page.getByText(/Wikimedia Commons is busy/).waitFor();
  assert.match(await webStatus.innerText(), /1 web result/);
  assert.equal(await page.locator('[data-result]').count(), 1);
  assert.equal(new URL(requests[0]).searchParams.get('gsrsearch'), 'solar eclipse filetype:video');
  await button('Retry video search').click();
  const result = page.locator('[data-video-result]');
  await result.waitFor();
  assert.equal(await result.count(), 1);
  assert.match(await result.innerText(), /0:18 · 3.7 MB/);
  assert.match(await page.locator('.web-videos [aria-live="polite"]').innerText(), /1 video from Wikimedia Commons/);
  assert.equal(await page.locator('.web-results').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
  await result.click();
  await button('Play video').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Source and license' }).getAttribute('href'),
    'https://commons.wikimedia.org/wiki/File:Eclipse.webm');
  assert.equal(requests.length, 2);
  assert.deepEqual(calls, []);
  await button('Back in browser').click();
  await result.waitFor();
  assert.equal(await result.evaluate(el => el === document.activeElement), true);
  await button('Hide videos').click();
  assert.equal(await result.count(), 0);
  await page.evaluate(async () => (await import('/src/privacy.js')).setFeature('ai', false));
  await button('Find videos on Wikimedia Commons').waitFor({ state: 'detached' });
  const reason = await page.evaluate(() => fetch('https://commons.wikimedia.org/w/api.php').catch(error => error.reason));
  assert.equal(reason, 'privacy-disabled');
  assert.equal(requests.length, 2);
});

test('a video result waits for consent, opens a fixed player and keeps its original, excerpt and search', async t => {
  const { page, calls, enter, button } = await launch(t);
  const address = 'https://www.youtube.com/watch?v=M7lc1UVf-VE&t=2m&si=tracking';
  const frames = [];
  await page.route('**/api/orbit-search', route => route.fulfill({ json: indexed('Video player', address) }));
  await page.route('https://www.youtube-nocookie.com/**', route => {
    frames.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<main>Player controls</main>' });
  });
  await enter('#hero-search-input', 'Video player tutorial');
  await page.locator('[data-result]').first().click();
  await button('Load YouTube player').waitFor();
  assert.deepEqual(calls, []);
  assert.deepEqual(frames, []);
  assert.equal(await page.locator('iframe').count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Open on YouTube' }).getAttribute('href'), address);
  await button('Load YouTube player').click();
  const frame = page.locator('iframe');
  await page.frameLocator('iframe').getByText('Player controls').waitFor();
  assert.deepEqual(frames, ['https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?playsinline=1&start=120']);
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-same-origin');
  assert.equal(await frame.getAttribute('referrerpolicy'), 'strict-origin');
  assert.match(await frame.getAttribute('allow'), /microphone 'none'/);
  assert.doesNotMatch(await page.locator('.orbit-video [role=status]').innerText(), /playing|success|ready/i);
  await button('Retry player').click();
  await page.frameLocator('iframe').getByText('Player controls').waitFor();
  assert.equal(frames.length, 2);
  await button('Reader').click();
  await page.locator('.orbit-remote-excerpt').getByText('An indexed excerpt about Video player.').waitFor();
  assert.equal(await frame.count(), 0);
  await button('Video').click();
  await button('Load YouTube player').waitFor();
  await button('Back in browser').click();
  await page.locator('[data-result]').first().waitFor();
  await button('Forward in browser').click();
  await button('Load YouTube player').waitFor();
  assert.equal(frames.length, 2);
  assert.deepEqual(calls, []);
});

test('mobile video unloads on disconnect, privacy changes, close and workspace return without silently restarting', async t => {
  const { page, enter, button, calls } = await launch(t, '/', {
    viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true,
  });
  const frames = [];
  await page.route('https://player.vimeo.com/**', route => {
    frames.push(route.request().url());
    return route.fulfill({ body: 'Player controls', contentType: 'text/html' });
  });
  await enter('#command-input', 'vimeo.com/76979871');
  const start = button('Load Vimeo player');
  await start.waitFor();
  const view = page.locator('.orbit-video');
  const play = async () => {
    await start.click();
    await page.frameLocator('iframe').getByText('Player controls').waitFor();
    assert.equal(await view.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
  };
  await play();
  await button('Close player').click();
  await start.waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
  await play();
  await page.context().setOffline(true);
  await view.getByText(/Reconnect to load/).waitFor();
  assert.equal(await start.isDisabled(), true);
  await page.context().setOffline(false);
  await play();
  const setReader = value => page.evaluate(async enabled => (await import('/src/privacy.js')).setFeature('reader', enabled), value);
  await setReader(false);
  await view.getByText(/Reader page fetch is off/).waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
  assert.equal(await start.isDisabled(), true);
  await setReader(true);
  await play();
  await button('Back to workspace').click();
  await page.locator('iframe').waitFor({ state: 'detached' });
  await button('Resume browser').click();
  await start.waitFor();
  assert.deepEqual(frames, Array(4).fill('https://player.vimeo.com/video/76979871?dnt=1'));
  assert.deepEqual(calls, []);
});

test('direct video checks the final URL, waits for a click, recovers from a broken stream and plays real frames', async t => {
  const { page, enter, button } = await launch(t);
  const url = 'https://example.org/flower';
  const media = 'https://media.example.org/video.webm';
  // Create a tiny, deterministic local clip without downloading a test asset.
  const clip = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(20);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const chunks = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    const done = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    for (let frame = 0; frame < 8; frame++) {
      ctx.fillStyle = frame % 2 ? '#932' : '#453';
      ctx.fillRect(0, 0, 64, 64);
      await new Promise(resolve => setTimeout(resolve, 65));
    }
    recorder.stop();
    await done;
    stream.getTracks().forEach(track => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  }));
  const requests = [];
  await page.route('**/api/orbit-reader', route => route.fulfill({ json: {
    url: media, title: '', paragraphs: [], mediaType: 'video/webm', redirected: true,
  } }));
  await page.route(media, route => {
    requests.push(route.request().url());
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'video/webm',
      body: requests.length === 1 ? Buffer.from('damaged') : clip });
  });
  await enter('#command-input', url);
  await button('Play video').waitFor();
  assert.deepEqual(requests, []);
  assert.equal(await page.locator('.orbit-video video, .orbit-remote iframe').count(), 0);
  assert.match(await page.locator('.orbit-video-cover').innerText(), /media\.example\.org/);
  await button('Play video').click();
  await page.getByText(/The player could not start/).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Open original' }).getAttribute('href'), url);
  await button('Retry player').click();
  await page.waitForFunction(() => {
    const video = document.querySelector('.orbit-video video');
    return video?.videoWidth === 64 && video.currentTime > 0.1;
  });
  assert.equal(await page.locator('.orbit-video video').getAttribute('crossorigin'), 'anonymous');
  assert.deepEqual(requests, [media, media]);
  await button('Close player').click();
  assert.equal(await page.locator('.orbit-video video').count(), 0);
});

test('Reader links are safe, keyboard accessible and keep the open list, focus and position on Back', async t => {
  const { page, enter, button } = await launch(t, '/', { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });
  const requests = [];
  const links = Array.from({ length: 18 }, (_, index) => ({
    url: 'https://example.org/doc/' + index, title: index ? 'Reader document ' + index : '<em>Article</em>',
  }));
  await page.route('**/api/orbit-reader', route => {
    const { url } = route.request().postDataJSON();
    requests.push(url);
    return route.fulfill({ json: { url, title: 'Guide', paragraphs: ['Start reading this guide here.'], blockedBy: 'frame-ancestors',
      links: url === web.url ? [
        { url: 'javascript:alert(1)', title: 'Script' }, { url: 'https://127.0.0.1', title: 'Private network' },
        { url: 'https://example.com/?token=private', title: 'Private link' }, ...links, links[1],
      ] : [] } });
  });
  await enter('#hero-search-input', web.url);
  const disclosure = page.locator('.orbit-page-links summary');
  await disclosure.focus();
  await disclosure.press('Enter');
  const list = page.getByRole('navigation', { name: 'Links on this page' });
  await list.waitFor();
  assert.equal(await list.locator('a').count(), 18);
  assert.equal(await list.locator('em, script').count(), 0);
  assert.match(await list.innerText(), /<em>Article<\/em>/);
  assert.doesNotMatch(await list.innerText(), /Private network|Private link|Script/);
  assert.deepEqual(requests, [web.url]);
  const link = list.getByRole('link', { name: /Reader document 16/ });
  await link.focus();
  await page.waitForFunction(() => document.querySelector('.orbit-remote-reader').scrollTop > 100);
  const top = await page.locator('.orbit-remote-reader').evaluate(el => el.scrollTop);
  await link.press('Enter');
  await page.waitForFunction(() => document.querySelector('.orbit-remote-address input').value.endsWith('/doc/16'));
  await page.locator('.orbit-remote-reader').waitFor();
  assert.deepEqual(requests, [web.url, links[16].url]);
  assert.equal(await page.locator('iframe').count(), 0);
  await button('Back in browser').click();
  await link.waitFor();
  await page.waitForFunction(offset => Math.abs(document.querySelector('.orbit-remote-reader').scrollTop - offset) < 3, top);
  assert.equal(await link.evaluate(el => document.activeElement === el), true);
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /doc\/17|token=private/);
});

test('Reader navigation works even with just links and never offers to summarize absent text', async t => {
  const { page, enter, button } = await launch(t);
  await page.route('**/api/orbit-reader', route => route.fulfill({ json: {
    url: route.request().postDataJSON().url, title: 'Video directory', paragraphs: [], blockedBy: 'x-frame-options',
    links: [{ url: 'https://youtu.be/M7lc1UVf-VE', title: 'Demo video' }],
  } }));
  await enter('#command-input', 'example.com');
  const link = page.getByRole('link', { name: /Demo video/ });
  await link.waitFor();
  assert.equal(await page.locator('iframe, .orbit-recovery, .orbit-summarize, .orbit-ask-reader, .orbit-save-offline').count(), 0);
  await link.click();
  await button('Load YouTube player').waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
});

test('site search opens an actual new tab for a blocked home page and protects private input', async t => {
  const { page, enter, button } = await launch(t, '/', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  await page.route('**/api/orbit-reader', route => {
    const { url } = route.request().postDataJSON();
    return route.fulfill({ json: { url, title: 'YouTube', paragraphs: [], blockedBy: 'x-frame-options' } });
  });
  await page.context().route('https://www.youtube.com/**', route => route.fulfill({ body: 'YouTube search' }));
  await enter('#command-input', 'youtube.com');
  await button('Back to workspace').waitFor();
  const panel = page.getByRole('search', { name: 'Search YouTube' });
  const input = panel.getByRole('searchbox');
  await input.fill('token=private');
  await input.press('Enter');
  await panel.getByRole('alert').waitFor();
  assert.equal(page.context().pages().length, 1);
  const term = 'music & films #1';
  await input.fill(term);
  const newTab = page.waitForEvent('popup');
  await button('Search YouTube in a new tab').click();
  const popup = await newTab;
  await popup.waitForLoadState();
  const address = new URL(popup.url());
  assert.equal(address.origin + address.pathname, 'https://www.youtube.com/results');
  assert.deepEqual([...address.searchParams], [['search_query', term]]);
  assert.equal(await popup.evaluate(() => window.opener === null && document.referrer === ''), true);
  assert.equal(await page.locator('iframe').count(), 0);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /token=private|music & films/);
  await popup.close();
  const inOrbit = [];
  await page.route('**/api/orbit-search', route => {
    inOrbit.push(route.request().postDataJSON());
    return route.fulfill({ json: indexed('Wildlife') });
  });
  await input.fill('wildlife videos');
  await panel.getByRole('button', { name: 'Search in Orbit' }).click();
  await page.getByText('Wildlife guide', { exact: true }).waitFor();
  assert.deepEqual(inOrbit, [{ query: 'wildlife videos' }]);
  await button('Back in browser').click();
  await input.fill('https://youtu.be/M7lc1UVf-VE');
  await panel.getByRole('button', { name: 'Open in Orbit' }).click();
  await button('Load YouTube player').waitFor();
  assert.equal(page.context().pages().length, 1);
  assert.equal(await page.locator('iframe').count(), 0);
});

test('a blocked home page offers a name search without submitting site content or embedding a restricted page', async t => {
  const { page, button, enter } = await launch(t, '/', {
    viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true,
  });
  const queries = [];
  await page.route('**/api/orbit-reader', route => route.fulfill({ json: {
    url: route.request().postDataJSON().url, title: 'Private page title', blockedBy: 'x-frame-options', paragraphs: [],
  } }));
  await page.route('**/api/orbit-search', route => {
    const { query } = route.request().postDataJSON();
    queries.push(query);
    return route.fulfill({ json: indexed(query) });
  });
  await enter('#command-input', 'www.khanacademy.org');
  const recovery = page.locator('.orbit-recovery');
  await recovery.waitFor();
  assert.deepEqual(queries, []);
  assert.equal(await page.locator('iframe').count(), 0);
  assert.ok(await recovery.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await button('Search Orbit for Khan Academy').click();
  await page.getByRole('link', { name: 'Khan Academy guide', exact: true }).waitFor();
  assert.deepEqual(queries, ['Khan Academy']);
  await button('Back in browser').click();
  await recovery.waitFor();
  await enter('.orbit-remote-address input', 'https://www.khanacademy.org/math');
  await recovery.waitFor();
  assert.equal(await button('Search Orbit for Khan Academy').count(), 0);
  assert.deepEqual(queries, ['Khan Academy']);
});

test('a slow home page can switch to web results and a slow result keeps its excerpt when stopped', async t => {
  const { page, button, enter } = await launch(t, '/', {
    viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true,
  });
  const held = Promise.withResolvers();
  const pending = [];
  await page.route('**/api/orbit-reader', async route => {
    pending.push(route.request().postDataJSON().url);
    await held.promise;
    await route.fulfill({ json: web }).catch(() => {});
  });
  await page.route('**/api/orbit-search', route => route.fulfill({ json: indexed(route.request().postDataJSON().query) }));
  await enter('#command-input', 'www.minecraft.net');
  const loading = page.locator('.orbit-remote-loading');
  await loading.waitFor();
  await button('Search Orbit for Minecraft').click();
  await page.getByRole('link', { name: 'Minecraft guide', exact: true }).click();
  const preview = loading.locator('.orbit-wait-excerpt');
  await preview.getByText('An indexed excerpt about Minecraft.').waitFor();
  assert.ok(await loading.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await button('Stop loading').click();
  held.resolve();
  const reader = page.locator('.orbit-remote-reader');
  await reader.getByText('An indexed excerpt about Minecraft.').waitFor();
  assert.match(await reader.innerText(), /Source excerpt/i);
  assert.equal(await page.locator('.orbit-recovery, iframe').count(), 0);
  assert.deepEqual(pending, ['https://www.minecraft.net/', 'https://results.example.org/guide']);
});

test('wider search shortcut opens a separate tab and the in-app option loads results without losing the draft', async t => {
  const { page, enter, button } = await launch(t, '/#turbo-search');
  await page.route('**/api/orbit-sources', route => route.fulfill({
    contentType: 'application/x-ndjson', body: '{"type":"done","count":0}\n',
  }));
  await page.context().route('https://duckduckgo.com/**', route => route.fulfill({ body: 'External results' }));
  await page.route('**/api/orbit-search', route => route.fulfill({ json: indexed(route.request().postDataJSON().query) }));
  const query = 'Unlisted species';
  await enter('#turbo-input', query);
  const link = page.getByRole('link', { name: 'Search the wider web' });
  await link.waitFor();
  const external = page.waitForEvent('popup');
  await link.click();
  const popup = await external;
  await popup.waitForLoadState();
  assert.equal(popup.url(), 'https://duckduckgo.com/?q=Unlisted%20species');
  await popup.close();
  assert.equal(await page.locator('.orbit-remote, iframe').count(), 0);
  await button('Search the web in Orbit').click();
  await page.getByText(query + ' guide', { exact: true }).waitFor();
  assert.equal(await page.locator('#turbo-input').inputValue(), query);
  assert.equal(await page.locator('.turbo-message').count(), 0);
});

test('recent searches persist, support individual deletion, and clear from both menus', async t => {
  const { page, enter, button } = await launch(t);
  await page.route('**/api/orbit-search', route => route.fulfill({ json: indexed(route.request().postDataJSON().query) }));
  for (const query of ['Photosynthesis', 'Chlorophyll']) {
    await enter('#hero-search-input', query);
    await page.getByText(query + ' guide', { exact: true }).waitFor();
    await button('Close browser').click();
  }
  await page.reload();
  await page.locator('#command-input').click();
  const remove = button('Delete recent search Photosynthesis');
  await remove.locator('..').hover();
  await remove.click();
  assert.equal(await remove.count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('#hero-search-input').click();
  assert.equal(await button('Delete recent search Chlorophyll').count(), 1);
  await button('Clear all').click();
  await page.reload();
  await page.locator('#command-input').click();
  assert.equal(await button('Clear all').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), '[]');
});

test('recent search actions are reachable from the keyboard', async t => {
  const { page } = await launch(t, '/', { init: () => {
    localStorage.setItem('orbit.recent-searches.v1', JSON.stringify([{ query: 'Photosynthesis', workflow: 'auto' }]));
  } });
  const input = page.locator('#command-input');
  await input.click();
  const popup = page.locator('#command-input-suggestions');
  await popup.getByRole('button', { name: 'Clear all' }).waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Clear all');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#command-input-suggestions [data-clear-recent]'));
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'command-input');
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), '[]');
});

test('blocked sites stay in the tab and support retry, Reader, external open, summary, copy and saved notes', async t => {
  const { page, calls, enter, button } = await launch(t, '/', { permissions: ['clipboard-read', 'clipboard-write'] });
  await enter('#hero-search-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
  const external = page.getByRole('link', { name: 'Open Externally' });
  assert.equal(await external.getAttribute('href'), web.url);
  assert.equal(await external.getAttribute('target'), '_blank');
  assert.equal(await external.getAttribute('rel'), 'noopener noreferrer');
  await button('Refresh page').click();
  await button('Refresh page').waitFor();
  assert.equal(calls.length, 2);
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
  assert.equal(await page.locator('iframe, .orbit-recovery').count(), 0);
  await button('Summarize').click();
  await page.locator('.or-kind-digest').waitFor();
  assert.match(await page.locator('.or-kind-digest').innerText(), /the atmosphere/);
  assert.equal(calls.length, 2);
  await button('Copy').click();
  await waitForBrowserCheck(page, async () => (await navigator.clipboard.readText()).includes('the atmosphere'), 'the summary on the clipboard');
  await button('Save to Notes').click();
  await button('View note').click();
  const editor = page.getByRole('textbox', { name: 'Note text' });
  assert.match(await editor.inputValue(), /the atmosphere/);
  assert.match(await page.locator('.ns-head').innerText(), /Notes studio/i);
  await editor.fill('Edited findings about the atmosphere.');
  await button('Close browser').click();
  await page.reload();
  assert.equal(await editor.inputValue(), 'Edited findings about the atmosphere.');
  await page.locator('#canvas-toggle').click();
  await page.getByRole('button', { name: 'Tabs view' }).click();
  await page.locator('#workspace').getByText('Summarize Example', { exact: true }).first().waitFor();
  await page.locator('#canvas-toggle').click();
  await button('Remove note').click();
  await page.getByRole('alertdialog', { name: 'Remove note' }).getByRole('button', { name: 'Remove note' }).click();
  await page.waitForFunction(() => !(JSON.parse(localStorage.getItem('orbit.answer-notes.v1') || '[]'))
    .some(note => note.title === 'Summarize Example'));
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.answer-notes.v1')), '[]');
});

test('direct dashboard links, agent menu in React, code docs, study, and opening all sources', async t => {
  const { page, calls, button, enter } = await launch(t, '/#orbit-dashboard');
  await button('Choose a TurboAgent').click();
  await page.getByRole('option', { name: /@Code/ }).click();
  await button('Remove @Code').waitFor();
  await enter('#orbit-dashboard-query', 'Array.map');
  await page.locator('.or-source-card').waitFor();
  assert.equal(calls[0].kind, 'code');
  assert.match(await page.locator('.or-kind-digest').innerText(), /Array.prototype.map/);
  const query = page.locator('#orbit-dashboard-query');
  await query.fill('@Stu');
  await query.press('Enter');
  assert.equal(await query.inputValue(), '');
  await button('Remove @Study').waitFor();
  await enter('#orbit-dashboard-query', 'Photosynthesis');
  await page.locator('.or-kind-study').waitFor();
  await button('Reveal source answer').first().click();
  assert.equal(await button('Hide source answer').count(), 1);
  await button('Open sources in tabs').last().click();
  assert.equal(await page.locator('.orbit-source-tab').count(), 4);
  await page.locator('.or-kind-study .or-source-card').last().click();
  assert.equal(await page.locator('.orbit-source-tab [aria-current=page]').innerText(), 'Light reaction');
  await page.locator('.orbit-source-tab button').first().click();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /creates a new array/);
});

test('a slow site times out and a new page can load in the same pane', async t => {
  const { page, enter, button } = await launch(t);
  await page.route('**/api/orbit-reader', route => route.fulfill({ json: web }));
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route('https://example.com/**', async route => {
    await hold;
    await route.fulfill({ contentType: 'text/html', body: '<main>Loaded</main>' }).catch(() => {});
  });
  await page.clock.install();
  await enter('#command-input', 'example.com');
  await page.locator('iframe').waitFor();
  await page.clock.fastForward(13000);
  await page.getByText(/took too long to open/).waitFor();
  release();
  await button('Retry').click();
  await page.frameLocator('iframe').getByText('Loaded').waitFor();
  await page.locator('.orbit-remote-loading').waitFor({ state: 'detached' });
  await page.evaluate(() => document.dispatchEvent(new SecurityPolicyViolationEvent('securitypolicyviolation', {
    effectiveDirective: 'frame-src', blockedURI: 'https://example.com/', disposition: 'enforce',
  })));
  await page.getByText(/security policy prevents/).waitFor();
  await enter('.orbit-remote-address input', 'file:///invalid');
  await page.locator('.orbit-remote-address-error').waitFor();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /Example/);
});

test('cursor glow changes only during motion, fades on leave and respects reduced motion on mobile', async t => {
  const { page } = await launch(t, '/', { reducedMotion: 'no-preference', viewport: { width: 390, height: 844 } });
  await page.mouse.move(146, 212);
  const root = page.locator('#orbit-root');
  await page.waitForFunction(() => document.querySelector('#orbit-root').style.getPropertyValue('--cursor-x') === '146px');
  assert.equal(await root.evaluate(el => el.style.getPropertyValue('--cursor-y')), '212px');
  assert.equal(await root.evaluate(el => getComputedStyle(el, '::after').pointerEvents), 'none');
  await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerleave')));
  assert.equal(await root.getAttribute('data-cursor-glow'), null);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(77, 92);
  assert.equal(await root.evaluate(el => getComputedStyle(el, '::after').display), 'none');
  assert.equal(await root.getAttribute('data-cursor-glow'), null);
  await page.locator('#command-input').focus();
  const box = await page.locator('#command-input-suggestions').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844);
});

test('a thrown document renderer is contained and can reopen in Reader View', async t => {
  const { page, enter, button } = await launch(t);
  // Inject a test-only render fault into Vite's response, without a fault hook in production.
  await page.route('**/src/RemoteView.jsx*', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace(/function RemoteDocument\([^\n]+\)\s*\{/,
      "$&\n if (!readerOnly && entry.url === 'https://example.com/') throw new Error('intentional test fault');");
    assert.notEqual(body, source);
    await route.fulfill({ response, body });
  });
  await page.reload();
  await enter('#hero-search-input', 'example.com');
  await page.getByText('The page viewer stopped unexpectedly.').waitFor();
  await enter('#command-input', 'Study');
  assert.match(await page.locator('.statusbar').innerText(), /Study space/);
  await button('Open in Reader View').click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
});

test('a failed API request never embeds an unverified site, and a late reply cannot overwrite the next tab', async t => {
  const { page, enter, button } = await launch(t);
  const slow = Promise.withResolvers();
  const started = Promise.withResolvers();
  await page.route('**/api/orbit-reader', async route => {
    const url = route.request().postDataJSON().url;
    if (url.includes('slow.')) {
      started.resolve();
      await slow.promise;
      return route.fulfill({ json: { ...web, url, title: 'Slow site' } }).catch(() => {});
    }
    return route.fulfill({ status: 504, json: { error: 'Site unavailable.' } });
  });
  await enter('#command-input', 'slow.example.com');
  await started.promise;
  await enter('#command-input', 'fast.example.com');
  await page.getByText('Site unavailable.').waitFor();
  slow.resolve();
  assert.equal(await page.locator('.orbit-source-tab').count(), 2);
  assert.equal(await page.locator('iframe').count(), 0);
  assert.equal(await page.locator('.orbit-remote-address input').inputValue(), 'https://fast.example.com/');
  await button('Close tab fast.example.com').click();
  await page.locator('.orbit-source-tab [aria-current=page]').getByText('Slow site').waitFor();
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
});

test('stop restores an interrupted prompt, and another query can finish right away', async t => {
  const { page, enter, button } = await launch(t, '/#orbit-dashboard');
  const slow = Promise.withResolvers();
  await page.route('**/api/orbit-sources', async route => {
    await slow.promise;
    await route.abort().catch(() => {});
  });
  await enter('#orbit-dashboard-query', '@Research photosynthesis');
  await page.locator('.orbit-agent-loading').waitFor();
  assert.match(await page.locator('.orbit-agent-loading').innerText(), /Research/);
  await button('Stop').click();
  slow.resolve();
  await page.waitForFunction(() => document.querySelector('#orbit-dashboard-query').value === 'photosynthesis');
  await enter('#orbit-dashboard-query', 'What is 14 + 16?');
  await page.locator('.or-answer-actions').waitFor();
  assert.match(await page.locator('.or-formatted').innerText(), /30/);
  assert.equal(await page.locator('.orbit-agent-turn').count(), 1);
});

test('the existing TurboAgents screen handles source actions and shares the mention picker', async t => {
  const { page, calls, enter } = await launch(t, '/#turbo-search');
  await enter('#turbo-input', 'Photosynthesis');
  await page.locator('.turbo-search-card').first().waitFor();
  assert.equal(await page.locator('.turbo-search-card').count(), 3);
  // First use loads the source pane on demand. Hold that import and make
  // sure one click is enough to open the whole set when the pane is ready.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/App.jsx*', async route => { await held; await route.continue(); });
  const requested = page.waitForRequest('**/App.jsx*');
  try {
    await page.locator('[data-reply="open"]').click();
    await requested;
    assert.equal(await page.locator('.orbit-source-tab').count(), 0);
  } finally { release(); }
  const tabs = page.locator('.orbit-source-tab');
  await tabs.nth(2).waitFor({ state: 'attached' });
  assert.equal(await tabs.count(), 3);
  for (const ref of references) assert.ok((await tabs.allTextContents()).some(title => title.includes(ref.title)));
  await page.locator('[data-reply="save"]').click();
  assert.equal(await page.locator('[data-reply="save"]').innerText(), 'Saved');
  await page.locator('.turbo-compose [data-mention]').click();
  await page.getByRole('option', { name: /@TabManager/ }).click();
  await enter('#turbo-input', 'Find notes in Study');
  await page.locator('.or-workspace').waitFor();
  assert.match(await page.locator('.or-workspace').innerText(), /Reaction rates/);
  assert.equal(calls.length, 1);
});

test('switching source tabs restores safe reader text and scroll position, and a new embed checks the site again', async t => {
  const { page, enter, button } = await launch(t);
  const opened = [];
  await page.route('**/api/orbit-reader', async route => {
    const url = route.request().postDataJSON().url;
    opened.push(url);
    await route.fulfill({ json: { url, title: new URL(url).hostname, blockedBy: 'x-frame-options',
      paragraphs: ['<img src=x onerror="throw Error()"> is just text.', ...Array(60).fill(web.paragraphs[0])] } });
  });
  await enter('#command-input', web.url);
  await page.locator('.orbit-remote-reader').waitFor();
  const article = page.locator('.orbit-remote-reader');
  await article.waitFor();
  assert.equal(await article.locator('img').count(), 0);
  await article.evaluate(element => new Promise(resolve => {
    element.addEventListener('scroll', () => requestAnimationFrame(resolve), { once: true });
    element.scrollTop = 310;
  }));
  await enter('#command-input', 'another.example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  await button('example.com').click();
  await article.waitFor();
  assert.equal(await article.evaluate(element => element.scrollTop), 310);
  assert.equal(opened.length, 2);
  await button('Refresh page').click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.equal(opened.length, 3);
});

test('wider searches open the chosen provider in a new browser tab', async t => {
  const { page, button } = await launch(t);
  await page.context().route('https://www.google.com/**', route => route.fulfill({
    contentType: 'text/html', body: '<title>Google results</title>',
  }));
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-engine').selectOption('google');
  await button('Save settings').click();
  await page.locator('#command-input').fill('planets & moons');
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('option', { name: /Open Google in a new tab/ }).click(),
  ]);
  await popup.waitForURL('https://www.google.com/search?q=planets%20%26%20moons');
  assert.equal(new URL(popup.url()).origin, 'https://www.google.com');
  await popup.close();
  assert.equal(new URL(page.url()).origin, origin, 'Orbit must stay on its own page');
  assert.equal(await page.locator('.orbit-remote').count(), 0, 'no blocked embed should open in Orbit');
});

test('an unconfigured online AI provider stays out of the chat', async t => {
  const { page } = await launch(t, '/#turbo-ai');
  await page.locator('.turbo-main').waitFor();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('.turbo-provider').isVisible(), false, 'no reply-mode picker is needed for On-device only');
  assert.equal(await page.getByText(/eligible adult|Groq|Unavailable/).count(), 0);
});

test('the conversation scrolls from the keyboard and announces a finished answer', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  const transcript = page.locator('.orbit-agent-scroll');
  assert.equal(await transcript.getAttribute('role'), 'region');
  assert.equal(await transcript.getAttribute('tabindex'), '0');
  assert.equal(await transcript.getAttribute('aria-live'), null);
  await enter('#orbit-dashboard-query', 'Summarize my open tabs');
  await page.locator('.or-workspace').waitFor();
  const live = page.locator('#orbit-agent-announcement');
  assert.equal(await live.getAttribute('role'), 'status');
  assert.equal(await live.getAttribute('aria-live'), 'polite');
  assert.match(await live.textContent(), /^Answer ready\./);
  for (let i = 0; i < 3 && await transcript.evaluate(panel => panel.scrollHeight <= panel.clientHeight); i++) {
    await enter('#orbit-dashboard-query', '@Study Photosynthesis');
    await page.locator('.or-kind-study').last().waitFor();
  }
  assert.equal(await transcript.evaluate(panel => panel.scrollHeight > panel.clientHeight), true);
  await transcript.focus();
  assert.equal(await transcript.evaluate(panel => panel === document.activeElement), true);
  await page.keyboard.press('Home');
  await page.waitForFunction(() => document.querySelector('.orbit-agent-scroll').scrollTop === 0);
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.querySelector('.orbit-agent-scroll').scrollTop > 0);
});

test('the announcement speaks plain words and a private answer says it is not saved', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'What can you do?');
  const live = page.locator('#orbit-agent-announcement');
  await page.waitForFunction(() => /^Answer ready\. Many tasks work on this device/.test(document.querySelector('#orbit-agent-announcement')?.textContent || ''));
  const spoken = await live.textContent();
  assert.doesNotMatch(spoken, /[*#|_`~]/, 'announcement must not read Markdown punctuation: ' + spoken);
  assert.match(spoken, /Ask about your workspace/);
  assert.ok(spoken.length <= 'Answer ready. '.length + 160);
  assert.equal(await page.locator('.orbit-agent-turn').last().getByRole('heading', { name: 'What Orbit can do' }).count(), 1,
    'the answer must show its heading once');
  const note = page.locator('.orbit-agent-not-saved');
  await note.waitFor();
  assert.match(await note.textContent(), /^Not saved on this device\. It clears when you reload\.$/);
  // The note must sit above the answer, so a long answer cannot hide it.
  const above = await note.evaluate(element => {
    const answer = element.nextElementSibling;
    return Boolean(answer) && element.getBoundingClientRect().bottom <= answer.getBoundingClientRect().top + 1;
  });
  assert.equal(above, true, 'expected the note above the answer');
});

test('Turbo AI announces a finished reply and its chat is a keyboard region', async t => {
  const { page, enter } = await launch(t, '/#turbo-ai');
  const chat = page.locator('.turbo-scroll');
  await chat.waitFor();
  assert.equal(await chat.getAttribute('role'), 'region');
  assert.equal(await chat.getAttribute('tabindex'), '0');
  await enter('#turbo-input', 'What can you do?');
  const reply = page.locator('.turbo-message[data-role="assistant"]').last();
  await reply.getByText(/What Orbit can do/).waitFor();
  await page.waitForFunction(() => /^Answer ready\./.test(document.querySelector('#turbo-answer-announcement')?.textContent || ''));
  const live = page.locator('#turbo-answer-announcement');
  assert.equal(await live.getAttribute('role'), 'status');
  const spoken = await live.textContent();
  assert.match(spoken, /^Answer ready\. Many tasks work on this device/);
  assert.doesNotMatch(spoken, /[*#|_`~]/, 'the announcement must not read Markdown punctuation');
  assert.equal(await reply.getByRole('heading', { name: 'What Orbit can do' }).count(), 1);
  await enter('#turbo-input', 'What is 17 × 3?');
  await live.filter({ hasText: /Result: 51.*17 times 3/ }).waitFor({ state: 'attached' });
});

test('the start page loads the AI chunk only after the visitor shows interest', async t => {
  const requested = [];
  const { page } = await launch(t, '/', { requests: requested });
  const ai = () => requested.filter(url => /AgentDashboard/.test(url));
  await page.waitForTimeout(2500);
  assert.deepEqual(ai(), [], 'an untouched start page must not download the AI chunk');
  assert.deepEqual(requested.filter(url => /\/(?:App|RemoteView)\.jsx|\/react-dom[_./]/.test(url)), [],
    'the source pane and React renderer should not block a fresh start page');
  await page.locator('#open-turbo-ai').hover();
  await page.waitForTimeout(800);
  assert.equal(ai().length >= 1, true, 'a hover on Ask Turbo AI must start the download');
});

test('a hash link opens its page after the page is already open', async t => {
  const { page } = await launch(t, '/');
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.evaluate(() => { location.hash = '#turbo-search'; });
  await page.locator('.turbo-main').waitFor();
  assert.equal(await page.locator('#turbo-agent').inputValue(), 'search');
  await page.evaluate(() => { document.querySelector('.turbo').dataset.keep = '1'; });
  await page.evaluate(() => { location.hash = '#turbo-ai'; });
  await page.waitForFunction(() => document.querySelector('#turbo-agent')?.value === 'general');
  assert.equal(await page.locator('.turbo').getAttribute('data-keep'), '1', 'the open chat must not remount');
  await page.evaluate(() => { location.hash = '#orbit-dashboard'; });
  await page.locator('#orbit-dashboard-query').waitFor();
  await page.goBack();
  await page.locator('.turbo-main').waitFor();
  assert.equal(await page.locator('#turbo-agent').inputValue(), 'general');
  assert.equal(await page.locator('.orbit-agent-shell').isVisible(), false, 'Back must close the dashboard');
});

test('a second local answer scrolls into view', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'What can you do?');
  await page.locator('.orbit-agent-turn').first().waitFor();
  await enter('#orbit-dashboard-query', 'Show my study progress');
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 2);
  const onScreen = await page.evaluate(() => {
    const scroll = document.querySelector('.orbit-agent-scroll').getBoundingClientRect();
    const questions = document.querySelectorAll('.orbit-agent-question');
    const last = questions[questions.length - 1].getBoundingClientRect();
    return { top: last.top - scroll.top, bottom: scroll.bottom - last.bottom };
  });
  assert.equal(onScreen.top >= -1 && onScreen.bottom >= -1, true, 'the newest question must be in view: ' + JSON.stringify(onScreen));
});

test('the Turbo chat answers an instant question without a model', async t => {
  const { page, enter } = await launch(t, '/#turbo-ai');
  await enter('#turbo-input', '255 to hex');
  const reply = page.locator('.turbo-message[data-role="assistant"]').last();
  await reply.waitFor();
  assert.match(await reply.innerText(), /0xFF/i);
  assert.equal(await page.getByText(/Load the local model first/).count(), 0);
});

test('the dashboard skip link works while the AI chunk is still loading', async t => {
  const { page } = await launch(t, '/#orbit-dashboard');
  await page.route('**/AgentDashboard.jsx*', async route => {
    await new Promise(resolve => setTimeout(resolve, 3000));
    await route.continue();
  });
  await page.reload();
  const link = page.locator('.skip-link').first();
  await link.waitFor();
  await link.focus();
  await page.keyboard.press('Enter');
  await page.locator('#orbit-dashboard-query').waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.activeElement?.id === 'orbit-dashboard-query', null, { timeout: 20000 });
});

test('search by meaning loads its ranker on a fresh page', async t => {
  const { page } = await launch(t, '/', { init: () => { localStorage.setItem('orbit.search-by-meaning.v1', 'true'); } });
  assert.equal(await page.locator('.orbit-agent-shell').count(), 0);
  await page.locator('#command-input').click();
  await page.locator('#command-input').pressSequentially('water cycle in:study', { delay: 8 });
  await page.locator('.orbit-agent-shell').waitFor({ state: 'attached', timeout: 10000 });
});

test('an armed reset does not survive closing Settings', async t => {
  const { page } = await launch(t, '/');
  await page.locator('#settings-toggle').click();
  const reset = page.locator('#clear-study-progress');
  await reset.scrollIntoViewIfNeeded();
  await reset.click();
  assert.equal(await reset.innerText(), 'Confirm reset');
  await page.keyboard.press('Escape');
  await page.locator('#settings-toggle').click();
  await reset.scrollIntoViewIfNeeded();
  assert.equal(await reset.innerText(), 'Reset study progress', 'the button must not stay armed');
  assert.equal(await page.locator('#study-progress-status').innerText(), '');
});

test('Clear chat asks in the pane and Cancel keeps the conversation', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'What can you do?');
  await page.locator('.orbit-agent-turn').first().waitFor();
  const header = page.locator('.orbit-agent-header').getByRole('button', { name: 'Clear chat' });
  await header.click();
  const confirm = page.locator('.orbit-agent-confirm');
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /Saved notes and Canvas cards stay/);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.locator('.orbit-agent-turn').count(), 1, 'Cancel must keep the turn');
  await header.click();
  await page.locator('.orbit-agent-confirm').getByRole('button', { name: 'Clear chat' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 0);
});

test('the Clear chat bar takes focus, closes on Escape and disarms when the pane closes', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'What can you do?');
  await page.locator('.orbit-agent-turn').first().waitFor();
  const header = page.locator('.orbit-agent-header').getByRole('button', { name: 'Clear chat' });
  await header.click();
  const confirm = page.locator('.orbit-agent-confirm');
  await confirm.waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Cancel');
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.orbit-agent-turn').count(), 1, 'Escape must keep the turn');
  // Open the bar again, leave the pane, then come back: it must not wait armed.
  await header.click();
  await confirm.waitFor();
  await page.evaluate(() => { location.hash = '#turbo-ai'; });
  await page.locator('.turbo-main').waitFor();
  await page.evaluate(() => { location.hash = '#orbit-dashboard'; });
  await page.locator('#orbit-dashboard-query').waitFor();
  assert.equal(await page.locator('.orbit-agent-confirm').count(), 0, 'an armed bar must not come back');
  assert.equal(await page.locator('.orbit-agent-turn').count(), 1);
});

test('Settings lists what Orbit keeps in this browser and filters the list', async t => {
  const { page } = await launch(t, '/', { init: () => {
    localStorage.setItem('orbit.study-progress.v1', JSON.stringify({ seen: ['cells'] }));
    localStorage.setItem('orbit.ecb.v1', JSON.stringify({ rates: {}, when: '2026-12-19' }));
    localStorage.setItem('orbit-canvas-view-v1', JSON.stringify({ scope: 'all' }));
  } });
  await page.evaluate(async () => {
    const cache = await caches.open('orbit-test-cache');
    await cache.put('/orbit.svg', new Response('cached copy'));
    for (let step = 0; step < 20; step += 1) {
      if ((await navigator.storage.estimate()).usage > 0) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  });
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-name').fill('Ada');
  await page.locator('#settings-form .primary-button').click();
  await page.locator('#settings-toggle').click();
  const panel = page.locator('#device-data');
  await panel.waitFor();
  await panel.locator('summary').click();
  const text = await panel.innerText();
  assert.match(text, /Orbit keeps [\d.]+ (B|KB|MB) of saved items in this browser/);
  assert.match(text, /Settings/);
  assert.match(text, /no passwords/);
  assert.equal(await panel.locator('li:visible').count() >= 2, true, 'the saved items must be listed');
  const storageTotal = panel.locator('#device-storage-total');
  await storageTotal.waitFor({ state: 'visible' });
  assert.match(await storageTotal.innerText(), /browser storage in total/);
  const filter = panel.locator('#device-data-filter');
  await filter.fill('study');
  assert.equal(await panel.locator('li:visible').count(), 1, 'only the matching item must stay');
  assert.match(await panel.locator('li:visible').innerText(), /Study progress/);
  await filter.fill('currency');
  assert.equal(await panel.locator('li:visible').count(), 1);
  assert.match(await panel.locator('li:visible').innerText(), /Currency rates cache/);
  await filter.fill('canvas');
  assert.equal(await panel.locator('li:visible').count(), 1);
  assert.match(await panel.locator('li:visible').innerText(), /Canvas view/);
  await filter.fill('zzzz');
  assert.equal(await panel.locator('li:visible').count(), 0);
  assert.match(await panel.locator('#device-data-none').innerText(), /No saved item matches/);
  await filter.fill('');
  assert.equal(await panel.locator('li:visible').count() >= 2, true, 'clearing the word must show all again');
});

test('Back closes the dashboard instead of leaving Orbit', async t => {
  const { page } = await launch(t, '/');
  await page.locator('#open-turbo-ai').click();
  await page.locator('#orbit-dashboard-query').waitFor();
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('.orbit-agent-shell')?.hidden === true);
  assert.match(page.url(), /\/$/);
});

test('a question that needs the on-device model offers the loader in Auto browse', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'offline' } }));
  await enter('#orbit-dashboard-query', 'What is the capital of my country?');
  await page.locator('.orbit-agent-notice').waitFor();
  assert.match(await page.locator('.orbit-agent-notice').innerText(), /on-device model/);
  await page.locator('.orbit-agent-model').getByRole('button', { name: /Load (local|saved) model/ }).waitFor();
});

test('the memory dialog keeps the keyboard inside it and gives focus back', async t => {
  const { page } = await launch(t, '/#orbit-dashboard');
  const opener = page.locator('.orbit-memory-open');
  await opener.click();
  await page.locator('.orbit-memory').waitFor();
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('.orbit-memory'))), true,
      'focus left the dialog at Tab ' + (step + 1));
  }
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('.orbit-memory'))), true, 'Shift+Tab left the dialog');
  await page.keyboard.press('Escape');
  await page.locator('.orbit-memory').waitFor({ state: 'detached' });
  assert.equal(await opener.evaluate(node => node === document.activeElement), true, 'focus must return to the Memory button');
});

test('delete all memories asks inside the dialog and Cancel keeps them', async t => {
  const { page } = await launch(t, '/#orbit-dashboard');
  await page.locator('.orbit-memory-open').click();
  await page.locator('.orbit-memory').waitFor();
  const field = page.getByRole('textbox', { name: 'New memory' });
  if (!await field.count()) await page.locator('.orbit-memory-toggle input').check();
  await field.fill('I prefer short answers');
  await page.locator('.orbit-memory-add').getByRole('button', { name: 'Add' }).click();
  await page.getByText('I prefer short answers').waitFor();
  await page.getByRole('button', { name: 'Delete all' }).click();
  const confirm = page.locator('.orbit-memory-confirm');
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /Delete all saved memories on this device\?/);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.locator('.orbit-memory-confirm').count(), 0);
  assert.equal(await page.getByText('I prefer short answers').count(), 1, 'Cancel must keep the memory');
  await page.getByRole('button', { name: 'Delete all' }).click();
  await page.locator('.orbit-memory-confirm').getByRole('button', { name: 'Delete all memories' }).click();
  await page.getByText('No memories yet.').waitFor();
});

test('the open dashboard skip link reaches the question box', async t => {
  const { page } = await launch(t, '/#orbit-dashboard');
  await page.locator('#orbit-dashboard-query').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Skip to workspace' }).count(), 0, 'the hidden page link must not be reachable');
  const link = page.getByRole('link', { name: 'Skip to the question box' });
  await link.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'orbit-dashboard-query');
  assert.equal(page.url().endsWith('#orbit-dashboard'), true);
});

test('typing a long draft does not write storage on every key', async t => {
  const { page } = await launch(t, '/#orbit-dashboard', { init: () => {
    window.__draftWrites = 0;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'orbit.agent-workspace.v1') window.__draftWrites += 1;
      return setItem.call(this, key, value);
    };
  } });
  const typed = 'Please compare the atmosphere of Earth and Mars in a short table for me';
  await page.locator('#orbit-dashboard-query').pressSequentially(typed, { delay: 5 });
  const writes = await page.evaluate(() => window.__draftWrites);
  assert.ok(writes <= 3, 'expected at most 3 writes while typing, saw ' + writes);
  await page.waitForFunction(expected =>
    JSON.parse(localStorage.getItem('orbit.agent-workspace.v1') || '{}').draft === expected, typed);
});

test('reflow keeps the latest answer on screen and releases the scroll position for manual reading', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard', { reducedMotion: 'no-preference' });
  await enter('#orbit-dashboard-query', 'Summarize my open tabs');
  await page.locator('.or-workspace').waitFor();
  await enter('#orbit-dashboard-query', '@Study Photosynthesis');
  await page.locator('.or-kind-study').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const panel = document.querySelector('.orbit-agent-scroll').getBoundingClientRect();
    const active = document.querySelector('.or-kind-study').getBoundingClientRect();
    return panel.height < 400 && active.top >= panel.top && active.top < panel.bottom;
  });
  const transcript = page.locator('.orbit-agent-scroll');
  await transcript.evaluate(panel => {
    panel.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
    panel.scrollTop = 0;
  });
  await page.setViewportSize({ width: 380, height: 844 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await transcript.evaluate(panel => panel.scrollTop), 0);
});


test('clean fields keep their geometry, show first-row previews, and stay local for instant actions', async t => {
  const { page, calls, button } = await launch(t, '/', { permissions: ['clipboard-read', 'clipboard-write'] });
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const field of ['#command-input', '#hero-search-input']) {
      const input = page.locator(field);
      const menu = page.locator(field + '-suggestions');
      const box = await input.boundingBox();
      await input.click();
      assert.deepEqual(await input.boundingBox(), box);
      assert.equal(await page.locator('dialog[open]').count(), 0);
      await input.fill('@');
      assert.equal(await menu.locator('[role=option]').count(), AGENT_MENU.length);
      const bounds = await menu.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.width <= 340);
      await input.fill('2.5 * 4');
      assert.equal(await menu.locator('strong').first().innerText(), '10');
      await input.fill('10 km to mi');
      assert.match(await menu.locator('[role=option]').first().innerText(), /6\.213712 mi/);
      await input.fill('define ephemeral');
      assert.match(await menu.locator('[role=option]').first().innerText(), /short time/);
      await input.fill('git status');
      assert.match(await menu.locator('[role=option]').first().innerText(), /git status/);
      assert.equal(await menu.locator('[aria-selected=true]').count(), 1);
      await input.press('Escape');
      await input.fill('');
      await input.press('Escape');
      await input.blur();
    }
  }
  const hero = page.locator('#hero-search-input');
  await hero.fill('python for loop');
  await button('Copy instant answer').click();
  await waitForBrowserCheck(page, async () => (await navigator.clipboard.readText()).includes('range(5)'), 'the code snippet on the clipboard');
  await hero.fill('12 kg in g');
  await hero.press('Enter');
  await page.locator('.or-formatted').waitFor();
  assert.match(await page.locator('.or-formatted').innerText(), /12,000 g/);
  assert.deepEqual(calls, []);
});

test('currency sends no amount, stale definitions cannot replace the next input and Off sends nothing', async t => {
  const { page, button } = await launch(t);
  const traffic = [];
  const opened = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/api/orbit-instant', async route => {
    const data = route.request().postDataJSON();
    traffic.push(data);
    if (data.kind === 'rates') return route.fulfill({ json: { date: new Date().toISOString().slice(0, 10), rates: { USD: 2, EUR: 1 } } });
    if (data.word === 'radiant') {
      opened.resolve();
      await release.promise;
    }
    await route.fulfill({ json: { definition: { part: 'adjective', text: 'A distinctive test definition.' } } }).catch(() => {});
  });
  const input = page.locator('#hero-search-input');
  await input.fill('100 USD to EUR');
  const card = page.locator('[data-instant="currency"]');
  await card.waitFor();
  assert.match(await card.innerText(), /ECB/);
  await card.getByText('50.00 EUR', { exact: true }).waitFor();
  await input.fill('define radiant');
  await opened.promise;
  await input.fill('8*9');
  release.resolve();
  await page.locator('[data-instant="math"]').getByText('72').waitFor();
  await input.fill('define luminous');
  await page.locator('[data-instant="definition"]').getByText('A distinctive test definition.').waitFor();
  await input.press('Escape');
  await button('Ask Turbo AI').click();
  await button('Off').click();
  await button('Workspaces').click();
  await input.fill('define immaculate');
  await page.waitForTimeout(520);
  assert.deepEqual(traffic, [{ kind: 'rates' }, { kind: 'definition', word: 'radiant' }, { kind: 'definition', word: 'luminous' }]);
});

test('typos jump to a note or bookmark, and each Orbit Today keeps its own recent work', async t => {
  const { page, enter, button } = await launch(t);
  await enter('#hero-search-input', 'Littel observatons');
  await page.locator('.page-journal').waitFor();
  await button('Orbit home').click();
  const first = page.locator('.quick-card').first();
  assert.match(await first.innerText(), /Little observations/);
  await page.locator('[data-space="study"]').click();
  assert.equal(await page.locator('.dashboard').getAttribute('data-today-space'), 'study');
  assert.match(await first.innerText(), /Reaction rates/);
  await enter('#hero-search-input', 'A curiuos collectoin');
  await page.locator('.page-library').waitFor();
  await button('Orbit home').click();
  assert.match(await first.innerText(), /A curious collection/);
  await enter('#hero-search-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  await button('Close browser').click();
  assert.match(await first.innerText(), /Example/);
  await page.locator('[data-space="workshop"]').click();
  assert.match(await first.innerText(), /Make something good/);
  await button('Add a saved link').click();
  await page.locator('#link-title').fill('Design guidelines');
  await page.locator('#link-url').fill('https://developer.mozilla.org/');
  await page.locator('#link-form button[type=submit]').click();
  await button('Orbit home').click();
  await enter('#command-input', 'desgin guidelnes');
  await page.locator('#saved-link-title').getByText('Design guidelines').waitFor();
  await button('Orbit home').click();
  await page.locator('[data-space="home"]').click();
  await page.reload();
  assert.match(await first.innerText(), /Little observations/);
});

test('opening Ask reflects the selected space without reading Canvas positions until a workspace question', async t => {
  const { page, enter } = await launch(t, '/', {
    init: () => {
      const get = Storage.prototype.getItem;
      window.positionReads = 0;
      Storage.prototype.getItem = function (key) {
        if (key === 'orbit-canvas-positions-v1') window.positionReads++;
        return get.call(this, key);
      };
    },
  });
  await page.locator('.space-button[data-space="study"]').click();
  const before = await page.evaluate(() => window.positionReads);
  await page.locator('#open-turbo-ai').click();
  await page.locator('#orbit-dashboard-query').waitFor();
  assert.equal(await page.locator('.orbit-agent-brand small').innerText(), 'Study');
  assert.equal(await page.evaluate(() => window.positionReads), before);
  await enter('#orbit-dashboard-query', 'Summarize what I have open in Study');
  await page.locator('.or-workspace').waitFor();
  assert.match(await page.locator('.or-workspace').innerText(), /particles bump/);
  assert.equal(await page.evaluate(() => window.positionReads), before + 1);
});

test('workspace prompts use current records, link tasks to real tabs and save a distinct answer tab', async t => {
  const { page, enter, calls, button } = await launch(t);
  await enter('#hero-search-input', 'Summarize what I have open in Study');
  const answer = page.locator('.or-workspace');
  await answer.waitFor();
  assert.match(await answer.innerText(), /particles bump/);
  assert.match(await answer.innerText(), /Everyday wonders/);
  assert.equal(await answer.locator('.or-tab-list button').count(), 3);
  await page.locator('.orbit-agent-activity summary').click();
  assert.match(await page.locator('.orbit-agent-activity').innerText(), /Scanning open tabs/);
  await button('Turn my open tabs in Study into a Canvas plan').click();
  const turn = page.locator('.orbit-agent-turn').last();
  await turn.locator('.or-answer-actions').waitFor();
  assert.match(await turn.innerText(), /Canvas plan in Study/);
  await turn.getByRole('button', { name: 'Send to Canvas' }).click();
  const plan = page.locator('[data-canvas-card][aria-current]');
  await plan.waitFor();
  assert.match(await plan.innerText(), /Canvas plan in Study/);
  await plan.click();
  assert.equal(await page.locator('.orbit-plan-task').count(), 3);
  await page.locator('.orbit-plan-task input').first().check();
  await page.reload();
  assert.ok(await page.locator('.orbit-plan-task input').first().isChecked());
  await page.locator('.orbit-plan-task button').first().click();
  await page.locator('.page-notes').waitFor();
  await enter('#command-input', '@TabManager Show my Canvas items');
  await page.locator('.or-workspace').waitFor();
  assert.match(await page.locator('.or-workspace').innerText(), /2 remaining/);
  await button('New tab').click();
  assert.match(await page.locator('.orbit-answer-text').innerText(), /Canvas plan in Study/);
  await page.reload();
  await button('Remove tab').waitFor();
  assert.deepEqual(calls, []);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1')));
  assert.deepEqual(stored.map(item => item.category), ['canvas-card', 'answer-tab']);
});


test('Resume browser restores workspace, reader and split layout without overwriting later journal edits', async t => {
  const { page, enter, button } = await launch(t, '/', { viewport: { width: 1280, height: 650 } });
  const opened = [];
  await page.route('**/api/orbit-reader', async route => {
    const url = route.request().postDataJSON().url;
    opened.push(url);
    await route.fulfill({ json: { url, title: new URL(url).hostname, blockedBy: 'frame-ancestors',
      paragraphs: Array.from({ length: 80 }, (_, i) => 'This paragraph is visible in the reader only. Line ' + i) } });
  });
  await enter('#hero-search-input', 'Reaction rates');
  await enter('#command-input', 'one.example.org');
  await page.locator('.orbit-remote-reader').waitFor();
  const article = page.locator('.orbit-remote-reader');
  await article.evaluate(el => { el.scrollTop = 270; });
  await enter('#command-input', 'two.example.org');
  await page.locator('.orbit-remote-reader').waitFor();
  await button('Swap panes').click();
  await button('Expand browser').click();
  await page.locator('.page-notes').evaluate(el => { el.scrollTop = 160; });
  assert.equal(await page.locator('.page-notes').evaluate(el => el.scrollTop), 160);
  await article.evaluate(el => { el.scrollTop = 410; });
  await page.waitForFunction(() => document.querySelector('.orbit-remote-reader').scrollTop === 410);
  await button('Close browser').click();
  await enter('#command-input', 'Little observations');
  await page.locator('[data-page-action="edit-journal"]').first().click();
  await page.locator('[data-page-field="journal-body"]').fill('Fresh notes kept during a pause.');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.pages')).journalBody), 'Fresh notes kept during a pause.');
  await page.reload();
  assert.equal(opened.length, 2);
  await button('Resume browser').click();
  await article.waitFor();
  assert.equal(await page.locator('.orbit-source-tab').count(), 2);
  assert.equal(await page.locator('.orbit-split').getAttribute('data-left'), 'true');
  assert.equal(await page.locator('.orbit-source-tab [aria-current]').innerText(), 'two.example.org');
  assert.match(await page.locator('.statusbar').innerText(), /Study space/);
  await button('Restore split view').waitFor();
  assert.equal(await article.evaluate(el => el.scrollTop), 410);
  assert.equal(await page.locator('.page-notes').evaluate(el => el.scrollTop), 160);
  await button('one.example.org').click();
  await article.waitFor();
  assert.equal(await article.evaluate(el => el.scrollTop), 270);
  await page.reload();
  await article.waitFor();
  assert.equal(await article.evaluate(el => el.scrollTop), 270);
  const dock = await page.evaluate(() => localStorage.getItem('orbit.source-browser.v1'));
  assert.doesNotMatch(dock, /This paragraph is visible/);
  await enter('#command-input', 'Little observations');
  assert.equal(await page.locator('[data-page-field="journal-body"]').inputValue(), 'Fresh notes kept during a pause.');
});

test('an active sandbox keeps its own unsent input through close and resume in the same session', async t => {
  const { page, enter, button } = await launch(t);
  await page.route('**/api/orbit-reader', route => route.fulfill({ json: web }));
  await page.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html',
    body: '<label>Scratch pad <input></label><div style="height:3000px"></div>' }));
  await enter('#command-input', 'example.com');
  const frame = page.frameLocator('iframe');
  await frame.getByLabel('Scratch pad').fill('Only inside this tab');
  await page.locator('iframe[data-loaded=true]').waitFor();
  await button('Close browser').click();
  await button('Resume browser').click();
  assert.equal(await frame.getByLabel('Scratch pad').inputValue(), 'Only inside this tab');
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('Only inside this tab')), false);
});

test('numbered citations open the exact page and comparison requests cover both subjects', async t => {
  const { page, enter, button } = await launch(t);
  const queries = [];
  await page.route('**/api/orbit-sources', route => {
    const { query } = route.request().postDataJSON();
    queries.push(query);
    const number = query === 'Earth' ? 3 : 4;
    const source = { id: 'wikipedia:' + number, url: 'https://en.wikipedia.org/?curid=' + number, title: query,
      excerpt: query + ' is planet number ' + number + ' in order of distance from the Sun.' };
    const other = { id: 'wikipedia:5', url: 'https://en.wikipedia.org/?curid=5', title: query + ' (disambiguation)',
      excerpt: query + ' may refer to a range of different topics.' };
    return route.fulfill({ contentType: 'application/x-ndjson',
      body: [{ type: 'source', source: other }, { type: 'source', source }, { type: 'done' }]
        .map(event => JSON.stringify(event) + '\n').join('') });
  });
  await enter('#hero-search-input', '@Research Compare Earth and Mars');
  await page.locator('.or-answer-actions').waitFor();
  assert.deepEqual(queries.sort(), ['Earth', 'Mars']);
  assert.equal(await page.locator('.or-footnote').count(), 2);
  assert.equal(await page.locator('.or-source-card').count(), 2);
  await button('Open citation 2 · Mars').click();
  assert.equal(await page.locator('.orbit-source-tab [aria-current]').innerText(), 'Mars');
  assert.equal(await page.locator('.orbit-remote-address input').inputValue(), 'https://en.wikipedia.org/?curid=4');
  assert.equal(await page.locator('.orbit-source-tab').count(), 2);
  await button('Quiz me on Earth').waitFor();
  await button('Quiz me on Mars').click();
  await page.locator('.or-kind-study').waitFor();
  assert.equal(await page.locator('.or-kind-study .or-source-card').count(), 1);
  assert.match(await page.locator('.or-recall-question').innerText(), /Mars is planet number ____/);
  await button('Reveal source answer').click();
  assert.match(await page.locator('.or-recall-card').innerText(), /Mars is planet number 4/);
  assert.equal(queries.length, 2);
});


test('an early ask and the Ctrl+K focus survive while the dashboard chunk loads', async t => {
  const { page } = await launch(t, '/', { init: () => {
    window.__idle = [];
    window.requestIdleCallback = callback => window.__idle.push(callback);
    window.cancelIdleCallback = () => {};
  } });
  assert.equal(await page.locator('#orbit-dashboard-query').count(), 0);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('orbit:ask-dashboard', { detail: 'What is 2 + 2?' })));
  const turns = page.locator('.orbit-agent-turn[data-turn]');
  await turns.first().waitFor();
  assert.match(await turns.first().innerText(), /What is 2 \+ 2\?/);
  assert.match(await turns.first().innerText(), /4/);
  assert.equal(await turns.count(), 1);
  await page.keyboard.press('Control+k');
  await page.waitForFunction(() => document.activeElement?.id === 'orbit-dashboard-query');
});

test('Resume browser restores the conversation anchor, selected agent, draft and open source on a phone', async t => {
  const { page, enter, button } = await launch(t, '/#orbit-dashboard', { viewport: { width: 390, height: 844 }, hasTouch: true });
  await enter('#orbit-dashboard-query', 'Photosynthesis');
  await page.locator('.or-answer-actions').waitFor();
  await enter('#orbit-dashboard-query', '@Study Chlorophyll');
  await page.locator('.or-kind-study').waitFor();
  const transcript = page.locator('.orbit-agent-scroll');
  await transcript.evaluate(panel => {
    panel.dispatchEvent(new Event('touchmove'));
    panel.scrollTop = 90;
  });
  const composer = page.locator('#orbit-dashboard-query');
  await composer.fill('Keep my draft question');
  await button('Close browser').click();
  await button('Workspaces').click();
  await enter('#command-input', 'Workshop');
  await page.reload();
  await button('Resume browser').click();
  await page.locator('#orbit-dashboard').waitFor();
  await page.locator('.orbit-remote-reader').waitFor();
  await button('Remove @Study').waitFor();
  assert.equal(await composer.inputValue(), 'Keep my draft question');
  assert.equal(await page.locator('.orbit-source-tab [aria-current]').innerText(), 'Photosynthesis');
  await page.waitForFunction(() => Math.abs(document.querySelector('.orbit-agent-scroll').scrollTop - 90) < 2);
  await button('Workspaces').click();
  assert.match(await page.locator('.statusbar').innerText(), /Home space/);
});

test('a paused Canvas restores its filter, scope and active space through a reload', async t => {
  const { page, enter, button } = await launch(t);
  await enter('#hero-search-input', 'Study');
  await enter('#command-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  await button('Canvas').click();
  await page.getByRole('button', { name: 'Tabs view' }).click();
  await page.locator('[data-canvas-filter="current"]').click();
  const input = page.locator('[data-canvas-search]');
  await input.fill('reaction');
  assert.equal(await page.locator('[data-canvas-card]').count(), 1);
  await button('Close browser').click();
  await input.fill('collection');
  await enter('#command-input', 'Workshop');
  await page.reload();
  await button('Resume browser').click();
  assert.equal(await input.inputValue(), 'reaction');
  assert.equal(await page.locator('[data-canvas-filter="current"]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('[data-canvas-card]').innerText(), /Reaction rates/);
  assert.match(await page.locator('.statusbar').innerText(), /Study space/);
});

test('a subject Practice button starts a saved quiz without a network lookup', async t => {
  const { page, calls } = await launch(t);
  await page.evaluate(() => {
    const now = new Date();
    const key = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
    const time = now.getTime();
    localStorage.setItem('orbit.study-progress.v1', JSON.stringify({
      version: 1, attempts: 1, correct: 1, days: [key], daily: { [key]: { attempts: 1, correct: 1 } },
      subjects: { biology: { subject: 'Biology', attempts: 1, correct: 1, updated: time, daily: { [key]: { attempts: 1, correct: 1 } },
        questions: { q1: { question: 'Fill in the blank · Cells need ____ to make energy.', answer: 'glucose', attempts: 1, correct: 1, wrong: 0,
          interval: 1, streak: 1, due: time + 86400000, lastSeen: time } } } },
    }));
  });
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('[data-space="study"]').click();
  await page.locator('.dashboard[data-today-space="study"]').waitFor();
  await page.locator('.today-subject-practice[aria-label="Practice Biology"]').click();
  const turn = page.locator('.orbit-agent-turn').last();
  await turn.locator('.or-drill').waitFor();
  assert.match(await turn.locator('.or-drill-question').innerText(), /Cells need ____ to make energy/);
  assert.deepEqual(calls, []);
});

test('Canvas controls fit on a phone and keyboard moves can be undone', async t => {
  const { page, button } = await launch(t, '/', { viewport: { width: 390, height: 700 } });
  await button('Canvas').click();
  await page.getByRole('button', { name: 'Tabs view' }).click();
  await page.locator('.atlas').waitFor();
  await page.locator('[data-canvas-card]').first().waitFor();
  const fits = () => page.evaluate(() => {
    const width = window.innerWidth;
    const outside = [...document.querySelectorAll('.atlas-toolbar button, .atlas-controls button, .atlas-zoom output')]
      .filter(el => { const box = el.getBoundingClientRect(); return box.width > 0 && (box.right > width + 0.5 || box.left < -0.5); })
      .map(el => el.dataset.canvasZoom || el.dataset.canvasFilter || el.getAttribute('aria-label') || el.textContent.trim());
    const atlas = document.querySelector('.atlas');
    const workspace = document.querySelector('#workspace');
    return { outside, atlas: atlas.scrollWidth - atlas.clientWidth, workspace: workspace.scrollWidth - workspace.clientWidth };
  });
  assert.deepEqual(await fits(), { outside: [], atlas: 0, workspace: 0 });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForFunction(() => window.innerWidth === 320);
  assert.deepEqual(await fits(), { outside: [], atlas: 0, workspace: 0 });

  const card = page.locator('[data-canvas-card]').first();
  await card.focus();
  const position = () => page.locator('[data-canvas-card]').first().evaluate(el => el.style.left + ',' + el.style.top);
  const before = await position();
  await page.keyboard.press('Alt+ArrowRight');
  assert.notEqual(await position(), before);
  const undo = page.locator('[data-canvas-undo]');
  assert.equal(await undo.isDisabled(), false);
  await undo.click();
  assert.equal(await position(), before);
  const cardId = await page.locator('[data-canvas-card]').first().getAttribute('data-canvas-card');
  await page.locator('[data-canvas-card]').first().focus();
  await page.keyboard.press('Alt+ArrowRight');
  assert.notEqual(await position(), before);
  await page.keyboard.press('Control+z');
  assert.equal(await position(), before);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.canvasCard), cardId);
  await page.keyboard.press('Alt+ArrowRight');
  assert.notEqual(await position(), before);
  await undo.click();
  assert.equal(await position(), before);
});

test('Canvas board adds and connects cards, undoes changes, applies a template and exports Markdown', async t => {
  const { page, button } = await launch(t);
  await button('Canvas').click();
  await page.locator('.cb-root').waitFor();
  const cards = page.locator('.cb-card');
  const initial = await cards.count();
  assert.ok(initial >= 6, 'the starter board has cards');
  await button('Add sticky note').click();
  assert.equal(await cards.count(), initial + 1);
  await button('Connect (C)').click();
  await cards.first().click();
  await cards.nth(1).click();
  assert.equal(await page.locator('.cb-edge-line').count(), 1);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('.cb-edge-line').count(), 0);
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await page.locator('.cb-edge-line').count(), 1);
  await cards.first().click();
  await cards.nth(1).click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: /Group in frame/ }).click();
  assert.equal(await page.locator('.cb-frame').count(), 1);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('.cb-frame').count(), 0);
  await button('Templates').click();
  await page.getByRole('menuitem', { name: /Mind map/ }).click();
  assert.equal(await page.locator('.cb-title-input').inputValue(), 'Mind map');
  assert.equal(await cards.count(), 5);
  await button('Export').click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /Markdown outline/ }).click();
  const file = await download;
  assert.match(file.suggestedFilename(), /\.md$/);
  await button('Export').click();
  const pngDownload = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /PNG image/ }).click();
  assert.match((await pngDownload).suggestedFilename(), /\.png$/);
  await page.reload();
  // Canvas was open before the reload, so it resumes in board mode.
  await page.locator('.cb-root').waitFor();
  assert.equal(await page.locator('.cb-title-input').inputValue(), 'Mind map');
  assert.equal(await page.locator('.cb-card').count(), 5);
});

test('Turbo AI turns saved notes into an editable Canvas board without a model call', async t => {
  const { page, calls } = await launch(t, '/#orbit-dashboard', { init: () => {
    localStorage.setItem('orbit.answer-notes.v1', JSON.stringify([
      { id: 'note-11111111-1111-1111-1111-111111111111', title: 'Cells', text: 'Cells need glucose for energy. [[Energy]]', spaceId: 'home', category: 'answer-note', createdAt: 1, updatedAt: 2, tags: ['biology'], folder: 'Biology' },
      { id: 'note-22222222-2222-2222-2222-222222222222', title: 'Energy', text: 'Energy comes from food and sunlight.', spaceId: 'home', category: 'answer-note', createdAt: 1, updatedAt: 1, tags: [], folder: '' },
    ]));
  } });
  await page.locator('#orbit-dashboard-query').waitFor();
  await page.locator('#orbit-dashboard-query').fill('Create a mind map from my notes about cells');
  await page.locator('#orbit-dashboard-query').press('Enter');
  await page.locator('.cb-root').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('.cb-title-input').inputValue(), 'Notes · cells');
  assert.equal(await page.locator('.cb-card').count(), 2);
  assert.equal(await page.locator('.cb-edge-line').count(), 1);
  assert.match(await page.locator('.cb-card').nth(1).innerText(), /Cells/);
  await page.locator('.cb-card').nth(1).click();
  assert.match(await page.locator('.cb-inspector').innerText(), /Title/);
  assert.deepEqual(calls, []);
});

test('journal title and contents are searchable without sending private metadata to a provider', async t => {
  const { page, enter, button, calls } = await launch(t);
  await enter('#hero-search-input', 'Little observations');
  await page.locator('[data-page-action="edit-journal"]').first().click();
  await page.locator('[data-page-field="journal-title"]').fill('Paper notebook');
  await page.locator('[data-page-field="journal-body"]').fill('Bluebell bookmarks under the calendar');
  await button('Orbit home').click();
  await enter('#hero-search-input', 'paepr noteobok');
  await page.locator('.page-journal').waitFor();
  await button('Orbit home').click();
  await page.reload();
  await enter('#command-input', 'in:home is:note bluebell');
  await page.waitForFunction(() => {
    const input = document.activeElement;
    return input.id === 'journal-body' && input.value.slice(input.selectionStart, input.selectionEnd) === 'Bluebell';
  });
  await enter('#command-input', 'Find bluebell in my notes');
  await page.locator('.or-tab-list button').waitFor();
  assert.match(await page.locator('.or-workspace').innerText(), /Bluebell bookmarks/);
  assert.deepEqual(calls, []);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1')).turns.length), 0);
});

test('both fields preview local answers and jump to highlighted note text without changing the search layout', async t => {
  const { page, calls } = await launch(t);
  for (const selector of ['#hero-search-input', '#command-input']) {
    const input = page.locator(selector);
    const menu = page.locator(selector + '-suggestions');
    const bounds = await input.boundingBox();
    await input.fill('20% off $85');
    assert.equal(await menu.locator('strong').first().innerText(), '$68.00');
    await input.fill('3 pm in Tokyo to Chicago on 2026-07-02');
    assert.match(await menu.locator('strong').first().innerText(), /1:00 AM/);
    await input.fill('days between 2027-01-01 and 2027-01-31');
    assert.equal(await menu.locator('strong').first().innerText(), '30 days');
    await input.fill('in:study is:note energy');
    assert.equal(await menu.getByRole('option').count(), 1);
    assert.match(await menu.innerText(), /Reaction rates/);
    assert.equal(await menu.locator('mark').innerText(), 'energy');
    assert.deepEqual(await input.boundingBox(), bounds);
    await input.fill('in:home is:note catalyst');
    assert.equal(await menu.getByRole('option').count(), 0);
    await input.press('Enter');
    assert.equal(await page.locator('[data-turn]').count(), 0);
    await input.press('Escape');
  }
  const hero = page.locator('#hero-search-input');
  await hero.fill('in:study is:note energy');
  await hero.press('Enter');
  await page.waitForFunction(() => CSS.highlights.get('orbit-note-hit')?.values().next().value.toString() === 'energy');
  assert.deepEqual(calls, []);
});

test('a private question can be refined, shortened, quizzed and opened at the supporting quote', async t => {
  const { page, enter, calls, button } = await launch(t);
  await enter('#hero-search-input', 'What do my Study notes say about catalysts?');
  const turns = page.locator('.orbit-agent-turn[data-turn]');
  await turns.first().locator('.or-workspace').waitFor();
  assert.match(await turns.first().innerText(), /activation energy/);
  await enter('#orbit-dashboard-query', 'What about temperature?');
  const answer = turns.nth(1);
  assert.match(await answer.innerText(), /Warmer particles/);
  assert.doesNotMatch(await answer.innerText(), /activation energy/);
  await answer.getByRole('button', { name: 'Make that shorter' }).click();
  const brief = turns.nth(2);
  assert.match(await brief.innerText(), /Warmer particles/);
  await brief.getByRole('button', { name: 'Quiz me on those passages' }).click();
  const quiz = turns.nth(3);
  await quiz.locator('.or-drill').waitFor();
  assert.match(await quiz.locator('.or-drill').innerText(), /1 OF 1/i);
  await button('Show answer').click();
  assert.match(await quiz.locator('.or-drill [role=status]').innerText(), /Added to review/);
  await button('See score').click();
  assert.match(await quiz.innerText(), /0 of 1 correct/);
  await button('Review missed questions').click();
  await button('Hint').click();
  assert.match(await quiz.innerText(), /Starts with T/);
  await enter('.or-drill input', 'temperature');
  assert.match(await quiz.locator('[role=status]').innerText(), /Correct/);
  await button('Read passage ↗').click();
  await page.locator('.page-notes').waitFor();
  await page.waitForFunction(() => CSS.highlights.get('orbit-note-hit')?.size === 1);
  assert.deepEqual(calls, []);
  const stored = await page.evaluate(() => [localStorage.getItem('orbit.agent-workspace.v1'), localStorage.getItem('orbit.recent-searches.v1')]);
  assert.doesNotMatch(JSON.stringify(stored), /catalyst|temperature|Warmer particles/i);
});

test('a timed plan sent to Canvas remembers each block, updates remaining minutes and returns to its note', async t => {
  const { page, enter, button, calls } = await launch(t);
  await enter('#hero-search-input', 'What do my Study notes say about catalysts?');
  await button('Make a 20-minute plan from those').click();
  const schedule = page.locator('.or-tab-list[data-schedule=true]');
  await schedule.waitFor();
  assert.match(await schedule.innerText(), /activation energy/);
  assert.deepEqual(await schedule.locator('time').allTextContents(), ['7 min', '9 min', '4 min']);
  await page.locator('.orbit-agent-turn').last().getByRole('button', { name: 'Send to Canvas' }).click();
  await page.locator('[data-canvas-card][aria-current]').click();
  const body = page.locator('.orbit-answer-body');
  assert.match(await body.innerText(), /20 min left/);
  const check = body.locator('.orbit-plan-task input').first();
  await check.check();
  assert.match(await body.innerText(), /13 min left/);
  await page.reload();
  await check.waitFor();
  assert.ok(await check.isChecked());
  assert.match(await body.innerText(), /1 of 3 steps complete · 13 min left/);
  await body.locator('.orbit-plan-task button').first().click();
  await page.waitForFunction(() => CSS.highlights.get('orbit-note-hit')?.size === 1);
  assert.deepEqual(calls, []);
});

test('Reader Ask captures a whole paragraph, keeps a scoped draft private and rejects later navigation', async t => {
  const { page, enter, calls, button } = await launch(t);
  await enter('#hero-search-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  const paragraph = page.locator('.orbit-remote-excerpt').last();
  await paragraph.evaluate(node => getSelection().selectAllChildren(node));
  await button('Ask about this page').click();
  assert.match(await page.locator('.or-read-scope').innerText(), /selected text/i);
  const field = page.locator('#orbit-dashboard-query');
  await field.fill('a very private question');
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.agent-workspace.v1')), /very private|atmosphere/);
  await field.fill('');
  await button('Key points').click();
  const first = page.locator('.or-workspace').first();
  assert.match(await first.innerText(), /atmosphere/);
  assert.doesNotMatch(await first.innerText(), /moving through space/);
  await first.locator('.or-tab-list button').click();
  await page.waitForFunction(() => CSS.highlights.get('orbit-reader-hit')?.values().next().value.toString().includes('atmosphere'));
  await enter('.orbit-remote-address input', 'https://example.org/');
  await button('Refresh page').waitFor();
  await enter('#orbit-dashboard-query', 'What is it about?');
  const last = page.locator('.orbit-agent-turn[data-turn]').nth(1);
  assert.match(await last.innerText(), /changed or closed/);
  await button('Try again').click();
  assert.match(await page.locator('.orbit-agent-turn[data-turn]').nth(2).innerText(), /changed or closed/);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(body => body.url));
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.agent-workspace.v1')), /atmosphere|What is it about/);
});

test('on a phone, a Reader quiz gets the full screen and can resume its page without fetching again', async t => {
  const { page, button, calls, enter } = await launch(t, '/', { viewport: { width: 320, height: 568 }, hasTouch: true });
  await enter('#hero-search-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  await page.locator('.orbit-remote-excerpt').last().evaluate(node => getSelection().selectAllChildren(node));
  await button('Ask about this page').click();
  await button('Quiz me').click();
  const quiz = page.locator('.or-drill');
  assert.match(await quiz.innerText(), /1 of 1/i);
  assert.equal(await page.locator('.orbit-split').getAttribute('data-dock'), 'false');
  assert.equal(await page.locator('.orbit-agent-shell').evaluate(el => el.scrollWidth), 320);
  await button('Semantic search').click();
  await button('Enable · up to 47 MB').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.search-by-meaning.v1')), null);
  await page.keyboard.press('Escape');
  assert.equal(await button('Semantic search').getAttribute('aria-expanded'), 'false');
  await enter('.or-drill input', 'atmosphere');
  await button('See score').click();
  assert.match(await quiz.innerText(), /1 of 1 correct/);
  await button('Resume browser').click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.equal(calls.length, 1);
  assert.equal(await page.locator('.orbit-remote-excerpt').count(), 2);
});

test('research can resolve an ordinal citation and start a quiz without looking up that topic again', async t => {
  const { page, enter, calls, button } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', '@Research Photosynthesis');
  await page.locator('.or-source-card').first().waitFor();
  await page.locator('.or-answer-actions').first().waitFor();
  const turns = page.locator('.orbit-agent-turn[data-turn]');
  await enter('#orbit-dashboard-query', 'Summarize the second source');
  const summary = turns.nth(1);
  assert.equal(await summary.locator('.or-source-card').first().getAttribute('aria-label'), 'Read source: Chlorophyll');
  await summary.locator('.or-footnote').first().click();
  await page.waitForFunction(() => CSS.highlights.get('orbit-reader-hit')?.size === 1);
  await button('Off').click();
  await summary.getByRole('button', { name: 'Quiz me on Chlorophyll' }).click();
  await turns.nth(2).locator('.or-study-note').first().waitFor();
  assert.equal(await turns.nth(2).locator('.or-source-card').count(), 1);
  assert.deepEqual(calls, [{ query: 'Photosynthesis', kind: 'reference' }]);
});

test('a selection can expand to the already loaded Reader text with browsing off, without sending the question', async t => {
  const { page, enter, button, calls } = await launch(t);
  await enter('#hero-search-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  await page.locator('.orbit-remote-excerpt').first().evaluate(node => getSelection().selectAllChildren(node));
  await button('Ask about this page').click();
  await button('Off').click();
  await enter('#orbit-dashboard-query', 'What about the atmosphere?');
  const first = page.locator('.orbit-agent-turn[data-turn]').first();
  assert.match(await first.innerText(), /couldn’t find a supporting passage in the selected text/);
  await button('Check the full page').click();
  const answer = page.locator('.orbit-agent-turn[data-turn]').nth(1);
  assert.match(await answer.innerText(), /next section is about the atmosphere/);
  await answer.locator('.or-tab-list button').click();
  await page.waitForFunction(() => CSS.highlights.get('orbit-reader-hit')?.values().next().value.toString().includes('atmosphere'));
  assert.deepEqual(calls, [{ url: web.url }]);
});

test('expanding a public source excerpt looks up only the verified page URL and reuses the response for highlighting', async t => {
  const { page, enter, button, calls } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', '@Research Photosynthesis');
  await button('Ask about this page').click();
  await enter('#orbit-dashboard-query', 'What about the atmosphere?');
  await button('Check the full page').waitFor();
  assert.equal(calls.length, 1);
  await button('Check the full page').click();
  const answer = page.locator('.orbit-agent-turn[data-turn]').nth(2);
  await answer.locator('.or-tab-list button').click();
  await page.waitForFunction(() => CSS.highlights.get('orbit-reader-hit')?.values().next().value.toString().includes('atmosphere'));
  assert.deepEqual(calls, [{ query: 'Photosynthesis', kind: 'reference' }, { url: references[0].url }]);
});

test('a follow-up switches dimensions within a cited article, highlights the evidence and declines an unsupported one', async t => {
  const { page, enter } = await launch(t);
  const requests = [];
  const source = { id: 'wikipedia:35', title: 'Radio tower', url: 'https://en.wikipedia.org/?curid=35',
    excerpt: 'The radio tower is a prominent coastal landmark.' };
  const width = 'Its square base measures 48 metres (157 ft) on each side.';
  await page.route('**/api/orbit-sources', route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ contentType: 'application/x-ndjson',
      body: [{ type: 'source', source }, { type: 'done' }].map(item => JSON.stringify(item) + '\n').join('') });
  });
  await page.route('**/api/orbit-reader', route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { title: source.title, url: source.url,
      paragraphs: [source.excerpt, 'The tower is 160 metres tall.', width, 'The adjacent bay is 82 metres deep.'] } });
  });
  const turns = page.locator('.orbit-agent-turn[data-turn]');
  await enter('#hero-search-input', 'How tall is the radio tower?');
  await turns.first().locator('.or-answer-actions').waitFor();
  assert.match(await turns.first().innerText(), /160 metres tall/);
  await enter('#orbit-dashboard-query', 'How wide is it?');
  await turns.nth(1).locator('.or-footnote').click();
  await page.waitForFunction(quote => CSS.highlights.get('orbit-reader-hit')?.values().next().value.toString() === quote, width);
  await enter('#orbit-dashboard-query', 'How deep is it?');
  await turns.nth(2).locator('.or-answer-actions').waitFor();
  assert.match(await turns.nth(2).innerText(), /couldn’t find a supporting passage/);
  assert.deepEqual(requests, [{ query: 'the radio tower', kind: 'reference' }, { url: source.url }]);
});


test('Turbo chat supports branching, editing in a branch, history search and safe Markdown replies', async t => {
  const { page, enter } = await launch(t, '/#turbo-search');
  await enter('#turbo-input', 'Photosynthesis');
  await page.locator('.turbo-search-card').first().waitFor();
  await page.locator('[data-edit-message]').first().waitFor();
  await page.locator('[data-reply="branch"]').click();
  assert.equal(await page.locator('.turbo-thread').count(), 2);
  assert.match(await page.locator('.turbo-branch, .turbo-thread[aria-current="true"]').first().innerText(), /Photosynthesis/);
  await page.locator('[data-edit-message]').first().click();
  assert.equal(await page.locator('#turbo-input').inputValue(), 'Photosynthesis');
  assert.equal(await page.locator('.turbo-thread').count(), 3);
  const query = page.locator('#turbo-thread-query');
  await query.fill('Photosynthesis');
  assert.equal(await page.locator('.turbo-thread').count(), 2);
  assert.match(await page.locator('.turbo-rail-label').innerText(), /Search results · 2 of 3/);
  await query.fill('no such conversation anywhere');
  assert.match(await page.locator('.turbo-rail-empty').innerText(), /No chats match/);
  await query.fill('');
  await page.evaluate(() => localStorage.setItem('orbit.turbo.conversations.v1', JSON.stringify({
    threads: [{ id: 'markdown-thread', agent: 'general', provider: 'local', created: 1, updated: 2, messages: [
      { role: 'user', text: 'Explain tables' },
      { role: 'assistant', text: '# Comparing cells\n\n- **Light** reaction\n- Calvin cycle\n\n| Step | Where |\n| --- | --- |\n| Light | Thylakoid |\n\n<img src=x onerror="alert(1)">' },
    ] }], active: 'markdown-thread', agent: 'general', provider: 'local',
  })));
  // Load a fresh page so the stored thread is read on mount, not replaced by a hash change.
  const markdownUrl = page.url().split('#')[0] + '#turbo-ai';
  await page.goto('about:blank');
  await page.goto(markdownUrl);
  await page.locator('.turbo-md table').waitFor();
  assert.equal(await page.locator('.turbo-md table th').count(), 2);
  assert.equal(await page.locator('.turbo-md h2').innerText(), 'Comparing cells');
  assert.equal(await page.locator('.turbo-md img').count(), 0);
  assert.match(await page.locator('.turbo-md').innerText(), /<img src=x/);
  assert.equal(await page.locator('.turbo-message[data-role="assistant"] [data-reply="regenerate"]').count(), 1);
  assert.equal(await page.locator('.turbo-message[data-role="assistant"] [data-reply="branch"]').count(), 1);
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#turbo-export').click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^turbo-chat-\d{4}-\d{2}-\d{2}\.md$/);
  const exported = await readFile(await download.path(), 'utf8');
  assert.match(exported, /# Explain tables/);
  assert.match(exported, /## Orbit/);
  assert.match(exported, /Comparing cells/);
  await page.locator('#turbo-new').click();
  await page.waitForFunction(() => document.querySelector('#turbo-export').hidden);
});


test('coordinator runs multi-step requests with visible steps and shared evidence', async t => {
  const { page, enter, calls, button } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'Research photosynthesis, compare the sources, create a study guide, and make a quiz.');
  const plan = page.locator('.or-coordinator');
  await plan.waitFor();
  assert.deepEqual(await plan.locator('summary strong').allTextContents(), ['Research', 'Compare', 'Study guide', 'Quiz']);
  assert.equal(await plan.locator('.or-coordinator-step').count(), 4);
  await plan.locator('details').first().locator('.or-coordinator-body').waitFor();
  const last = page.locator('.orbit-agent-turn').last();
  await last.locator('.or-kind-study').waitFor();
  await last.getByRole('button', { name: /Start quiz/ }).click();
  await last.locator('.or-drill').waitFor();
  assert.match(await last.locator('.or-drill').innerText(), /1 of 3/i);
  assert.equal(calls.length, 1, 'research lookup runs once and later steps reuse the collected sources');
  const activity = page.locator('.orbit-agent-turn').last().locator('.orbit-agent-activity');
  await activity.locator('summary').click();
  assert.match(await activity.innerText(), /Coordinator · Step 4\/4: Quiz/);
});

test('coordinated agents show real steps, edit one result and save that result to Notes', async t => {
  const { page, enter, calls } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'Research renewable energy, compare the options, fact-check the findings, and create a presentation outline.');
  const plan = page.locator('.or-coordinator');
  await plan.waitFor();
  assert.deepEqual(await plan.locator('summary strong').allTextContents(), ['Research', 'Compare', 'Fact-check', 'Presentation']);
  assert.deepEqual(await plan.locator('.or-coordinator-agent').allTextContents(), ['Research', 'Compare', 'FactCheck', 'Presentation']);
  assert.match(await plan.locator('.or-coordinator-meta').innerText(), /4 of 4 steps done/);
  assert.equal(calls.length, 1, 'one lookup feeds all four steps');
  const first = plan.locator('.or-coordinator-step').first();
  await first.getByRole('button', { name: 'Edit', exact: true }).click();
  await first.locator('textarea').fill('My edited research notes on renewable energy.');
  await first.getByRole('button', { name: 'Save changes', exact: true }).click();
  assert.match(await first.innerText(), /My edited research notes/);
  const savedTurn = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1')).turns.at(-1).result);
  assert.equal(savedTurn.coordinator.steps[0].edited, true);
  assert.match(savedTurn.coordinator.plan, /My edited research notes/);
  await first.getByRole('button', { name: 'Save to Notes', exact: true }).click();
  const note = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1') || '[]').at(-1));
  assert.match(note.text, /My edited research notes/);
});

test('new agents compute real statistics and measured critiques', async t => {
  const { page } = await launch(t, '/#orbit-dashboard');
  const input = page.locator('#orbit-dashboard-query');
  await page.locator('.orbit-agent-form [data-mention]').click();
  await page.getByRole('option', { name: /@DataAnalyst/ }).click();
  await input.fill('Analyze:\nrain\n3\n7\n11');
  await input.press('Enter');
  const analysis = page.locator('.orbit-agent-turn').last();
  await analysis.locator('.or-kind-digest').waitFor();
  assert.match(await analysis.innerText(), /Data summary/);
  assert.match(await analysis.innerText(), /mean 7/);
  await page.locator('.orbit-agent-form [data-mention]').click();
  await page.getByRole('option', { name: /@Critic/ }).click();
  await input.fill('Critique this text');
  await input.press('Enter');
  const critique = page.locator('.orbit-agent-turn').last();
  await critique.locator('.or-kind-digest').waitFor();
  assert.match(await critique.innerText(), /Critique/);
  assert.match(await critique.innerText(), /words in/);
});


test('new notes use templates, Markdown preview, folders and tags that persist and stay searchable', async t => {
  const { page, enter, button } = await launch(t);
  await button('New note').click();
  await page.locator('#note-dialog[open]').waitFor();
  await page.locator('#note-template').selectOption('study');
  assert.equal(await page.locator('#note-title').inputValue(), 'Study guide');
  await page.locator('#note-title').fill('Osmosis review');
  await page.locator('#note-body').fill('## Big idea\n\nWater moves across a **membrane**.\n\n- Review diffusion');
  await page.locator('#note-folder').fill('Biology');
  await page.locator('#note-tags').fill('revision, cells');
  await button('Create note').click();
  await page.locator('.note-studio').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note title', exact: true }).inputValue(), 'Osmosis review');
  assert.equal((await page.locator('.note-studio .ns-origin').innerText()).trim(), 'Note');
  await button('Preview').click();
  const preview = page.locator('.ns-preview');
  await preview.waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note text' }).isVisible(), false, 'Preview must hide the editor');
  assert.match(await preview.innerText(), /Water moves across a membrane/);
  assert.equal(await preview.locator('strong').innerText(), 'membrane');
  assert.equal(await preview.locator('h3').innerText(), 'Big idea');
  await page.reload();
  const editor = page.getByRole('textbox', { name: 'Note text' });
  assert.match(await editor.inputValue(), /Water moves/);
  assert.equal(await page.locator('[data-note-folder]').inputValue(), 'Biology');
  assert.equal(await page.locator('[data-note-tags]').inputValue(), 'revision, cells');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1')));
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0].tags, ['revision', 'cells']);
  assert.equal(stored[0].folder, 'Biology');
  await editor.fill('Water moves across a membrane. Revised.');
  await page.locator('[data-note-folder]').click();
  await page.locator('.ns-save[role="status"]').filter({ hasText: 'Saved on this device' }).waitFor();
  assert.match(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1'))[0].text), /Revised/);
  await page.reload();
  assert.match(await page.getByRole('textbox', { name: 'Note text' }).inputValue(), /Revised/);
  await page.locator('#command-input').fill('in:home is:note cells');
  const menu = page.locator('#command-input-suggestions');
  await menu.locator('[role=option]').first().waitFor();
  assert.match(await menu.innerText(), /Osmosis review/);
  await page.keyboard.press('Escape');
});


test('memory settings search, filter by type and pin without duplicating items', async t => {
  const { page } = await launch(t, '/#orbit-dashboard');
  await page.locator('.orbit-memory-open').click();
  await page.locator('.orbit-memory').waitFor();
  const addInput = page.getByLabel('New memory');
  for (const text of ['I prefer concise answers with examples', 'I am learning Spanish vocabulary', 'Building a biology revision project about cells']) {
    await addInput.fill(text);
    await page.locator('.orbit-memory-add button[type=submit]').click();
  }
  assert.equal(await page.locator('.orbit-memory-item').count(), 3);
  await page.getByLabel('Search memories').fill('Spanish');
  assert.equal(await page.locator('.orbit-memory-item').count(), 1);
  assert.match(await page.locator('.orbit-memory-item').innerText(), /Spanish vocabulary/);
  await page.getByLabel('Search memories').fill('');
  await page.getByRole('button', { name: /^preference 1$/ }).click();
  assert.equal(await page.locator('.orbit-memory-item').count(), 1);
  assert.match(await page.locator('.orbit-memory-item').innerText(), /concise answers/);
  await page.locator('.orbit-memory-item').getByRole('button', { name: 'Pin' }).click();
  assert.equal(await page.locator('.orbit-memory-item').getByRole('button', { name: 'Unpin' }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: /^All 3$/ }).click();
  assert.match(await page.locator('.orbit-memory-item').first().innerText(), /concise answers/);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.memory.v1')));
  assert.equal(stored.filter(item => item.pinned).length, 1);
});


test('finance and science instant answers appear in search without network calls', async t => {
  const { page, calls } = await launch(t);
  const input = page.locator('#hero-search-input');
  await input.fill('monthly payment on $250,000 at 6.5% for 30 years');
  const card = page.locator('[data-instant="loan"]');
  await card.waitFor();
  assert.match(await card.innerText(), /\$1,580\.17 \/ month/);
  assert.match(await card.innerText(), /\$318,861\.22 total interest/);
  await input.fill('compound interest on 10000 at 5% for 10 years');
  await page.locator('[data-instant="compound"]').getByText('$16,288.95').waitFor();
  await input.fill('speed of light in km/s');
  await page.locator('[data-instant="constant"]').getByText('299,792.458 km/s').waitFor();
  await input.fill('atomic number of gold');
  const gold = page.locator('[data-instant="element"]');
  await gold.getByText('79', { exact: true }).waitFor();
  assert.match(await gold.innerText(), /Au · Gold/);
  await input.fill('1010 binary to decimal');
  await page.locator('[data-instant="base"]').getByText('10', { exact: true }).waitFor();
  await input.fill('XIV to number');
  await page.locator('[data-instant="roman"]').getByText('14', { exact: true }).waitFor();
  assert.deepEqual(calls, []);
});


test('Reader pages save offline, and source tabs can duplicate and pin', async t => {
  const { page, enter, button } = await launch(t);
  let offline = false;
  await page.route('**/api/orbit-reader', async route => {
    if (offline) return route.fulfill({ status: 503, json: { error: 'Offline for this test.' } });
    return route.fallback();
  });
  await enter('#command-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
  await button('Save offline').click();
  await button('Saved offline').waitFor();
  assert.equal(await button('Saved offline').getAttribute('aria-pressed'), 'true');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.saved-readings.v1')));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].title, 'Example');
  assert.equal(stored[0].paragraphs.length, 2);
  await page.locator('.orbit-source-tab [aria-label^="Pin tab"]').first().click();
  await page.locator('.orbit-source-tab[data-pinned="true"]').waitFor();
  await page.locator('.orbit-source-tab [aria-label^="Duplicate tab"]').first().click();
  await page.locator('.orbit-source-tab').nth(1).waitFor();
  assert.equal(await page.locator('.orbit-source-tab').count(), 2);
  assert.equal(await page.locator('.orbit-source-tab[data-pinned="true"]').count(), 1);
  offline = true;
  await page.reload();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
  assert.equal(await page.locator('.orbit-source-tab').count(), 2);
  assert.equal(await page.locator('.orbit-source-tab[data-pinned="true"]').count(), 1);
  await button('Orbit home').click();
  const panel = page.locator('.today-reading-list');
  await panel.waitFor();
  assert.match(await panel.innerText(), /Example/);
  assert.match(await panel.innerText(), /2 paragraphs offline/);
  await panel.getByRole('button', { name: /Example/ }).click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
});


test('accent color and ambient background settings persist and stay keyboard accessible', async t => {
  const { page, button } = await launch(t);
  assert.equal(await page.locator('html').getAttribute('data-orbit-accent'), null);
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-accent').selectOption('ocean');
  await page.locator('#settings-mood').selectOption('aurora');
  await button('Save settings').click();
  await page.waitForFunction(() => document.documentElement.dataset.orbitAccent === 'ocean');
  assert.equal(await page.locator('.orbit-ambient').getAttribute('data-ambient-mood'), 'aurora');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()), '#5eb8ff');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.settings')));
  assert.equal(stored.accent, 'ocean');
  assert.equal(stored.mood, 'aurora');
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  assert.equal(await page.locator('html').getAttribute('data-orbit-accent'), 'ocean');
  assert.equal(await page.locator('.orbit-ambient').getAttribute('data-ambient-mood'), 'aurora');
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-accent').selectOption('ember');
  await page.locator('#settings-mood').selectOption('space');
  await button('Save settings').click();
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-orbit-accent'));
  assert.equal(await page.locator('.orbit-ambient').getAttribute('data-ambient-mood'), 'space');
});


test('Reader highlights save selected text, locate it again, remove it and appear on Orbit Today', async t => {
  const { page, enter, button } = await launch(t);
  await enter('#command-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  const paragraph = page.locator('.orbit-remote-excerpt').last();
  await paragraph.waitFor();
  await paragraph.evaluate(node => getSelection().selectAllChildren(node));
  await button('Highlight selected text').click();
  await page.getByText('Highlight saved on this device.').waitFor();
  const details = page.locator('.orbit-reader-highlights');
  await details.waitFor();
  assert.match(await details.locator('summary').innerText(), /Highlights 1/);
  await details.locator('summary').click();
  const quote = details.locator('.orbit-highlight-quote');
  assert.equal(await quote.innerText(), 'The next section is about the atmosphere.');
  await quote.click();
  await page.waitForFunction(() => CSS.highlights.get('orbit-reader-hit')?.values().next().value.toString().includes('atmosphere'));
  await details.getByRole('button', { name: 'Add note' }).click();
  await details.getByLabel('Highlight note').fill('Key idea for revision');
  await details.getByRole('button', { name: 'Save note' }).click();
  await page.getByText('Highlight note saved.').waitFor();
  assert.match(await details.locator('.orbit-highlight-note').innerText(), /Key idea for revision/);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.reader-highlights.v1')));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].title, 'Example');
  assert.equal(stored[0].url, 'https://example.com/');
  assert.equal(stored[0].note, 'Key idea for revision');
  await page.reload();
  await page.locator('.orbit-remote-reader').waitFor();
  await page.locator('.orbit-reader-highlights summary').click();
  assert.equal(await page.locator('.orbit-highlight-quote').innerText(), 'The next section is about the atmosphere.');
  assert.match(await page.locator('.orbit-reader-highlights').innerText(), /Key idea for revision/);
  await button('Orbit home').click();
  const panel = page.locator('.today-highlight-list');
  await panel.waitFor();
  assert.match(await panel.innerText(), /about the atmosphere/);
  assert.match(await panel.innerText(), /Example · example.com/);
  assert.match(await panel.innerText(), /Note: Key idea for revision/);
  await panel.getByRole('button', { name: /about the atmosphere/ }).click();
  await page.locator('.orbit-remote-reader').waitFor();
  await page.locator('.orbit-highlight-remove').click();
  await page.getByText('Highlight removed.').waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.reader-highlights.v1')).length), 0);
});


test('saved links keep optional folders that are searchable and editable', async t => {
  const { page, button } = await launch(t);
  await button('Add a saved link').click();
  await page.locator('#link-url').fill('https://www.example.org/biology');
  await page.locator('#link-title').fill('Biology notes site');
  await page.locator('#link-folder').fill('  Biology  unit ');
  await button('Save link').click();
  await page.locator('.saved-link-view').waitFor();
  assert.match(await page.locator('.saved-link-view .section-caption').innerText(), /Saved link · Home · Biology unit/i);
  assert.match(await page.locator('.saved-link-folder').innerText(), /Biology unit/i);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.links')));
  assert.equal(stored[0].folder, 'Biology unit');
  await page.locator('#command-input').fill('is:bookmark biology unit');
  const menu = page.locator('#command-input-suggestions');
  await menu.locator('[role=option]').first().waitFor();
  assert.match(await menu.innerText(), /Biology notes site/);
  assert.match(await menu.innerText(), /Bookmark · Home · Biology unit/i);
  await page.keyboard.press('Escape');
  await button('Edit link').click();
  assert.equal(await page.locator('#link-folder').inputValue(), 'Biology unit');
  await page.locator('#link-folder').fill('Chemistry');
  await button('Save link').click();
  await page.locator('.saved-link-folder').getByText(/Chemistry/i).waitFor();
  assert.match(await page.locator('.saved-link-view .section-caption').innerText(), /Home · Chemistry/i);
  await page.locator('#command-input').fill('is:bookmark chemistry');
  await menu.locator('[role=option]').first().waitFor();
  assert.match(await menu.innerText(), /Biology notes site/);
  await page.keyboard.press('Escape');
});


test('Orbit Today shows upcoming plans and spaced review counts', async t => {
  const { page } = await launch(t);
  await page.evaluate(() => {
    const now = new Date();
    const key = offset => {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
    };
    localStorage.setItem('orbit.pages', JSON.stringify({ planDays: {
      [key(1)]: { title: 'Review cell transport', subject: 'Biology', start: '10:00', end: '11:00', done: false },
      [key(0)]: { title: 'Practice equations', subject: 'Maths', start: '16:00', end: '17:00', done: false },
    } }));
    localStorage.setItem('orbit.study-progress.v1', JSON.stringify({ version: 1, attempts: 1, correct: 0, days: [key(0)],
      subjects: { biology: { subject: 'Biology', attempts: 1, correct: 0, updated: Date.now(), questions: {
        q1: { question: 'What is osmosis?', answer: 'Water movement across a membrane.', attempts: 1, correct: 0, wrong: 1, interval: 0, streak: 0, due: Date.now() - 1000, lastSeen: Date.now() - 1000 },
      } } } }));
  });
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('[data-space="study"]').click();
  await page.locator('.dashboard[data-today-space="study"]').waitFor();
  const upcoming = page.locator('.today-upcoming-list');
  await upcoming.waitFor();
  const upcomingText = await upcoming.innerText();
  assert.match(upcomingText, /Practice equations/);
  assert.match(upcomingText, /Review cell transport/);
  assert.match(upcomingText, /16:00–17:00 · Maths/);
  assert.match(upcomingText, /10:00–11:00 · Biology/);
  assert.doesNotMatch(upcomingText, /\d{4}-\d{2}-\d{2}/, 'Coming up must not show a raw ISO date');
  assert.equal((upcomingText.match(/16:00/g) || []).length, 1, 'the start time must appear once');
  assert.ok(!upcomingText.includes('· 16:00'), 'the start time must not repeat inside the detail line');
  const order = await upcoming.locator('strong').allTextContents();
  assert.deepEqual(order.slice(0, 2), ['Practice equations', 'Review cell transport']);
  const tools = page.locator('.today-study-actions');
  assert.match(await tools.innerText(), /study tools/i);
  assert.match(await tools.innerText(), /Ask the study coach/);
  assert.match(await tools.innerText(), /Review due questions/);
  const subjectPanel = page.locator('.today-subject-panel');
  assert.match(await subjectPanel.innerText(), /Biology/);
  assert.match(await subjectPanel.innerText(), /0 of 1 correct/);
  assert.match(await subjectPanel.innerText(), /1 due/);
  assert.match(await subjectPanel.innerText(), /1 missed/);
  const planPanel = page.locator('.today-plan-panel');
  assert.match(await planPanel.innerText(), /today’s plan/i);
  assert.match(await planPanel.innerText(), /Practice equations/);
  assert.match(await planPanel.innerText(), /16:00–17:00/);
  assert.match(await planPanel.innerText(), /Maths/);
  const reviews = page.locator('.today-review-panel');
  assert.match(await reviews.innerText(), /coming reviews/i);
  assert.match(await reviews.innerText(), /now/i);
  assert.match(await reviews.innerText(), /Biology/);
  const shelf = page.locator('.today-shelf-panel');
  assert.match(await shelf.innerText(), /study shelf/i);
  assert.match(await shelf.innerText(), /Everyday wonders/);
  assert.match(await shelf.innerText(), /books in the library/);
  assert.match(await page.locator('.today-asks').innerText(), /What to study next/);
  assert.match(await page.locator('.today-asks').innerText(), /Show my review schedule/);
  const studyPanel = page.locator('.today-panel', { hasText: 'Study progress' });
  assert.match(await studyPanel.innerText(), /1\s*due to review/i);
  const week = studyPanel.locator('.today-study-week');
  assert.match(await week.getAttribute('aria-label'), /Last 7 days: studied on/);
  assert.equal(await week.locator('.today-study-day').count(), 7);
  assert.equal(await week.locator('.today-study-day.is-active').count(), 1);
  assert.equal(await week.locator('.today-study-day.is-today').count(), 1);
  assert.match(await page.locator('.today-asks').innerText(), /Review due questions/);
  await upcoming.getByRole('button', { name: /Practice equations/ }).click();
  await page.locator('.page-schedule').waitFor();
});


test('skip link reaches the workspace and high contrast setting persists with keyboard help', async t => {
  const { page, button } = await launch(t);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('skip-link')), true);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'workspace');
  await page.locator('#settings-toggle').click();
  await page.locator('.settings-shortcuts summary').click();
  assert.match(await page.locator('.settings-shortcuts').innerText(), /Toggle Canvas/);
  await page.locator('#settings-contrast').selectOption('high');
  await button('Save settings').click();
  await page.waitForFunction(() => document.documentElement.dataset.orbitContrast === 'high');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--text').trim()), '#ffffff');
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  assert.equal(await page.locator('html').getAttribute('data-orbit-contrast'), 'high');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.settings')).contrast), 'high');
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-contrast').selectOption('standard');
  await button('Save settings').click();
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-orbit-contrast'));
});


test('Reader find-in-page highlights every match and cycles through them', async t => {
  const { page, enter, button } = await launch(t);
  await enter('#command-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  const find = page.getByLabel('Find in Reader');
  await find.fill('the');
  const status = page.locator('.orbit-reader-find-status');
  await page.waitForFunction(() => document.querySelector('.orbit-reader-find-status')?.textContent === '1 of 2');
  assert.equal(await status.innerText(), '1 of 2');
  await page.waitForFunction(() => CSS.highlights.get('orbit-reader-find')?.size === 2);
  await button('Next match').click();
  await page.waitForFunction(() => document.querySelector('.orbit-reader-find-status')?.textContent === '2 of 2');
  await button('Next match').click();
  await page.waitForFunction(() => document.querySelector('.orbit-reader-find-status')?.textContent === '1 of 2');
  await find.fill('zzzz');
  await page.waitForFunction(() => document.querySelector('.orbit-reader-find-status')?.textContent === 'No matches');
  assert.equal(await button('Next match').isDisabled(), true);
  await find.fill('');
  assert.equal(await status.innerText(), '');
});


test('Reader shows reading progress for the full document', async t => {
  const { page, enter, button } = await launch(t);
  await enter('#command-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  await page.locator('.orbit-reader-progress').waitFor();
  assert.equal(await page.locator('.orbit-reader-progress').getAttribute('role'), 'progressbar');
  assert.equal(await page.locator('.orbit-reader-progress').getAttribute('aria-valuenow'), '100');
  assert.equal(await page.locator('.orbit-reader-progress span').evaluate(node => node.style.width), '100%');
});


test('Alt+Shift+T reopens a closed source tab, re-fetches Reader text and the shortcuts help lists it', async t => {
  const { page, button, calls } = await launch(t);
  await page.locator('#settings-toggle').click();
  await page.locator('.settings-shortcuts summary').click();
  assert.match(await page.locator('.settings-shortcuts').innerText(), /Reopen a closed source tab/);
  await page.keyboard.press('Escape');
  await page.locator('#command-input').fill('example.com');
  await page.locator('#command-input').press('Enter');
  await page.locator('.orbit-remote-reader').waitFor();
  await page.locator('.orbit-source-tab').waitFor();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
  assert.deepEqual(calls, [{ url: 'https://example.com/' }]);
  await page.locator('.orbit-source-tab button[aria-label^="Close tab"]').click();
  await page.waitForFunction(() => !document.querySelector('.orbit-source-tab'));
  await page.keyboard.press('Alt+Shift+T');
  await page.locator('.orbit-source-tab').waitFor();
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
  assert.match(await page.locator('.orbit-source-tab').innerText(), /Example/);
  assert.match(await page.evaluate(() => localStorage.getItem('orbit.source-browser.v1')), /https:\/\/example\.com\//);
  // Reader text is never persisted, so the reopened tab fetches the page again.
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
  await page.locator('.orbit-reader-progress').waitFor();
  assert.equal(await page.locator('.orbit-reader-progress').getAttribute('role'), 'progressbar');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], { url: 'https://example.com/' });
});

test('search fixes common typos and finds saved offline readings', async t => {
  const { page } = await launch(t);
  const input = page.locator('#command-input');
  const menu = page.locator('#command-input-suggestions');
  await input.fill('How to transalte text');
  await menu.getByRole('option').first().waitFor();
  assert.equal(await menu.locator('[role=group]').first().getAttribute('aria-label'), 'Did you mean');
  const corrected = menu.getByRole('option').first();
  assert.match(await corrected.innerText(), /How to translate text/);
  assert.match(await corrected.innerText(), /Ask Turbo AI/);
  await input.press('Escape');

  await page.evaluate(() => localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([
    { url: 'https://example.com/leaf', title: 'Leaf energy', paragraphs: ['Photosynthesis converts light energy into chemical energy.'], savedAt: 1 },
  ])));
  await input.fill('photosynthesis');
  const reading = menu.getByRole('option', { name: /Leaf energy/ });
  await reading.waitFor();
  assert.match(await reading.innerText(), /Saved reading · example\.com/);
  await reading.click();
  await page.locator('.orbit-source-tab').waitFor();
  await page.waitForFunction(() => /Leaf energy|Example/.test(document.querySelector('.orbit-source-tab')?.textContent || ''));
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /Photosynthesis converts light energy/);
});

test('AI recalls saved chats across both chats and remembers preferences without a model', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  await page.evaluate(() => {
    localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({
      browse: 'auto', draft: '', workflow: 'auto', turns: [{
        id: 'turn-1', question: 'Explain photosynthesis in plants', workflow: 'auto', spaceId: 'study',
        result: { kind: 'digest', label: 'Turbo AI', heading: 'Photosynthesis', text: 'Photosynthesis converts light energy into chemical energy. Plants use chlorophyll.', sources: [] },
      }],
    }));
    localStorage.setItem('orbit.turbo.conversations.v1', JSON.stringify({
      threads: [{ id: 'train-thread', agent: 'general', provider: 'local', created: 1, updated: 5, messages: [
        { role: 'user', text: 'Plan a train trip to Paris' }, { role: 'assistant', text: 'Book train fares early for cheaper seats.' },
      ] }], active: 'train-thread', agent: 'general', provider: 'local',
    }));
  });
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#orbit-dashboard-query', 'What did I ask about photosynthesis?');
  const recall = page.locator('.orbit-agent-turn').last();
  await recall.locator('.or-kind-local').waitFor();
  assert.match(await recall.innerText(), /Explain photosynthesis in plants/);
  assert.match(await recall.innerText(), /light energy/);
  await enter('#orbit-dashboard-query', 'What were we talking about?');
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 3);
  assert.match(await page.locator('.orbit-agent-turn').last().innerText(), /Where you left off/);
  assert.match(await page.locator('.orbit-agent-turn').last().innerText(), /Explain photosynthesis/);

  await page.goto(page.url().split('#')[0] + '#turbo-ai');
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#turbo-input', 'Remember that I prefer short answers.');
  await page.locator('.turbo-message[data-role="assistant"]').last().getByText(/I’ll remember/).waitFor();
  await enter('#turbo-input', 'What do you remember?');
  await page.locator('.turbo-message[data-role="assistant"]').last().getByText(/Memory is on/).waitFor();
  assert.match(await page.locator('.turbo-message[data-role="assistant"]').last().innerText(), /short answers/);
  const memories = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.memory.v1')));
  assert.equal(memories.length, 1);
  assert.equal(memories[0].type, 'preference');
});

test('study notes offer a multiple-choice exam with real options and a typed fallback', async t => {
  const { page, enter, button } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', '@Study Photosynthesis');
  await page.locator('.or-kind-study').waitFor();
  const last = page.locator('.orbit-agent-turn').last();
  await last.getByRole('button', { name: 'Multiple-choice exam' }).click();
  const drill = last.locator('.or-drill');
  await drill.waitFor();
  const choices = drill.locator('.or-drill-choices button');
  assert.ok(await choices.count() >= 3, 'an exam question shows at least three real options');
  await button('Type answers').click();
  await drill.locator('input[aria-label="Missing word or number"]').waitFor();
  await button('Multiple choice').click();
  await choices.first().waitFor();
  for (let i = 0; i < 6; i += 1) {
    if (await last.locator('.or-drill-complete').count()) break;
    const count = await choices.count();
    assert.ok(count >= 3 && count <= 4);
    await choices.first().click();
    const status = drill.locator('.or-drill-actions [role=status]');
    await status.waitFor();
    assert.match(await status.innerText(), /Correct|Added to review/);
    assert.equal(await drill.locator('.or-drill-choices button[data-correct="true"]').count(), 1);
    assert.equal(await drill.locator('.or-drill-choices button[data-correct="true"]').isDisabled(), true);
    await drill.locator('.or-drill-actions button.or-primary').click();
    if (!(await last.locator('.or-drill-complete').count())) {
      await page.waitForFunction(() => {
        const active = document.activeElement;
        return active?.tagName === 'BUTTON' && Boolean(active.closest('.or-drill-choices'));
      });
    }
  }
  await last.locator('.or-drill-complete').waitFor();
  assert.match(await last.locator('.or-drill-complete h3').innerText(), /of \d+ correct/);
  const review = last.locator('.or-drill-review');
  assert.ok(await review.locator('li').count() >= 1, 'missed answers are listed at the end');
  assert.match(await review.innerText(), /Correct:/);
  assert.match(await review.innerText(), /You chose:|You revealed/);
  const progress = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.study-progress.v1')));
  assert.ok(progress.attempts >= 1);

  // A typed exam request reuses the cited article and opens the choices at once.
  await enter('#orbit-dashboard-query', 'Make a multiple-choice exam on Photosynthesis');
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 2);
  const typedExam = page.locator('.orbit-agent-turn').nth(1);
  await typedExam.locator('.or-drill-choices button').first().waitFor();
  assert.ok(await typedExam.locator('.or-drill-choices button').count() >= 3);
  assert.match(await typedExam.locator('.or-drill').innerText(), /RECALL · 1 OF/i);
});

test('settings can reset saved study progress after confirmation', async t => {
  const { page } = await launch(t);
  await page.evaluate(() => localStorage.setItem('orbit.study-progress.v1', JSON.stringify({
    version: 1, attempts: 2, correct: 1, days: [],
    subjects: { photosynthesis: { subject: 'Photosynthesis', attempts: 2, correct: 1, updated: 1, questions: {
      a: { question: 'Fill in the blank · Plants absorb ____.', answer: 'light', attempts: 1, correct: 0, wrong: 1, interval: 0, streak: 0, due: 1, lastSeen: 1 },
    } } },
  })));
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('#settings-toggle').click();
  const reset = page.locator('#clear-study-progress');
  await reset.scrollIntoViewIfNeeded();
  let nativeDialogs = 0;
  page.on('dialog', async dialog => { nativeDialogs += 1; await dialog.dismiss(); });
  await reset.click();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.study-progress.v1')).attempts), 2);
  assert.equal(await reset.innerText(), 'Confirm reset');
  assert.match(await page.locator('#study-progress-status').innerText(), /Notes, highlights and chats stay/);
  await page.locator('.today-progress-panel').waitFor();
  await reset.click();
  assert.equal(nativeDialogs, 0, 'the reset must not use a browser confirm');
  await page.waitForFunction(() => document.querySelector('.toast-message')?.textContent === 'Study progress was reset.');
  assert.equal(await page.locator('#settings-dialog[open]').count(), 0);
  assert.equal(await page.locator('.today-progress-panel').count(), 0, 'the Today page must drop the cleared progress');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.study-progress.v1')));
  assert.equal(stored.attempts, 0);
  assert.deepEqual(stored.subjects, {});
  assert.deepEqual(stored.days, []);
});

test('both chats explain what Orbit can do without a model or network call', async t => {
  const { page, enter, calls } = await launch(t, '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'What can you do?');
  const turn = page.locator('.orbit-agent-turn').last();
  await turn.locator('.or-kind-local').waitFor();
  const text = await turn.innerText();
  assert.match(text, /What Orbit can do/);
  assert.match(text, /Quiz me on photosynthesis/);
  assert.match(text, /255 to hex/);
  assert.match(text, /Export chat/);
  assert.equal(await turn.getByRole('button', { name: 'Summarize the last answer' }).count(), 0);
  assert.deepEqual(calls, []);

  await page.goto(page.url().split('#')[0] + '#turbo-ai');
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#turbo-input', 'What should I try?');
  const reply = page.locator('.turbo-message[data-role="assistant"]').last();
  await reply.getByText(/What Orbit can do/).waitFor();
  assert.match(await reply.innerText(), /atomic number of gold/);
  assert.deepEqual(calls, []);
});

test('study coach answers from real saved quiz progress on this device', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  await page.evaluate(() => {
    const now = new Date();
    const key = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    localStorage.setItem('orbit.pages', JSON.stringify({ planDays: {
      [key]: { title: 'Practice equations', subject: 'Maths', start: '16:00', end: '17:00', done: false },
    } }));
    localStorage.setItem('orbit.study-progress.v1', JSON.stringify({
    version: 1, attempts: 2, correct: 1, days: [],
    subjects: {
      photosynthesis: { subject: 'Photosynthesis', attempts: 2, correct: 1, updated: 1, questions: {
        a: { question: 'Fill in the blank · Plants absorb ____.', answer: 'light', attempts: 1, correct: 0, wrong: 1, interval: 0, streak: 0, due: 1, lastSeen: 1 },
        b: { question: 'Fill in the blank · Plants make ____.', answer: 'sugar', attempts: 1, correct: 1, wrong: 0, interval: 1, streak: 1, due: Date.now() + 86400000, lastSeen: 1 },
      } },
    },
  }));
  });
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#orbit-dashboard-query', 'What should I study next?');
  const turn = page.locator('.orbit-agent-turn').last();
  await turn.locator('.or-kind-local').waitFor();
  assert.match(await turn.innerText(), /Photosynthesis/);
  assert.match(await turn.innerText(), /50% correct/);
  assert.match(await turn.innerText(), /Review these first/);
  assert.match(await turn.innerText(), /Plants absorb ____/);
  await enter('#orbit-dashboard-query', 'How am I doing in Photosynthesis?');
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 2);
  const subject = page.locator('.orbit-agent-turn').nth(1);
  await subject.locator('.or-kind-local').waitFor();
  assert.match(await subject.innerText(), /Photosynthesis progress/);
  assert.match(await subject.innerText(), /50% correct across 2 answers/);
  await enter('#orbit-dashboard-query', 'Show my study progress');
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 3);
  const overview = page.locator('.orbit-agent-turn').nth(2);
  assert.match(await overview.innerText(), /Your study progress/);
  assert.match(await overview.innerText(), /Current streak/);
  assert.match(await overview.innerText(), /Review my due questions/);
  await overview.getByRole('button', { name: 'Review my due questions' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 4);
  const followUp = page.locator('.orbit-agent-turn').nth(3);
  await followUp.locator('.or-drill').waitFor();
  assert.match(await followUp.locator('.or-drill-question').innerText(), /Plants absorb/);
  await page.goto(page.url().split('#')[0] + '#orbit-dashboard');
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#orbit-dashboard-query', 'Show my review schedule');
  const schedule = page.locator('.orbit-agent-turn').last();
  await schedule.locator('.or-kind-local').waitFor();
  assert.match(await schedule.innerText(), /Review schedule/);
  assert.match(await schedule.innerText(), /Due now/);
  assert.match(await schedule.innerText(), /Photosynthesis/);
  const beforeTime = await page.locator('.orbit-agent-turn').count();
  await enter('#orbit-dashboard-query', 'How long will my review take?');
  await page.waitForFunction(count => document.querySelectorAll('.orbit-agent-turn').length === count, beforeTime + 1);
  const time = page.locator('.orbit-agent-turn').last();
  await time.locator('.or-kind-local').waitFor();
  assert.match(await time.innerText(), /Study time/);
  assert.match(await time.innerText(), /Today’s plan: 1 session · about 60 min/);
  assert.match(await time.innerText(), /Estimated review time: about 2 min for the next 7 days/);
  assert.match(await time.innerText(), /Review my due questions/);
});

test('review sessions quiz saved due and missed questions with sources', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  await page.evaluate(() => {
    const now = Date.now();
    const source = { id: 'wikipedia:1', title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=1',
      excerpt: 'Plants absorb light to convert carbon dioxide into sugars.' };
    localStorage.setItem('orbit.study-progress.v1', JSON.stringify({
      version: 1, attempts: 3, correct: 0, days: [],
      subjects: {
        photosynthesis: { subject: 'Photosynthesis', attempts: 2, correct: 0, updated: now, questions: {
          a: { question: 'Fill in the blank · Plants absorb ____.', answer: 'light', attempts: 1, correct: 0, wrong: 1, interval: 0, streak: 0, due: now - 1000, lastSeen: now - 1000, source },
          b: { question: 'Fill in the blank · Plants make ____.', answer: 'sugars', attempts: 1, correct: 0, wrong: 1, interval: 0, streak: 0, due: now - 1000, lastSeen: now - 1000 },
        } },
        mars: { subject: 'Mars', attempts: 1, correct: 0, updated: now, questions: {
          c: { question: 'Fill in the blank · Mars is the ____ planet.', answer: 'fourth', attempts: 1, correct: 0, wrong: 1, interval: 0, streak: 0, due: now - 1000, lastSeen: now - 1000 },
        } },
      },
    }));
  });
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#orbit-dashboard-query', 'Review my due questions');
  const turn = page.locator('.orbit-agent-turn').last();
  await turn.locator('.or-drill').waitFor();
  assert.match(await turn.locator('.or-drill header').innerText(), /1 OF 3/i);
  assert.match(await turn.locator('.or-drill-question').innerText(), /Plants absorb/);
  await turn.locator('input[aria-label="Missing word or number"]').fill('light');
  await turn.locator('input[aria-label="Missing word or number"]').press('Enter');
  assert.match(await turn.locator('.or-drill-actions [role=status]').innerText(), /Correct/);
  assert.match(await turn.locator('.or-drill-context').innerText(), /From the passage[\s\S]*Plants absorb light\./i);
  assert.match(await turn.locator('.or-drill-actions').innerText(), /Read passage/);
  const savedSource = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.study-progress.v1')).subjects.photosynthesis.questions.a.source);
  assert.equal(savedSource.url, 'https://en.wikipedia.org/?curid=1');
  await turn.locator('input[aria-label="Missing word or number"]').press('Enter');
  assert.match(await turn.locator('.or-drill header').innerText(), /2 OF 3/i);

  await enter('#orbit-dashboard-query', 'Make a multiple-choice quiz from my missed questions');
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 2);
  const exam = page.locator('.orbit-agent-turn').nth(1);
  await exam.locator('.or-drill-choices button').first().waitFor();
  assert.ok(await exam.locator('.or-drill-choices button').count() >= 3);
  assert.match(await exam.locator('.or-drill').innerText(), /RECALL · 1 OF 3/i);
});

test('dashboard exports the chat as Markdown and clears it only after confirmation', async t => {
  const { page, button } = await launch(t, '/#orbit-dashboard');
  await page.evaluate(() => localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({
    browse: 'auto', draft: '', workflow: 'auto', turns: [{
      id: 'turn-export', question: 'Explain photosynthesis', workflow: 'auto', spaceId: 'study',
      result: { kind: 'digest', label: 'Turbo AI', text: 'Plants convert light energy into chemical energy.', sources: [
        { id: 'wikipedia:1', title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=1', excerpt: 'Plants absorb light.' },
      ] },
    }],
  })));
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('.orbit-agent-turn').waitFor();
  const downloadPromise = page.waitForEvent('download');
  await button('Export chat').click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^orbit-chat-\d{4}-\d{2}-\d{2}\.md$/);
  const text = await readFile(await download.path(), 'utf8');
  assert.match(text, /# Orbit chat/);
  assert.match(text, /## 1\. Explain photosynthesis/);
  assert.match(text, /Plants convert light energy into chemical energy\./);
  assert.match(text, /- \[Photosynthesis\]\(https:\/\/en\.wikipedia\.org\/\?curid=1\)/);

  await button('Clear chat').click();
  assert.equal(await page.locator('.orbit-agent-turn').count(), 1);
  await page.locator('.orbit-agent-confirm').getByRole('button', { name: 'Clear chat' }).click();
  await page.waitForFunction(() => !document.querySelector('.orbit-agent-turn'));
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1') || '{}').turns?.length === 0);
  assert.equal(await page.getByRole('button', { name: 'Export chat' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Clear chat' }).count(), 0);
});

test('Ask Turbo AI recalls saved Reader highlights and notes on this device', async t => {
  const { page, calls, enter } = await launch(t, '/#orbit-dashboard');
  await page.evaluate(() => localStorage.setItem('orbit.reader-highlights.v1', JSON.stringify([
    { id: 'hl-11111111-1111-1111-1111-111111111111', url: 'https://example.com/', title: 'Example', quote: 'The next section is about the atmosphere.', note: 'Review for quiz', createdAt: 1 },
    { id: 'hl-22222222-2222-2222-2222-222222222222', url: 'https://example.org/cells', title: 'Cell guide', quote: 'Cells need energy to grow.', note: '', createdAt: 2 },
  ])));
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#orbit-dashboard-query', 'What do my highlights say about atmosphere?');
  const topic = page.locator('.orbit-agent-turn').last();
  await topic.locator('.or-kind-local').waitFor();
  assert.match(await topic.innerText(), /Highlights about “atmosphere”/);
  assert.match(await topic.innerText(), /Review for quiz/);
  assert.match(await topic.innerText(), /Example/);
  assert.doesNotMatch(await topic.innerText(), /Cells need energy/);
  await enter('#orbit-dashboard-query', 'Show my highlights');
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 2);
  const all = page.locator('.orbit-agent-turn').last();
  await all.locator('.or-kind-local').waitFor();
  assert.match(await all.innerText(), /2 highlights saved on this device/);
  assert.match(await all.innerText(), /Cells need energy/);
  assert.deepEqual(calls, []);
});

test('Ask Turbo AI builds an interactive quiz from saved Reader highlights', async t => {
  const { page, calls, enter } = await launch(t, '/#orbit-dashboard');
  await page.evaluate(() => localStorage.setItem('orbit.reader-highlights.v1', JSON.stringify([
    { id: 'hl-33333333-3333-3333-3333-333333333333', url: 'https://example.com/', title: 'Example', quote: 'The next section is about the atmosphere.', note: 'Review for quiz', createdAt: 1 },
    { id: 'hl-44444444-4444-4444-4444-444444444444', url: 'https://example.org/cells', title: 'Cell guide', quote: 'Cells need energy to grow.', note: '', createdAt: 2 },
  ])));
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#orbit-dashboard-query', 'Quiz me on my highlights about atmosphere');
  const turn = page.locator('.orbit-agent-turn').last();
  await turn.locator('.or-drill').waitFor();
  assert.match(await turn.locator('.or-drill header').innerText(), /1 OF 1/i);
  assert.match(await turn.locator('.or-drill-question').innerText(), /The next section is about the ____\./);
  await turn.locator('input[aria-label="Missing word or number"]').fill('atmosphere');
  await turn.locator('input[aria-label="Missing word or number"]').press('Enter');
  assert.match(await turn.locator('.or-drill-actions [role=status]').innerText(), /Correct/);
  assert.match(await turn.locator('.or-drill-context').innerText(), /The next section is about the atmosphere\./);
  await turn.locator('input[aria-label="Missing word or number"]').press('Enter');
  await turn.locator('.or-drill-complete').waitFor();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.study-progress.v1')).subjects['highlights-atmosphere']?.attempts);
  assert.equal(saved, 1);
  assert.deepEqual(calls, []);
});

test('Study tab suggests a next step from real data and quizzes saved notes', async t => {
  const { page, calls } = await launch(t);
  await page.evaluate(() => {
    localStorage.setItem('orbit.pages', JSON.stringify({ planDays: {} }));
    localStorage.setItem('orbit.answer-notes.v1', JSON.stringify([{
      id: 'note-11111111-1111-1111-1111-111111111111', spaceId: 'study', category: 'answer-note',
      url: 'orbit://study/note-11111111-1111-1111-1111-111111111111', title: 'Cell guide',
      text: 'Cells need energy to grow and divide. Mitochondria release energy from glucose.', folder: 'Biology',
      tags: ['revision'], createdAt: 1, updatedAt: 1,
    }]));
  });
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('[data-space="study"]').click();
  await page.locator('.dashboard[data-today-space="study"]').waitFor();
  const focus = page.locator('.today-focus');
  await focus.waitFor();
  assert.match(await focus.innerText(), /NEXT STEP/i);
  assert.match(await focus.innerText(), /Quiz yourself on your notes/);
  assert.match(await focus.innerText(), /1 saved note/);
  const tools = page.locator('.today-study-actions');
  assert.match(await tools.innerText(), /Quiz my notes/);
  assert.match(await tools.innerText(), /Quiz my highlights/);
  await focus.getByRole('button', { name: /Start quiz/ }).click();
  const turn = page.locator('.orbit-agent-turn').last();
  await turn.locator('.or-drill').waitFor();
  assert.match(await turn.locator('.or-drill-question').innerText(), /Cells need ____ to grow and divide\./);
  await turn.locator('input[aria-label="Missing word or number"]').fill('wrong');
  await turn.locator('input[aria-label="Missing word or number"]').press('Enter');
  assert.match(await turn.locator('.or-drill-actions [role=status]').innerText(), /Added to review/);
  assert.match(await turn.locator('.or-drill-context').innerText(), /Cells need energy to grow and divide\./);
  await turn.locator('.or-drill-actions').getByRole('button', { name: /Read passage/ }).click();
  await page.locator('.note-studio').waitFor();
  assert.match(await page.getByRole('textbox', { name: 'Note title', exact: true }).inputValue(), /Cell guide/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.study-progress.v1')).subjects['notes-cell-guide']);
  assert.equal(saved.attempts, 1);
  assert.equal(saved.questions ? Object.keys(saved.questions).length : 0, 1);
  assert.deepEqual(calls, []);
  await page.goto(page.url().split('#')[0]);
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('[data-space="study"]').click();
  await page.locator('.visual-tab', { hasText: 'Orbit Today' }).click();
  await page.locator('.dashboard[data-today-space="study"]').waitFor();
  assert.match(await page.locator('.today-focus').innerText(), /Clear 1 due review/);
  assert.match(await page.locator('.today-focus').innerText(), /In Notes: Cell guide/);
});

test('Ask Turbo AI explains a saved mistake from the saved passage and retries it', async t => {
  const { page, calls, enter } = await launch(t, '/#orbit-dashboard');
  const now = Date.now();
  await page.evaluate(time => {
    localStorage.setItem('orbit.study-progress.v1', JSON.stringify({ version: 1, attempts: 1, correct: 0, days: ['2026-12-19'],
      subjects: { biology: { subject: 'Biology', attempts: 1, correct: 0, updated: time, questions: {
        'quiz-one': { question: 'Fill in the blank · Cells need ____ to make energy.', answer: 'glucose', attempts: 1, correct: 0, wrong: 1,
          interval: 0, streak: 0, due: time, lastSeen: time, sourceId: 'https://example.com/cells',
          source: { id: 'https://example.com/cells', title: 'Cell energy', url: 'https://example.com/cells',
            excerpt: 'Cells need glucose to make energy during respiration. Glucose is a simple sugar.' } },
      } } } }));
  }, now);
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.goto(page.url().split('#')[0]);
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('[data-space="study"]').click();
  await page.locator('.dashboard[data-today-space="study"]').waitFor();
  assert.match(await page.locator('.today-study-actions').innerText(), /Explain a mistake/);
  assert.equal(await page.locator('.today-subject-practice[aria-label="Practice Biology"]').count(), 1);
  await page.goto(page.url().split('#')[0] + '#orbit-dashboard');
  await page.locator('.shell').waitFor({ state: 'attached' });
  await enter('#orbit-dashboard-query', 'Explain my mistake');
  const turn = page.locator('.orbit-agent-turn').last();
  await turn.getByRole('button', { name: /Start quiz/ }).waitFor();
  const text = await turn.innerText();
  assert.match(text, /Why you missed this · Biology/);
  assert.match(text, /Correct answer: glucose/);
  assert.match(text, /From Cell energy: “Cells need glucose to make energy during respiration\.”/);
  await turn.getByRole('button', { name: /Start quiz/ }).click();
  await turn.locator('.or-drill').waitFor();
  assert.match(await turn.locator('.or-drill-question').innerText(), /Cells need ____ to make energy\./);
  await turn.locator('input[aria-label="Missing word or number"]').fill('glucose');
  await turn.locator('input[aria-label="Missing word or number"]').press('Enter');
  assert.match(await turn.locator('.or-drill-actions [role=status]').innerText(), /Correct/);
  assert.match(await turn.locator('.or-drill-context').innerText(), /Cells need glucose to make energy\./);
  await turn.locator('input[aria-label="Missing word or number"]').press('Enter');
  await turn.locator('.or-drill-complete').waitFor();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.study-progress.v1')).subjects.biology);
  assert.equal(saved.attempts, 2);
  assert.equal(saved.correct, 1);
  assert.ok(Object.values(saved.questions).some(item => item.question === 'Fill in the blank · Cells need ____ to make energy.' && item.correct === 1));
  assert.deepEqual(calls, []);
});

test('Study tab shows a real weekly report and Ask Turbo AI reads saved notes', async t => {
  const { page, calls, enter } = await launch(t, '/#orbit-dashboard');
  await page.evaluate(() => {
    const now = new Date();
    const key = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
    const time = now.getTime();
    localStorage.setItem('orbit.study-progress.v1', JSON.stringify({ version: 1, attempts: 2, correct: 1, days: [key],
      daily: { [key]: { attempts: 2, correct: 1 } },
      subjects: { biology: { subject: 'Biology', attempts: 2, correct: 1, updated: time, daily: { [key]: { attempts: 2, correct: 1 } }, questions: {
        'quiz-one': { question: 'Fill in the blank · Cells need ____ to make energy.', answer: 'glucose', attempts: 2, correct: 1, wrong: 1,
          interval: 1, streak: 1, due: time + 86400000, lastSeen: time },
      } } } }));
    localStorage.setItem('orbit.answer-notes.v1', JSON.stringify([
      { id: 'note-11111111-1111-1111-1111-111111111111', spaceId: 'study', category: 'answer-note', title: 'Cell guide',
        text: 'Mitochondria release energy from glucose in the cell. Cells also need oxygen to grow.', folder: 'Biology', tags: [], createdAt: 1, updatedAt: 2 },
      { id: 'note-22222222-2222-2222-2222-222222222222', spaceId: 'study', category: 'answer-note', title: 'Rates guide',
        text: 'A catalyst lowers the activation energy of a reaction. Heat also speeds up reactions.', folder: 'Chemistry', tags: [], createdAt: 2, updatedAt: 3 },
    ]));
  });
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.goto(page.url().split('#')[0]);
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('[data-space="study"]').click();
  await page.locator('.dashboard[data-today-space="study"]').waitFor();
  const report = page.locator('.today-report-panel');
  await report.waitFor();
  const reportText = await report.innerText();
  assert.match(reportText, /THIS WEEK/i);
  assert.match(reportText, /2[\s\S]*ANSWERS/i);
  assert.match(reportText, /50%/);
  assert.match(reportText, /1\/7/);
  assert.match(reportText, /Strongest: Biology 50%/);
  assert.match(await page.locator('.today-study-actions').innerText(), /Study report/);
  assert.match(await page.locator('.today-study-actions').innerText(), /Search my notes/);
  await report.getByRole('button', { name: /Open weekly report/ }).click();
  const weekTurn = page.locator('.orbit-agent-turn').last();
  await weekTurn.locator('.or-kind-local').waitFor();
  assert.match(await weekTurn.innerText(), /This week in study/);
  assert.match(await weekTurn.innerText(), /2 answers · 50% correct/);
  await enter('#orbit-dashboard-query', 'What do my notes say about mitochondria?');
  await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length === 2);
  const notesTurn = page.locator('.orbit-agent-turn').last();
  await notesTurn.locator('.or-kind-local').waitFor();
  const noteText = await notesTurn.innerText();
  assert.match(noteText, /From your notes: “mitochondria”/);
  assert.match(noteText, /Mitochondria release energy from glucose in the cell\./);
  assert.doesNotMatch(noteText, /A catalyst lowers/);
  assert.deepEqual(calls, []);
});

test('Study Today panels fit a phone with a long plan title and detail', async t => {
  const { page } = await launch(t);
  await page.evaluate(() => {
    const now = new Date();
    const key = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    localStorage.setItem('orbit.pages', JSON.stringify({ planDays: {
      [key]: { title: 'A very long plan title for the day that should wrap cleanly', subject: 'Biology and chemistry revision',
        start: '09:00', end: '10:00', note: 'Bring the full textbook and review notes for every chapter', done: false },
    } }));
  });
  await page.reload();
  await page.locator('.shell').waitFor({ state: 'attached' });
  await page.locator('[data-space="study"]').click();
  await page.locator('.dashboard[data-today-space="study"]').waitFor();
  await page.locator('.today-upcoming-list').waitFor();
  const upcomingText = await page.locator('.today-upcoming-list').innerText();
  assert.match(upcomingText, /A very long plan title/);
  assert.match(upcomingText, /09:00–10:00 · Biology and chemistry revision · Bring the full textbook and review notes for every chapter/);
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const fit = await page.evaluate(() => {
      const workspace = document.querySelector('#workspace');
      const panels = [...document.querySelectorAll('.today-panel')];
      const right = workspace.getBoundingClientRect().right;
      return {
        workspaceOverflow: workspace.scrollWidth - workspace.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - innerWidth,
        outside: panels.filter(panel => panel.getBoundingClientRect().right > right + 1).length,
        minWidth: Math.min(...panels.map(panel => Math.round(panel.getBoundingClientRect().width))),
      };
    });
    assert.equal(fit.workspaceOverflow <= 0, true, width + 'px workspace overflows: ' + JSON.stringify(fit));
    assert.equal(fit.pageOverflow <= 0, true, width + 'px page overflows: ' + JSON.stringify(fit));
    assert.equal(fit.outside, 0, width + 'px panels leave the workspace: ' + JSON.stringify(fit));
    assert.equal(fit.minWidth >= width - 90, true, width + 'px panels collapsed: ' + JSON.stringify(fit));
  }
});

test('Settings refreshes storage sizes and drops cancelled edits', async t => {
  const { page } = await launch(t);
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-name').fill('Not saved');
  await page.locator('#settings-accent').selectOption('ocean');
  await page.locator('#settings-mood').selectOption('calm');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#settings-dialog[open]').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.settings')), null, 'Cancel must not save settings');
  await page.locator('#settings-toggle').click();
  assert.equal(await page.locator('#settings-name').inputValue(), '');
  assert.equal(await page.locator('#settings-accent').inputValue(), 'ember');
  assert.equal(await page.locator('#settings-mood').inputValue(), 'space');
  await page.keyboard.press('Escape');

  const note = { id: 'note-11111111-1111-1111-1111-111111111111', spaceId: 'home', category: 'answer-note', title: 'Big note',
    text: 'word '.repeat(1200), folder: '', tags: [], createdAt: 1, updatedAt: 2, origin: 'user' };
  await page.evaluate(value => localStorage.setItem('orbit.answer-notes.v1', JSON.stringify([value])), note);
  await page.locator('#settings-toggle').click();
  const panel = page.locator('#device-data');
  await panel.locator('summary').click();
  const row = panel.locator('li', { hasText: 'Notes and saved answers' });
  await row.waitFor();
  assert.match(await row.innerText(), /KB/);
  assert.match(await panel.locator('p').first().innerText(), /Orbit keeps [\d.]+ KB of saved items/);

  const reset = page.locator('#clear-study-progress');
  await reset.scrollIntoViewIfNeeded();
  await page.clock.install();
  await reset.click();
  assert.match(await page.locator('#study-progress-status').innerText(), /Press Confirm reset to continue/);
  await page.clock.fastForward(10000);
  assert.equal(await reset.innerText(), 'Reset study progress');
  assert.equal(await page.locator('#study-progress-status').innerText(), '', 'the confirm warning must clear when its window ends');
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'orbit.study-progress.v1') throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await reset.click();
  await reset.click();
  assert.equal(await page.locator('#study-progress-status').innerText(), 'This browser could not reset study progress.');
  await page.keyboard.press('Escape');
  await page.locator('#settings-toggle').click();
  await reset.scrollIntoViewIfNeeded();
  assert.equal(await page.locator('#study-progress-status').innerText(), '', 'a failed-reset message must clear on reopen');
});

test('Reader Save offline reports when browser storage is full', async t => {
  const { page, enter, button } = await launch(t);
  await enter('#command-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'orbit.saved-readings.v1') throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await button('Save offline').click();
  await page.locator('.orbit-reader-highlight-status').getByText('This browser could not save the page offline. Storage may be full.').waitFor();
  assert.equal(await page.locator('.orbit-save-offline').getAttribute('aria-pressed'), 'false');
  assert.equal(await button('Save offline').count(), 1, 'the button must not claim the page is saved');
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.saved-readings.v1')), null);
});

test('screen sharing explains when the site policy blocks capture', async t => {
  const { page } = await launch(t, '/#turbo-ai', { init: () => {
    Object.defineProperty(document, 'featurePolicy', {
      configurable: true,
      get: () => ({ allowsFeature: name => name !== 'display-capture' }),
    });
  } });
  await page.locator('.turbo-main').waitFor();
  await page.locator('#turbo-screen').click();
  await page.locator('#turbo-screen-dialog[open]').waitFor();
  assert.equal(await page.locator('#turbo-screen-start').isDisabled(), true, 'blocked capture must not be offered');
  assert.match(await page.locator('.turbo-screen-status').innerText(),
    /Live screen sharing is unavailable here\. Choose a screenshot to read instead\./);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'turbo-screen-close');
});

test('local commands stay on this device in an online standalone chat', async t => {
  const { page, enter } = await launch(t, '/#turbo-ai', { init: mockTurboCloud });
  await page.locator('.turbo-provider').waitFor({ state: 'visible' });
  await page.locator('#turbo-provider-select').selectOption('groq');
  await page.locator('#turbo-access').click();
  await page.locator('#turbo-access-code').fill('local-test-access-code-123456');
  await page.getByRole('button', { name: 'Use access code' }).click();
  await page.waitForFunction(() => !document.querySelector('.turbo-access-dialog').open);
  const assistant = page.locator('.turbo-message[data-role="assistant"]');
  const posts = () => page.evaluate(() => window.__turboCalls.filter(call => call.method === 'POST'));

  await enter('#turbo-input', 'What is 12 × 7?');
  await assistant.last().getByText('84').waitFor();
  await enter('#turbo-input', 'Remember that I prefer short answers with examples.');
  await assistant.last().getByText(/I’ll remember/).waitFor();
  await enter('#turbo-input', 'What do you remember?');
  await assistant.last().getByText(/short answers with examples/).waitFor();
  await enter('#turbo-input', 'Show my study progress');
  await page.waitForFunction(() => document.querySelectorAll('.turbo-message[data-role="assistant"]').length === 4);
  assert.match(await assistant.last().innerText(), /No quiz answers are saved/);
  assert.deepEqual(await posts(), [], 'deterministic commands must not call the online provider');
  const memories = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.memory.v1')));
  assert.equal(memories.length, 1, 'a memory command saves in online mode too');
  assert.equal(memories[0].text, 'I prefer short answers with examples.');

  await page.evaluate(() => { window.__turboSlow = false; });
  await enter('#turbo-input', 'Explain tides briefly.');
  await assistant.last().getByText('Second reply.').waitFor();
  const calls = await posts();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.messages.length, 1);
  assert.equal(calls[0].body.messages[0].role, 'user');
  assert.match(calls[0].body.messages[0].content, /^Explain tides briefly\./);
  assert.doesNotMatch(calls[0].body.messages[0].content, /short answers|\b84\b|No quiz|study progress/i,
    'local answers and prompts must not enter the online context');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.turbo.conversations.v1')));
  assert.equal(stored.threads.length, 1);
  assert.deepEqual(stored.threads[0].messages.map(message => message.text), ['Explain tides briefly.', 'Second reply.'],
    'local answers inside an online chat are not saved to disk');
  assert.equal(stored.threads[0].messages.some(message => message.local), false);
});

test('Stop restores the prompt in an online standalone reply and blocks stranded requests', async t => {
  const { page, enter } = await launch(t, '/#turbo-ai', { init: mockTurboCloud });
  await page.locator('.turbo-provider').waitFor({ state: 'visible' });
  await page.locator('#turbo-provider-select').selectOption('groq');
  await page.locator('#turbo-access').click();
  await page.locator('#turbo-access-code').fill('local-test-access-code-123456');
  await page.getByRole('button', { name: 'Use access code' }).click();
  await page.waitForFunction(() => !document.querySelector('.turbo-access-dialog').open);
  await enter('#turbo-input', 'Slow hosted question');
  await page.waitForFunction(() => document.querySelector('#turbo-stream')?.textContent === 'Partial chunk.');
  assert.equal(await page.locator('#turbo-new').isDisabled(), true, 'New chat must not strand a running reply');
  assert.equal(await page.locator('#turbo-agent').isDisabled(), true);
  assert.equal(await page.locator('#turbo-send').getAttribute('aria-label'), 'Stop reply');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('orbit:turbo-agent', { detail: 'search' })));
  await page.waitForFunction(() => document.querySelector('.toast-message')?.textContent === 'Stop the current reply before starting another chat.');
  assert.equal(await page.locator('#turbo-agent').inputValue(), 'general');
  assert.equal(await page.locator('#turbo-send').getAttribute('aria-label'), 'Stop reply');

  await page.locator('#turbo-send').click();
  await page.waitForFunction(() => document.querySelector('#turbo-input').value === 'Slow hosted question');
  assert.equal(await page.locator('.turbo-message').count(), 0, 'a stopped partial reply must not be saved');
  assert.equal(await page.locator('#turbo-new').isDisabled(), false);
  assert.equal(await page.locator('#turbo-agent').isDisabled(), false);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.turbo.conversations.v1') || 'null')?.threads?.length ?? 0), 0);

  await page.evaluate(() => { window.__turboSlow = false; });
  await enter('#turbo-input', 'Second hosted question');
  await page.locator('.turbo-message[data-role="assistant"]').last().getByText('Second reply.').waitFor();
  assert.equal(await page.locator('.turbo-message[data-role="assistant"]').count(), 1);
  const posts = await page.evaluate(() => window.__turboCalls.filter(call => call.method === 'POST'));
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1].body.messages, [{ role: 'user', content: 'Second hosted question' }]);
});

test('private commands never become drafts, chat history, recalled text or exports', async t => {
  const { page, enter, calls } = await launch(t, '/#turbo-ai');
  const storedIn = marker => page.evaluate(value => [localStorage, sessionStorage].flatMap(storage =>
    Object.keys(storage).filter(key => storage[key].includes(value))), marker);
  const chat = page.locator('#turbo-input');
  const assistant = page.locator('.turbo-message[data-role="assistant"]');
  const blocked = 'Remember that my password is DemoInput677';
  await chat.fill(blocked);
  assert.deepEqual(await storedIn('DemoInput677'), []);
  await chat.press('Enter');
  await page.getByText(/For privacy, remove passwords/).first().waitFor();
  assert.deepEqual(await storedIn('DemoInput677'), []);
  const ask = async text => {
    const count = await assistant.count();
    await enter('#turbo-input', text);
    await assistant.nth(count).waitFor();
    return assistant.nth(count).innerText();
  };
  await ask('What is 12 × 7?');
  await ask('What is 13 × 9?');
  await ask('Remember that I am learning the oboe this month.');
  assert.deepEqual(await storedIn('oboe'), ['orbit.memory.v1']);
  assert.match(await ask('What do you remember?'), /oboe/);
  assert.match(await ask('Forget about oboe'), /Removed 1 memory/);
  assert.deepEqual(await storedIn('oboe'), []);
  assert.match(await ask('What were we talking about?'), /13 × 9/);
  assert.deepEqual(await storedIn('What were we talking about?'), []);
  const download = page.waitForEvent('download');
  await page.locator('#turbo-export').click();
  const text = await readFile(await (await download).path(), 'utf8');
  assert.doesNotMatch(text, /oboe|DemoInput677|What were we talking/);
  assert.match(text, /13 × 9/);
  await page.reload();
  await assistant.nth(1).waitFor();
  assert.equal(await assistant.count(), 2);

  await page.goto(origin + '/#orbit-dashboard');
  const field = page.locator('#orbit-dashboard-query');
  await field.fill(blocked);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.deepEqual(await storedIn('DemoInput677'), []);
  await field.press('Enter');
  await page.locator('.orbit-agent-notice').filter({ hasText: /For privacy/ }).waitFor();
  assert.deepEqual(await storedIn('DemoInput677'), []);
  assert.deepEqual(calls, []);
});

test('memory controls and errors remain reachable on a small phone with full storage', async t => {
  const { page, button } = await launch(t, '/#orbit-dashboard', { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  await page.locator('.orbit-memory-open').click();
  const modal = page.getByRole('dialog', { name: 'Memory settings' });
  const input = modal.getByLabel('New memory');
  const status = modal.getByRole('status');
  await input.fill('Example number 4111 1111 1111 1111');
  await button('Add').click();
  assert.match(await status.innerText(), /For privacy/);
  for (const memory of ['I prefer short answers', 'I am learning chemistry', 'My project is a garden']) {
    await input.fill(memory);
    await modal.getByRole('button', { name: 'Add', exact: true }).click();
  }
  assert.equal(await modal.locator('article').count(), 3);
  const toggle = modal.getByRole('checkbox');
  await toggle.uncheck();
  assert.equal(await toggle.isChecked(), false);
  await toggle.check();
  await page.evaluate(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('orbit.memory')) throw new DOMException('Full', 'QuotaExceededError');
      put.call(this, key, value);
    };
  });
  await toggle.click();
  assert.equal(await toggle.isChecked(), true);
  assert.match(await status.innerText(), /Could not change/);
  await modal.locator('article').last().getByRole('button', { name: 'Delete' }).tap();
  assert.match(await status.innerText(), /Could not delete this memory/);
  await button('Delete all').tap();
  await button('Delete all memories').tap();
  assert.match(await status.innerText(), /Could not delete all/);
  assert.equal(await modal.locator('article').count(), 3);
  await page.setViewportSize({ width: 568, height: 320 });
  await modal.locator('article').last().getByRole('button', { name: 'Edit' }).tap();
  await modal.getByLabel('Edit memory').fill('I prefer examples');
  await modal.getByRole('button', { name: 'Save', exact: true }).tap();
  assert.match(await status.innerText(), /could not update/);
  assert.ok(await modal.evaluate(element => element.scrollWidth <= element.clientWidth));
});

test('a note refresh cannot replace the last tab opened through search in another window', async t => {
  const { page, enter, calls } = await launch(t);
  const editor = await page.context().newPage();
  await editor.goto(origin);
  await editor.getByRole('button', { name: 'New note', exact: true }).click();
  await editor.locator('#note-title').fill('Window one');
  await editor.getByRole('button', { name: 'Create note', exact: true }).click();
  await editor.locator('.note-studio').waitFor();

  await enter('#hero-search-input', 'Little observations');
  await page.locator('.page-journal').waitFor();
  const navigation = () => page.evaluate(() => ['orbit.navigation', 'orbit.tabs'].map(key => localStorage.getItem(key)));
  const selected = await navigation();
  await editor.getByRole('textbox', { name: 'Note title', exact: true }).fill('A better title');
  await editor.locator('[data-note-tags]').click();
  await editor.locator('.visual-tab').filter({ hasText: 'A better title' }).waitFor();
  assert.deepEqual(await navigation(), selected);
  await page.reload();
  await page.locator('.page-journal').waitFor();
  assert.deepEqual(calls, []);
});

test('two Orbit tabs keep independent notes and a stale edit cannot replace a newer one', async t => {
  const { page } = await launch(t);
  const other = await page.context().newPage();
  await other.goto(origin);
  await other.locator('.shell').waitFor();
  const add = async (target, title) => {
    await target.getByRole('button', { name: 'New note', exact: true }).click();
    await target.locator('#note-title').fill(title);
    await target.getByRole('button', { name: 'Create note', exact: true }).click();
    await target.locator('.note-studio').waitFor();
  };
  const edit = async (target, text) => {
    await target.getByRole('textbox', { name: 'Note text' }).fill(text);
    await target.locator('[data-note-tags]').click();
  };
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1')));
  await add(page, 'Title only');
  await add(other, 'In another tab');
  // Let the first window refresh its sidebar before checking shared navigation.
  await page.locator('.visual-tab').filter({ hasText: 'In another tab' }).waitFor();
  assert.equal(await page.locator('.ns-heading strong').innerText(), 'Title only');
  assert.deepEqual((await stored()).map(item => item.title), ['Title only', 'In another tab']);
  await page.reload();
  await page.locator('.note-studio .ns-heading strong').filter({ hasText: 'In another tab' }).waitFor();
  const long = 'Details '.repeat(3000) + 'Preserve the end.';
  // Keep real, overlapping edits. A clean window should accept a newer
  // version instead of treating an intentional later edit as a conflict.
  await edit(other, 'From the other window');
  const localEditor = page.getByRole('textbox', { name: 'Note text' });
  await page.waitForFunction(() => document.querySelector('[aria-label="Note text"]').value === 'From the other window');
  await localEditor.fill('Keep this conflict copy');
  await edit(other, long);
  assert.equal((await stored())[1].text, long);
  assert.equal((await stored())[1].searchText, undefined);
  await page.locator('.ns-message[role=status]').filter({ hasText: /Another tab changed/ }).waitFor();
  assert.equal((await stored())[1].text, long);
  assert.equal(await page.getByRole('textbox', { name: 'Note text' }).inputValue(), 'Keep this conflict copy');
  await page.locator('#settings-toggle').click();
  const download = page.waitForEvent('download');
  await page.locator('#export-notes').click();
  const bytes = await readFile(await (await download).path());
  assert.deepEqual(JSON.parse(bytes.toString()).notes.map(note => note.text), ['', long, 'Keep this conflict copy']);
  await other.close();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Discard edits and reload' }).click();
  assert.equal(await localEditor.inputValue(), long);

  // Restore the file using the actual import control in an empty test notebook.
  await page.evaluate(() => localStorage.removeItem('orbit.answer-notes.v1'));
  await page.reload();
  await page.locator('#settings-toggle').click();
  const restore = () => page.locator('#import-notes-file').setInputFiles({
    name: 'orbit-notes.json', mimeType: 'application/json', buffer: bytes,
  });
  await restore();
  await page.locator('#settings-dialog[open]').waitFor({ state: 'detached' });
  assert.deepEqual((await stored()).map(item => item.text), ['', long, 'Keep this conflict copy']);
  await page.locator('#settings-toggle').click();
  await restore();
  await page.locator('#notes-backup-status').filter({ hasText: /No new notes/ }).waitFor();
  assert.equal((await stored()).length, 3);
});

test('a late saved-reading match opens the exact passage offline even over an existing web tab', async t => {
  const { page, calls, button } = await launch(t);
  await page.evaluate(() => {
    const paragraphs = Array.from({ length: 78 }, (_, i) => i === 72
      ? 'In the café a sapphire telescope stood by the window.'
      : 'Section ' + i + '. ' + 'A story about the night sky. '.repeat(32));
    localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([{
      url: 'https://example.com/saved', title: 'Night sky', paragraphs, savedAt: Date.now(),
    }]));
  });
  const find = async () => {
    await page.locator('#command-input').fill('cafe a sapphire telescope');
    await page.locator('#command-input-suggestions').getByRole('option', { name: /Night sky.*Saved reading/ }).click();
    await page.waitForFunction(() => document.querySelector('.orbit-remote-reader')?.scrollTop > 100 &&
      CSS.highlights.get('orbit-reader-hit')?.values().next().value.toString() === 'café a sapphire telescope');
    assert.match(await page.locator('.orbit-remote-reader').innerText(), /sapphire telescope/);
  };
  await find();
  assert.equal(calls.length, 0);
  await button('Web page').click();
  await button('Refresh page').waitFor();
  assert.equal(calls.length, 1);
  await page.context().setOffline(true);
  await find();
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
  assert.equal(calls.length, 1);
});

test('short phones can switch between a saved passage and chat without hiding the answer or losing a draft', async t => {
  const { page, button, calls, enter } = await launch(t, '/', { viewport: { width: 568, height: 320 }, hasTouch: true });
  await page.evaluate(() => {
    const paragraphs = Array.from({ length: 78 }, (_, i) => i === 73
      ? 'Sapphire telescope by the apple trees.' : 'Chapter ' + i + '. ' + 'The garden guide. '.repeat(29));
    localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([{
      url: 'https://example.org/guide', title: 'Garden guide', paragraphs,
    }]));
  });
  await page.locator('#command-input').fill('sapphire telescope');
  await page.getByRole('option', { name: /Garden guide.*Saved reading/ }).click();
  const reader = page.locator('.orbit-remote-reader');
  await page.waitForFunction(() => document.querySelector('.orbit-remote-reader')?.scrollTop > 100);
  const offset = await reader.evaluate(el => el.scrollTop);
  const article = await reader.boundingBox();
  assert.ok(article.height > 140);
  const progress = await page.getByRole('progressbar', { name: 'Reading progress' }).boundingBox();
  assert.ok(Math.abs(progress.y - article.y) <= 1, 'progress must stay at the edge instead of crossing text');
  assert.equal(await page.locator('.orbit-split-primary').evaluate(el => el.inert), true);
  await page.keyboard.press('Control+k');
  assert.ok(await page.getByRole('textbox', { name: 'Source address' }).evaluate(el => el === document.activeElement));
  await page.goto(origin + '/#turbo-ai');
  await enter('#turbo-input', 'What is 21 × 2?');
  const answer = page.locator('.turbo-message[data-role=assistant] p').first();
  await answer.filter({ hasText: '42' }).waitFor();
  await page.waitForFunction(() => {
    const pane = document.querySelector('.turbo-scroll')?.getBoundingClientRect();
    const text = document.querySelector('.turbo-message[data-role=assistant] p')?.getBoundingClientRect();
    return text && pane && text.y >= pane.y && text.bottom <= pane.bottom + 1;
  });
  const draft = page.locator('#turbo-input');
  await draft.fill('My unsent question');
  const resume = button('Resume browser');
  assert.ok((await resume.boundingBox()).y >= (await draft.boundingBox()).y + (await draft.boundingBox()).height);
  await resume.click();
  await page.waitForFunction(top => Math.abs((document.querySelector('.orbit-remote-reader')?.scrollTop ?? 0) - top) < 2, offset);
  await button('Back to workspace').click();
  await page.waitForFunction(() => document.activeElement?.classList.contains('orbit-return-source'));
  assert.equal(await draft.inputValue(), 'My unsent question');
  await page.setViewportSize({ width: 390, height: 844 });
  await resume.click();
  await button('Swap panes').waitFor();
  await draft.focus();
  await page.setViewportSize({ width: 390, height: 370 });
  await resume.waitFor();
  assert.equal(await draft.inputValue(), 'My unsent question');
  assert.ok(await draft.evaluate(el => el === document.activeElement));
  assert.equal(calls.length, 0);
});

test('compact Reader can hand a blocked page to the dashboard and return to the same source', async t => {
  const { page, button, enter, calls } = await launch(t, '/', { viewport: { width: 320, height: 568 }, hasTouch: true });
  await enter('#hero-search-input', 'example.com');
  const back = button('Back to workspace');
  await back.waitFor();
  const header = page.locator('.orbit-remote-header');
  assert.ok(await header.evaluate(el => el.scrollWidth <= el.clientWidth));
  await button('Summarize').click();
  await page.locator('.or-kind-digest').waitFor();
  assert.match(await page.locator('.or-kind-digest').innerText(), /the atmosphere/);
  await button('Resume browser').click();
  await page.locator('.orbit-remote-reader').waitFor();
  const beforeResume = calls.length;
  await back.click();
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-resume-browser'));
  assert.ok(await page.locator('.or-kind-digest').isVisible());
  await button('Resume browser').click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.equal(calls.length, beforeResume, 'resuming Reader should reuse the loaded page');
});

test('a failed panel download leaves the workspace and open editor usable', async t => {
  const { page, button } = await launch(t);
  await button('New note').click();
  await page.locator('#note-title').fill('Before going offline');
  await button('Create note').click();
  const editor = page.getByRole('textbox', { name: 'Note text' });
  await editor.fill('Keep my text');
  await page.route('**/App.jsx*', route => route.abort('failed'));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('orbit:show-dashboard')));
  await page.locator('.toast-message').filter({ hasText: /Could not load the browser tools/ }).waitFor();
  assert.equal(await editor.inputValue(), 'Keep my text');
  assert.ok(await editor.isVisible());
  assert.equal(new URL(page.url()).hash, '');
  await editor.fill('I can still write');
  await page.locator('[data-note-tags]').click();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1'))[0].text), 'I can still write');
});

test('a failed AI download has a working way back to the workspace', async t => {
  const { page, button } = await launch(t);
  await page.route('**/AgentDashboard.jsx*', route => route.abort('failed'));
  await page.locator('#open-turbo-ai').click();
  await page.getByRole('alert').filter({ hasText: /Turbo AI couldn’t load/ }).waitFor();
  await button('Back to workspace').click();
  await page.locator('#command-input').fill('12 + 5');
  await page.locator('#command-input-suggestions').getByText('17', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
});

test('a delayed browser tools download cannot reopen the dashboard after Back', async t => {
  const { page } = await launch(t);
  let resume;
  const hold = new Promise(resolve => { resume = resolve; });
  await page.route('**/App.jsx*', async route => { await hold; await route.continue(); });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('orbit:ask-dashboard', { detail: 'What is 3 + 4?' })));
  await page.waitForURL(/#orbit-dashboard/);
  await page.goBack();
  await page.locator('#command-input').waitFor();
  const loaded = page.waitForResponse('**/App.jsx*');
  resume();
  await loaded;
  await page.locator('.orbit-divider').waitFor({ state: 'attached' });
  assert.ok(await page.locator('#command-input').isVisible());
  assert.equal(await page.locator('.orbit-agent-turn').count(), 0);
});

test('failed deletion leaves saved chats and Reader highlights visible with an error', async t => {
  const { page, button, enter } = await launch(t, '/#orbit-dashboard', { init: () => {
    localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({
      turns: [{ id: 'saved', question: 'What is a prism?', result: { kind: 'digest', text: 'A transparent optical element.', sources: [] } }],
    }));
    const original = Storage.prototype.setItem;
    window.denyKey = '';
    Storage.prototype.setItem = function (key, value) {
      if (key === window.denyKey) throw new DOMException('Storage is full', 'QuotaExceededError');
      original.call(this, key, value);
    };
  } });
  const deny = key => page.evaluate(key => { window.denyKey = key; }, key);
  const clear = async () => {
    await button('Clear chat').click();
    await page.locator('.orbit-agent-confirm').getByRole('button', { name: 'Clear chat' }).click();
  };
  await deny('orbit.agent-workspace.v1');
  await clear();
  await page.getByText(/Could not clear the saved chat/).waitFor();
  assert.equal(await page.locator('.orbit-agent-turn').count(), 1);
  await deny('');
  await clear();
  await page.locator('.orbit-agent-turn').waitFor({ state: 'detached' });

  await button('Workspaces').click();
  await enter('#command-input', 'example.com');
  await page.locator('.orbit-remote-reader').waitFor();
  await page.locator('.orbit-remote-excerpt').first().evaluate(node => getSelection().selectAllChildren(node));
  await button('Highlight selected text').click();
  await page.locator('.orbit-reader-highlights summary').click();
  await deny('orbit.reader-highlights.v1');
  await page.locator('.orbit-highlight-remove').click();
  await page.getByText(/Could not remove this highlight/).waitFor();
  assert.equal(await page.locator('.orbit-highlight-quote').count(), 1);
  await deny('');
  await page.locator('.orbit-highlight-remove').click();
  await page.getByText('Highlight removed.').waitFor();
  await button('Close browser').click();

  await page.goto(origin + '/#turbo-ai');
  await enter('#turbo-input', 'What is 21 × 2?');
  await page.locator('.turbo-message[data-role=assistant]').waitFor();
  const remove = async () => {
    await page.locator('.turbo-thread-delete').first().click();
    await page.locator('.turbo-confirm').getByRole('button', { name: 'Delete chat' }).click();
  };
  await deny('orbit.turbo.conversations.v1');
  await remove();
  await page.getByText(/Could not delete this chat/).waitFor();
  assert.equal(await page.locator('.turbo-thread-delete').count(), 1);
  assert.equal(await page.locator('.turbo-message[data-role=assistant]').count(), 1);
  await deny('');
  await remove();
  await page.locator('.turbo-thread-delete').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.turbo.conversations.v1')).threads.length), 0);
});

test('a disconnected reply restores the draft and stays out of conversation and provider history', async t => {
  const { page, enter, button } = await launch(t, '/#turbo-ai', { init: mockTurboCloud });
  await page.locator('.turbo-provider').waitFor({ state: 'visible' });
  await page.locator('#turbo-provider-select').selectOption('groq');
  await page.locator('#turbo-access').click();
  await page.locator('#turbo-access-code').fill('local-test-access-code-123456');
  await button('Use access code').click();
  await page.evaluate(() => { window.__turboDisconnect = true; });
  const prompt = 'Explain ocean tides briefly.';
  await enter('#turbo-input', prompt);
  await page.locator('.toast-message').filter({ hasText: /reply was interrupted/ }).waitFor();
  assert.equal(await page.locator('#turbo-input').inputValue(), prompt);
  assert.equal(await page.locator('.turbo-message').count(), 0);
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.turbo.conversations.v1') || ''), /Partial chunk|ocean tides/);
  await page.evaluate(() => { window.__turboSlow = false; });
  await page.locator('#turbo-input').press('Enter');
  await page.getByText('Second reply.', { exact: true }).waitFor();
  const posts = await page.evaluate(() => window.__turboCalls.filter(call => call.method === 'POST'));
  assert.equal(posts[0].body.messages.length, 1);
  assert.equal(posts[0].body.messages[0].role, 'user');
  assert.ok(posts[0].body.messages[0].content.startsWith(prompt));
  assert.deepEqual(posts[1].body.messages, posts[0].body.messages);
});

test('Standard checks graphics before download and keeps the draft when switching to Lite', async t => {
  const requests = [];
  const { page, button } = await launch(t, '/#turbo-ai', {
    viewport: { width: 390, height: 712 }, requests,
    init: () => {
      Object.defineProperty(navigator, 'gpu', { value: {
        requestAdapter: async () => window.__softwareGPU
          ? { info: { isFallbackAdapter: true }, features: new Set() } : null,
      } });
    },
  });
  const models = page.locator('#turbo-model-select');
  const prompt = 'Write a haiku about rain';
  await page.locator('#turbo-input').fill(prompt);
  await models.selectOption('gpu');
  await page.locator('#turbo-model-status').filter({ hasText: /WebGPU could not access a graphics adapter.*Lite/ }).waitFor();
  assert.equal(await button('Download model').count(), 0);
  await page.evaluate(() => { window.__softwareGPU = true; });
  await button('Check WebGPU').click();
  await page.locator('#turbo-model-status').filter({ hasText: /Software WebGPU.*Lite/ }).waitFor();
  await button('Use Lite').waitFor();
  assert.equal(await button('Download model').count(), 0);
  assert.equal(requests.some(url => /turbo-ai\.worker|huggingface\.co/.test(url)), false);
  await models.selectOption('lite');
  assert.doesNotMatch(await page.locator('#turbo-model-status').innerText(), /WebGPU/);
  assert.equal(await page.locator('#turbo-input').inputValue(), prompt);
});

test('Standard on CPU is an explicit choice in both chats and cannot start without enough space', async t => {
  const requests = [];
  const { page, button } = await launch(t, '/#turbo-ai', {
    viewport: { width: 375, height: 667 }, requests,
    init: () => {
      Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => null } });
      Object.defineProperty(navigator, 'deviceMemory', { value: 8 });
      Object.defineProperty(navigator.storage, 'estimate', {
        value: async () => ({ usage: 0, quota: window.__smallQuota ? 400e6 : 2e9 }),
      });
    },
  });
  const prompt = 'Write a guide to growing herbs';
  const input = page.locator('#turbo-input');
  await input.fill(prompt);
  await page.locator('#turbo-model-select').selectOption('gpu');
  await button('Use Standard on CPU').click();
  await page.locator('.turbo-model[data-model=cpu] .turbo-model-subtitle').filter({ hasText: /Qwen.*542 MB/ }).waitFor();
  assert.equal(await input.inputValue(), prompt);
  assert.ok(await button('Download model').isEnabled());
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  await page.goto(origin + '/orbitbrowser/#orbit-dashboard');
  await button('Off').click();
  const field = page.locator('#orbit-dashboard-query');
  await field.fill(prompt);
  await button('Model settings').click();
  const dialog = page.getByRole('dialog', { name: 'On-device AI' });
  assert.equal(await page.locator('#orbit-model-select').inputValue(), 'cpu');
  await page.locator('#orbit-model-select').selectOption('gpu');
  await page.evaluate(() => { window.__smallQuota = true; });
  await dialog.getByRole('button', { name: 'Use Standard on CPU' }).click();
  await dialog.getByText(/Needs about 862 MB.*400 MB free/).first().waitFor();
  assert.ok(await dialog.getByRole('button', { name: 'Load local model' }).isDisabled());
  await dialog.getByRole('button', { name: 'Use Lite' }).click();
  assert.equal(await page.locator('#orbit-model-select').inputValue(), 'lite');
  await page.keyboard.press('Escape');
  assert.equal(await field.inputValue(), prompt);
  assert.equal(requests.some(url => /turbo-(?:ai|lite)\.worker|huggingface\.co/.test(url)), false);
});

test('a stalled Standard worker times out, leaves no partial history and offers Lite with the prompt intact', async t => {
  const { page, button, enter } = await launch(t, '/#turbo-ai', { init: () => {
    Object.defineProperty(navigator, 'gpu', { value: {
      requestAdapter: async () => ({
        info: { isFallbackAdapter: false }, features: new Set(), requestDevice() {},
        limits: { maxBufferSize: 2 ** 28, maxStorageBufferBindingSize: 2 ** 27,
          maxComputeWorkgroupStorageSize: 32768, maxStorageBuffersPerShaderStage: 10, maxComputeInvocationsPerWorkgroup: 256 },
      }),
    } });
    const OriginalWorker = window.Worker;
    window.Worker = class extends EventTarget {
      constructor(url, options) {
        super();
        if (options?.name !== 'orbit-turbo-ai') return new OriginalWorker(url, options);
      }
      postMessage({ id, kind }) {
        const data = kind === 'load' ? { id, kind: 'done', payload: { modelId: 'test-standard' } }
          : { id, kind: 'chunk', payload: 'Interrupted response' };
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data })));
      }
      terminate() { window.__modelTerminated = true; }
    };
  } });
  const select = page.locator('#turbo-model-select');
  await page.clock.install();
  await select.selectOption('gpu');
  await button('Download model').click();
  await button('Unload model').waitFor();
  const prompt = 'Write a haiku about rain';
  await enter('#turbo-input', prompt);
  await page.locator('#turbo-stream').filter({ hasText: 'Interrupted response' }).waitFor();
  await page.clock.fastForward(121000);
  await page.locator('#turbo-model-status').filter({ hasText: /stopped responding.*Lite/ }).waitFor();
  assert.ok(await page.evaluate(() => window.__modelTerminated));
  assert.equal(await page.locator('.turbo-message').count(), 0);
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.turbo.conversations.v1') || ''), /Interrupted response/);
  await select.selectOption('lite');
  assert.equal(await page.locator('#turbo-input').inputValue(), prompt);
});

for (const dashboard of [true, false]) {
  test((dashboard ? 'dashboard' : 'standalone') + ' chat deletion survives edits and blur in a second window', async t => {
    const path = dashboard ? '/#orbit-dashboard' : '/#turbo-ai';
    const key = dashboard ? 'orbit.agent-workspace.v1' : 'orbit.turbo.conversations.v1';
    const selector = dashboard ? '#orbit-dashboard-query' : '#turbo-input';
    const messages = dashboard ? '.orbit-agent-turn[data-turn]' : '.turbo-message[data-role=assistant]';
    const { page, button, enter } = await launch(t, path);
    await enter(selector, 'What is 21 × 2?');
    await page.locator(messages).waitFor();
    const other = await page.context().newPage();
    other.setDefaultTimeout(6000);
    await other.goto(origin + path);
    await other.locator(messages).waitFor();
    const editor = other.locator(selector);
    await editor.fill('Unsent question in the second window');
    if (dashboard) {
      await button('Clear chat').click();
      await page.locator('.orbit-agent-confirm').getByRole('button', { name: 'Clear chat' }).click();
    } else {
      await page.locator('.turbo-thread-delete').click();
      await page.locator('.turbo-confirm').getByRole('button', { name: 'Delete chat' }).click();
    }
    await page.locator(messages).waitFor({ state: 'detached' });
    await other.evaluate(() => window.dispatchEvent(new Event('blur')));
    await other.locator(messages).waitFor({ state: 'detached' });
    assert.equal(await editor.inputValue(), 'Unsent question in the second window');
    await editor.fill('What is 19 × 3?');
    await editor.press('Enter');
    await other.locator(messages).waitFor();
    if (!dashboard) await other.locator('#turbo-new').click();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    const stored = await page.evaluate(key => localStorage.getItem(key), key);
    assert.doesNotMatch(stored, /21 × 2/);
    assert.match(stored, /19 × 3/);
    await page.reload();
    const saved = page.locator(dashboard ? messages : '.turbo-thread-delete');
    await saved.waitFor();
    assert.equal(await saved.count(), 1);
  });
}

test('deleting an online chat elsewhere cancels its pending reply and keeps the unsent prompt', async t => {
  const { page, button, enter } = await launch(t, '/#turbo-ai', { init: mockTurboCloud });
  await page.locator('.turbo-provider').waitFor();
  await page.locator('#turbo-provider-select').selectOption('groq');
  await page.locator('#turbo-access').click();
  await page.locator('#turbo-access-code').fill('local-test-access-code-123456');
  await button('Use access code').click();
  await page.evaluate(() => { window.__turboSlow = false; });
  await enter('#turbo-input', 'Describe the height of ocean tides.');
  await page.getByText('Second reply.', { exact: true }).waitFor();
  const other = await page.context().newPage();
  await other.addInitScript(mockTurboCloud);
  await other.goto(origin + '/#turbo-ai');
  await other.locator('.turbo-thread-delete').waitFor({ timeout: 6000 });
  await page.evaluate(() => { window.__turboSlow = true; });
  const prompt = 'What changes during a storm?';
  await enter('#turbo-input', prompt);
  await page.locator('#turbo-stream').filter({ hasText: 'Partial chunk.' }).waitFor();
  await other.locator('.turbo-thread-delete').click();
  await other.locator('.turbo-confirm').getByRole('button', { name: 'Delete chat' }).click();
  await page.waitForFunction(() => !document.querySelector('#turbo-new').disabled);
  assert.equal(await page.locator('#turbo-input').inputValue(), prompt);
  assert.equal(await page.locator('.turbo-message').count(), 0);
  await page.evaluate(() => { window.__turboSlow = false; });
  await page.locator('#turbo-input').press('Enter');
  await page.getByText('Second reply.', { exact: true }).waitFor();
  const last = await page.evaluate(() => window.__turboCalls.filter(call => call.method === 'POST').at(-1).body);
  assert.deepEqual(last.messages, [{ role: 'user', content: prompt }]);
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.turbo.conversations.v1')), /ocean tides|Partial chunk/);
});

test('reload during regeneration preserves the previous complete chat', async t => {
  const { page, button, enter } = await launch(t, '/#turbo-ai', { init: mockTurboCloud });
  await page.locator('.turbo-provider').waitFor();
  await page.locator('#turbo-provider-select').selectOption('groq');
  await page.locator('#turbo-access').click();
  await page.locator('#turbo-access-code').fill('local-test-access-code-123456');
  await button('Use access code').click();
  await page.evaluate(() => { window.__turboSlow = false; });
  await enter('#turbo-input', 'Explain ocean tides.');
  await page.getByText('Second reply.', { exact: true }).waitFor();
  await page.evaluate(() => { window.__turboSlow = true; });
  await page.locator('[data-reply="regenerate"]').click();
  await page.locator('#turbo-stream').filter({ hasText: 'Partial chunk.' }).waitFor();
  await page.reload();
  await page.getByText('Second reply.', { exact: true }).waitFor();
  assert.equal(await page.locator('.turbo-message').count(), 2);
  assert.equal(await page.locator('#turbo-stream').count(), 0);
});

test('the dashboard reveals the actual answer with the keyboard open and keeps the draft', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  const input = page.locator('#orbit-dashboard-query');
  await enter('#orbit-dashboard-query', 'What is 21 × 2?');
  const turns = page.locator('.orbit-agent-turn[data-turn]');
  await turns.first().waitFor();
  const visibleAnswer = () => page.waitForFunction(() => {
    const pane = document.querySelector('.orbit-agent-scroll').getBoundingClientRect();
    const p = [...document.querySelectorAll('.orbit-agent-turn[data-turn]')].at(-1)?.querySelector('.or-formatted p');
    if (!p || !p.textContent.includes('42')) return false;
    const line = p.getBoundingClientRect();
    return line.top >= pane.top && line.top + 21 <= Math.min(pane.bottom, innerHeight)
      && p.contains(document.elementFromPoint(line.left + 6, line.top + 10));
  });
  await input.fill('Keep this unsent draft');
  await page.setViewportSize({ width: 390, height: 370 });
  await visibleAnswer();
  assert.equal(await input.inputValue(), 'Keep this unsent draft');
  for (const [width, height] of [[390, 370], [320, 360], [568, 320], [375, 667]]) {
    await page.setViewportSize({ width, height });
    const count = await turns.count();
    await enter('#orbit-dashboard-query', 'What is 6 × 7?');
    await turns.nth(count).waitFor();
    await visibleAnswer();
    assert.ok(await input.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  }
});

test('short screens show the reply above the composer and let users expand model settings', async t => {
  const { page, enter, button } = await launch(t, '/#turbo-ai', {
    viewport: { width: 568, height: 320 }, isMobile: true, hasTouch: true,
  });
  const setup = button('Model and reply settings');
  const scroll = page.locator('.turbo-scroll');
  const answer = page.locator('.turbo-message[data-role=assistant] p').first();
  const input = page.locator('#turbo-input');
  const models = page.locator('#turbo-model-select');
  for (const [width, height] of [[568, 320], [390, 370], [844, 390], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await enter('#turbo-input', 'What is 21 × 2?');
    await answer.waitFor();
    assert.match(await answer.innerText(), /42/);
    const result = page.locator('.turbo-message[data-role=assistant]').last().locator('p').first();
    await page.waitForFunction(() => {
      const pane = document.querySelector('.turbo-scroll').getBoundingClientRect();
      const text = [...document.querySelectorAll('.turbo-message[data-role=assistant]')].at(-1)?.querySelector('p')?.getBoundingClientRect();
      return text && text.top >= pane.top && text.top + 20 <= pane.bottom;
    });
    assert.match(await result.innerText(), /42/);
    assert.ok((await scroll.boundingBox()).height >= 66);
    assert.ok((await input.boundingBox()).y + (await input.boundingBox()).height <= height);
    assert.equal(await setup.getAttribute('aria-expanded'), 'false');
    assert.equal(await models.isVisible(), false);
    await setup.click();
    assert.equal(await setup.getAttribute('aria-expanded'), 'true');
    await models.focus();
    assert.ok(await page.locator('#turbo-options').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.keyboard.press('Escape');
    assert.equal(await setup.getAttribute('aria-expanded'), 'false');
    assert.ok(await setup.evaluate(node => node === document.activeElement));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await models.waitFor();
  assert.equal(await setup.isVisible(), false);
  const copy = page.locator('.or-answer-actions [data-reply=copy]').last();
  assert.ok((await copy.boundingBox()).height >= 32, 'standalone actions need their shared touch styles before the dashboard opens');
});

test('bookmarks reject token links, preserve other windows and keep edits visible on failure', async t => {
  const { page, button } = await launch(t);
  const other = await page.context().newPage();
  other.setDefaultTimeout(6000);
  await other.goto(origin);
  await other.locator('.shell').waitFor();
  const names = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.links') || '[]').map(row => row.title));
  const add = async (target, title, url) => {
    await target.locator('#add-link').click();
    await target.locator('#link-url').fill(url);
    await target.locator('#link-title').fill(title);
    await target.locator('#link-form button[type=submit]').click();
  };
  await add(page, 'Private URL', 'example.com/?access%5Ftoken=ExampleDummy');
  await page.locator('#link-error').filter({ hasText: /remove passwords, tokens/ }).waitFor();
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /ExampleDummy/);
  await page.locator('#link-url').fill('https://example.org/garden');
  await page.locator('#link-title').fill('Garden');
  await button('Save link').click();
  await add(other, 'Reading list', 'https://example.org/library');
  assert.deepEqual(await names(), ['Garden', 'Reading list']);
  await page.reload();
  await page.locator('#command-input').fill('is:bookmark reading list');
  await page.getByRole('option', { name: /Reading list/ }).first().click();
  await page.locator('#edit-link').click();
  await other.locator('#edit-link').click();
  await page.locator('#link-title').fill('Library');
  await button('Save link').click();
  await other.locator('#link-title').fill('Discarded version');
  await other.locator('#link-form button[type=submit]').click();
  await other.locator('#link-error').filter({ hasText: /Another tab changed/ }).waitFor();
  assert.equal(await other.locator('#link-title').inputValue(), 'Discarded version');
  await other.keyboard.press('Escape');
  await other.locator('#remove-link').click();
  await other.locator('#confirm-remove-link').click();
  await other.getByText(/Another tab changed/, { exact: false }).filter({ visible: true }).waitFor();
  assert.deepEqual(await names(), ['Garden', 'Library']);
  await page.evaluate(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'orbit.links') throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, key, value);
    };
    window.allowBookmarks = () => { Storage.prototype.setItem = put; };
  });
  await add(page, 'Map', 'example.org/map');
  await page.locator('#link-error').filter({ hasText: /Check site storage/ }).waitFor();
  assert.equal(await page.locator('#link-title').inputValue(), 'Map');
  assert.deepEqual(await names(), ['Garden', 'Library']);
  await page.evaluate(() => window.allowBookmarks());
  await button('Save link').click();
  assert.deepEqual(await names(), ['Garden', 'Library', 'Map']);
  await page.locator('#remove-link').click();
  await page.locator('#confirm-remove-link').click();
  assert.deepEqual(await names(), ['Garden', 'Library']);
});

test('universal search keeps scientific answers, time zones, saved searches and scoped notes inline', async t => {
  const { page } = await launch(t);
  const input = page.locator('#command-input');
  const menu = page.locator('#command-input-suggestions');
  await input.fill('sqrt(144) + 2^3');
  await menu.locator('[data-instant="math"]').waitFor();
  assert.equal(await menu.locator('[data-instant="math"] strong').innerText(), '20');
  await input.fill('time difference between Tokyo and London');
  await menu.locator('[data-instant="clock"]').waitFor();
  assert.match(await menu.locator('[data-instant="clock"] strong').innerText(), /Tokyo is \d+ hours? ahead of London/);
  await input.fill('in:study is:note energy');
  await menu.locator('[role=group][aria-label="In your workspace"]').waitFor();
  assert.match(await menu.innerText(), /Reaction rates/);
  assert.equal(await menu.locator('mark').innerText(), 'energy');
  await input.fill('save search Reaction rates');
  await menu.getByRole('option', { name: /Save “Reaction rates”/ }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('orbit.saved-searches.v1') || '[]').some(item => item.query === 'Reaction rates'));
  assert.equal(await input.inputValue(), 'Reaction rates');
  await input.fill('saved searches');
  const saved = menu.locator('[role=group][aria-label="Saved searches"]');
  await saved.waitFor();
  assert.match(await saved.innerText(), /Reaction rates/);
  await saved.getByRole('button', { name: 'Delete saved search Reaction rates' }).click();
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('orbit.saved-searches.v1') || '[]').length);
});

test('a redirected address is reported and the final address opens in the same tab', async t => {
  const { page, enter } = await launch(t);
  await page.route('**/api/orbit-reader', route => route.fulfill({
    json: { url: 'https://www.example.org/landing', redirected: true, title: 'Landing',
      paragraphs: ['This page moved to a new address.'], blockedBy: null },
  }));
  await page.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<main>Embedded</main>' }));
  await enter('#command-input', 'example.com');
  const notice = page.locator('.orbit-remote-redirect');
  await notice.waitFor();
  assert.match(await notice.innerText(), /redirected to www\.example\.org/);
  await notice.getByRole('button', { name: 'Open the final address' }).click();
  await page.waitForFunction(() => document.querySelector('.orbit-remote-address input')?.value === 'https://www.example.org/landing');
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
});

test('an unreadable page can be tried as an embedded page on request', async t => {
  const { page, enter, button } = await launch(t);
  await page.route('**/api/orbit-reader', route => route.fulfill({
    status: 502, json: { error: 'This page needs sign-in or blocks automated reading. Open it on your device instead.', reason: 'signin' },
  }));
  await page.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<main>Embedded copy</main>' }));
  await enter('#command-input', 'example.com');
  await page.locator('.orbit-recovery').waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
  await button('Try embedded page').click();
  await page.locator('iframe').waitFor();
  assert.equal(await page.locator('iframe').getAttribute('src'), 'https://example.com/');
  await page.frameLocator('iframe').getByText('Embedded copy').waitFor();
  assert.equal(await page.locator('.orbit-recovery').count(), 0);
});

test('a rate-limited lookup is announced as unavailable, keeps the prompt and can be retried', async t => {
  const { page, enter, button } = await launch(t, '/#orbit-dashboard');
  const prompt = 'What is photosynthesis?';
  const calls = [];
  await page.route('**/api/orbit-sources', route => {
    calls.push(route.request().postDataJSON());
    return route.fulfill({ status: 429, json: { error: 'sensitive provider details' } });
  }, { times: 1 });
  await enter('#orbit-dashboard-query', prompt);
  await page.locator('[data-outcome=unavailable]').waitFor();
  const speech = page.locator('#orbit-agent-announcement');
  assert.match(await speech.textContent(), /^Answer unavailable\. Too many searches/);
  assert.equal(await page.locator('#orbit-dashboard-query').inputValue(), prompt);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), null);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1')).turns.length), 0);
  assert.equal(calls.length, 1);
  await button('Try again').click();
  await page.locator('[data-outcome=complete] .or-source-card').first().waitFor();
  assert.match(await speech.textContent(), /^Answer ready\./);
  assert.equal(await page.locator('#orbit-dashboard-query').inputValue(), '');
  await page.reload();
  await page.locator('[data-outcome=complete]').waitFor();
  assert.equal(await page.locator('[data-turn]').count(), 1);
  assert.equal(await speech.textContent(), '');
});

test('a dropped reference stream displays validated sources and offers a fresh search', async t => {
  const { page, enter, button } = await launch(t, '/#orbit-dashboard');
  await page.route('**/api/orbit-sources', route => route.fulfill({
    contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'source', source: references[0] }) + '\n',
  }), { times: 1 });
  await enter('#orbit-dashboard-query', 'What is photosynthesis?');
  const incomplete = page.locator('[data-outcome=partial]');
  await incomplete.waitFor();
  assert.equal(await incomplete.locator('.or-source-card').count(), 1);
  assert.match(await page.locator('#orbit-agent-announcement').textContent(), /^Partial results/);
  assert.match(await incomplete.locator('.or-source-warning').innerText(), /connection ended/);
  await button('Retry search').click();
  await page.locator('[data-outcome=complete]').waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1')).turns.length), 1);
});

test('standalone empty searches and refused memories keep the prompt and stay out of ordinary history', async t => {
  const { page, enter } = await launch(t, '/#turbo-search', { init: () => localStorage.setItem('orbit.memory-enabled.v1', 'false') });
  await page.route('**/api/orbit-sources', route => route.fulfill({
    contentType: 'application/x-ndjson', body: '{"type":"done","count":0}\n',
  }));
  const prompt = 'Unlisted species';
  await enter('#turbo-input', prompt);
  await page.locator('.turbo-search-fallback').waitFor();
  assert.equal(await page.locator('#turbo-input').inputValue(), prompt);
  assert.equal(await page.locator('.turbo-message').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), null);
  await page.evaluate(() => { location.hash = '#turbo-ai'; });
  await page.locator('.turbo-model').waitFor();
  const remember = 'Remember that I like yellow lamps';
  await enter('#turbo-input', remember);
  await page.waitForFunction(() => document.querySelector('#turbo-answer-announcement')?.textContent.startsWith('Answer unavailable.'));
  assert.equal(await page.locator('#turbo-input').inputValue(), remember);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /yellow lamps|Unlisted species/);
});

test('model controls share preferences without a download and preserve both chat drafts', async t => {
  const requests = [];
  const { page, button } = await launch(t, '/#orbit-dashboard', { requests, init: () => {
    Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => null } });
    Object.defineProperty(navigator.storage, 'estimate', { value: async () => ({ usage: 1e6, quota: 100e6 }) });
  } });
  const draft = 'Outline a short presentation on bird migration';
  const dashboard = page.locator('#orbit-dashboard-query');
  await dashboard.fill(draft);
  await button('Off').click();
  await button('Model settings').click();
  const dialog = page.getByRole('dialog', { name: 'On-device AI' });
  const lowSpace = /Needs about 282 MB\. 99 MB free \(estimate\)\. Free some space\./;
  await dialog.getByText(lowSpace).waitFor();
  assert.ok(await dialog.getByRole('button', { name: 'Load local model' }).isDisabled());
  await page.locator('#orbit-model-length').selectOption('long');
  await page.locator('#orbit-model-creativity').selectOption('creative');
  await page.locator('#orbit-model-select').selectOption('gpu');
  await dialog.getByText(/could not access a graphics adapter/).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await dashboard.inputValue(), draft);
  await page.goto(origin + '/orbitbrowser/#turbo-ai');
  await page.locator('#turbo-model-status').filter({ hasText: /graphics adapter/ }).waitFor();
  assert.equal(await page.locator('#turbo-reply-length').inputValue(), 'long');
  assert.equal(await page.locator('#turbo-reply-creativity').inputValue(), 'creative');
  await page.locator('#turbo-input').fill(draft);
  await button('Use Lite').click();
  await page.locator('#turbo-model-status').filter({ hasText: lowSpace }).waitFor();
  assert.ok(await page.locator('#turbo-load-model').isDisabled());
  assert.equal(await page.locator('#turbo-input').inputValue(), draft);
  assert.equal(await page.locator('#turbo-model-select').inputValue(), 'lite');
  assert.equal(requests.some(url => /turbo-(?:ai|lite)\.worker|huggingface\.co/.test(url)), false);
});

test('studio formatting, library selection, undo and history survive real saves', async t => {
  const { page, button } = await launch(t);
  await button('New note').click();
  await page.locator('#note-title').fill('Field notes');
  await page.locator('#note-body').fill('one');
  await button('Create note').click();
  const body = page.getByRole('textbox', { name: 'Note text', exact: true });
  const title = page.getByRole('textbox', { name: 'Note title', exact: true });
  const studio = page.locator('.note-studio');
  const tool = name => studio.getByRole('tab', { name, exact: true });
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1')));
  await body.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+b');
  await page.waitForFunction(() => document.querySelector('.ns-editor textarea').value === '**one**');
  await button('Task').click();
  assert.equal(await body.inputValue(), '- [ ] **one**');
  await body.press('End');
  await body.press('Enter');
  await body.pressSequentially('two');
  await body.press('Tab');
  assert.equal(await body.evaluate(el => el === document.activeElement), false);
  assert.equal((await stored())[0].text, '- [ ] **one**\n- [ ] two');
  await button('Preview').click();
  assert.equal(await studio.getByRole('toolbar').count(), 0);
  await button('Edit').click();
  await title.fill('Field log');
  await title.press('Tab');
  await page.locator('.visual-tabs [aria-current=page]').filter({ hasText: 'Field log' }).waitFor();
  await studio.getByRole('button', { name: 'Create from template' }).click();
  await title.fill('Journal');
  await title.press('Tab');
  assert.deepEqual((await stored()).map(row => row.title), ['Field log', 'Journal']);
  const secondId = (await stored())[1].id;
  assert.match(await page.locator('#command-input').getAttribute('placeholder'), new RegExp(secondId));
  await tool('Bulk').click();
  await studio.getByRole('textbox', { name: 'Target folder' }).fill('Research');
  await studio.getByRole('button', { name: 'Preview', exact: true }).last().click();
  await studio.getByRole('button', { name: /Apply 1 change/ }).click();
  assert.equal((await stored())[1].folder, 'Research');
  await button('Undo last bulk change').click();
  assert.equal((await stored())[1].folder, '');
  await studio.locator('.ns-list button').filter({ hasText: 'Field log' }).click();
  await body.fill('A new paragraph.');
  await body.press('Control+s');
  await tool('Editor').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await tool('Links').getAttribute('aria-selected'), 'true');
  await tool('History').click();
  await studio.locator('.ns-history li').first().getByRole('button', { name: 'Restore' }).click();
  await tool('Editor').click();
  assert.equal(await body.inputValue(), '- [ ] **one**\n- [ ] two');
  await page.reload();
  assert.equal(await title.inputValue(), 'Field log');
  assert.equal(await body.inputValue(), '- [ ] **one**\n- [ ] two');
  await tool('History').click();
  await studio.locator('.ns-history li').first().getByRole('button', { name: 'Preview' }).click();
  assert.equal(await studio.locator('.ns-revision pre').innerText(), 'A new paragraph.');
});

test('studio refuses an unsafe destructive replacement when history storage fails', async t => {
  const { page, button } = await launch(t);
  await button('New note').click();
  await page.locator('#note-title').fill('Safety');
  const original = 'Important research notes stay in the original document.\n\n- [ ] Read tomorrow';
  await page.locator('#note-body').fill(original);
  await button('Create note').click();
  const studio = page.locator('.note-studio');
  await studio.getByRole('tab', { name: 'Turbo AI' }).click();
  await studio.getByRole('button', { name: 'Extract tasks' }).click();
  await studio.getByRole('button', { name: 'Replace note…' }).click();
  await page.evaluate(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'orbit.note-history.v1') throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, key, value);
    };
  });
  await studio.getByRole('button', { name: 'Yes, replace' }).click();
  await studio.locator('.ns-message').filter({ hasText: 'original text is unchanged' }).waitFor();
  await studio.getByRole('tab', { name: 'Editor' }).click();
  assert.equal(await studio.locator('textarea').inputValue(), original);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1'))[0].text), original);
});

test('both chat surfaces chain offline calculations and keep hosted chat context clean', async t => {
  const { page, enter } = await launch(t, '/#turbo-ai', { init: mockTurboCloud });
  const assistant = page.locator('.turbo-message[data-role="assistant"]');
  const requests = [];
  await page.route('**/api/orbit-sources', route => { requests.push(route.request().url()); return route.abort(); });
  await enter('#turbo-input', 'What is 12 times 8?');
  await assistant.last().getByText(/Result: 96/).waitFor();
  await enter('#turbo-input', 'Now divide it by four.');
  await assistant.last().getByText(/Result: 24/).waitFor();
  await enter('#turbo-input', 'Calculate 8 divided by zero.');
  await assistant.last().getByText(/Cannot divide by zero/).waitFor();
  assert.match(await page.locator('#turbo-answer-announcement').textContent(), /^Answer limited/);
  await enter('#turbo-input', 'Double that.');
  await assistant.last().getByText(/Which number/).waitFor();
  await enter('#turbo-input', 'Solve for y: -2(y + 1) = 10');
  await assistant.last().getByText(/Solution: y = -6/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__turboCalls.filter(call => call.method === 'POST')), []);
  await page.goto(origin + '/#orbit-dashboard');
  const answer = page.locator('.orbit-agent-turn[data-turn]').last();
  await enter('#orbit-dashboard-query', 'What is 15% of 80?');
  await answer.getByRole('button', { name: 'Show your working', exact: true }).click();
  await answer.getByText(/Result: 12/).waitFor();
  await enter('#orbit-dashboard-query', 'Double it, then add 3.');
  await answer.getByText(/Result: 27/).waitFor();
  await enter('#orbit-dashboard-query', 'Divide it by zero.');
  await answer.getByText(/Cannot divide by zero/).waitFor();
  await enter('#orbit-dashboard-query', 'Double it.');
  await answer.getByText(/Which number/).waitFor();
  await enter('#orbit-dashboard-query', 'What is 3/4 + 2/3 as a fraction?');
  await answer.getByText(/Answer: 17\/12/).waitFor();
  assert.deepEqual(requests, []);
});

test('developer tools keep pasted content on device and direct model requests never invoke a provider', async t => {
  const { page, enter } = await launch(t, '/#turbo-ai', { init: mockTurboCloud });
  const requests = [];
  page.on('request', r => {
    if (r.method() === 'POST' || /huggingface|mlc-ai|onnxruntime/.test(r.url())) requests.push(r.url());
  });
  await enter('#turbo-input', 'Explain this code: const squares = [1,2,3].map(n => n * n)');
  const reply = page.locator('.turbo-message[data-role="assistant"]').last();
  await reply.getByText(/\[1, 4, 9\]/).first().waitFor();
  const direct = '/model What is 2 + 2?';
  await enter('#turbo-input', direct);
  await page.getByText(/Load the local model first/).first().waitFor();
  assert.equal(await page.locator('#turbo-input').inputValue(), direct);
  assert.equal(await page.locator('.turbo-message[data-role="assistant"]').count(), 1);
  await page.locator('#turbo-provider-select').selectOption('groq');
  await enter('#turbo-input', direct);
  await page.getByText(/Use \/model in an on-device/).first().waitFor();
  assert.equal(await page.locator('#turbo-input').inputValue(), direct);
  await page.goto(origin + '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'Format JSON: {"big":9007199254740993123456789,"label":"<img src=x onerror=alert(1)>"}');
  const turn = page.locator('.orbit-agent-turn[data-turn]').last();
  await turn.getByText(/"big": 9007199254740993123456789/).first().waitFor();
  assert.equal(await turn.locator('img').count(), 0);
  await enter('#orbit-dashboard-query', 'Explain the difference between a list and a tuple in Python.');
  await turn.getByText(/immutable/).first().waitFor();
  assert.deepEqual(requests, []);
});

test('offline quiz progress survives a blocked save and can start a playable exam', async t => {
  const { page, enter, button } = await launch(t, '/#orbit-dashboard');
  const requests = [];
  page.on('request', r => { if (r.method() === 'POST') requests.push(r.url()); });
  await button('Off').click();
  const turn = page.locator('.orbit-agent-turn[data-turn]').last();
  await enter('#orbit-dashboard-query', 'Explain evaporation with an everyday example.');
  await turn.getByText(/puddle shrinks/).first().waitFor();
  await turn.getByRole('button', { name: 'Quiz me on this' }).click();
  const input = turn.getByLabel('Missing word or number');
  await input.fill('surface');
  await turn.getByRole('button', { name: 'Check', exact: true }).click();
  await turn.getByText(/Saved on this device · 100% correct/).waitFor();
  const saved = await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'orbit.study-progress.v1') throw new DOMException('Out of space', 'QuotaExceededError');
      return original.call(this, key, value);
    };
    return localStorage.getItem('orbit.study-progress.v1');
  });
  await turn.getByRole('button', { name: 'Next', exact: true }).click();
  await input.fill('cool');
  await turn.getByRole('button', { name: 'Check', exact: true }).click();
  await turn.getByRole('alert').filter({ hasText: 'answer could not be saved' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.study-progress.v1')), saved);
  await enter('#orbit-dashboard-query', 'Practice exam on Evaporation');
  await turn.getByRole('button', { name: /Start 1-question exam/ }).click();
  await input.waitFor();
  await input.fill('surface');
  await turn.getByRole('button', { name: 'Check', exact: true }).click();
  await turn.getByText(/Correct · surface/).waitFor();
  assert.deepEqual(requests, []);
});

test('both chats can list local lessons and transform a pasted request without ordinary history or web calls', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard');
  const requests = [];
  page.on('request', r => { if (r.method() === 'POST') requests.push(r.url()); });
  for (const dashboard of [true, false]) {
    if (!dashboard) await page.goto(origin + '/#turbo-ai');
    const input = dashboard ? '#orbit-dashboard-query' : '#turbo-input';
    const turn = page.locator(dashboard ? '.orbit-agent-turn[data-turn]' : '.turbo-message[data-role="assistant"]').last();
    await enter(input, 'What can I study offline?');
    await turn.getByText(/Compound interest/).first().waitFor();
    await enter(input, 'Rewrite this politely: Bring the daffodils to the kitchen.');
    await turn.getByText(/Could you please bring the daffodils to the kitchen\?/).first().waitFor();
    await enter(input, 'Sort numbers in descending order: 0, -8, 35, 5');
    await turn.getByText('Sorted list', { exact: true }).first().waitFor();
    assert.match(await turn.innerText(), /35\s+5\s+0\s+-8/);
    const history = await page.evaluate(() => [localStorage.getItem('orbit.recent-searches.v1'), localStorage.getItem('orbit.search-frequency.v1')]);
    assert.doesNotMatch(JSON.stringify(history), /daffodils/);
  }
  assert.deepEqual(requests, []);
});

test('opening a saved chat from either field reads the stored pair locally without repeating a prompt', async t => {
  const { page, calls, enter } = await launch(t, '/', { init: () => {
    localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({ turns: [{
      id: 'test-dash', question: 'What is photosynthesis?', when: 9, result: {
        text: 'An old saved reply about chlorophyll. <img src=x onerror="alert(1)">', kind: 'local', sources: [],
      },
    }] }));
    localStorage.setItem('orbit.turbo.conversations.v1', JSON.stringify({ threads: [{
      id: 'test-thread', messages: [
        { role: 'user', text: 'How are bridges built?' }, { role: 'assistant', text: 'A saved answer on bridge girders.', when: 11 },
      ],
    }] }));
  } });
  const saved = () => page.evaluate(() => ['orbit.agent-workspace.v1', 'orbit.turbo.conversations.v1',
    'orbit.search-frequency.v1', 'orbit.recent-searches.v1'].map(key => localStorage.getItem(key)));
  const before = await saved();
  for (const [input, word, question, answer] of [
    ['#hero-search-input', 'chlorophyll', 'What is photosynthesis?', 'An old saved reply about chlorophyll. <img src=x onerror="alert(1)">'],
    ['#command-input', 'girders', 'How are bridges built?', 'A saved answer on bridge girders.'],
  ]) {
    await enter(input, 'is:chat ' + word);
    const dialog = page.getByRole('dialog', { name: 'Saved answer' });
    await dialog.waitFor({ timeout: 2000 });
    assert.equal(await dialog.getByRole('heading', { name: question }).count(), 1);
    assert.equal(await dialog.locator('[data-saved-answer]').textContent(), answer);
    assert.equal(await dialog.locator('mark').textContent(), word);
    assert.equal(await dialog.locator('img').count(), 0);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.ok(await page.locator(input).evaluate(el => document.activeElement === el));
    assert.deepEqual(await saved(), before);
    assert.deepEqual(calls, []);
  }
});

test('open search menus discard deleted history from another window without sending a new lookup', async t => {
  const { page, calls } = await launch(t, '/', { init: () => {
    localStorage.setItem('orbit.recent-searches.v1', JSON.stringify([{ query: 'My alpine trains', workflow: 'ask' }]));
  } });
  const other = await page.context().newPage();
  await other.goto(origin);
  await page.bringToFront();
  await page.locator('#hero-search-input').focus();
  const menu = page.locator('#hero-search-input-suggestions');
  await menu.getByText('My alpine trains').waitFor();
  await other.evaluate(() => localStorage.removeItem('orbit.recent-searches.v1'));
  await menu.getByText('My alpine trains').waitFor({ state: 'detached', timeout: 2000 });
  assert.ok(await menu.isVisible());
  assert.deepEqual(calls, []);
});

test('ending a private session cannot flush its prompts, answers or drafts into the next conversation', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard', { init: () => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', 'yes');
      sessionStorage.setItem('orbit.private-session.v1', '1');
      localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({ browse: 'auto', draft: 'Keep this saved draft', turns: [] }));
    }
  } });
  const query = page.locator('#orbit-dashboard-query');
  await page.locator('#orbit-private-badge').waitFor();
  await enter('#orbit-dashboard-query', '13579 + 25');
  await page.locator('.orbit-agent-turn').last().locator('.or-answer-actions').waitFor();
  await query.fill('A private draft about the oriole');
  const read = () => page.evaluate(() => [localStorage.getItem('orbit.agent-workspace.v1'), localStorage.getItem('orbit.recent-searches.v1')].join(' '));
  assert.doesNotMatch(await read(), /13579|13604|oriole/);
  page.on('dialog', dialog => dialog.accept());
  await page.locator('#orbit-private-end').click();
  await page.locator('#orbit-private-badge').waitFor({ state: 'detached' });
  await query.waitFor();
  const draft = await query.inputValue();
  await enter('#orbit-dashboard-query', '8 + 16');
  await page.waitForFunction(() => localStorage.getItem('orbit.agent-workspace.v1')?.includes('8 + 16'));
  assert.doesNotMatch(await read(), /13579|13604|oriole/);
  assert.equal(draft, 'Keep this saved draft');
  assert.equal(await page.locator('.orbit-agent-turn').count(), 1);
});

test('an interrupted backup is recovered before workspace settings and notes are read', async t => {
  const { page } = await launch(t, '/', { init: () => {
    localStorage.setItem('orbit.settings', '{"name":"Unfinished change"}');
    localStorage.setItem('orbit.backup-journal.v1', JSON.stringify({ version: 1, stage: 'restoring',
      previous: { 'orbit.settings': '{"name":"My saved name"}', 'orbit.answer-notes.v1': JSON.stringify([{
        id: 'note-11111111-1111-4111-8111-111111111111', title: 'Preserved hawthorn', text: 'Restore this original text',
        spaceId: 'home', category: 'answer-note', origin: 'user' }]) },
    }));
  } });
  await page.locator('#settings-toggle').click();
  assert.equal(await page.locator('#settings-name').inputValue(), 'My saved name');
  await page.keyboard.press('Escape');
  await page.locator('#command-input').fill('Preserved hawthorn');
  await page.locator('#command-input-suggestions [role=option]').filter({ hasText: 'Note · Home' }).first().waitFor();
});

test('disabling online services takes effect in other open windows and preserves the previous switches', async t => {
  const { page, calls, enter } = await launch(t, '/#orbit-dashboard');
  const other = await page.context().newPage();
  await other.goto(origin);
  await other.locator('#settings-toggle').click();
  await other.locator('#open-privacy-center').click();
  await other.locator('[data-feature=ai]').uncheck();
  await other.locator('[data-feature=reader]').uncheck();
  await page.bringToFront();
  await page.locator('.orbit-browse-switch button:disabled').waitFor();
  await enter('#orbit-dashboard-query', 'Explain evaporation');
  const reply = page.locator('.orbit-agent-turn[data-turn][data-outcome="complete"]')
    .filter({ hasText: 'Explain evaporation' });
  await reply.waitFor();
  assert.match(await reply.innerText(), /liquid/i);
  assert.deepEqual(calls, []);
  const result = await page.evaluate(async () => {
    try { await fetch('/api/orbit-reader', { method: 'POST', body: '{}' }); return 'sent'; }
    catch (error) { return error.reason; }
  });
  assert.equal(result, 'privacy-disabled');
  assert.equal(await page.evaluate(() => fetch('https://en.wikipedia.org/w/api.php?action=query')
    .then(() => 'sent', error => error.reason)), 'privacy-disabled');
  assert.equal(await page.evaluate(() => fetch('/api/orbit-sources', { method: 'POST', body: '{}' })
    .then(() => 'sent', error => error.reason)), 'privacy-disabled');
  await other.locator('[data-feature=ai]').check();
  await page.locator('.orbit-browse-switch button:disabled').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.orbit-browse-switch [aria-pressed=true]').innerText(), 'Auto');
});

test('disabled drafts do not replace an earlier draft or reappear after another window turns saving on', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard', { init: () => {
    if (localStorage.getItem('orbit.agent-workspace.v1')) return;
    localStorage.setItem('orbit.privacy.v1', JSON.stringify({ features: { drafts: false } }));
    localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({ draft: 'Finish the budget tomorrow', turns: [] }));
  } });
  const query = page.locator('#orbit-dashboard-query');
  await query.waitFor();
  assert.equal(await query.inputValue(), '');
  await query.fill('private notes on appointments');
  const other = await page.context().newPage();
  await other.goto(origin);
  await other.locator('#settings-toggle').click();
  await other.locator('#open-privacy-center').click();
  await other.locator('[data-feature=drafts]').check();
  await page.bringToFront();
  await enter('#orbit-dashboard-query', '24 + 17');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1')).turns.length === 1);
  const current = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1')));
  assert.equal(current.draft, 'Finish the budget tomorrow');
  assert.doesNotMatch(JSON.stringify(current), /appointments/);
  await page.reload();
  await query.waitFor();
  assert.equal(await query.inputValue(), 'Finish the budget tomorrow');
});

async function openPrivacyCenter(page) {
  await page.locator('#settings-toggle').click();
  await page.locator('#open-privacy-center').click();
  await page.locator('#privacy-dialog .pc-shell').waitFor();
  return page.locator('#privacy-dialog');
}

test('the Privacy Center downloads, validates, restores and undoes a real workspace backup', async t => {
  const { page, enter } = await launch(t);
  await page.locator('#hero-search-input').fill('Photosynthesis');
  await page.getByRole('option', { name: /Search with sources/ }).click();
  await page.locator('.orbit-agent-turn .or-answer-actions').first().waitFor();
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.getByRole('button', { name: 'Close browser', exact: true }).click();
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-name').fill('Original name');
  await page.locator('#settings-form .primary-button').click();
  let dialog = await openPrivacyCenter(page);
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-backup]').click()]);
  const buffer = await readFile(await file.path());
  const value = JSON.parse(buffer.toString());
  assert.equal(JSON.parse(value.keys['orbit.settings']).name, 'Original name');
  assert.match(value.keys['orbit.agent-workspace.v1'], /Photosynthesis/);
  assert.equal(value.keys['orbit.privacy.v1'], undefined);
  assert.doesNotMatch(await dialog.innerText(), /automatic restore is unavailable/i);
  await dialog.locator('[data-privacy-close]').click();
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-name').fill('Newer name');
  await page.locator('#settings-form .primary-button').click();
  dialog = await openPrivacyCenter(page);
  await dialog.locator('[data-backup-file]').setInputFiles({ name: 'workspace.json', mimeType: 'application/json', buffer });
  await dialog.locator('[data-confirm-restore]').waitFor();
  await dialog.locator('[data-backup-file]').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('not JSON') });
  await dialog.locator('[data-confirm-restore]').waitFor({ state: 'detached' });
  assert.match(await dialog.locator('.pc-message').innerText(), /not valid JSON/);
  await dialog.locator('[data-backup-file]').setInputFiles({ name: 'workspace.json', mimeType: 'application/json', buffer });
  await Promise.all([page.waitForEvent('load'), dialog.locator('[data-confirm-restore]').click()]);
  const name = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.settings')).name);
  assert.equal(await name(), 'Original name');
  dialog = await openPrivacyCenter(page);
  await Promise.all([page.waitForEvent('load'), dialog.locator('[data-undo-restore]').click()]);
  assert.equal(await name(), 'Newer name');
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.backup-journal.v1')), null);
});

test('a real quota failure in the Privacy Center keeps original notes when permanent deletion is declined', async t => {
  const { page } = await launch(t, '/', { init: () => {
    localStorage.setItem('orbit.pages', JSON.stringify({ journalBody: 'Saved until storage returns. '.repeat(1800) }));
  } });
  const dialog = await openPrivacyCenter(page);
  const original = await page.evaluate(() => {
    const original = localStorage.getItem('orbit.pages');
    let i = 0;
    for (const amount of [1024 * 128, 16384, 1024, 100]) {
      for (; i < 1000; i++) {
        try { localStorage.setItem('test.quota.' + i, 'x'.repeat(amount)); }
        catch (error) { if (error.name !== 'QuotaExceededError') throw error; break; }
      }
    }
    if (!i || i === 1000) throw new Error('Could not reproduce a real storage limit');
    return original;
  });
  const notes = dialog.locator('[data-clear-group=notes]');
  let warning = '';
  page.once('dialog', async prompt => { warning = prompt.message(); await prompt.dismiss(); });
  await notes.click();
  assert.match(warning, /permanent/i);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.pages')), original);
  assert.match(await dialog.locator('.pc-message').innerText(), /nothing was removed/i);
  await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('test.quota.')).forEach(key => localStorage.removeItem(key)));
  await notes.click();
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.pages')), null);
  await dialog.locator('[data-restore-clear]').click();
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.pages')), original);
  await dialog.locator('[data-privacy-close]').click();
  await page.locator('.orbit-reload-data').waitFor();
  await page.locator('.orbit-reload-data button').click();
  await page.locator('.orbit-reload-data').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.pages')), original);
});

test('a cross-window clear is not reversed by a stale writer and undo restores the original record', async t => {
  const { page } = await launch(t, '/', { init: () => {
    localStorage.setItem('orbit.pages', '{"journalBody":"A real journal kept in this workspace"}');
  } });
  const other = await page.context().newPage();
  await other.goto(origin);
  await other.locator('.shell').waitFor();
  const before = await other.evaluate(() => localStorage.getItem('orbit.pages'));
  const dialog = await openPrivacyCenter(page);
  await dialog.locator('[data-clear-group=notes]').click();
  await other.locator('.orbit-reload-data').waitFor();
  const saveStale = () => other.evaluate(() => localStorage.setItem('orbit.pages', '{"journalBody":"older content"}'));
  assert.equal(await saveStale(), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.pages')), null);
  await dialog.locator('[data-restore-clear]').click();
  assert.equal(await saveStale(), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.pages')), before);
  await other.reload();
  await other.locator('.shell').waitFor();
  assert.equal(await other.evaluate(() => localStorage.getItem('orbit.pages')), before);
  await other.evaluate(() => localStorage.setItem('orbit.pages', '{"journalBody":"a new edit"}'));
  assert.match(await page.evaluate(() => localStorage.getItem('orbit.pages')), /a new edit/);
});

// Seed once per profile. Reload must exercise the saved record, not the fixture.
function seedManagedTabs() {
  const key = 'orbit.source-browser.v1';
  if (localStorage.getItem(key)) return;
  const tab = (title, path, extra = {}) => ({
    id: crypto.randomUUID(), entries: [{ url: 'https://example.com/' + path, title, view: { mode: 'reader', scrollTop: 0 } }],
    spaceId: 'home', index: 0, pinned: false, ...extra,
  });
  const tabs = [tab('Biology', 'lab'), tab('Pinned lab', 'lab', { pinned: true }), tab('Current lab', 'lab'),
    tab('DNA library', 'dna'), tab('CSS basics', 'styles'), tab('Study copy', 'lab', { spaceId: 'study' })];
  tabs[0].entries.unshift({ url: 'https://example.com/before', title: 'Origins', view: { mode: 'reader', scrollTop: 300 } });
  tabs[0].entries.push({ url: 'https://example.com/after', title: 'Next' });
  tabs[0].index = 1;
  localStorage.setItem(key, JSON.stringify({ tabs, activeId: tabs[2].id, visible: false }));
}
const storedDock = page => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.source-browser.v1')));
const managerData = page => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.tab-manager.v1')));

test('tab manager previews both search fields locally and closes only eligible duplicates after confirmation', async t => {
  const { page, enter, calls } = await launch(t, '/', { init: seedManagedTabs });
  await enter('#hero-search-input', 'show duplicate tabs');
  const panel = page.getByRole('dialog', { name: 'Tab manager', exact: true });
  const action = name => panel.getByRole('button', { name, exact: true });
  await panel.waitFor();
  assert.match(await panel.innerText(), /1 extra copy/);
  assert.equal((await storedDock(page)).tabs.length, 6);
  await action('Preview close').click();
  const confirmation = page.getByRole('alertdialog');
  await confirmation.waitFor();
  assert.equal(await confirmation.evaluate(el => el.contains(document.activeElement)), true);
  await page.keyboard.press('Escape');
  await confirmation.waitFor({ state: 'hidden' });
  assert.equal(await panel.isVisible(), true);
  await action('Preview close').click();
  await confirmation.getByRole('button', { name: 'Close 1 tab', exact: true }).click();
  await panel.getByText(/Restore point saved/).waitFor();
  assert.deepEqual((await storedDock(page)).tabs.map(item => item.entries[item.index].title),
    ['Pinned lab', 'Current lab', 'DNA library', 'CSS basics', 'Study copy']);
  assert.equal((await managerData(page)).restorePoints[0].tabs[0].index, 1);
  await action('Undo').click();
  assert.equal((await storedDock(page)).tabs.length, 6);
  assert.equal((await managerData(page)).restorePoints.length, 0);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await enter('#command-input', 'Move my biology tabs to Study');
  await action('Apply').waitFor();
  await panel.locator('#orbit-tabs-question').fill('Move CSS tabs to Workshop');
  assert.equal(await action('Apply').count(), 0);
  await action('Preview').click();
  await action('Apply').click();
  assert.deepEqual((await storedDock(page)).tabs.map(tab => tab.spaceId), ['home', 'home', 'home', 'home', 'workshop', 'study']);
  assert.deepEqual(calls, []);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), null);
});

test('tab manager groups and named sessions preserve order, selected visit, space, pin and group across reloads', async t => {
  const { page, enter } = await launch(t, '/', { init: seedManagedTabs });
  await page.keyboard.press('Alt+Shift+m');
  const panel = page.locator('dialog.orbit-tabs-dialog');
  const action = name => panel.getByRole('button', { name, exact: true });
  await action('Group by topic').click();
  await action('Apply').click();
  await panel.getByLabel('New group name').fill('Field work');
  await action('Add group').click();
  await action('Details for Biology').click();
  const details = panel.locator('.orbit-tabs-preview');
  await details.getByLabel('Group', { exact: true }).selectOption({ label: 'Field work' });
  await action('Details for Biology').click();
  await panel.locator('.orbit-tabs-preview').getByLabel('Space', { exact: true }).selectOption('workshop');
  await action('Move Biology later in tab strip').click();
  const original = await storedDock(page);
  const groupId = original.tabs[1].group;
  assert.equal((await managerData(page)).groups[groupId].name, 'Field work');
  assert.equal(original.tabs[1].spaceId, 'workshop');
  await action('Sessions').click();
  await panel.getByLabel('Session name').fill('Field Lab');
  await action('Save 6 tabs').click();
  await action('Save snapshot').click();
  assert.equal((await managerData(page)).snapshots.length, 1);
  await action('Close tab manager').click();
  await page.reload();
  await enter('#command-input', 'Close all tabs');
  await action('Review close').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm and close' }).click();
  await panel.getByText(/Restore point saved/).waitFor();
  assert.equal((await storedDock(page)).tabs.length, 0);
  await page.reload();
  await enter('#command-input', 'Restore my Field Lab session');
  await action('Apply').click();
  await panel.waitFor({ state: 'hidden' });
  await page.locator('.orbit-source-tab[data-active=true]').waitFor();
  const restored = await storedDock(page);
  assert.equal(restored.tabs.length, 6);
  assert.equal(restored.activeId, restored.tabs[2].id);
  assert.equal(restored.tabs[0].pinned, true);
  assert.deepEqual(restored.tabs[1].entries, original.tabs[1].entries);
  assert.equal(restored.tabs[1].index, 1);
  assert.equal(restored.tabs[1].group, groupId);
  await page.getByRole('button', { name: 'Manage source tabs', exact: true }).click();
  await action('Recently closed · 6').click();
  await panel.getByLabel('Search recently closed tabs').fill('Biology');
  await action('Reopen').click();
  const reopened = await storedDock(page);
  assert.deepEqual(reopened.tabs.at(-1).entries, original.tabs[1].entries);
  assert.equal(reopened.tabs.at(-1).index, 1);
});

test('tab manager refuses a stale, full or disabled record and rolls back a failed second write', async t => {
  const { page, enter } = await launch(t, '/', { init: seedManagedTabs });
  const original = await storedDock(page);
  const panel = page.locator('dialog.orbit-tabs-dialog');
  const action = name => panel.getByRole('button', { name, exact: true });
  await enter('#command-input', 'Close all tabs');
  await panel.waitFor();
  await page.evaluate(() => {
    const base = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === window.__blockKey) throw new DOMException('Full', 'QuotaExceededError');
      if (key === window.__disabledKey) return false;
      return base.call(this, key, value);
    };
  });
  for (const key of ['orbit.tab-manager.v1', 'orbit.source-browser.v1']) {
    await page.evaluate(key => { window.__blockKey = key; }, key);
    await action('Review close').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm and close' }).click();
    await panel.getByRole('alert').filter({ hasText: /storage is full/ }).waitFor();
    assert.equal(await managerData(page), null);
    assert.deepEqual(await storedDock(page), original);
  }
  await page.evaluate(() => { window.__blockKey = ''; window.__disabledKey = 'orbit.tab-manager.v1'; });
  await action('Review close').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm and close' }).click();
  await panel.getByRole('alert').filter({ hasText: /disabled/ }).waitFor();
  assert.deepEqual(await storedDock(page), original);
  const second = await page.context().newPage();
  await second.goto(origin);
  await second.waitForSelector('.shell');
  await second.keyboard.press('Alt+Shift+m');
  await second.locator('.orbit-tabs-dialog').getByLabel('New group name').fill('Another window');
  await second.getByRole('button', { name: 'Add group', exact: true }).click();
  await page.evaluate(() => { window.__disabledKey = ''; });
  await action('Review close').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm and close' }).click();
  await panel.getByRole('alert').filter({ hasText: /another window/ }).waitFor();
  assert.deepEqual(await storedDock(page), original);
  assert.equal(Object.values((await managerData(page)).groups)[0].name, 'Another window');
});

test('tab manager remains keyboard and touch accessible in a small private window without persisting changes', async t => {
  const { page } = await launch(t, '/', { init: seedManagedTabs, viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  const initial = await storedDock(page);
  await page.evaluate(() => sessionStorage.setItem('orbit.private-session.v1', '1'));
  await page.reload();
  await page.locator('#orbit-private-badge').waitFor();
  await page.keyboard.press('Alt+Shift+m');
  const panel = page.locator('.orbit-tabs-dialog');
  await panel.waitFor();
  for (const size of [[320,568],[568,320],[390,360]]) {
    await page.setViewportSize({ width: size[0], height: size[1] });
    await panel.getByRole('button', { name: 'Sessions', exact: true }).tap();
    assert.ok(await panel.evaluate(el => [...el.querySelectorAll('.orbit-tabs-scroll,.orbit-tabs-body,.orbit-tabs-toolbar')].every(node =>
      node.clientWidth && node.scrollWidth <= node.clientWidth + 1)));
    await panel.getByLabel('Session name').fill('Transient garden');
    await panel.getByRole('button', { name: 'Save 6 tabs', exact: true }).tap();
    await panel.getByRole('alert').filter({ hasText: /disabled/ }).waitFor();
    assert.equal(await managerData(page), null);
    await panel.getByRole('button', { name: 'Tabs', exact: true }).tap();
    await page.keyboard.press('Tab');
    assert.ok(await panel.evaluate(node => node.contains(document.activeElement)));
  }
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.deepEqual(await storedDock(page), initial);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('Transient garden')), false);
});

test('tablet history and agent controls do not overlap search or adjacent actions', async t => {
  const { page } = await launch(t, '/#turbo-ai', { viewport: { width: 768, height: 1024 }, hasTouch: true });
  await page.locator('#turbo-agent').waitFor();
  for (const width of [768, 844, 960, 1024, 1100, 1240, 1440]) {
    await page.setViewportSize({ width, height: 768 });
    const measures = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const select = rect('#turbo-agent');
      const chip = document.querySelector('.turbo-chip');
      return {
        history: rect('#command').left >= rect('.history-controls button:last-child').right,
        agent: select.width >= 76 && select.right <= rect('#turbo-search').left,
        badge: !chip.offsetWidth || (chip.scrollWidth <= chip.clientWidth + 1
          && chip.getBoundingClientRect().right <= rect('#turbo-search').left && select.right <= chip.getBoundingClientRect().left),
      };
    });
    assert.deepEqual(measures, { history: true, agent: true, badge: true }, width + 'px ' + JSON.stringify(measures));
  }
});

test('landscape Canvas leaves cards, zoom and the last menu item reachable above navigation', async t => {
  const { page, button } = await launch(t, '/', { viewport: { width: 568, height: 320 }, isMobile: true, hasTouch: true });
  await page.locator('[data-mobile=canvas]').click();
  const zoom = button('Zoom in');
  await zoom.waitFor();
  const visible = el => {
    const r = el.getBoundingClientRect();
    return r.bottom <= innerHeight && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  };
  assert.ok(await zoom.evaluate(visible));
  assert.ok((await page.locator('.cb-viewport').boundingBox()).height >= 140);
  await button('Add card').waitFor();
  assert.ok(await page.locator('.cb-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
    'all landscape toolbar controls fit without horizontal scrolling');
  await button('Zoom to fit').click();
  await page.locator('.cb-card').first().dblclick();
  await page.locator('.cb-inspector').waitFor();
  await page.waitForFunction(() => {
    const side = document.querySelector('.cb-inspector').getBoundingClientRect();
    const hud = document.querySelector('.cb-hud').getBoundingClientRect();
    return side.x > 0 && hud.right <= side.x + 1 && [...document.querySelectorAll('.cb-card')].every(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= side.x && rect.bottom <= hud.top;
    });
  });
  await button('Close card settings').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.cb-card')].some(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + 24));
  }));
  await zoom.click();
  await button('Templates').click();
  const menu = page.getByRole('menu', { name: 'Canvas templates' });
  const last = menu.getByRole('menuitem').last();
  await last.scrollIntoViewIfNeeded();
  assert.ok(await last.evaluate(visible));
  await last.focus();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.ok(await button('Templates').evaluate(el => el === document.activeElement));
  await button('Export').click();
  const markdown = page.getByRole('menuitem', { name: /Markdown outline/ });
  await markdown.scrollIntoViewIfNeeded();
  assert.ok(await markdown.evaluate(visible));
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.reload();
  await zoom.waitFor();
  assert.ok(await zoom.evaluate(visible));
  assert.ok(await button('Snap to grid').evaluate(visible));
});

test('private, reload and offline notices paint above the full-screen background', async t => {
  const { page, button } = await launch(t, '/', {
    viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true,
    init: () => sessionStorage.setItem('orbit.private-session.v1', '1'),
  });
  await button('End private session').waitFor();
  await page.context().setOffline(true);
  await button('Hide offline message').waitFor();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('orbit:workspace-changed')));
  await button('Reload Orbit').waitFor();
  const covered = await page.evaluate(() => {
    // The background ignores clicks. Include it for one hit test to check
    // paint order, since a hidden button can still receive pointer events.
    const scene = document.querySelector('.orbit-ambient');
    const saved = scene.style.pointerEvents;
    scene.style.pointerEvents = 'auto';
    try {
      return ['#orbit-private-badge', '.orbit-reload-data', '.orbit-offline-banner'].filter(selector => {
        const notice = document.querySelector(selector);
        const box = notice.getBoundingClientRect();
        return !notice.contains(document.elementFromPoint(box.left + 20, box.top + box.height / 2));
      });
    } finally { scene.style.pointerEvents = saved; }
  });
  assert.deepEqual(covered, []);
  await button('Hide offline message').click();
  await button('Hide offline message').waitFor({ state: 'hidden' });
  assert.ok(await button('End private session').isVisible());
  assert.ok(await button('Reload Orbit').isVisible());
});

test('a saved reading can resume beside phone navigation without masking a tap target', async t => {
  const { page, button, enter } = await launch(t, '/', {
    viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true,
  });
  await page.evaluate(() => localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([{
    url: 'https://example.org/guide', title: 'Garden guide', paragraphs: ['Sapphire telescope by the apple trees.'],
  }])));
  await page.locator('#command-input').fill('sapphire telescope');
  await page.getByRole('option', { name: /Garden guide.*Saved reading/ }).click();
  await page.locator('.orbit-remote-reader').waitFor();
  await button('Close browser').click();
  await page.goto(origin + '/#turbo-ai');
  await enter('#turbo-input', 'What is 21 × 2?');
  await page.locator('.turbo-message[data-role=assistant] p').filter({ hasText: '42' }).first().waitFor();
  await page.locator('#turbo-input').fill('Keep the typed question');
  const resume = button('Resume browser');
  await resume.waitFor();
  for (const [width, height] of [[320,568], [390,780], [568,320], [768,1024], [844,390]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const targets = await page.locator('.orbit-bottom-nav button').evaluateAll(buttons => {
      const r = document.querySelector('.orbit-return-source').getBoundingClientRect();
      return buttons.filter(el => {
        const b = el.getBoundingClientRect();
        return !b.width || !b.height || (b.right > r.left && b.left < r.right && b.bottom > r.top && b.top < r.bottom);
      }).map(el => el.dataset.mobile);
    });
    assert.deepEqual(targets, [], 'Navigation covered at ' + width + 'px by Resume browser');
    assert.ok((await resume.boundingBox()).height >= 36);
  }
  await resume.click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('orbit.turbo.drafts.v1')?.includes('Keep the typed question')), true);
});

test('standalone chat follows the answer after expanding and then shrinking the viewport', async t => {
  const { page, enter } = await launch(t, '/#turbo-ai', {
    viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true,
  });
  await enter('#turbo-input', 'What is 21 × 2?');
  const pane = page.locator('.turbo-scroll');
  await page.locator('.turbo-message[data-role=assistant] p').filter({ hasText: '42' }).first().waitFor();
  await page.waitForFunction(() => document.querySelector('.turbo-scroll').scrollTop > 1);
  await page.setViewportSize({width: 1024, height: 1024});
  await page.waitForFunction(() => document.querySelector('.turbo-scroll').scrollTop === 0);
  await page.setViewportSize({width: 390, height: 370});
  await page.waitForFunction(() => {
    const bounds = document.querySelector('.turbo-scroll').getBoundingClientRect();
    const text = document.querySelector('.turbo-message[data-role=assistant] p').getBoundingClientRect();
    return bounds.height < 200 && text.top >= bounds.top && text.bottom <= bounds.bottom + 1;
  });
  await pane.evaluate(element => {
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
    element.scrollTop = 0;
  });
  await page.setViewportSize({width: 375, height: 360});
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await pane.evaluate(element => element.scrollTop), 0);
});

test('session restoration skips removed and misplaced links without moving the selected tab', async t => {
  const { page } = await launch(t, '/', { init: () => {
    localStorage.setItem('orbit.links', JSON.stringify([
      { id: 'link-reading', spaceId: 'study', title: 'Saved reading', url: 'https://example.org/reading' },
    ]));
    localStorage.setItem('orbit.navigation', JSON.stringify({
      visits: [
        { spaceId: 'home', tabId: 'today' },
        { spaceId: 'study', tabId: 'link-removed' },
        null,
        { spaceId: 'workshop', tabId: 'link-reading' },
        { spaceId: 'study', tabId: 'link-reading' },
        { spaceId: 'study', tabId: 'chemistry' },
      ],
      index: 4,
    }));
  } });
  assert.equal(await page.locator('#saved-link-title').innerText(), 'Saved reading');
  await page.locator('.history-controls [data-action=back]').click();
  await page.locator('#hero-search-input').waitFor();
  await page.locator('.history-controls [data-action=forward]').click();
  assert.equal(await page.locator('#saved-link-title').innerText(), 'Saved reading');
  await page.locator('.history-controls [data-action=forward]').click();
  assert.match(await page.title(), /Reaction rates/);
});

test('the closed phone drawer skips layout and restores a late first open without losing its scroll', async t => {
  const { page } = await launch(t, '/', {
    viewport: { width: 375, height: 530 }, isMobile: true, hasTouch: true,
    init: () => localStorage.setItem('orbit.workspace-positions.v1', JSON.stringify({ 'home/today': { '.sidebar-scroll': 72 } })),
  });
  const drawer = page.locator('#workspace-sidebar');
  await drawer.waitFor({ state: 'attached' });
  assert.ok(await drawer.evaluate(el => el.inert && el.getClientRects().length === 0));
  await page.waitForTimeout(850); // Longer than the usual 750 ms scroll restoration window.
  await page.locator('#sidebar-toggle').click();
  await page.waitForFunction(() => document.querySelector('.sidebar-scroll').scrollTop === 72);
  assert.equal(await drawer.evaluate(el => el.inert), false);
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  assert.ok(await drawer.evaluate(el => el.inert));
});

test('Canvas keeps the focused card editor visible while a phone keyboard shrinks the viewport', async t => {
  const { page } = await launch(t, '/', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.locator('[data-mobile="canvas"]').click();
  await page.locator('.cb-card').first().dblclick();
  const input = page.locator('.cb-fields textarea');
  await input.fill('Keep this text');
  await input.evaluate(el => el.setSelectionRange(5, 9));
  for (const height of [471, 370, 310, 844]) {
    await page.setViewportSize({ width: 390, height });
    await page.waitForFunction(() => {
      const el = document.querySelector('.cb-fields textarea');
      const r = el.getBoundingClientRect();
      const fields = el.closest('.cb-fields').getBoundingClientRect();
      return document.activeElement === el && r.top >= fields.top && r.bottom <= fields.bottom &&
        document.elementFromPoint(r.left + 18, r.bottom - 10) === el;
    });
    assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), [5, 9]);
  }
  await page.keyboard.type('new');
  assert.equal(await input.inputValue(), 'Keep new text');
});

test('explicit chat routes override an open phone drawer and Canvas without losing the current draft', async t => {
  const { page } = await launch(t, '/', { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const spaces = page.locator('[data-mobile="spaces"]');
  const input = page.locator('#turbo-input');
  await spaces.click();
  await page.goto(origin + '/orbitbrowser/#turbo-ai');
  await input.fill('Keep this local draft', { timeout: 5500 });
  assert.equal(await spaces.getAttribute('aria-expanded'), 'false');
  await spaces.click();
  await page.evaluate(() => { location.hash = '#turboagents'; });
  await page.waitForFunction(() => !document.querySelector('#workspace')?.inert);
  assert.equal(await input.inputValue(), 'Keep this local draft');
  await page.locator('[data-mobile="canvas"]').click();
  await page.locator('.cb-world .cb-card').first().waitFor();
  await page.evaluate(() => { location.hash = '#turbo-ai'; });
  await input.waitFor({ timeout: 5500 });
  assert.equal(await input.inputValue(), 'Keep this local draft');
  assert.equal(await page.locator('.cb-world').count(), 0);
});

test('rotating with Spaces open restores the workspace and keeps both drawer controls accessible', async t => {
  const { page } = await launch(t, '/', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const spaces = page.locator('[data-mobile="spaces"]');
  const toggle = page.locator('#sidebar-toggle');
  const drawer = page.locator('#workspace-sidebar');
  const workspace = page.locator('#workspace');
  const hero = page.locator('#hero-search-input');
  await spaces.focus();
  await page.keyboard.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await spaces.getAttribute('aria-expanded'), 'true');
  assert.equal(await workspace.evaluate(el => el.inert), true);
  await page.keyboard.press('Escape');
  assert.ok(await spaces.evaluate(el => document.activeElement === el));
  assert.equal(await spaces.getAttribute('aria-expanded'), 'false');
  await spaces.click();
  await page.reload();
  await drawer.waitFor();
  assert.equal(await workspace.evaluate(el => el.inert), true, 'restored drawer shields the page');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForFunction(() => !document.querySelector('#workspace')?.inert);
  await hero.focus();
  assert.ok(await hero.evaluate(el => document.activeElement === el), 'the workspace can take focus after rotation');
  await page.keyboard.press('Escape');
  await spaces.click();
  assert.ok(await drawer.evaluate(el => el.contains(document.activeElement)));
  assert.equal(await spaces.getAttribute('aria-expanded'), null, 'a permanently visible rail is not a disclosure');
  await page.setViewportSize({ width: 390, height: 844 });
  await drawer.waitFor({ state: 'hidden' });
  // CSS can hide the rail before the ResizeObserver callback. Wait for
  // focus to land on the toggle and then require the complete drawer state.
  await page.locator('#sidebar-toggle:focus').waitFor();
  assert.equal(await spaces.getAttribute('aria-expanded'), 'false');
  assert.equal(await workspace.evaluate(el => el.inert), false);
  assert.equal(await drawer.evaluate(el => el.inert), true);
  await toggle.click();
  assert.equal(await spaces.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.ok(await toggle.evaluate(el => document.activeElement === el));
});

test('immediate dialog closure saves the latest draft, and editing a saved link leaves the new link draft alone', async t => {
  const { page, button } = await launch(t);
  const noteBody = page.locator('#note-body');
  const openNote = button('New note').first();
  await openNote.click();
  await noteBody.fill('First version');
  await page.waitForFunction(() => localStorage.getItem('orbit.draft.note.v1')?.includes('First version'));
  await noteBody.fill('Revised just before closing');
  await page.keyboard.press('Escape');
  await openNote.click();
  assert.equal(await noteBody.inputValue(), 'Revised just before closing');
  await page.locator('#note-title').fill('Field notes');
  await button('Create note').click();
  await page.locator('.note-studio').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.draft.note.v1')), null);

  const newLink = page.locator('#add-link');
  await newLink.click();
  await page.locator('#link-url').fill('https://example.com/first');
  await button('Save link').click();
  await page.locator('#edit-link').waitFor();
  await newLink.click();
  await page.locator('#link-url').fill('https://example.org/draft');
  await page.locator('#link-title').fill('Still working');
  await button('Close link editor').click();
  await page.locator('#edit-link').click();
  assert.equal(await page.locator('#link-url').inputValue(), 'https://example.com/first');
  await page.locator('#link-title').fill('Renamed');
  await button('Save link').click();
  await newLink.click();
  assert.equal(await page.locator('#link-url').inputValue(), 'https://example.org/draft');
  assert.equal(await page.locator('#link-title').inputValue(), 'Still working');
  await page.locator('#link-url').fill('https://example.org/private?token=secret1234');
  await page.keyboard.press('Escape');
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('orbit.draft.link.v1') || ''), /secret1234/);
});

test('a stale draft cannot clear another window’s edit and refused writes keep the dialog open', async t => {
  const { page, button } = await launch(t);
  const other = await page.context().newPage();
  await other.goto(origin);
  await button('New note').first().click();
  await other.getByRole('button', { name: 'New note', exact: true }).first().click();
  await other.locator('#note-body').fill('Other window');
  await other.keyboard.press('Escape');
  await page.waitForFunction(() => localStorage.getItem('orbit.draft.note.v1')?.includes('Other window'));
  const body = page.locator('#note-body');
  await body.fill('Keep my text');
  const warnings = [];
  page.on('dialog', async dialog => { warnings.push(dialog.message()); await dialog.dismiss(); });
  await page.keyboard.press('Escape');
  assert.match(warnings[0] || '', /another window/i);
  assert.equal(await body.inputValue(), 'Keep my text');
  assert.ok(await body.isVisible());
  await page.locator('#note-title').fill('Separate note');
  await button('Create note').click();
  await page.locator('.note-studio').waitFor();
  await button('New note').first().click();
  assert.equal(await body.inputValue(), 'Other window');
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'orbit.draft.note.v1') throw new DOMException('Full', 'QuotaExceededError');
      return set.call(this, key, value);
    };
  });
  await body.fill('Space ran out');
  await button('Close note editor').click();
  assert.match(warnings.at(-1), /storage/i);
  assert.ok(await body.isVisible());
  assert.equal(await body.inputValue(), 'Space ran out');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.draft.note.v1')).body), 'Other window');
});

test('device release · Canvas fits to the visible board on startup, resize and explicit Fit', async t => {
  const { page, button } = await launch(t, '/', { viewport: { width: 1440, height: 900 } });
  await button('Canvas').click();
  await page.locator('.cb-inspector').waitFor();
  const centered = withInspector => page.waitForFunction(expected => {
    const viewport = document.querySelector('.cb-viewport')?.getBoundingClientRect();
    const panel = document.querySelector('.cb-inspector')?.getBoundingClientRect();
    const cards = Array.from(document.querySelectorAll('.cb-world .cb-card, .cb-world .cb-frame'),
      item => item.getBoundingClientRect());
    if (!viewport || !cards.length || Boolean(panel) !== expected) return false;
    const left = Math.min(...cards.map(card => card.left));
    const right = Math.max(...cards.map(card => card.right));
    const limit = panel?.left ?? viewport.right;
    return left >= viewport.left && right <= limit && Math.abs(left + right - viewport.left - limit) < 3;
  }, withInspector);
  await centered(true);
  await page.setViewportSize({ width: 1366, height: 820 });
  await centered(true);
  await button('Zoom in').click();
  await button('Zoom to fit').click();
  await centered(true);
  await button('Close card settings').click();
  await button('Zoom to fit').click();
  await centered(false);
});

test('device release · settings downloads a device-only backup, previews it and supports undo', async t => {
  const { page, calls } = await launch(t);
  const submissions = [];
  page.on('request', request => {
    if (request.method() === 'POST' || request.method() === 'PUT') submissions.push(request.url());
  });
  const settings = page.locator('#settings-toggle');
  const saveName = async name => {
    await page.locator('#settings-name').fill(name);
    await page.locator('#settings-form .primary-button').click();
  };
  const savedName = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.settings')).name);
  await settings.click();
  await saveName('Before');
  await settings.click();
  const section = page.locator('#settings-group-data').locator('..');
  assert.match(await section.locator('.settings-backup').first().innerText(), /Saved on this device only/i);
  assert.equal(await section.locator('#export-notes').count(), 1);
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#export-workspace').click()]);
  const name = file.suggestedFilename();
  assert.match(name, /^orbit-workspace-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const buffer = await readFile(await file.path());
  const { keys } = JSON.parse(buffer.toString());
  assert.equal(JSON.parse(keys['orbit.settings']).name, 'Before');
  assert.equal(keys['orbit.privacy.v1'], undefined);
  assert.equal(keys['orbit.backup-journal.v1'], undefined);
  const status = await page.locator('#workspace-backup-status').innerText();
  assert.ok(status.includes(Object.keys(keys).length + ' item'));
  assert.match(status, /[\d.]+ (?:B|KB|MB)\).*Nothing was uploaded/i);
  await saveName('After');
  await settings.click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#restore-workspace').click()]);
  await chooser.setFiles({ name, mimeType: 'application/json', buffer });
  const confirm = page.locator('#privacy-dialog [data-confirm-restore]');
  await confirm.waitFor();
  assert.equal(await savedName(), 'After');
  assert.equal(await confirm.evaluate(el => el === document.activeElement), true);
  await Promise.all([page.waitForEvent('load'), confirm.click()]);
  assert.equal(await savedName(), 'Before');
  const dialog = await openPrivacyCenter(page);
  await Promise.all([page.waitForEvent('load'), dialog.locator('[data-undo-restore]').click()]);
  assert.equal(await savedName(), 'After');
  assert.deepEqual(calls, []);
  assert.deepEqual(submissions, []);
});

test('device release · narrow settings reports blocked downloads and rejects an invalid restore', async t => {
  const { page } = await launch(t, '/', { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  const openSettings = async () => {
    const spaces = page.locator('[data-mobile="spaces"]');
    if (await spaces.getAttribute('aria-expanded') !== 'true') await spaces.click();
    await page.locator('#settings-toggle').click();
  };
  await openSettings();
  await page.locator('#settings-name').fill('Keep me');
  await page.locator('#settings-form .primary-button').click();
  await openSettings();
  await page.evaluate(() => {
    HTMLAnchorElement.prototype.click = function () { throw new Error('Downloads blocked'); };
  });
  await page.locator('#export-workspace').click();
  assert.match(await page.locator('#workspace-backup-status').innerText(), /Could not start the download/i);
  for (const id of ['#export-workspace', '#restore-workspace']) {
    const rect = await page.locator(id).boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 320);
  }
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#restore-workspace').click()]);
  await chooser.setFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('bad input') });
  await page.locator('#privacy-dialog .pc-message').filter({ hasText: /not valid JSON/i }).waitFor();
  assert.equal(await page.locator('[data-confirm-restore]').count(), 0);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.settings')).name), 'Keep me');
});

test('device release · saved claims link only to their own evidence, including opposing passages', async t => {
  const { page } = await launch(t, '/#orbit-dashboard', { init: () => {
    const sources = [
      { title: 'Dawn', url: 'https://example.org', excerpt: 'The ferry is electric.' },
      { title: 'Dusk', url: 'https://example.com/report', excerpt: 'The ferry is not electric.' },
    ];
    const passages = sources.map(source => ({ url: source.url, quote: source.excerpt }));
    const turn = (id, fields) => ({ id, question: 'Check these claims', when: 12,
      result: { kind: 'digest', text: 'Checked claims', sources, ...fields } });
    localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({ turns: [
      turn('legacy', { points: ['First point', 'Second point'], citation: sources[1].url }),
      turn('sparse', { points: ['First point', 'Second point', 'Last point'],
        citations: [sources[0].url, 'https://example.org/absent', sources[1].url] }),
      turn('claims', { points: ['Not found · Crossing time\nWeak quote', 'Conflicting evidence · Ferry power'],
        citations: [sources[1].url], factcheck: { rows: [
          { verdict: 'unsupported', quote: 'Weak quote', source: sources[1].url, passages: [passages[1]] },
          { verdict: 'mixed', source: sources[0].url, passages },
        ] } }),
    ] }));
  } });
  const points = id => page.locator('[data-turn="' + id + '"] .or-formatted li');
  await points('claims').last().waitFor();
  assert.equal(await points('legacy').count(), 2);
  assert.equal(await points('legacy').locator('.or-footnote').count(), 0);
  assert.deepEqual(await points('sparse').locator('.or-footnote').allTextContents(), ['1', '2']);
  assert.equal(await points('sparse').nth(1).locator('.or-footnote').count(), 0);
  assert.doesNotMatch(await points('claims').first().innerText(), /Weak quote/);
  assert.equal(await points('claims').first().locator('.or-footnote').count(), 0);
  const links = points('claims').last().locator('.or-footnote');
  assert.deepEqual(await links.allTextContents(), ['1', '2']);
  assert.equal(await links.first().getAttribute('title'), 'Dawn');
  assert.equal(await links.last().getAttribute('title'), 'Dusk');
});

test('Canvas outline finds an unmounted card and jumps to an open task with the keyboard', async t => {
  const { page, button, calls } = await launch(t);
  await page.evaluate(() => {
    const nodes = Array.from({ length: 122 }, (_, i) => ({
      id: 'node-cell-' + i, kind: 'sticky', title: 'Item ' + i, x: i * 260, y: 50,
    }));
    Object.assign(nodes.at(-1), { kind: 'task', title: 'Supplies', tasks: [
      { title: 'Return the projector', done: true }, { title: 'Reserve the café room' },
    ] });
    const board = { id: 'board-offscreen', title: 'Workshop', nodes, edges: [] };
    localStorage.setItem('orbit.boards.v1', JSON.stringify({ version: 1, boards: [board], activeId: board.id }));
    localStorage.setItem('orbit.board-view.v1', JSON.stringify({ [board.id]: { x: 48, y: 1, zoom: 1 } }));
  });
  await button('Canvas').click();
  await page.locator('.cb-card').first().waitFor();
  const last = page.locator('[data-node-id="node-cell-121"]');
  assert.equal(await last.count(), 0);
  await button('Find on board').click();
  const find = page.getByRole('combobox', { name: 'Find a card or task' });
  await find.fill('cafe room');
  assert.equal(await page.locator('.cb-find-row').count(), 1);
  await find.press('Escape');
  assert.equal(await find.inputValue(), '');
  await button('Open tasks · 1').click();
  assert.match(await page.locator('.cb-find-row').innerText(), /Supplies/);
  await find.press('Enter');
  await page.locator('[data-node-id="node-cell-121"]:focus').waitFor();
  const { x, width } = await last.boundingBox();
  assert.ok(x > (await page.locator('.cb-viewport').boundingBox()).x);
  assert.ok(x + width < (await page.locator('.cb-inspector').boundingBox()).x);
  await page.keyboard.press('/');
  assert.ok(await find.evaluate(el => el === document.activeElement));
  await find.fill('Item 1');
  await find.press('ArrowDown');
  await find.press('Enter');
  await page.locator('[data-node-id="node-cell-10"]:focus').waitFor();
  assert.deepEqual(calls, []);
});

test('Canvas opening the tablet inspector keeps the entire fitted board in view without another Fit click', async t => {
  const { page, button } = await launch(t, '/', { viewport: { width: 1024, height: 640 } });
  await button('Canvas').click();
  const third = page.locator('.cb-card').nth(2);
  await third.click();
  await page.locator('.cb-inspector').waitFor();
  await page.waitForFunction(() => {
    const left = document.querySelector('.cb-viewport').getBoundingClientRect().left;
    const right = document.querySelector('.cb-inspector').getBoundingClientRect().left;
    return [...document.querySelectorAll('.cb-card')].every(card => {
      const rect = card.getBoundingClientRect();
      return rect.left >= left && rect.right <= right;
    });
  });
  assert.equal(await page.locator('.cb-minimap').count(), 0);
  const oldWidth = (await third.boundingBox()).width;
  await button('Close card settings').click();
  await page.waitForFunction(w => document.querySelector('.cb-card').getBoundingClientRect().width > w, oldWidth);
});

test('Canvas on a small phone keeps fitted titles, short actions and a single active destination', async t => {
  const { page, button } = await launch(t, '/', { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
  await page.locator('[data-mobile=canvas]').tap();
  await button('Zoom to fit').tap();
  assert.ok(await page.locator('.cb-card h3').last().isVisible());
  assert.ok((await page.locator('.cb-toolbar').boundingBox()).height <= 116);
  assert.equal(await page.locator('[data-mobile=home]').getAttribute('aria-current'), 'false');
  assert.equal(await page.locator('[data-mobile=canvas]').getAttribute('aria-pressed'), 'true');
  await button('Find on board').tap();
  await page.getByRole('combobox', { name: 'Find a card or task' }).fill('Idea six');
  await page.locator('.cb-find-row').first().tap();
  await page.locator('.cb-card.is-selected:focus').waitFor();
  assert.match(await page.locator('.cb-card.is-selected').innerText(), /Idea six/);
  assert.equal(await page.locator('.cb-inspector').count(), 0);
  await button('Add card').tap();
  await page.getByRole('menuitem', { name: 'Add task card' }).tap();
  await page.locator('.cb-task-editor').waitFor();
  assert.equal(await page.locator('.cb-card').count(), 7);
});

test('Canvas editing retains task names, spaces and redo history through a focus change', async t => {
  const { page, button } = await launch(t);
  await button('Canvas').click();
  await button('Add task card').click();
  const task = page.getByRole('textbox', { name: 'Task text' });
  const title = page.locator('.cb-fields').getByRole('textbox', { name: 'Title', exact: true });
  await task.fill('');
  assert.equal(await task.count(), 1);
  await task.pressSequentially('Pick up lunch');
  await task.blur();
  assert.equal(await task.inputValue(), 'Pick up lunch');
  await title.fill('');
  await title.pressSequentially('Friday meeting');
  await title.blur();
  assert.equal(await title.inputValue(), 'Friday meeting');
  await button('Undo canvas change').click();
  assert.equal(await title.inputValue(), 'Task list');
  await title.focus();
  await title.blur();
  assert.ok(await button('Redo canvas change').isEnabled());
  await button('Redo canvas change').click();
  assert.equal(await title.inputValue(), 'Friday meeting');
  await button('Undo canvas change').click();
  assert.equal(await title.inputValue(), 'Task list');
  await task.fill('');
  await task.blur();
  assert.equal(await task.inputValue(), 'Pick up lunch');
  await page.reload();
  await page.locator('.cb-card[data-kind=task]').getByText('Pick up lunch').waitFor();
});

test('Canvas saves the readable part of an incomplete board as a copy without replacing the original', async t => {
  const { page, button } = await launch(t, '/', { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
  const original = { id: 'board-older', title: 'Recovered notes', edges: [], nodes: [
    { id: 'node-known', kind: 'sticky', title: 'Agenda' },
    { id: 'node-unknown', kind: 'future-format', title: 'Keep this', details: ['Future data'] },
  ] };
  await page.evaluate(board => localStorage.setItem('orbit.boards.v1', JSON.stringify({
    version: 1, activeId: board.id, boards: [board],
  })), original);
  const boards = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.boards.v1')).boards);
  await page.locator('[data-mobile="canvas"]').click();
  assert.match(await page.locator('.cb-save-warning').innerText(), /could not be read/);
  await page.locator('.cb-title-input').fill('Readable notes');
  assert.deepEqual(await boards(), [original]);
  await button('Save a copy').tap();
  const [unchanged, copy] = await boards();
  assert.deepEqual(unchanged, original);
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.title, 'Readable notes (copy)');
  assert.equal(copy.nodes[0].title, 'Agenda');
  await page.reload();
  await page.locator('.cb-save.is-saved').waitFor();
  assert.equal(await page.locator('.cb-save-warning').count(), 0);
  assert.equal(await page.locator('.cb-title-input').inputValue(), copy.title);
});

test('Canvas conflicting windows keep both versions and offer the latest saved board', async t => {
  const { page, button } = await launch(t);
  await button('Canvas').click();
  await page.locator('.cb-card').first().click();
  const other = await page.context().newPage();
  other.setDefaultTimeout(6000);
  await other.goto(origin);
  if (await other.locator('#canvas-toggle').getAttribute('aria-pressed') !== 'true') await other.locator('#canvas-toggle').click();
  await other.locator('.cb-card').first().click();
  const editor = p => p.locator('.cb-fields').getByRole('textbox', { name: 'Title', exact: true });
  const boards = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.boards.v1')).boards);
  await editor(other).fill('Updated elsewhere');
  await page.locator('.cb-save.is-stale').waitFor();
  await editor(page).fill('My alternative');
  await page.locator('.cb-save.is-conflict').waitFor();
  assert.deepEqual((await boards()).map(board => board.nodes[0].title), ['Updated elsewhere']);
  await button('Save a copy').click();
  assert.deepEqual((await boards()).map(board => board.nodes[0].title), ['Updated elsewhere', 'My alternative']);
  assert.equal(await page.locator('.cb-save-warning').count(), 0);
  await page.getByRole('combobox', { name: 'Choose a board' }).selectOption({ label: 'Brainstorm' });
  await editor(other).fill('Next update');
  await button('Load latest').click();
  assert.equal(await page.locator('.cb-card h3').first().innerText(), 'Next update');
  assert.equal((await boards()).length, 2);
  await other.close();
});

test('Canvas a refused save stays available across internal navigation and can be retried', async t => {
  const { page, button } = await launch(t);
  await button('Canvas').click();
  await page.locator('.cb-card').first().click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'orbit.boards.v1') throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, key, value);
    };
    window.restoreBoardWrites = () => { Storage.prototype.setItem = original; };
  });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.boards.v1')).boards[0].nodes[0].text);
  const originalText = await saved();
  await page.locator('.cb-fields textarea').fill('Protect this draft');
  await button('Retry save').waitFor();
  assert.notEqual(await saved(), 'Protect this draft');
  await button('Canvas').click();
  await page.locator('#hero-search-input').waitFor();
  await button('Canvas').click();
  await page.locator('.cb-card').first().getByText('Protect this draft').waitFor();
  await page.evaluate(() => window.restoreBoardWrites());
  await button('Retry save').click();
  await page.locator('.cb-save.is-saved').waitFor();
  assert.equal(await saved(), 'Protect this draft');
  await button('Undo canvas change').click();
  assert.equal(await saved(), originalText);
  await button('Redo canvas change').click();
  assert.equal(await saved(), 'Protect this draft');
});

test('selective restore keeps newer entries, works by keyboard on a phone and undoes only the selected records', async t => {
  const { page, calls } = await launch(t, '/', { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  const writes = [];
  page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
  const settings = async () => {
    const spaces = page.locator('[data-mobile="spaces"]');
    if (await spaces.getAttribute('aria-expanded') !== 'true') await spaces.click();
    await page.locator('#settings-toggle').click();
  };
  await settings();
  await page.evaluate(() => {
    localStorage.setItem('orbit.pages', JSON.stringify({ journalBody: 'Old journal' }));
    localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([{
      url: 'https://example.org/guide', title: 'Travel guide', paragraphs: ['A quiet beach.'],
    }]));
  });
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#export-workspace').click()]);
  await page.evaluate(() => {
    localStorage.setItem('orbit.pages', JSON.stringify({ journalBody: 'New journal' }));
    localStorage.removeItem('orbit.saved-readings.v1');
  });
  await page.locator('#restore-workspace-file').setInputFiles(await file.path());
  const review = page.locator('.pc-review');
  const confirm = review.locator('[data-confirm-restore]');
  const reading = review.locator('[data-restore-item="orbit.saved-readings.v1"]');
  const journal = review.locator('[data-restore-item="orbit.pages"]');
  await confirm.waitFor();
  assert.ok(await review.evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.doesNotMatch(await review.innerText(), /Old journal|New journal|A quiet beach/);
  assert.equal(await journal.getAttribute('data-change'), 'replace');
  assert.equal(await reading.getAttribute('data-change'), 'add');
  await review.locator('[data-choose="none"]').click();
  assert.ok(await confirm.isDisabled());
  await journal.press('Space');
  assert.ok(await journal.isChecked());
  await review.locator('[data-choose="all"]').click();
  assert.ok(await reading.isChecked());
  await review.locator('[data-choose="add"]').press('Enter');
  assert.ok(await reading.isChecked());
  assert.equal(await journal.isChecked(), false);
  assert.match(await review.locator('#pc-restore-count').innerText(), /Add 1 · Replace 0/);
  await page.evaluate(() => localStorage.setItem('orbit.pages', JSON.stringify({ journalBody: 'Changed after review' })));
  const body = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.pages')).journalBody);
  await Promise.all([page.waitForEvent('load'), confirm.click()]);
  assert.equal(await body(), 'Changed after review');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.saved-readings.v1'))[0].title), 'Travel guide');
  assert.deepEqual(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('orbit.backup-journal.v1')).previous)), ['orbit.saved-readings.v1']);
  await settings();
  await page.locator('#open-privacy-center').click();
  await Promise.all([page.waitForEvent('load'), page.locator('[data-undo-restore]').click()]);
  assert.equal(await body(), 'Changed after review');
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.saved-readings.v1')), null);
  assert.deepEqual(calls, []);
  assert.deepEqual(writes, []);
});

test('selective restore shows an unchanged file, then blocks new edits to a selected collection', async t => {
  const { page } = await launch(t);
  const dialog = await openPrivacyCenter(page);
  await page.evaluate(() => {
    localStorage.setItem('orbit.pages', JSON.stringify({ journalBody: 'Old' }));
  });
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-backup]').click()]);
  const input = dialog.locator('[data-backup-file]');
  const confirm = dialog.locator('[data-confirm-restore]');
  await input.setInputFiles(await file.path());
  await confirm.waitFor();
  assert.ok(await confirm.isDisabled());
  assert.match(await dialog.locator('#privacy-title').innerText(), /already up to date/i);
  await dialog.locator('[data-cancel-restore]').click();
  const save = text => page.evaluate(journalBody => localStorage.setItem('orbit.pages', JSON.stringify({ journalBody })), text);
  await save('First edit');
  await input.setInputFiles(await file.path());
  await dialog.locator('[data-restore-item="orbit.pages"]').waitFor();
  await save('Latest edit');
  await confirm.click();
  await dialog.getByRole('alert').filter({ hasText: /changed after the preview/ }).waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.pages')).journalBody), 'Latest edit');
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.backup-journal.v1')), null);
});

test('claim evidence in Ask keeps numbering across reloads and excludes stale quotes from copy and notes', async t => {
  const { page, calls, enter } = await launch(t, '/#orbit-dashboard', {
    viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true,
    init: () => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.lastCopy = text; } } });
      if (localStorage.getItem('orbit.agent-workspace.v1')) return;
      const sources = ['The ferry is electric.', 'The ferry is not electric.', 'The ferry seats 80.'].map((excerpt, i) => ({
        title: 'Guide ' + (i + 1), excerpt, url: 'https://example.org/guide-' + (i + 1),
      }));
      const rows = [
        { verdict: 'supported', claim: 'Ferry capacity', quote: sources[2].excerpt, source: sources[2].url },
        { verdict: 'mixed', claim: 'Electric ferry', passages: sources.slice(0, 2).map((item, i) =>
          ({ url: item.url, quote: item.excerpt, stance: i ? 'opposes' : 'supports' })) },
        { verdict: 'supported', claim: 'Free crossing', quote: 'Invalid quotation', source: sources[0].url },
      ];
      localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({ turns: [
        { id: 'ferry', question: 'Ferry fact check', when: 12, result: { kind: 'digest', heading: 'Ferry fact check',
          text: 'Invalid quotation', points: rows.map(row => row.claim), sources, factcheck: { rows } } },
      ] }));
    },
  });
  const original = page.locator('[data-turn="ferry"]');
  await original.locator('[data-verdict="incomplete"]').waitFor();
  assert.doesNotMatch(await original.innerText(), /Invalid quotation/);
  assert.deepEqual(await original.locator('.or-footnote').allTextContents(), ['3', '1', '2']);
  await original.getByRole('button', { name: 'Copy', exact: true }).click();
  const copied = await page.evaluate(() => window.lastCopy);
  assert.match(copied, /Incomplete evidence/);
  assert.doesNotMatch(copied, /Invalid quotation/);
  await original.getByRole('button', { name: 'Save to Notes', exact: true }).click();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1'))[0].text), copied);
  await original.getByRole('button', { name: /Show both sides of claim 2/ }).click();
  const latest = page.locator('.orbit-agent-turn[data-turn]').last();
  await latest.getByText('Evidence for claim 2', { exact: true }).waitFor();
  assert.deepEqual(await latest.locator('.or-footnote').allTextContents(), ['1', '2']);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1')).turns.length === 2);
  await page.reload();
  await latest.getByText('Evidence for claim 2', { exact: true }).waitFor();
  await page.context().setOffline(true);
  await enter('#orbit-dashboard-query', 'What supports the first claim?');
  await latest.getByText('Evidence for claim 1', { exact: true }).waitFor();
  assert.deepEqual(await latest.locator('.or-footnote').allTextContents(), ['3']);
  assert.match(await latest.locator('.or-source-domain').innerText(), /\[3\]/);
  await enter('#orbit-dashboard-query', 'What supports claim 3?');
  await latest.getByText(/No matching passage is saved/).waitFor();
  assert.equal(await latest.getAttribute('data-outcome'), 'limited');
  assert.match(await page.locator('#orbit-agent-announcement').innerText(), /^Answer limited/);
  assert.deepEqual(calls, []);
});

test('an inline excerpt is keyboard accessible and stays local until a source is opened', async t => {
  const { page, calls } = await launch(t, '/#orbit-dashboard', { init: () => {
    const url = 'https://example.org/bridge';
    const result = { kind: 'digest', text: 'A bridge reopened', points: ['A bridge reopened.'], citations: [url],
      sources: [{ url, title: 'Bridge works', excerpt: 'Work began in July. The footbridge opened again in October.' }] };
    localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({ turns: [{ id: 'bridge', question: 'When?', when: 1, result }] }));
  } });
  const button = page.getByRole('button', { name: 'Show saved excerpt from Bridge works' });
  await button.press('Enter');
  const preview = page.locator('.or-excerpt-body');
  await preview.waitFor();
  assert.match(await preview.innerText(), /in October/);
  assert.deepEqual(calls, []);
  await page.getByRole('button', { name: 'Hide saved excerpt from Bridge works' }).press('Space');
  assert.equal(await preview.isVisible(), false);
  assert.deepEqual(calls, []);
});

test('standalone search quotes existing sources offline without starting a second search', async t => {
  const { page, calls, enter } = await launch(t, '/#turbo-search');
  await enter('#turbo-input', 'Photosynthesis');
  await page.locator('.turbo-search-card').last().waitFor();
  const count = calls.length;
  assert.ok(count);
  const latest = page.locator('.turbo-message[data-role="assistant"]').last();
  await page.context().setOffline(true);
  await enter('#turbo-input', 'Quote the second source');
  await latest.getByText(/Saved passage from/).waitFor();
  assert.match(await latest.innerText(), /Chlorophyll is a topic/);
  assert.equal(await latest.locator('figcaption a').getAttribute('href'), references[1].url);
  assert.equal(calls.length, count);
  await page.context().setOffline(false);
  await page.reload();
  await latest.getByText(/Saved passage from/).waitFor();
  await enter('#turbo-input', 'What does source 3 say?');
  await latest.locator('figcaption a').filter({ hasText: /Light reaction/ }).waitFor();
  await enter('#turbo-input', 'Quote source 7');
  await latest.getByText(/previous answer has 3 sources/).waitFor();
  assert.match(await page.locator('#turbo-answer-announcement').innerText(), /^Answer limited/);
  assert.equal(calls.length, count);
});
