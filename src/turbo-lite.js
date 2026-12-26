import { requestPersistence, removeModelCaches, TurboAIError } from './turbo-ai.js';
import { runtimeStatus } from './runtime-cache.js';
import { matchesPage } from './offline-shell.js';
import { LOCAL_MODELS, createMeter, downloadState, generationOptions, normalizeProgress, supportsCpuRuntime } from './local-ai.js';

import { inspectCpuDownload, inspectModelFiles, repairModelFiles } from './model-cache.js';
import { cpuModels, expectedCpuFiles, TURBO_LITE_MODEL_ID, TURBO_LITE_MODEL_CACHE, TURBO_LITE_REVISION } from './lite-files.js';
export const TURBO_LITE_MODEL_NAME = LOCAL_MODELS.lite.name;
export const TURBO_LITE_MODEL_DOWNLOAD_MB = LOCAL_MODELS.lite.downloadMB;
export { TURBO_LITE_MODEL_ID, TURBO_LITE_MODEL_CACHE, TURBO_LITE_REVISION };
const runtimeCachePrefix = 'orbit-turbo-lite-runtime-v1-';
const shellMeta = 'orbit-shell-meta-v1';
const shellPrefix = 'orbit-shell-files-v1-';
const stopped = () => new DOMException('TurboAgents stopped.', 'AbortError');
const encoder = new TextEncoder();

export const inspectTurboLiteCache = (kind = 'lite') => inspectModelFiles(expectedCpuFiles(kind));
export const repairTurboLiteModel = (kind = 'lite') => repairModelFiles(expectedCpuFiles(kind));

/** True when the selected CPU cache holds at least one file. */
export async function hasAnyTurboLiteModelFiles(kind = 'lite') {
  const { cacheName } = cpuModels[kind];
  if (!globalThis.caches) return false;
  try {
    if (!(await caches.keys()).includes(cacheName)) return false;
    return (await (await caches.open(cacheName)).keys()).length > 0;
  } catch { return false; }
}

/** Check the exact revision and working runtime files without issuing network requests. */
export async function getTurboLiteOfflineStatus(kind = 'lite') {
  const status = {
    supported: import.meta.env?.PROD === true && Boolean(globalThis.isSecureContext && globalThis.caches && globalThis.navigator?.serviceWorker && globalThis.WebAssembly),
    shellReady: false,
    workerCached: false,
    modelCached: false,
    modelPartial: false,
    ready: false,
  };
  // The saved model is useful to report even when the offline shell is not
  // available, so a resume or a repair works in every build.
  try {
    const inspection = kind === 'cpu'
      ? await inspectCpuDownload(expectedCpuFiles(kind)) : await inspectTurboLiteCache(kind);
    if (inspection) {
      status.download = downloadState({
        expected: inspection.expected,
        present: inspection.present,
        complete: inspection.complete,
      });
      status.cacheHealth = inspection.health;
      status.validBytes = inspection.validBytes;
      status.modelCached = inspection.complete;
      status.verificationPending = Boolean(inspection.verificationPending);
      // A cancelled or failed download still holds space until the user removes it.
      status.modelPartial = !inspection.complete && (await hasAnyTurboLiteModelFiles(kind));
    }
  } catch { status.storageBlocked = true; }
  if (!status.supported) return status;
  try {
    const metadata = await (await caches.match('/.orbit-shell-current', { cacheName: shellMeta }))?.json();
    if (!matchesPage(metadata)) return status;
    const names = await caches.keys();
    const registration = await navigator.serviceWorker.getRegistration('/');
    const hasAllFiles = async (name, paths) => {
      if (!names.includes(name)) return false;
      const cached = new Set((await (await caches.open(name)).keys()).map(request => request.url));
      return paths.every(url => cached.has(new URL(url, location.origin).href));
    };
    const [shell, runtime] = await Promise.all([
      Boolean(registration?.active) && hasAllFiles(shellPrefix + metadata.version, ['/index.html', ...metadata.assets]),
      status.modelCached ? runtimeStatus(runtimeCachePrefix + (metadata.runtimeVersion || metadata.version), metadata.lite, metadata.integrity) : null,
    ]);
    status.shellReady = shell;
    if (runtime) Object.assign(status, runtime);
    status.ready = status.shellReady && status.workerCached && status.modelCached;
  } catch {
    // Private browsing, cleared storage, or policy can prevent checking the cache.
  }
  return status;
}

/** Keep the runtime shared by both CPU models and semantic search. */
export function removeTurboLiteModel(kind = 'lite') {
  return removeModelCaches([cpuModels[kind].cacheName]);
}

export function prepareRuntime() {
  if (!import.meta.env?.PROD || navigator.onLine === false || !navigator.serviceWorker) return Promise.resolve();
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(done, 4000);
    function done() {
      clearTimeout(timer);
      channel.port1.close();
      resolve();
    }
    channel.port1.onmessage = done;
    navigator.serviceWorker.getRegistration('/').then(registration => {
      const worker = registration?.active;
      if (!worker) return done();
      worker.postMessage({ type: 'orbit-remember-lite-runtime' }, [channel.port2]);
    }).catch(done);
  });
}

function trimChat(messages, budget) {
  if (!Array.isArray(messages) || messages.at(-1)?.role !== 'user' || !messages.at(-1).content?.trim()) {
    throw new TurboAIError('request', 'Enter a message to start a reply.');
  }
  let remaining = budget;
  const history = [];
  for (const entry of messages.slice(-7).reverse()) {
    const { role, content } = entry ?? {};
    if (!['user', 'assistant'].includes(role) || typeof content !== 'string' || !content.trim()) continue;
    remaining -= encoder.encode(content).byteLength + 20;
    if (remaining < 0) break;
    history.unshift({ role, content });
  }
  if (!history.length) throw new TurboAIError('request', 'That message is too long. Send a shorter prompt.');
  if (history[0].role === 'assistant') history.shift();
  const system = messages[0]?.role === 'system' && typeof messages[0].content === 'string' ? messages[0].content.slice(0, 600) : '';
  return { messages: history, system };
}

/** Run one verified ONNX model per isolated worker, with immediate cancellation. */
export function createTurboLite({ onProgress, onStats, onCrash, settings, model = 'lite' } = {}) {
  if (!Object.hasOwn(cpuModels, model)) throw new TypeError('Unknown CPU model.');
  const standard = model === 'cpu';
  let worker;
  let modelId;
  let task;
  let nextId = 0;
  let currentSettings = settings;

  function settle(error, value) {
    if (!task) return;
    const finished = task;
    task = undefined;
    clearTimeout(finished.timer);
    finished.signal?.removeEventListener('abort', cancel);
    if (error) finished.reject(error);
    else finished.resolve(value);
  }

  function reset(error) {
    worker?.terminate();
    worker = undefined;
    modelId = undefined;
    settle(error);
  }

  function setTimer(operation, ms, error) {
    clearTimeout(operation.timer);
    operation.timer = setTimeout(() => {
      if (task === operation) reset(error);
    }, ms);
  }

  function idleTimer(operation) {
    const loading = operation.kind === 'load';
    const silence = standard ? (operation.output ? 90_000 : 180_000) : 120_000;
    setTimer(operation, loading ? 300_000 : silence, new TurboAIError('timeout', loading ? 'The model took too long to load. Check your connection and try again.' : 'The model stopped responding. Load it again to retry.'));
  }

  function handleMessage(event) {
    const job = task;
    const { id, kind, value } = event.data ?? {};
    if (!job || job.id !== id) return;
    if (job.canceled) {
      if (kind === 'done' || kind === 'error') settle(stopped());
      return;
    }
    if (kind === 'error') {
      const err = new TurboAIError(value.code, value.message);
      if (job.kind === 'load') reset(err);
      else settle(err);
      return;
    }
    if (kind === 'done') {
      if (job.kind === 'load') {
        modelId = cpuModels[model].modelId;
        settle(null, modelId);
      } else if (value?.limited && job.output.trim()) {
        const error = new TurboAIError('limit', (standard ? 'Standard' : 'Lite') + ' reached the reply limit. Ask for a shorter answer or increase Reply length.');
        error.partial = job.output;
        settle(error);
      } else if (job.output.trim()) {
        const stats = { ...job.meter.result(), ...(value?.stats ?? {}) };
        onStats?.(stats);
        settle(null, value?.formattedReply || job.output);
      } else {
        settle(new TurboAIError('empty', 'The model returned an empty reply. Try rephrasing your message.'));
      }
      return;
    }
    try {
      if (kind === 'progress' && job.kind === 'load') {
        idleTimer(job);
        onProgress?.(normalizeProgress(value));
      }
      if (kind === 'chunk' && job.kind === 'generation' && typeof value === 'string' && value.length) {
        idleTimer(job);
        job.output += value;
        job.meter.chunk(value);
        job.onChunk?.(value);
      }
    } catch (err) {
      reset(err);
    }
  }

  function cancel() {
    const job = task;
    if (!job || job.canceled) return;
    // The ONNX runtime keeps this worker busy between tokens, so a cancel
    // message waits for the whole reply. Stop at once instead, and free the
    // memory. The saved model files stay, so loading again is quick.
    job.canceled = true;
    reset(stopped());
  }

  function request(kind, value, { signal, onChunk, meter } = {}) {
    const job = { id: ++nextId, kind, output: '', signal, onChunk, meter: meter ?? createMeter() };
    job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
    task = job;
    signal?.addEventListener('abort', cancel, { once: true });
    idleTimer(job);
    const start = async () => {
      if (kind === 'load') {
        if (!value.cachedOnly) await prepareRuntime();
        if (job !== task) return;
        const next = new Worker(new URL('./turbo-lite.worker.js', import.meta.url), { type: 'module', name: 'orbit-turbo-' + model });
        worker = next;
        worker.addEventListener('message', event => { if (worker === next) handleMessage(event); });
        function failed() {
          if (worker !== next) return;
          if (!task) onCrash?.();
          reset(new TurboAIError('worker', 'The on-device AI runtime could not start. If you’re offline, reconnect to finish saving the files.'));
        }
        worker.addEventListener('error', failed);
        worker.addEventListener('messageerror', failed);
      }
      worker.postMessage({ id: job.id, kind, value });
    };
    void start().catch(() => {
      if (task === job) reset(new TurboAIError('worker', 'This browser blocked the background worker TurboAgents needs.'));
    });
    return job.promise;
  }

  return {
    get modelId() { return modelId; },
    get busy() { return Boolean(task); },
    setSettings(next) { currentSettings = next; },
    async load({ signal, cachedOnly = false } = {}) {
      if (signal?.aborted) throw stopped();
      if (modelId) return modelId;
      if (task?.kind === 'load') return task.promise;
      if (typeof Worker !== 'function' || !supportsCpuRuntime()) {
        throw new TurboAIError('wasm', 'This model needs a browser that supports WebAssembly SIMD and background workers.');
      }
      if (!cachedOnly) requestPersistence();
      return request('load', { cachedOnly, model, ...cpuModels[model] }, { signal });
    },
    async stream(messages, options = {}) {
      if (options.signal?.aborted) throw stopped();
      if (!modelId) throw new TurboAIError('not-loaded', 'Load the CPU model before sending a message.');
      if (task) throw new TurboAIError('busy', 'Wait for the current reply or stop it first.');
      return request('generation', {
        ...trimChat(messages, standard ? 2500 : 2200),
        generation: generationOptions(options.settings ?? currentSettings),
      }, options);
    },
    cancel,
    unload() { reset(stopped()); },
  };
}
