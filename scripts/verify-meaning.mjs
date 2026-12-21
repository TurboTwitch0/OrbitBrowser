// Opt-in integration check. Downloads the pinned public model into a fresh,
// disposable Chromium profile and then disconnects the profile from the network.
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { waitForBrowserCheck, waitForOfflineShell } from './browser-checks.mjs';

const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
let browser;
try {
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const endpoint = process.env.HTTPS_PROXY || process.env.https_proxy;
  const url = endpoint && new URL(endpoint);
  const proxy = url && {
    server: url.origin, bypass: '127.0.0.1,localhost',
    ...(url.username && { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }),
  };
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined, proxy });
  const session = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await session.newPage();
  const apiRequests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  session.on('request', request => {
    const { origin: host, pathname } = new URL(request.url());
    if (host === origin && pathname.startsWith('/api/')) apiRequests.push(pathname);
  });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.addInitScript(() => {
    localStorage.setItem('orbit.pages', JSON.stringify({
      journalTitle: 'Weekend list',
      journalBody: 'My friend gave me a new book for my birthday. The train fare to Austin is $45 each way. There are old theater posters in the back of the closet.',
    }));
  });
  await page.goto(origin + '/#orbit-dashboard');
  await waitForOfflineShell(page);
  await button('Semantic search').click();
  await button('Enable · up to 46 MB').click();
  await page.locator('.or-local-state, .or-meaning [role=alert]').first().waitFor({ timeout: 135000 });
  assert.equal(await page.locator('.or-local-state').count(), 1, await page.locator('.or-meaning section').innerText());
  await button('Semantic search').click();

  const ask = async text => {
    const turns = page.locator('.orbit-agent-turn[data-turn]');
    const count = await turns.count();
    const input = page.locator('#orbit-dashboard-query');
    await input.fill(text);
    await input.press('Enter');
    return turns.nth(count).innerText({ timeout: 25000 });
  };
  assert.match(await ask('What do my notes say about travel costs?'), /train fare/);
  assert.match(await ask('What do my notes say about presents?'), /friend gave me a new book/);
  assert.match(await ask('Where did I write about volcanic eruptions?'), /couldn’t find a supporting passage/);
  await button('Off').click();
  await session.setOffline(true);
  await page.reload();
  assert.match(await ask('What do my notes say about travel costs?'), /train fare/);
  await button('Workspaces').click();
  const top = page.locator('#command-input');
  await top.fill('is:note travel costs');
  await page.getByRole('option', { name: /train fare/i }).waitFor();
  await top.press('Enter');
  const highlighted = text => page.waitForFunction(text => {
    const range = CSS.highlights.get('orbit-note-hit')?.values().next().value;
    return range?.toString().includes(text);
  }, text);
  await highlighted('train fare');
  await button('Orbit home').click();
  const hero = page.locator('#hero-search-input');
  await hero.fill('is:note presents');
  await hero.press('Enter');
  await highlighted('birthday');
  await button('Orbit home').click();
  await button('Ask Turbo AI').click();
  await button('Semantic search').click();
  assert.ok(await page.evaluate(() => caches.has('orbit-minilm-v1')), 'The model was never cached');
  await button('Turn off and remove model').click();
  await waitForBrowserCheck(page, async () => !await caches.has('orbit-minilm-v1'), 'the semantic model cache to be removed');
  assert.deepEqual(errors, []);
  assert.deepEqual(apiRequests, []);
  console.log('Verified semantic lookup, offline reload, both search fields, highlighting and model removal.');
} finally {
  await browser?.close();
  await server.close();
}
