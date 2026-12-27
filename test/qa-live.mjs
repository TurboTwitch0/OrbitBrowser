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
  origin = 'https://orbitcloudbrowser.vercel.app';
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

async function openPrivacyCenter(page) {
  await page.locator('#settings-toggle').click();
  await page.locator('#open-privacy-center').click();
  await page.locator('#privacy-dialog .pc-shell').waitFor();
  return page.locator('#privacy-dialog');
}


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
