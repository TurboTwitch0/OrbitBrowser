// Runtime names change less often than the app. Verify the installed files
// without fetching them or assuming that a matching cache key is usable.
export async function runtimeStatus(cacheName, paths, integrity) {
  const status = { workerCached: false, runtimeDamaged: false };
  if (!Array.isArray(paths) || !paths.length || paths.length > 5 || !await caches.has(cacheName)) return status;
  const cache = await caches.open(cacheName);
  let available = 0;
  for (const path of paths) {
    if (typeof path !== 'string' || !/^\/assets\/[\w.-]+\.(?:js|mjs|wasm)$/.test(path)) return status;
    const file = await cache.match(path, { ignoreVary: true });
    if (!file) continue;
    const type = file.headers.get('content-type') || '';
    const wanted = path.endsWith('.wasm') ? /application\/wasm/i : /(?:javascript|ecmascript)/i;
    if (!file.ok || file.redirected || !wanted.test(type)) {
      void file.body?.cancel().catch(() => {});
      status.runtimeDamaged = true;
      continue;
    }
    if (integrity?.[path]) {
      try {
        const bytes = await file.arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        if (Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') !== integrity[path]) {
          status.runtimeDamaged = true;
          continue;
        }
      } catch { status.runtimeDamaged = true; continue; }
    } else {
      void file.body?.cancel().catch(() => {});
    }
    available++;
  }
  status.workerCached = available === paths.length;
  return status;
}
