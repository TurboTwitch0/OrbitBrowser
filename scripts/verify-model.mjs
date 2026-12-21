// Opt-in production test. Uses a fresh profile, downloads the selected model,
// disconnects, reloads, generates a reply and verifies removal of the weights.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { waitForBrowserCheck, waitForOfflineShell } from './browser-checks.mjs';
import { TURBO_AI_MODEL_CACHES } from '../src/turbo-ai-model.js';
import { TURBO_LITE_MODEL_CACHE } from '../src/turbo-lite.js';

const choice = process.argv[2] || 'lite';
assert.ok(['lite', 'standard'].includes(choice), 'Choose lite or standard.');
const standard = choice === 'standard';
const files = standard ? TURBO_AI_MODEL_CACHES : [TURBO_LITE_MODEL_CACHE];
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
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined, proxy, reducedMotion: 'reduce',
  });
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
  await select.selectOption(standard ? 'gpu' : 'lite');
  await page.waitForFunction(() => !document.querySelector('#turbo-load-model').disabled);
  assert.notEqual(await load.innerText(), 'Check WebGPU', await status.innerText());
  assert.deepEqual(await cached(), []);
  await loadModel();
  console.log(choice, 'downloaded and cached in an isolated profile');
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Load offline model' }).waitFor();
  await loadModel();
  console.log('Reloaded the app and model offline');
  const prompt = page.locator('#turbo-input');
  await prompt.fill('Write a short greeting to a new neighbor.');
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
