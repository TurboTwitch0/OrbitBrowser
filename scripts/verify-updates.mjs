// Serve real built files on one disposable origin. Only the marker and release
// chunk vary, so the test can distinguish a live page from either cached build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { chromium } from 'playwright';

const dist = new URL('../dist/', import.meta.url);
const source = await readFile(new URL('index.html', dist), 'utf8');
const base = JSON.parse(await readFile(new URL('orbit-precache.json', dist)));
const sha = data => createHash('sha256').update(data).digest('hex');
const mime = {
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.webmanifest': 'application/manifest+json',
};
const requests = [];
const failures = [];
function check(ok, name) {
  console.log(ok ? 'PASS' : 'FAIL', name);
  if (!ok) failures.push(name);
}

let release;
let mode = '';
function deploy(name, variant = '') {
  mode = variant;
  const html = source.replace('<html', '<html data-release="' + name + '"');
  const path = '/assets/release-' + name + '.js';
  const content = '/* deployment ' + name + ' */';
  const version = sha(html).slice(0, 20);
  const integrity = { ...base.integrity, '/index.html': sha(html), [path]: sha(content) };
  const manifest = { ...base, version, assets: [...base.assets, path], integrity };
  release = { name, html, path, content, version, manifest };
  return release;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const path = url.pathname;
  requests.push(path);
  function send(status, type, value) {
    response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    response.end(value);
  }
  if (path === '/probe') return send(200, 'text/html', '<!doctype html><title>Update check</title>');
  if (path === '/orbit-precache.json') return send(200, 'application/json', JSON.stringify(release.manifest));
  if (path === '/' || path === '/orbitbrowser/') {
    if (mode === 'stall') {
      const delayed = setTimeout(() => send(503, 'text/plain', 'Temporary outage'), 6500);
      response.on('close', () => clearTimeout(delayed));
      return;
    }
    if (mode === 'forbidden') return send(403, 'text/plain', 'Forbidden');
    return send(200, 'text/html', release.html);
  }
  if (path === release.path) {
    if (mode === 'failed') return send(503, 'text/plain', 'Interrupted update');
    return send(200, 'text/javascript', mode === 'damaged' ? '/* wrong bytes */' : release.content);
  }
  if (/^\/(?:assets\/)?[\w.-]+$/.test(path) && mime[extname(path)]) {
    try { return send(200, mime[extname(path)], await readFile(new URL(path.slice(1), dist))); }
    catch { /* intentionally unavailable in an earlier release */ }
  }
  send(404, 'text/plain', 'Missing');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  const context = await browser.newContext({ serviceWorkers: 'allow', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(12_000);
  const first = deploy('one');
  // Existing installations named their runtime cache after the app build.
  delete first.manifest.runtimeVersion;
  await page.goto(origin + '/probe');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/orbit-ai-sw.js', { scope: '/', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    }
  });
  const prepare = () => page.evaluate(async () => {
    const channel = new MessageChannel();
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Service worker update did not settle')), 22000);
      channel.port1.onmessage = event => { clearTimeout(timer); channel.port1.close(); resolve(event.data); };
    });
    navigator.serviceWorker.controller.postMessage({ type: 'orbit-prepare-shell' }, [channel.port2]);
    return result;
  });
  const current = () => page.evaluate(async () => {
    try { return (await (await caches.match('/.orbit-shell-current', { cacheName: 'orbit-shell-meta-v1' }))?.json())?.version; }
    catch { return null; }
  });
  const fetchFiles = paths => page.evaluate(async paths => Promise.all(paths.map(async path => {
    try {
      const response = await fetch(path);
      const bytes = await response.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    } catch { return null; }
  })), paths);

  const installed = await prepare();
  assert.ok(installed.shellReady && await current() === first.version);
  check(!requests.some(path => base.lite.includes(path) || path === base.worker), 'The initial install omits optional inference files.');
  const expected = await Promise.all(base.lite.map(async path => sha(await readFile(new URL(path.slice(1), dist)))));
  assert.deepEqual(await fetchFiles(base.lite), expected);
  await context.setOffline(true);
  assert.deepEqual(await fetchFiles(base.lite), expected);
  await context.setOffline(false);
  const modulePath = base.lite.find(path => path.endsWith('.mjs'));
  const moduleIndex = base.lite.indexOf(modulePath);
  await page.evaluate(async ({ path, version }) => {
    const cache = await caches.open('orbit-turbo-lite-runtime-v1-' + version);
    const previous = await cache.match(path);
    if (!previous) return;
    const data = new Uint8Array(await previous.arrayBuffer());
    data[0] ^= 1;
    await cache.put(path, new Response(data, { headers: { 'Content-Type': 'text/javascript' } }));
  }, { path: modulePath, version: first.version });
  requests.length = 0;
  check((await fetchFiles([modulePath]))[0] === expected[moduleIndex] &&
    requests.filter(path => base.lite.includes(path)).join() === modulePath,
  'A same-length change to an optional runtime file is repaired in isolation.');

  requests.length = 0;
  const second = deploy('two');
  await Promise.all([prepare(), prepare()]);
  check(await current() === second.version, 'A second deployment takes effect.');
  check(requests.filter(path => path === second.path).length === 1, 'Concurrent requests share one update.');
  check(!requests.some(path => base.assets.includes(path)), 'Unchanged verified assets do not download again.');
  check(!requests.some(path => base.lite.includes(path)), 'Updating the shell does not download the optional runtime.');
  check(await page.evaluate(async ({ lite, runtimeVersion }) => {
    const name = 'orbit-turbo-lite-runtime-v1-' + runtimeVersion;
    if (!await caches.has(name)) return false;
    const urls = new Set((await (await caches.open(name)).keys()).map(item => new URL(item.url).pathname));
    return lite.every(path => urls.has(path));
  }, base), 'A legacy cache migrates to the runtime revision without downloading more bytes.');
  await context.setOffline(true);
  check((await fetchFiles(base.lite)).every((h, i) => h === expected[i]), 'An unchanged installed runtime survives a shell-only upgrade.');
  check((await fetchFiles([first.path]))[0] === sha(first.content), 'An old tab can still request its deferred chunk.');
  await context.setOffline(false);

  const incomplete = deploy('broken', 'failed');
  await prepare();
  check(await current() === second.version, 'A failed update keeps the previous complete shell.');
  check(!await page.evaluate(version => caches.has('orbit-shell-files-v1-' + version), incomplete.version), 'Failed staging files are removed.');
  const third = deploy('three', 'damaged');
  await prepare();
  check(await current() === second.version, 'A successful HTTP response with wrong bytes cannot replace the shell.');
  mode = '';
  await prepare();
  assert.equal(await current(), third.version);
  await page.evaluate(async ({ path, version }) => {
    const cache = await caches.open('orbit-shell-files-v1-' + version);
    await cache.put(path, new Response('/* corrupted cached script */', { headers: { 'Content-Type': 'text/javascript' } }));
  }, { path: third.path, version: third.version });
  requests.length = 0;
  await prepare();
  check((await fetchFiles([third.path]))[0] === sha(third.content), 'A damaged cached asset is repaired even when its key still exists.');
  check(!requests.some(path => base.assets.includes(path)), 'Repair only requests the damaged file.');
  await context.setOffline(true);
  check((await fetchFiles(base.lite)).every((h, i) => h === expected[i]), 'The runtime is still present after pruning older shells.');
  await context.setOffline(false);
  const visitor = await context.newPage();
  mode = 'forbidden';
  check((await visitor.goto(origin)).status() === 403, 'Explicit site access restrictions never fall back to a cached shell.');
  mode = 'stall';
  const started = performance.now();
  await visitor.goto(origin, { waitUntil: 'domcontentloaded', timeout: 12000 });
  const delay = performance.now() - started;
  check(await visitor.locator('html').getAttribute('data-release') === third.name && delay < 6000,
    'A stalled navigation recovers from cache in ' + Math.round(delay) + ' ms.');
  mode = '';
  await visitor.close();
  await page.evaluate(async () => {
    await (await caches.open('orbit-shell-meta-v1')).put('/.orbit-shell-current', new Response('invalid JSON'));
  });
  await prepare();
  check(await current() === third.version, 'Broken cache metadata can be rebuilt online.');
  await context.setOffline(true);
  const finalPage = await context.newPage();
  try {
    await finalPage.goto(origin + '/orbitbrowser/', { waitUntil: 'domcontentloaded', timeout: 8000 });
    await finalPage.locator('.shell').waitFor({ timeout: 5000 });
    await finalPage.keyboard.press('Alt+Shift+m');
    await finalPage.locator('.orbit-tabs-dialog').waitFor({ timeout: 5000 });
    check(await finalPage.locator('html').getAttribute('data-release') === third.name, 'Offline launch uses the verified build including deferred modules.');
  } catch {
    check(false, 'Offline launch uses the verified build including deferred modules.');
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
