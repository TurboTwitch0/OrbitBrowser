const OFFLINE_WAIT = 25_000;
let registeringOffline;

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
      return { supported: true, shellReady: Boolean(reply?.shellReady) };
    } catch {
      return { supported: true, shellReady: false };
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => { registeringOffline = undefined; });
  return registeringOffline;
}
