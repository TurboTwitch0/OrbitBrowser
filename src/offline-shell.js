const OFFLINE_WAIT = 25_000;
let registeringOffline;

// During a release change the previous shell may still be active. Its
// cached worker cannot vouch for the scripts in the newly opened page.
export function matchesPage(manifest, entry = globalThis.document?.querySelector(
  'script[type="module"][src^="/assets/index-"]')?.getAttribute('src')) {
  return Boolean(entry && manifest?.version && Array.isArray(manifest.assets) && manifest.assets.includes(entry));
}

export const SHELL_UPDATED = 'orbit:offline-shell-updated';

// After the service worker has migrated unchanged WASM files, an installed
// CPU model can still need a new JS worker. Request only that same-origin
// script through the service worker, which verifies the release digest.
// No inference, model hosts or prompt data are involved.
export async function updateInstalledWorker() {
  if (!navigator.serviceWorker?.controller || navigator.onLine === false || navigator.connection?.saveData) return;
  const names = new Set(await caches.keys());
  const installed = ['orbit-turbo-lite-model-v1', 'orbit-turbo-standard-cpu-v1', 'orbit-minilm-v1']
    .filter(name => names.has(name));
  if (!installed.length) return;
  const manifest = async path => (await caches.match(path, { cacheName: 'orbit-shell-meta-v1' }))?.json();
  const current = await manifest('/.orbit-shell-current');
  if (!matchesPage(current) || !Array.isArray(current.lite) || !current.runtimeVersion) return;
  const path = current.lite.find(url => /^\/assets\/turbo-lite\.worker-[\w-]+\.js$/.test(url));
  if (!path || !/^[a-f0-9]{64}$/.test(current.integrity?.[path])) return;
  const runtime = 'orbit-turbo-lite-runtime-v1-';
  const name = runtime + current.runtimeVersion;
  if (!names.has(name)) return;
  const paths = async key => new Set((await (await caches.open(key)).keys()).map(r => new URL(r.url).pathname));
  const ready = await paths(name);
  if (ready.has(path) || current.lite.some(url => url !== path && !ready.has(url))) return;
  const previous = await manifest('/.orbit-shell-previous');
  const prior = runtime + (previous?.runtimeVersion || previous?.version);
  if (!names.has(prior) || !Array.isArray(previous?.lite) || previous.lite.includes(path)) return;
  const old = await paths(prior);
  if (!previous.lite.length || !previous.lite.every(url => old.has(url))) return;
  for (const key of installed) {
    if (![...await paths(key)].some(url => url.endsWith('/onnx/model_quantized.onnx'))) continue;
    const response = await fetch(path, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000) });
    await response.body?.cancel();
    break;
  }
}

export function offlineSupported() {
  return import.meta.env?.PROD === true && globalThis.isSecureContext === true &&
    Boolean(globalThis.navigator?.serviceWorker && globalThis.caches);
}

export function offlineRequest(worker, type) {
  if (!worker) return Promise.resolve(null);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    function finish(value) {
      clearTimeout(timer);
      channel.port1.close();
      resolve(value);
    }
    const timer = setTimeout(() => finish(null), OFFLINE_WAIT);
    channel.port1.onmessage = (event) => finish(event.data);
    try {
      worker.postMessage({ type }, [channel.port2]);
    } catch {
      channel.port2.close();
      finish(null);
    }
  });
}

/** Start production offline support without downloading AI model files. */
export function registerTurboOffline() {
  if (!offlineSupported()) return Promise.resolve({ supported: false, shellReady: false });
  if (registeringOffline) return registeringOffline;
  registeringOffline = (async () => {
    let timer;
    try {
      await navigator.serviceWorker.register('/orbit-ai-sw.js', { scope: '/', updateViaCache: 'none' });
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise(resolve => { timer = setTimeout(() => resolve(null), OFFLINE_WAIT); }),
      ]);
      const reply = await offlineRequest(registration?.active, 'orbit-prepare-shell');
      if (reply?.shellReady) {
        // A failed optional update cannot invalidate the installed app.
        try { await updateInstalledWorker(); } catch { /* The next online visit can retry. */ }
        window.dispatchEvent(new Event(SHELL_UPDATED));
      }
      return { supported: true, shellReady: Boolean(reply?.shellReady) };
    } catch {
      return { supported: true, shellReady: false };
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => { registeringOffline = undefined; });
  return registeringOffline;
}
