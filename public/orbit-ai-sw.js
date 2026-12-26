/* Orbit caches static workspace and opt-in runtime files. Model weights use separate caches. */
const manifestPath = '/orbit-precache.json';
const shellMeta = 'orbit-shell-meta-v1';
const shellPrefix = 'orbit-shell-files-v1-';
const workerCache = 'orbit-ai-worker-v1';
const litePrefix = 'orbit-turbo-lite-runtime-v1-';
const shellPath = '/index.html';
const metadataKey = '/.orbit-shell-current';
const previousKey = '/.orbit-shell-previous';
const shellRoutes = new Set(['/', '/orbitbrowser', '/orbitbrowser/']);
const workerPattern = /^\/assets\/turbo-ai\.worker-[\w-]+\.js$/;
const litePattern = /^\/assets\/(?:turbo-lite\.worker-[\w-]+\.js|ort-wasm-simd-threaded(?:\.jsep)?-[\w-]+\.(?:mjs|wasm))$/;
const assetPattern = /^\/(?:assets\/[\w.-]+|[\w.-]+\.(?:svg|png|webp|ico|webmanifest))$/;
let preparation;

const revision = value => typeof value === 'string' && /^[a-f0-9]{12,64}$/.test(value);
const runtimeName = manifest => litePrefix + (manifest.runtimeVersion || manifest.version);
function validManifest(value) {
  if (!revision(value?.version) || !Array.isArray(value.assets) || !value.assets.length || value.assets.length > 150 ||
      !value.assets.every(path => typeof path === 'string' && assetPattern.test(path) && !workerPattern.test(path) && !litePattern.test(path)) ||
      typeof value.worker !== 'string' || !workerPattern.test(value.worker) ||
      (value.lite !== undefined && (!Array.isArray(value.lite) || value.lite.length > 5 ||
        !value.lite.every(path => typeof path === 'string' && litePattern.test(path)))) ||
      (value.runtimeVersion !== undefined && !revision(value.runtimeVersion))) return false;
  const paths = [shellPath, ...value.assets, value.worker, ...(value.lite || [])];
  // Previous releases stored just the file list. Keep that fallback usable
  // until a complete, verified update has committed.
  return new Set(paths).size === paths.length && (!value.integrity ||
    paths.every(path => typeof value.integrity[path] === 'string' && /^[a-f0-9]{64}$/.test(value.integrity[path])));
}

async function readManifest(key) {
  try {
    const value = await (await caches.match(key, { cacheName: shellMeta }))?.json();
    return validManifest(value) ? value : null;
  } catch { return null; }
}

// Module graphs request many assets in one wave. Share the pending metadata
// read, but check the committed pointer again on later requests.
let reading;
function currentManifest() {
  if (!reading) reading = readManifest(metadataKey).then(value => value || readManifest(previousKey))
    .finally(() => { reading = undefined; });
  return reading;
}

async function shellIsComplete(manifest) {
  if (!manifest || !await caches.has(shellPrefix + manifest.version)) return false;
  const cache = await caches.open(shellPrefix + manifest.version);
  const keys = new Set((await cache.keys()).map(request => new URL(request.url).pathname));
  return keys.has(shellPath) && manifest.assets.every(path => keys.has(path));
}

async function fetchStatic(path, cache = 'reload') {
  const response = await fetch(path, { cache, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(18_000) });
  if (!response.ok || response.type !== 'basic') throw new Error('Static file unavailable.');
  return response;
}

async function verified(file, path, manifest) {
  if (!file?.ok || file.redirected) return false;
  const type = file.headers.get('content-type') || '';
  if (path === shellPath ? !/text\/html/i.test(type) : /text\/html/i.test(type)) return false;
  if (path.endsWith('.js') || path.endsWith('.mjs')) {
    if (!/(?:javascript|ecmascript)/i.test(type)) return false;
  } else if (path.endsWith('.css') && !/text\/css/i.test(type)) return false;
  else if (path.endsWith('.wasm') && !/application\/wasm/i.test(type)) return false;
  const expected = manifest?.integrity?.[path];
  if (!expected) return true;
  try {
    const bytes = await file.clone().arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') === expected;
  } catch { return false; }
}

async function checked(cache, path, manifest) {
  if (!cache) return;
  const file = await cache.match(path, { ignoreVary: true });
  if (await verified(file, path, manifest)) return file;
  if (file) void file.body?.cancel().catch(() => {});
}

async function pruneShells(current, previous) {
  const keep = new Set([current, previous].filter(Boolean).flatMap(item => [shellPrefix + item.version, runtimeName(item)]));
  const names = await caches.keys();
  await Promise.all(names.filter(name => (name.startsWith(shellPrefix) || name.startsWith(litePrefix)) && !keep.has(name))
    .map(name => caches.delete(name)));
}

// A shell release and a model runtime release are independent. Reuse already
// downloaded fingerprinted files when migrating old caches or changing one
// runtime chunk. A shell install never fetches the opt-in files.
async function reuseRuntime(current, previous) {
  if (!previous || !current.lite?.length || runtimeName(current) === runtimeName(previous) ||
      !await caches.has(runtimeName(previous))) return;
  const old = await caches.open(runtimeName(previous));
  for (const path of current.lite) {
    if (!previous.lite?.includes(path)) continue;
    const file = await checked(old, path, current);
    if (!file) continue;
    await (await caches.open(runtimeName(current))).put(path, file);
  }
}

async function warmShell() {
  const previous = await currentManifest();
  const manifest = await (await fetchStatic(manifestPath, 'no-store')).json();
  if (!validManifest(manifest) || !manifest.integrity) throw new Error('Offline file list is invalid.');
  const cacheName = shellPrefix + manifest.version;
  const same = previous?.version === manifest.version;
  const old = previous && await caches.has(shellPrefix + previous.version)
    ? await caches.open(shellPrefix + previous.version) : null;
  const destination = same && old ? old : await caches.open(cacheName);
  async function obtain(path) {
    const stored = await checked(old, path, manifest);
    if (stored) return { file: stored, reuse: same };
    const file = await fetchStatic(path === shellPath ? '/' : path, path === shellPath || same ? 'reload' : 'default');
    if (!await verified(file, path, manifest)) throw new Error('Static file contents do not match the release.');
    return { file, reuse: false };
  }

  try {
    const html = await obtain(shellPath);
    const markup = await html.file.clone().text();
    const entries = [...markup.matchAll(/(?:src|href)="(\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => match[1]);
    if (!entries.some(path => path.endsWith('.js')) || !entries.every(path => manifest.assets.includes(path))) {
      throw new Error('Offline files are from a different deployment.');
    }
    const results = await Promise.allSettled(manifest.assets.map(async path => {
      const { file, reuse } = await obtain(path);
      if (!reuse) await destination.put(path, file);
    }));
    if (results.some(result => result.status === 'rejected')) throw new Error('Could not save all offline files.');
    if (!html.reuse) await destination.put(shellPath, html.file);
    const metadata = await caches.open(shellMeta);
    if (!same && previous) await metadata.put(previousKey, Response.json(previous));
    await metadata.put(metadataKey, Response.json(manifest));
  } catch (error) {
    if (!same) await caches.delete(cacheName);
    throw error;
  }

  if (!same) {
    // If storage is exhausted during runtime migration, keep the old copy.
    try {
      await reuseRuntime(manifest, previous);
      await pruneShells(manifest, previous);
    } catch { /* Defer optional cache cleanup until a later update. */ }
  }
  return true;
}

function prepare() {
  if (!preparation) {
    preparation = warmShell().catch(async () => shellIsComplete(await currentManifest())).finally(() => { preparation = undefined; });
  }
  return preparation;
}

async function keepWorker(request) {
  const cache = await caches.open(workerCache);
  const path = new URL(request.url).pathname;
  const manifest = await currentManifest();
  const existing = await checked(cache, path, manifest);
  if (existing) return existing;
  const response = await fetch(request);
  if (!response.ok) return response;
  if (response.type !== 'basic' || !await verified(response, path, manifest)) return Response.error();
  try {
    await cache.put(request, response.clone());
    const stored = await cache.keys();
    await Promise.all(stored.slice(0, -2).map(key => cache.delete(key)));
  } catch {
    // Storage restrictions should not keep someone from running the model online.
  }
  return response;
}

async function keepLiteAsset(request, path) {
  const manifest = await currentManifest();
  const current = manifest?.lite?.includes(path);
  const cacheName = current && runtimeName(manifest);
  let runtime;
  try {
    if (current) {
      runtime = await caches.open(cacheName);
      const existing = await checked(runtime, path, manifest);
      if (existing) return existing;
    }
    // An open page can still use its own build across an update. A cache
    // migration may also have been interrupted, leaving the old name intact.
    const previous = await readManifest(previousKey);
    if (previous?.lite?.includes(path) && runtimeName(previous) !== cacheName && await caches.has(runtimeName(previous))) {
      const cached = await checked(await caches.open(runtimeName(previous)), path, current ? manifest : previous);
      if (cached) return cached;
    }
  } catch { /* The network may still be usable when storage is not. */ }
  const response = await fetch(request);
  if (!response.ok || !current) return response;
  if (response.type !== 'basic' || !await verified(response, path, manifest)) return Response.error();
  try { await runtime?.put(request, response.clone()); }
  catch { /* Run online if the browser cannot save the optional runtime. */ }
  return response;
}

async function fromRelease(manifest, path) {
  if (!manifest || path !== shellPath && !manifest.assets.includes(path)) return;
  try {
    const cacheName = shellPrefix + manifest.version;
    if (!await caches.has(cacheName)) return;
    return await checked(await caches.open(cacheName), path, manifest);
  } catch { /* Fall through to the network or the last complete release. */ }
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('message', event => {
  const port = event.ports[0];
  if (!port || !event.source?.url || new URL(event.source.url).origin !== self.location.origin) return;
  if (event.data?.type === 'orbit-prepare-shell') {
    event.waitUntil(prepare().then(shellReady => port.postMessage({ shellReady })).catch(() => port.postMessage({ shellReady: false })));
  }
  if (event.data?.type === 'orbit-remember-lite-runtime') {
    event.waitUntil(prepare().then(shellReady => port.postMessage({ shellReady })).catch(() => port.postMessage({ shellReady: false })));
  }
  if (event.data?.type === 'orbit-cache-worker') {
    event.waitUntil((async () => {
      await prepare();
      const manifest = await currentManifest();
      if (manifest) {
        const response = await keepWorker(new Request(new URL(manifest.worker, self.location.origin), { credentials: 'omit' }));
        await response.body?.cancel();
      }
      const workerCached = Boolean(manifest && await caches.match(manifest.worker, { cacheName: workerCache, ignoreVary: true }));
      port.postMessage({ workerCached });
    })().catch(() => port.postMessage({ workerCached: false })));
  }
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('Range')) return;
  if (request.mode === 'navigate' && shellRoutes.has(url.pathname)) {
    event.respondWith((async () => {
      try {
        const available = await currentManifest();
        const response = await fetch(request, available ? { signal: AbortSignal.timeout(3500) } : undefined);
        if (response.ok || response.status < 500) return response;
      } catch {
        // A cached workspace may still be available when the connection fails.
      }
      const manifest = await currentManifest();
      const cached = await fromRelease(manifest, shellPath) || await fromRelease(await readManifest(previousKey), shellPath);
      if (cached) return cached;
      // A first visit that failed offline gets a page that explains the state
      // and offers a retry, instead of a blank browser error.
      const fallback = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<title>Orbit is offline</title><style>' +
        'body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;' +
        'background:#0d0e16;color:#f3eee8;font:16px/1.6 system-ui,-apple-system,sans-serif}' +
        'main{max-width:34rem}img{width:56px;height:56px;border-radius:16px}' +
        'h1{margin:18px 0 8px;font-size:1.6rem}p{margin:0 0 10px;color:#cfc7da}' +
        'a{display:inline-block;text-decoration:none;min-height:48px;padding:0 18px;border:0;border-radius:12px;background:#ff8556;' +
        'color:#251620;font:600 15px system-ui,sans-serif;cursor:pointer}' +
        '</style></head><body><main><img src="/icon-192.png" alt="">' +
        '<h1>Orbit is offline</h1>' +
        '<p>This device has not saved Orbit yet. Connect to the internet once, then reload. ' +
        'After that, saved pages, notes, chats and the app open without a connection.</p>' +
        '<a href="/">Try again</a></main></body></html>';
      return new Response(fallback, {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    })());
  } else if (!url.search && request.destination === 'worker' && workerPattern.test(url.pathname)) {
    event.respondWith(keepWorker(request));
  } else if (!url.search && litePattern.test(url.pathname)) {
    event.respondWith(keepLiteAsset(request, url.pathname));
  } else if (!url.search && assetPattern.test(url.pathname) && !workerPattern.test(url.pathname)) {
    event.respondWith((async () => {
      const manifest = await currentManifest();
      const cached = await fromRelease(manifest, url.pathname);
      if (cached) return cached;
      if (url.pathname.startsWith('/assets/')) {
        const previous = await fromRelease(await readManifest(previousKey), url.pathname);
        if (previous) return previous;
      }
      const file = await fetch(request);
      if (!file.ok || !manifest?.assets.includes(url.pathname)) return file;
      if (!await verified(file, url.pathname, manifest)) return Response.error();
      try { await (await caches.open(shellPrefix + manifest.version)).put(url.pathname, file.clone()); }
      catch { /* A verified response is still usable when storage is full. */ }
      return file;
    })());
  }
});
