// Run against a production build. ORBIT_TEST_BROWSER=webkit reproduces the
// navigation that can interrupt WebKit Cache API calls. No model downloads.
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { launchCheckBrowser, touchContext, waitForOfflineShell } from './browser-checks.mjs';

const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
let browser;
try {
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await launchCheckBrowser();
  const context = await touchContext(browser, { width: 390, height: 780 }, { reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  const posts = [];
  let count = 0;
  page.on('pageerror', error => errors.push({ count, message: error.message }));
  context.on('request', req => { if (req.method() === 'POST') posts.push(new URL(req.url()).pathname); });
  await page.goto(origin);
  await waitForOfflineShell(page);
  // Partial downloads are discoverable and removable, even on devices
  // that cannot run the selected model. Only this disposable profile is used.
  const cachesToKeep = ['orbit-turbo-lite-model-v1', 'webllm/model', 'webllm/config'];
  await page.evaluate(async names => {
    for (const name of names) await (await caches.open(name)).put('/sample', new Response('partial'));
  }, cachesToKeep);
  await context.setOffline(true);
  for (const model of ['lite', 'gpu']) {
    await page.evaluate(kind => localStorage.setItem('orbit.turbo.model.v1', JSON.stringify(kind)), model);
    for (let i = 0; i < 8; ++i) {
      for (const [route, input] of [['/#orbit-dashboard', '#orbit-dashboard-query'], ['/orbitbrowser/#turbo-ai', '#turbo-input']]) {
        count++;
        await page.goto(origin + route);
        await page.reload({ waitUntil: 'domcontentloaded' });
        // Exercise both an immediate exit and an exit during initial rendering.
        if (i % 3 === 1) await page.locator(input).waitFor();
      }
    }
    await page.getByRole('button', { name: 'Remove download', exact: true }).waitFor();
    assert.equal(await page.locator('#turbo-model-select').inputValue(), model);
  }
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  for (const name of cachesToKeep) {
    assert.equal(await page.evaluate(async key => Boolean(await caches.match('/sample', { cacheName: key })), name), true);
  }
  assert.deepEqual(posts, []);
  assert.deepEqual(errors, []);
  console.log(count, 'offline reloads. Both chats opened, partial downloads survived and no page errors or POSTs occurred.');
  await context.close();

  // A blocked stylesheet takes a different path from a blocked JS module in
  // the production bundle. Exercise it without a previously cached copy.
  const fresh = await touchContext(browser, { width: 390, height: 780 }, {
    reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const dashboard = await fresh.newPage();
  const failures = [];
  dashboard.on('pageerror', error => failures.push(error.message));
  const stylesheet = '**/assets/AgentDashboard-*.css';
  let blocked = 0;
  await dashboard.route(stylesheet, route => {
    blocked++;
    return route.abort('failed');
  });
  await dashboard.goto(origin + '/#orbit-dashboard');
  await dashboard.getByRole('alert').filter({ hasText: /Turbo AI couldn’t load/ }).waitFor();
  assert.ok(blocked > 0);
  await dashboard.getByRole('button', { name: 'Back to workspace', exact: true }).click();
  await dashboard.locator('#hero-search-input').waitFor();
  await dashboard.unroute(stylesheet);
  await dashboard.reload();
  await dashboard.locator('#open-turbo-ai').click();
  await dashboard.locator('#orbit-dashboard-query').waitFor();
  assert.deepEqual(failures, []);
  console.log('A failed dashboard stylesheet offered an exit. The AI input opened after recovery without page errors.');
} finally {
  await browser?.close();
  await server.close();
}
