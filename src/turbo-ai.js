import { hasAnyTurboModelFiles, inspectTurboModelCache, repairTurboModelCache, turboVariant, TURBO_AI_MODEL_CACHES } from './turbo-ai-model.js';
import { createMeter, downloadState, generationOptions, normalizeProgress } from './local-ai.js';

export const TURBO_AI_MODEL_NAME = 'Qwen2.5 0.5B Instruct';
export const TURBO_AI_MODEL_DOWNLOAD_MB = 280;

const OFFLINE_WAIT = 25_000;
const SHELL_META = 'orbit-shell-meta-v1';
const SHELL_FILES = 'orbit-shell-files-v1-';
const AI_WORKER_CACHE = 'orbit-ai-worker-v1';
const LOAD_TIMEOUT = 8 * 60_000;
// A slow graphics card can take a long time for the first token. After that we
// only fail when the stream goes quiet, not when one reply is simply long.
const FIRST_TOKEN_TIMEOUT = 180_000;
const STREAM_IDLE_TIMEOUT = 90_000;
const STREAM_TOTAL_TIMEOUT = 12 * 60_000;
const CANCEL_TIMEOUT = 3_000;
const INPUT_BUDGET = 2500;
const SYSTEM_BUDGET = 600;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
let registeringOffline;
let preparingOfflineWorker;

function offlineSupported() {
  return import.meta.env?.PROD === true && globalThis.isSecureContext === true &&
    Boolean(globalThis.navigator?.serviceWorker && globalThis.caches);
}

function offlineRequest(worker, type) {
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

// Check Standard only when selected. A stalled driver must not prevent the
// user from inspecting or removing their files, even with no network.
async function probeGraphics() {
  let timer;
  try {
    const adapter = await Promise.race([
      globalThis.navigator?.gpu?.requestAdapter?.({ powerPreference: 'high-performance' }),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 3000); }),
    ]);
    if (!adapter) return { graphics: 'unavailable' };
    const software = adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter;
    return { graphics: software ? 'software' : 'available', variant: turboVariant(adapter) };
  } catch {
    return { graphics: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

/** Check compatibility and the local files without fetching anything. */
export async function getTurboOfflineStatus() {
  const { graphics, variant } = await probeGraphics();
  const status = { graphics, supported: offlineSupported(), shellReady: false, workerCached: false, modelCached: false, modelPartial: false, ready: false };
  // Report the saved model even when the offline shell is absent, so resume and
  // repair work in every build.
  try {
    if (variant) {
      const inspection = await inspectTurboModelCache(variant).catch(() => null);
      status.download = downloadState({
        expected: inspection?.expected ?? 0,
        present: inspection?.present ?? 0,
        complete: inspection?.complete === true,
      });
      status.cacheHealth = inspection?.health ?? null;
      status.modelCached = inspection?.complete === true;
      if (!status.modelCached) status.modelPartial = await hasAnyTurboModelFiles();
    }
  } catch { /* Storage can be blocked in private browsing. */ }
  if (!status.supported) return status;
  try {
    await preparingOfflineWorker;
    const metadata = await (await caches.match('/.orbit-shell-current', { cacheName: SHELL_META }))?.json();
    if (!metadata?.version || !Array.isArray(metadata.assets)) return status;
    const cacheName = SHELL_FILES + metadata.version;
    const [registration, shellExists, workerBundle] = await Promise.all([
      navigator.serviceWorker.getRegistration('/'),
      caches.has(cacheName),
      caches.match(metadata.worker, { cacheName: AI_WORKER_CACHE }),
    ]);
    status.workerCached = Boolean(workerBundle);
    if (workerBundle) void workerBundle.body?.cancel().catch(() => {});
    if (registration?.active && shellExists) {
      const paths = new Set((await (await caches.open(cacheName)).keys()).map(request => new URL(request.url).pathname));
      status.shellReady = paths.has('/index.html') && metadata.assets.every(path => paths.has(path));
    }
    status.ready = status.shellReady && status.workerCached && status.modelCached;
  } catch {
    // Private browsing, cleared storage, or GPU policy can prevent offline checks.
  }
  return status;
}

// A single model can span several caches. Attempt each deletion and check
// for remaining files before reporting success, even if one delete succeeded.
export async function removeModelCaches(names) {
  if (!globalThis.caches) return false;
  const results = await Promise.allSettled(names.map(async name => caches.delete(name)));
  const failure = new TurboAIError('storage', 'Could not remove all model files. Check browser storage and try again.');
  if (results.some(result => result.status === 'rejected')) throw failure;
  const remaining = new Set(await caches.keys());
  for (const name of names) {
    if (remaining.has(name) && (await (await caches.open(name)).keys()).length) throw failure;
  }
  return results.some(result => result.value === true);
}

export function removeTurboAiModel() {
  return removeModelCaches(TURBO_AI_MODEL_CACHES);
}

/** Delete only broken Standard files, so the next load downloads them again. */
export function repairTurboAiModel(variant) {
  return repairTurboModelCache(variant);
}

async function keepOfflineWorker() {
  if (!offlineSupported() || navigator.onLine === false) return;
  try {
    const manifest = await (await caches.match('/.orbit-shell-current', { cacheName: SHELL_META }))?.json();
    if (manifest?.worker && await caches.match(manifest.worker, { cacheName: AI_WORKER_CACHE })) return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    const worker = registration?.active ?? (await navigator.serviceWorker.register('/orbit-ai-sw.js', { scope: '/', updateViaCache: 'none' })).active;
    if (worker) await offlineRequest(worker, 'orbit-cache-worker');
  } catch {
    // The model can still run now even when this browser cannot keep the worker.
  }
}

export class TurboAIError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TurboAIError';
    this.code = code;
  }
}

function stopped() {
  return new DOMException('TurboAgents stopped.', 'AbortError');
}

function trimMessages(messages) {
  if (!Array.isArray(messages) || messages.at(-1)?.role !== 'user') {
    throw new TurboAIError('request', 'Enter a message to start a reply.');
  }
  const recent = [];
  let remaining = INPUT_BUDGET;
  for (let index = messages.length - 1; index >= 0; index--) {
    const { role, content } = messages[index] ?? {};
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string' || !content.trim()) continue;
    const cost = encoder.encode(content).byteLength + 20;
    if (cost > remaining) break;
    recent.unshift({ role, content });
    remaining -= cost;
  }
  if (!recent.length || recent.at(-1)?.role !== 'user') {
    throw new TurboAIError('request', 'That message is too long or empty. Send a shorter message, or split it into parts.');
  }
  if (recent[0].role === 'assistant') recent.shift();
  return recent;
}

function specializationFrom(messages) {
  const system = messages[0];
  if (system?.role !== 'system' || typeof system.content !== 'string') return '';
  return decoder.decode(encoder.encode(system.content).subarray(0, SYSTEM_BUDGET)).replace(/\uFFFD$/, '').trim();
}

/** Keep one on-device model alive in a dedicated worker until explicitly unloaded. */
export function createTurboAI({ onProgress, onStats, settings } = {}) {
  let worker;
  let modelId;
  let pending;
  let nextRequestId = 0;
  let currentSettings = settings;

  function settle(job, error, result) {
    if (pending !== job) return;
    pending = undefined;
    clearTimeout(job.timer);
    job.signal?.removeEventListener('abort', job.onAbort);
    if (error) job.reject(error);
    else job.resolve(result);
  }

  function terminate() {
    worker?.terminate();
    worker = undefined;
    modelId = undefined;
  }

  function fail(job, error) {
    if (pending !== job) return;
    terminate();
    settle(job, error);
  }

  function refreshTimeout(job, duration, error) {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => fail(job, error), duration);
  }

  function waitForMessage(job) {
    if (job.kind === 'load') {
      refreshTimeout(job, LOAD_TIMEOUT, new TurboAIError('timeout', 'The model took too long to load. Check your connection and try again.'));
      return;
    }
    const waited = job.meter?.result().elapsedMs ?? 0;
    const firstTokenTimeout = job.text.length === 0;
    if (waited > STREAM_TOTAL_TIMEOUT) {
      fail(job, new TurboAIError('timeout', 'The reply took too long and was stopped. Try a shorter message or choose Lite.'));
      return;
    }
    refreshTimeout(job, firstTokenTimeout ? FIRST_TOKEN_TIMEOUT : STREAM_IDLE_TIMEOUT,
      new TurboAIError('timeout', firstTokenTimeout
        ? 'The graphics device is taking too long to start the reply. Choose Lite to use the processor.'
        : 'Standard stopped sending words. Retry, or choose Lite to use the processor.'));
  }

  function handleMessage(event) {
    const job = pending;
    const { id, kind, payload } = event.data ?? {};
    if (!job || job.id !== id) return;
    if (job.stopping) {
      if (kind === 'done' || kind === 'error') settle(job, stopped());
      return;
    }
    if (kind === 'error') {
      const error = new TurboAIError(payload?.code ?? job.kind, payload?.message ?? 'TurboAgents encountered an error.');
      if (job.kind === 'load' || payload?.resetModel) fail(job, error);
      else settle(job, error);
      return;
    }
    if (kind === 'done') {
      if (job.kind === 'load') {
        modelId = payload.modelId;
        preparingOfflineWorker = keepOfflineWorker().finally(() => { preparingOfflineWorker = undefined; });
        settle(job, null, modelId);
      } else if (job.text.trim()) {
        const stats = { ...job.meter.result(), ...(payload?.stats ?? {}) };
        job.stats = stats;
        onStats?.(stats);
        settle(job, null, job.text);
      } else {
        settle(job, new TurboAIError('empty', 'The model returned an empty reply. Try rephrasing your message.'));
      }
      return;
    }
    waitForMessage(job);
    try {
      if (kind === 'progress' && job.kind === 'load') onProgress?.(normalizeProgress(payload));
      if (kind === 'chunk' && job.kind === 'generation' && typeof payload === 'string') {
        job.text += payload;
        job.meter.chunk(payload);
        job.onChunk?.(payload);
      }
    } catch (error) {
      fail(job, error);
    }
  }

  function startWorker() {
    if (globalThis.isSecureContext === false) {
      throw new TurboAIError('secure-context', 'TurboAgents needs an HTTPS or localhost page.');
    }
    if (!globalThis.navigator?.gpu?.requestAdapter) {
      throw new TurboAIError('webgpu', 'WebGPU is unavailable. Choose Lite to use the CPU.');
    }
    if (typeof Worker !== 'function') {
      throw new TurboAIError('worker', 'This browser cannot start the background worker TurboAgents needs.');
    }
    try {
      const createdWorker = new Worker(new URL('./turbo-ai.worker.js', import.meta.url), {
        type: 'module',
        name: 'orbit-turbo-ai',
      });
      worker = createdWorker;
      worker.addEventListener('message', (event) => { if (worker === createdWorker) handleMessage(event); });
      function workerFailed() {
        if (worker !== createdWorker) return;
        if (pending) fail(pending, new TurboAIError('worker', 'TurboAgents could not run its background worker. Try turning it on again.'));
        else terminate();
      }
      worker.addEventListener('error', workerFailed);
      worker.addEventListener('messageerror', workerFailed);
    } catch {
      terminate();
      throw new TurboAIError('worker', 'This browser blocked the background worker TurboAgents needs.');
    }
  }

  function cancel() {
    const job = pending;
    if (!job || job.stopping) return;
    if (job.kind === 'load') {
      fail(job, stopped());
      return;
    }
    job.stopping = true;
    // Stop a stalled graphics device at once. While words are still arriving,
    // give the worker a moment to stop cleanly before it is torn down.
    const stalled = job.text.length === 0;
    refreshTimeout(job, stalled ? 500 : CANCEL_TIMEOUT, stopped());
    try {
      worker.postMessage({ id: job.id, kind: 'cancel' });
    } catch {
      fail(job, stopped());
    }
  }

  function request(kind, payload, { signal, onChunk, meter } = {}) {
    const job = { id: ++nextRequestId, kind, text: '', signal, onChunk, onAbort: cancel,
      meter: meter ?? createMeter(), stats: {} };
    job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
    pending = job;
    signal?.addEventListener('abort', job.onAbort, { once: true });
    waitForMessage(job);
    try {
      worker.postMessage({ id: job.id, kind, payload });
    } catch {
      fail(job, new TurboAIError('worker', 'TurboAgents lost its connection to the background worker.'));
    }
    return job.promise;
  }

  return {
    get modelId() { return modelId; },
    get busy() { return Boolean(pending); },
    setSettings(next) { currentSettings = next; },
    async load({ signal } = {}) {
      if (signal?.aborted) throw stopped();
      if (modelId) return modelId;
      if (pending?.kind === 'load') return pending.promise;
      startWorker();
      // Ask the browser to keep the model. Eviction after a long download is a
      // common cause of a model that has to download again.
      try { await navigator.storage?.persist?.(); } catch { /* Storage policy may refuse. */ }
      return request('load', null, { signal });
    },
    async stream(messages, options = {}) {
      if (options.signal?.aborted) throw stopped();
      if (!modelId) throw new TurboAIError('not-loaded', 'Turn on the local model before sending a message.');
      if (pending) throw new TurboAIError('busy', 'Wait for the current reply or stop it before sending another message.');
      return request('generation', {
        messages: trimMessages(messages),
        specialization: specializationFrom(messages),
        generation: generationOptions(options.settings ?? currentSettings),
      }, options);
    },
    cancel,
    unload() {
      terminate();
      if (pending) settle(pending, stopped());
    },
  };
}
