/* Orbit caches static workspace and opt-in runtime files. Model weights use separate caches. */
const manifestPath = '/orbit-precache.json';
const shellMeta = 'orbit-shell-meta-v1';
const shellPrefix = 'orbit-shell-files-v1-';
const workerCache = 'orbit-ai-worker-v1';
const litePrefix = 'orbit-turbo-lite-runtime-v1-';
const shellPath = '/index.html';
const metadataKey = '/.orbit-shell-current';
const shellRoutes = new Set(['/', '/orbitbrowser', '/orbitbrowser/']);
const workerPattern = /^\/assets\/turbo-ai\.worker-[\w-]+\.js$/;
const litePattern = /^\/assets\/(?:turbo-lite\.worker-[\w-]+\.js|ort-wasm-simd-threaded(?:\.jsep)?-[\w-]+\.(?:mjs|wasm))$/;
const assetPattern = /^\/(?:assets\/[\w.-]+|[\w.-]+\.(?:svg|png|webp|ico|webmanifest))$/;
let preparation;

function validManifest(value) {
  return /^[a-f0-9]{12,64}$/.test(value?.version) &&
    Array.isArray(value.assets) && value.assets.length > 0 && value.assets.length <= 100 &&
    value.assets.every(path => assetPattern.test(path) && !workerPattern.test(path) && !litePattern.test(path)) &&
    workerPattern.test(value.worker) &&
    (value.lite === undefined || Array.isArray(value.lite) && value.lite.length <= 5 && value.lite.every(path => litePattern.test(path)));
}

async function currentManifest() {
  const response = await caches.match(metadataKey, { cacheName: shellMeta });
  if (!response) return null;
  const value = await response.json();
  return validManifest(value) ? value : null;
}

async function shellIsComplete(manifest) {
  if (!manifest || !await caches.has(shellPrefix + manifest.version)) return false;
  const cache = await caches.open(shellPrefix + manifest.version);
  const keys = new Set((await cache.keys()).map(request => new URL(request.url).pathname));
  return keys.has(shellPath) && manifest.assets.every(path => keys.has(path));
}

async function fetchStatic(path, cache = 'reload') {
  const response = await fetch(path, { cache, credentials: 'omit', redirect: 'error' });
  if (!response.ok || response.type !== 'basic') throw new Error('Static file unavailable.');
  return response;
}

async function pruneShells(currentVersion, previousVersion) {
  const prefixes = [shellPrefix, litePrefix];
  const keep = new Set(prefixes.flatMap(prefix => [prefix + currentVersion, prefix + previousVersion]));
  await Promise.all((await caches.keys()).filter(name => prefixes.some(prefix => name.startsWith(prefix)) && !keep.has(name)).map(name => caches.delete(name)));
}

async function warmShell() {
  const previous = await currentManifest();
  const response = await fetchStatic(manifestPath);
  const manifest = await response.json();
  if (!validManifest(manifest)) throw new Error('Offline file list is invalid.');
  if (manifest.version === previous?.version && await shellIsComplete(manifest)) return true;
  const html = await fetchStatic('/');
  const markup = await html.clone().text();
  const entryFiles = [...markup.matchAll(/(?:src|href)="(\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => match[1]);
  if (!entryFiles.some(path => path.endsWith('.js')) || !entryFiles.every(path => manifest.assets.includes(path))) {
    throw new Error('Offline files are from a different deployment.');
  }
  const cacheName = shellPrefix + manifest.version;
  const cache = await caches.open(cacheName);
  // Asset names include their content hash, so the HTTP cache is safe to use.
  // It avoids a second download of files the page has just loaded.
  const outcome = await Promise.allSettled(manifest.assets.map(async path => {
    const file = await fetchStatic(path, 'default');
    if (file.headers.get('content-type')?.includes('text/html')) throw new Error('Static file routed to HTML.');
    await cache.put(path, file);
  }));
  if (outcome.some(result => result.status === 'rejected')) {
    if (manifest.version !== previous?.version) await caches.delete(cacheName);
    throw new Error('Could not save all offline files.');
  }
  await cache.put(shellPath, html);
  await (await caches.open(shellMeta)).put(metadataKey, new Response(JSON.stringify(manifest)));
  await pruneShells(manifest.version, previous?.version).catch(() => {});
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
  const existing = await cache.match(request, { ignoreVary: true });
  if (existing) return existing;
  const response = await fetch(request);
  if (!response.ok || response.type !== 'basic' || response.redirected || !/javascript/.test(response.headers.get('content-type') ?? '')) return response;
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
  if (!manifest?.lite?.includes(path)) {
    const names = (await caches.keys()).filter(name => name.startsWith(litePrefix));
    for (const cacheName of names) {
      const cached = await caches.match(request, { cacheName, ignoreVary: true });
      if (cached) return cached;
    }
    return fetch(request);
  }
  const cacheName = litePrefix + manifest.version;
  const cache = await caches.open(cacheName);
  const existing = await cache.match(request, { ignoreVary: true });
  if (existing) return existing;
  const response = await fetch(request);
  const type = response.headers.get('content-type') ?? '';
  const wanted = path.endsWith('.wasm') ? /application\/wasm/ : /javascript/;
  if (response.ok && response.type === 'basic' && !response.redirected && wanted.test(type)) {
    try {
      await cache.put(request, response.clone());
    } catch {
      // Run online if the browser cannot save the optional runtime.
    }
  }
  return response;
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
        const response = await fetch(request);
        if (response.ok || response.status < 500) return response;
      } catch {
        // A cached workspace may still be available when the connection fails.
      }
      const manifest = await currentManifest();
      const cached = manifest && await caches.match(shellPath, { cacheName: shellPrefix + manifest.version, ignoreVary: true });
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
        'button{min-height:48px;padding:0 18px;border:0;border-radius:12px;background:#ff8556;' +
        'color:#251620;font:600 15px system-ui,sans-serif;cursor:pointer}' +
        '</style></head><body><main><img src="/icon-192.png" alt="">' +
        '<h1>Orbit is offline</h1>' +
        '<p>This device has not saved Orbit yet. Connect to the internet once, then reload. ' +
        'After that, saved pages, notes, chats and the app open without a connection.</p>' +
        '<button type="button" onclick="location.reload()">Try again</button></main></body></html>';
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
      // Immutable static assets have the same bytes for module, stylesheet and preload requests,
      // even where the HTTP server varies its CORS headers on Origin.
      const cached = manifest && manifest.assets.includes(url.pathname) && await caches.match(request, { cacheName: shellPrefix + manifest.version, ignoreVary: true });
      if (cached) return cached;
      // A tab restored mid-update may still refer to the preceding fingerprinted build.
      if (url.pathname.startsWith('/assets/')) {
        const names = (await caches.keys()).filter(name => name.startsWith(shellPrefix) && name !== shellPrefix + manifest?.version);
        for (const name of names) {
          const previous = await caches.match(request, { cacheName: name, ignoreVary: true });
          if (previous) return previous;
        }
      }
      return fetch(request);
    })());
  }
});
