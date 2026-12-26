// Opt-in Chromium check. Use a disposable profile and real Lite downloads.
// Storage.overrideQuotaForOrigin constrains writes without faking Cache.put.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { waitForOfflineShell } from './browser-checks.mjs';
import { expectedLiteFiles, TURBO_LITE_MODEL_CACHE } from '../src/lite-files.js';

const files = expectedLiteFiles();
const weights = files.find(file => file.url.endsWith('.onnx'));
const endpoint = process.env.HTTPS_PROXY || process.env.https_proxy;
const url = endpoint && new URL(endpoint);
const proxy = url && {
  server: url.origin, bypass: '127.0.0.1,localhost',
  ...(url.username && { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }),
};
const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
let context;
try {
  context = await chromium.launchPersistentContext('', {
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined, proxy, reducedMotion: 'reduce',
  });
  const page = context.pages()[0] || await context.newPage();
  const other = await context.newPage();
  const requests = [];
  const posts = [];
  const errors = [];
  for (const tab of [page, other]) tab.on('pageerror', error => errors.push(error.message));
  context.on('request', req => {
    if (files.some(file => req.url() === file.url)) requests.push(req.url());
    if (req.method() === 'POST') posts.push(new URL(req.url()).pathname);
  });
  const action = page.locator('#turbo-load-model');
  const prompt = page.locator('#turbo-input');
  const draft = 'What is a simple breakfast for a busy morning?';
  const saved = () => page.evaluate(async key =>
    (await (await caches.open(key)).keys()).map(r => r.url).sort(), TURBO_LITE_MODEL_CACHE);
  await page.goto(origin + '/#turbo-ai');
  await waitForOfflineShell(page);
  // Preload only the shared runtime so the quota hits a model write.
  await page.evaluate(async () => {
    const manifest = await (await fetch('/orbit-precache.json')).json();
    for (const path of manifest.lite) await (await fetch(path)).arrayBuffer();
  });
  await prompt.fill(draft);
  const cdp = await context.newCDPSession(page);
  const { usage } = await cdp.send('Storage.getUsageAndQuota', { origin });
  const quotaSize = usage + 300000;
  await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize });
  const quota = await cdp.send('Storage.getUsageAndQuota', { origin });
  assert.ok(quota.overrideActive && quota.quota === quotaSize);
  const estimate = await page.evaluate(() => navigator.storage.estimate());
  console.log('Enforced free bytes', quota.quota - quota.usage, 'estimated', estimate.quota - estimate.usage);
  await action.click();
  // Some builds expose the override to JS. Either preflight or a real
  // QuotaExceededError must prevent the much larger weight request.
  await page.locator('#turbo-model-status').filter({ hasText: /free some space/i }).waitFor({ timeout: 75000 });
  assert.equal(requests.includes(weights.url), false);
  assert.equal(await prompt.inputValue(), draft);
  const kept = await saved();
  if (requests.length) {
    assert.deepEqual(kept, files.slice(0, 2).map(file => file.url).sort());
    assert.doesNotMatch(await page.locator('.turbo-model-subtitle').first().innerText(), /MB (is )?free/);
  }
  console.log('Quota blocked the download. Verified files retained', kept.length);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin });
  await cdp.detach();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await action.filter({ hasText: kept.length ? 'Resume download' : 'Download model' }).waitFor();
  assert.equal(await prompt.inputValue(), draft);
  await other.goto(origin + '/#turbo-ai');
  await other.locator('#turbo-load-model:enabled').waitFor();
  requests.length = 0;
  await page.bringToFront();
  await action.click();
  await page.locator('#turbo-model-status').filter({ hasText: /Downloading model/ }).waitFor({ timeout: 75000 });
  await other.locator('#turbo-load-model').click();
  await other.locator('#turbo-model-status').filter({ hasText: /Another Orbit window/ }).waitFor();
  await page.bringToFront();
  await page.waitForFunction(() => document.querySelector('.turbo-model progress')?.value > .06, null, { timeout: 90000 });
  assert.match(await page.locator('#turbo-model-status').innerText(), /Downloading model/);
  const start = performance.now();
  await action.filter({ hasText: 'Cancel download' }).click();
  await action.filter({ hasText: 'Resume download' }).waitFor({ timeout: 5000 });
  console.log('Cancelled an active transfer in', Math.round(performance.now() - start), 'ms.');
  assert.deepEqual(requests.sort(), files.map(file => file.url).filter(url => !kept.includes(url)).sort());
  assert.deepEqual(await saved(), files.filter(file => file !== weights).map(file => file.url).sort());
  assert.equal(await page.evaluate(async () =>
    (await navigator.locks.query()).held.some(lock => lock.name === 'orbit.model.lite')), false);
  await context.setOffline(true);
  const response = await page.reload({ waitUntil: 'domcontentloaded' });
  assert.ok(response.fromServiceWorker());
  await action.filter({ hasText: 'Resume download' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  assert.ok(await action.isDisabled());
  assert.equal(await prompt.inputValue(), draft);
  await page.locator('#turbo-remove-model').click();
  await page.getByRole('button', { name: 'Confirm remove', exact: true }).click();
  await page.locator('#turbo-model-status').filter({ hasText: 'Downloaded model removed' }).waitFor();
  assert.ok(!(await page.evaluate(() => caches.keys())).includes(TURBO_LITE_MODEL_CACHE));
  assert.deepEqual(posts, []);
  assert.deepEqual(errors, []);
  console.log('Verified exclusive download, per-file resume, draft, offline reload and partial model removal.');
} finally {
  await context?.close();
  await server.close();
}
