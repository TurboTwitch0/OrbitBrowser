// Opt-in production test. Uses a fresh profile, downloads the selected model,
// disconnects, reloads, generates a reply and verifies removal of the weights.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';
import { checkBrowserConfig, waitForBrowserCheck, waitForOfflineShell } from './browser-checks.mjs';
import { TURBO_AI_MODEL_CACHES } from '../src/turbo-ai-model.js';
import { cpuModels, expectedCpuFiles } from '../src/lite-files.js';

const choice = process.argv[2] || 'lite';
assert.ok(['lite', 'standard', 'gpu', 'cpu'].includes(choice), 'Choose lite, cpu (Standard on CPU) or standard (WebGPU).');
const modelKey = choice === 'standard' ? 'gpu' : choice;
const gpu = modelKey === 'gpu';
const { driver, executablePath } = checkBrowserConfig();
// Interception and per-request accounting inside dedicated workers are
// browser-specific. Keep all transfer and repair checks on the default run.
const checkTransfer = !gpu && driver.name() === 'chromium';
const cpuFiles = gpu ? [] : expectedCpuFiles(modelKey);
const weights = cpuFiles.find(file => file.url.endsWith('.onnx'));
const config = cpuFiles.find(file => file.url.endsWith('/config.json'));
const files = gpu ? TURBO_AI_MODEL_CACHES : [cpuModels[modelKey].cacheName];
const endpoint = process.env.HTTPS_PROXY || process.env.https_proxy;
const url = endpoint && new URL(endpoint);
const proxy = url && {
  server: url.origin, bypass: '127.0.0.1,localhost',
  ...(url.username && { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }),
};
const profile = await mkdtemp(join(tmpdir(), 'orbit-model-'));
let server;
let context;
try {
  server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  context = await driver.launchPersistentContext(profile, { executablePath, proxy, reducedMotion: 'reduce' });
  console.log('Browser', driver.name(), context.browser().version());
  if (!gpu && !checkTransfer) console.log('Testing normal setup and offline inference. Run Chromium separately for transfer faults and selective repair.');
  const page = context.pages()[0] || await context.newPage();
  const errors = [];
  const hostedPosts = [];
  page.on('pageerror', error => errors.push(error.message));
  context.on('request', request => {
    if (request.method() === 'POST' && request.url().startsWith(origin + '/api/')) hostedPosts.push(request.url());
  });
  const model = page.locator('.turbo-model');
  const status = page.locator('#turbo-model-status');
  const load = page.locator('#turbo-load-model');
  const select = page.locator('#turbo-model-select');
  const cached = () => page.evaluate(keys => caches.keys().then(names => keys.filter(key => names.includes(key))), files);
  async function loadModel() {
    await load.click();
    await page.waitForFunction(() => ['ready', 'error'].includes(document.querySelector('.turbo-model')?.dataset.status),
      null, { timeout: 320000 });
    assert.equal(await model.getAttribute('data-status'), 'ready', await status.innerText());
    await page.locator('.turbo-model[data-cached="true"]').waitFor({ timeout: 25000 });
    assert.deepEqual(await cached(), files);
  }
  await page.goto(origin + '/#turbo-ai');
  await waitForOfflineShell(page);
  await select.selectOption(modelKey);
  assert.equal(await select.inputValue(), modelKey);
  await page.waitForFunction(() => !document.querySelector('#turbo-load-model').disabled);
  assert.notEqual(await load.innerText(), 'Check WebGPU', await status.innerText());
  assert.deepEqual(await cached(), []);
  // Interrupt one request before any large bytes are sent. All other files
  // and all inference are real. A retry must fetch only the missing file.
  let setupRequests = [];
  if (checkTransfer) {
    context.on('request', request => {
      if (cpuFiles.some(file => file.url === request.url())) setupRequests.push(request.url());
    });
    await context.route(weights.url, route => route.fulfill({ status: 503,
      headers: { 'access-control-allow-origin': '*' }, body: 'Interrupted' }), { times: 1 });
    await load.click();
    await page.locator('.turbo-model[data-status="error"]').waitFor({ timeout: 120000 });
    await load.filter({ hasText: 'Resume download' }).waitFor();
    const kept = await page.evaluate(async key => (await (await caches.open(key)).keys()).map(r => r.url), files[0]);
    assert.deepEqual(kept.sort(), cpuFiles.filter(file => file !== weights).map(file => file.url).sort());
    setupRequests = [];
  }
  await loadModel();
  if (checkTransfer) {
    assert.deepEqual(setupRequests, [weights.url], 'Only the interrupted file should be fetched');
    await load.click();
    await load.filter({ hasText: 'Load offline model' }).waitFor();
    // A same-length mutation evades a size-only test. Do not touch other caches.
    await page.evaluate(async file => {
      const cache = await caches.open(file.cache);
      const data = new Uint8Array(await (await cache.match(file.url)).arrayBuffer());
      data[0] ^= 1;
      await cache.put(file.url, new Response(data));
    }, config);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await load.filter({ hasText: 'Repair download' }).waitFor();
    setupRequests = [];
    await loadModel();
    assert.deepEqual(setupRequests, [config.url], 'Repair must preserve verified weights');
    console.log('Verified interrupted download, selective resume and same-length corruption repair.');
    await load.click();
    await load.filter({ hasText: 'Load offline model' }).waitFor();
    await page.evaluate(async () => {
      const manifest = await (await caches.match('/.orbit-shell-current', { cacheName: 'orbit-shell-meta-v1' })).json();
      const name = 'orbit-turbo-lite-runtime-v1-' + (manifest.runtimeVersion || manifest.version);
      const cache = await caches.open(name);
      const path = manifest.lite.find(item => item.endsWith('.mjs'));
      const request = (await cache.keys()).find(item => new URL(item.url).pathname === path);
      const data = new Uint8Array(await (await cache.match(request, { ignoreVary: true })).arrayBuffer());
      data[0] ^= 1;
      await cache.put(request, new Response(data, { headers: { 'Content-Type': 'text/javascript' } }));
    });
    setupRequests = [];
    await page.reload({ waitUntil: 'domcontentloaded' });
    await load.filter({ hasText: 'Repair runtime' }).waitFor({ timeout: 15000 });
    await loadModel();
    assert.deepEqual(setupRequests, [], 'Runtime repair must leave the model files alone');
    console.log('Verified isolated runtime repair without downloading model data.');
  }
  console.log(choice, 'downloaded and cached in an isolated profile');
  if (modelKey === 'cpu') {
    await page.addInitScript(url => {
      const match = Cache.prototype.match;
      window.weightReads = 0;
      Cache.prototype.match = function(request, ...options) {
        if ((request.url || request) === url) window.weightReads++;
        return match.call(this, request, ...options);
      };
    }, weights.url);
  }
  await context.setOffline(true);
  const reloadStart = performance.now();
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await page.evaluate(() => !navigator.onLine && !!navigator.serviceWorker.controller), true);
  await page.getByRole('button', { name: 'Load offline model' }).waitFor();
  if (modelKey === 'cpu') {
    assert.match(await status.innerText(), /verify the model/i);
    assert.equal(await page.evaluate(() => window.weightReads), 0, 'The picker should not read the full Standard weight');
    console.log('Offline reload to saved CPU model picker', Math.round(performance.now() - reloadStart), 'ms, zero weight reads');
  }
  await loadModel();
  console.log('Reloaded the app and model offline');
  const prompt = page.locator('#turbo-input');
  if (!gpu) {
    const stopPrompt = 'Write a long original story about a lighthouse keeper.';
    await prompt.fill(stopPrompt);
    await prompt.press('Enter');
    await page.locator('#turbo-stream').filter({ hasText: /\S/ }).waitFor({ timeout: 120000 });
    const start = performance.now();
    await page.getByRole('button', { name: 'Stop reply', exact: true }).click();
    await page.waitForFunction(expected => document.querySelector('#turbo-input')?.value === expected &&
      !document.querySelector('.turbo-message[aria-busy=true]'), stopPrompt, { timeout: 3000 });
    console.log('Real', modelKey, 'cancellation and draft restoration in', Math.round(performance.now() - start), 'ms');
    assert.equal(await page.locator('.turbo-message[data-role=assistant]').count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('orbit.turbo.conversations.v1')?.includes('lighthouse keeper') || false), false);
    await loadModel();
  }
  await prompt.fill('/model Write a short greeting to a new neighbor.');
  await prompt.press('Enter');
  await waitForBrowserCheck(page, () =>
    Boolean(document.querySelector('.turbo-message[data-role="assistant"]:not([aria-busy="true"])')) ||
    document.querySelector('.turbo-model')?.dataset.status === 'error',
    'a completed offline reply', 180000);
  assert.equal(await model.getAttribute('data-status'), 'ready', await status.innerText());
  const answer = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('orbit.turbo.conversations.v1'));
    return state?.threads?.find(thread => thread.id === state.active)?.messages?.at(-1);
  });
  assert.equal(answer?.role, 'assistant');
  assert.match(answer.text, /\S/);
  assert.equal(await page.locator('.turbo-message[aria-busy=true]').count(), 0);
  {
    const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.local-ai.stats.v1')).at(-1));
    assert.ok(stats.model === modelKey && stats.tokens > 0, 'The standalone reply needs a real generation record.');
    console.log('Completed offline', modelKey, 'reply with', stats.tokens, 'tokens,', stats.firstTokenMs, 'ms to first token,', stats.tokensPerSecond, 'tokens/s.');
    const when = stats.when;
    await page.locator('#turbo-reply-length').selectOption('short');
    await page.locator('#turbo-reply-creativity').selectOption('precise');
    await page.goto(origin + '/orbitbrowser/#orbit-dashboard');
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Off').click();
    await button('Model settings').click();
    assert.equal(await page.locator('#orbit-model-select').inputValue(), modelKey);
    assert.equal(await page.locator('#orbit-model-length').inputValue(), 'short');
    assert.equal(await page.locator('#orbit-model-creativity').inputValue(), 'precise');
    await button('Close model settings').click();
    await page.locator('.orbit-agent-model').getByRole('button', { name: 'Load offline model' }).waitFor();
    const field = page.locator('#orbit-dashboard-query');
    await field.fill('/model Write one short friendly sentence to a new teammate.');
    await field.press('Enter');
    await page.waitForFunction(({ previous, expected }) => {
      const latest = JSON.parse(localStorage.getItem('orbit.local-ai.stats.v1')).at(-1);
      return latest.when > previous && latest.model === expected && latest.tokens > 0 &&
        Boolean(document.querySelector('.orbit-agent-turn[data-turn][data-outcome="complete"]'));
    }, { previous: when, expected: modelKey }, { timeout: 210000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')?.includes('teammate') || false), false);
    console.log('Verified shared settings and offline dashboard inference.');
    await page.goto(origin + '/#turbo-ai');
    await load.filter({ hasText: 'Load offline model' }).waitFor();
  }
  await page.getByRole('button', { name: 'Remove download' }).click();
  await page.getByRole('button', { name: 'Confirm remove' }).click();
  await status.filter({ hasText: 'Downloaded model removed' }).waitFor();
  assert.deepEqual(await cached(), []);
  await waitForOfflineShell(page);
  assert.deepEqual(errors, []);
  assert.deepEqual(hostedPosts, []);
  console.log('Verified a completed offline reply and model removal. Answer quality was not scored.');
} finally {
  await Promise.allSettled([context?.close(), server?.close()]);
  await rm(profile, { recursive: true, force: true });
}
