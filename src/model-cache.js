import { cacheHealth } from './local-ai.js';

const failure = code => Object.assign(new Error(code), { code });
const sha256 = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  byte => byte.toString(16).padStart(2, '0')).join('');

// Check lengths on opening the picker. Full digests are verified in the
// inference worker before handing any bytes to the model runtime.
async function inspectFile(file, response, full) {
  if (!response.ok || !response.body || response.status === 206) return false;
  const declared = response.headers.get('content-length');
  if (declared && !response.headers.get('content-encoding') && Number(declared) !== file.bytes) {
    await response.body.cancel().catch(() => {});
    return false;
  }
  if (full || file.json && file.bytes <= 150000) {
    const body = await response.arrayBuffer();
    return body.byteLength === file.bytes && await sha256(body) === file.sha256;
  }
  // A Cache API response can have no length header. Blob.size also catches
  // corrupt data whose header still advertises the original file length.
  return (await response.blob()).size === file.bytes;
}

export async function inspectModelFiles(required, { full = false } = {}) {
  const names = new Set(await globalThis.caches?.keys() || []);
  const entries = [];
  let validBytes = 0;
  for (const file of required) {
    if (!names.has(file.cache)) continue;
    const stored = await (await caches.open(file.cache)).match(file.url);
    if (!stored) continue;
    const valid = await inspectFile(file, stored, full);
    if (valid) validBytes += file.bytes;
    entries.push({ url: file.url, bytes: valid ? file.bytes : 0, validJson: valid });
  }
  const health = cacheHealth({ required, entries });
  const present = entries.length - health.damagedCount;
  return { health, entries, validBytes, present, expected: required.length, complete: health.healthy,
    partial: !health.healthy && entries.length > 0 };
}

// WebKit can materialize the entire 512 MB ONNX file on Cache.match.
// For an otherwise complete CPU install, list the weight by its pinned URL
// in the picker. The worker still reads and hashes it on every model load.
// Keep the normal size checks for partial installs and repair estimates.
export async function inspectCpuDownload(files) {
  const weight = files.find(file => file.url.endsWith('.onnx'));
  if (weight && await globalThis.caches?.has(weight.cache)) {
    const metadata = await inspectModelFiles(files.filter(file => file !== weight));
    if (metadata.complete) {
      const cache = await caches.open(weight.cache);
      const listed = await cache.keys(weight.url);
      if (listed.some(request => request.url === weight.url)) {
        return { ...metadata, present: files.length, expected: files.length, verificationPending: true };
      }
    }
  }
  return inspectModelFiles(files);
}

export async function repairModelFiles(required) {
  const { health } = await inspectModelFiles(required, { full: true });
  for (const file of required) {
    if (!health.damaged.includes(file.url)) continue;
    const cache = await caches.open(file.cache);
    if (!await cache.delete(file.url) && await cache.match(file.url)) throw failure('cache');
  }
  return Boolean(health.damaged.length);
}

// Only called from a dedicated worker, after device checks and a user action.
// Limit memory to one pinned file at a time. Never persist a partial download,
// a login page, an oversized response, a signed redirect or provider headers.
async function fetchFile(file, report, signal) {
  const response = await fetch(file.url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  if (!response.ok || response.status === 206 || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw failure(response.status === 429 ? 'rate-limit' : 'network');
  }
  const data = new Uint8Array(file.bytes);
  let offset = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > file.bytes) throw failure('integrity');
      data.set(value, offset);
      offset += value.byteLength;
      report(offset);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (offset !== file.bytes) throw failure('network');
  if (await sha256(data) !== file.sha256) throw failure('integrity');
  signal?.throwIfAborted();
  return new Response(data, { headers: {
    'Content-Length': String(file.bytes),
    'Content-Type': file.json ? 'application/json' : file.url.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream',
  } });
}

export async function prepareModelFiles(files, { onProgress, signal, cachedOnly = false } = {}) {
  if (!globalThis.caches || !globalThis.crypto?.subtle) throw failure('cache');
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  let complete = 0;
  let last = -1;
  function progress(bytes, checking) {
    const fraction = (complete + bytes) / total;
    const percent = Math.floor(fraction * 100);
    if (percent === last) return;
    last = percent;
    onProgress?.({ progress: fraction * 0.9, text: (checking ? 'Checking saved files' : 'Downloading model') +
      ' · ' + Math.floor((complete + bytes) / 1e6) + ' of ' + Math.ceil(total / 1e6) + ' MB' });
  }
  for (const file of files) {
    signal?.throwIfAborted();
    let cache;
    try { cache = await caches.open(file.cache); }
    catch { throw failure('cache'); }
    const saved = await cache.match(file.url);
    if (saved) {
      progress(0, true);
      if (!await inspectFile(file, saved, true)) throw failure('damaged');
    } else {
      if (cachedOnly || globalThis.navigator?.onLine === false) throw failure('offline-model');
      let response;
      try { response = await fetchFile(file, bytes => progress(bytes, false), signal); }
      catch (error) {
        if (error.name === 'AbortError' || Object.hasOwn(fileErrors, error.code)) throw error;
        throw failure('network');
      }
      try {
        await cache.put(file.url, response);
        const stored = await cache.match(file.url);
        if (!stored || !await inspectFile(file, stored, false)) throw failure('cache');
      } catch (error) {
        throw failure(error.name === 'QuotaExceededError' ? 'quota' : 'cache');
      }
    }
    complete += file.bytes;
    progress(0, Boolean(saved));
  }
}

export const fileErrors = {
  'offline-model': 'Reconnect to finish saving the model files. Completed files will be reused.',
  'rate-limit': 'The download service is busy. Wait a moment, then resume the download.',
  integrity: 'A downloaded file did not match this model version. It was discarded. Check your connection and retry.',
  damaged: 'A saved model file is damaged. Choose Repair download to replace it.',
  network: 'The model download was interrupted. Check your connection and resume the download.',
  quota: 'There is not enough browser storage for this model. Free some space and try again.',
  cache: 'The browser could not save the model. Check site storage and try again.',
};
