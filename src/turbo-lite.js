import { removeModelCaches, TurboAIError } from './turbo-ai.js';
import { cacheHealth, createMeter, downloadState, generationOptions, normalizeProgress } from './local-ai.js';

export const TURBO_LITE_MODEL_NAME = 'SmolLM2 135M Instruct';
export const TURBO_LITE_MODEL_DOWNLOAD_MB = 162;
export const TURBO_LITE_MODEL_ID = 'HuggingFaceTB/SmolLM2-135M-Instruct';
export const TURBO_LITE_REVISION = '12fd25f77366fa6b3b4b768ec3050bf629380bac';
export const TURBO_LITE_MODEL_CACHE = 'orbit-turbo-lite-model-v1';
const runtimeCachePrefix = 'orbit-turbo-lite-runtime-v1-';
const shellMeta = 'orbit-shell-meta-v1';
const shellPrefix = 'orbit-shell-files-v1-';
const liteFiles = ['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'];
const jsonFiles = new Set(['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json']);
const modelBase = `https://huggingface.co/${TURBO_LITE_MODEL_ID}/resolve/${TURBO_LITE_REVISION}/`;
const stopped = () => new DOMException('TurboAgents stopped.', 'AbortError');
const encoder = new TextEncoder();

function liteUrls() {
  return liteFiles.map(file => ({ url: modelBase + file, json: jsonFiles.has(file) }));
}

/** Read the saved Lite files without downloading anything. */
export async function inspectTurboLiteCache() {
  const required = liteUrls();
  if (!globalThis.caches || !(await caches.has(TURBO_LITE_MODEL_CACHE))) {
    return { present: 0, expected: required.length, complete: false, partial: false, health: cacheHealth({ required, entries: [] }) };
  }
  const cache = await caches.open(TURBO_LITE_MODEL_CACHE);
  const entries = [];
  for (const file of required) {
    const response = await cache.match(file.url);
    if (!response) continue;
    let bytes = Number(response.headers.get('content-length'));
    if (!Number.isFinite(bytes) || bytes <= 0) bytes = 1;
    if (file.json) {
      try {
        const text = await (await response.clone()).text();
        JSON.parse(text);
        entries.push({ url: file.url, bytes: text.length, validJson: true });
      } catch {
        entries.push({ url: file.url, bytes: 0, validJson: false });
      }
      continue;
    }
    entries.push({ url: file.url, bytes, validJson: true });
  }
  const health = cacheHealth({ required, entries });
  return {
    present: required.length - health.missing.length,
    expected: required.length,
    complete: health.healthy,
    partial: health.partial,
    health,
  };
}

/** Delete damaged Lite files only. Working files stay for a resumed download. */
export async function repairTurboLiteModel() {
  if (!globalThis.caches) return false;
  const report = await inspectTurboLiteCache();
  if (!report.health.damaged.length) return false;
  const cache = await caches.open(TURBO_LITE_MODEL_CACHE);
  let removed = false;
  for (const url of report.health.damaged) {
    if (await cache.delete(url)) removed = true;
  }
  return removed;
}

/** True when the saved Lite model cache holds at least one file. */
export async function hasAnyTurboLiteModelFiles() {
  if (!globalThis.caches) return false;
  try {
    if (!(await caches.keys()).includes(TURBO_LITE_MODEL_CACHE)) return false;
    return (await (await caches.open(TURBO_LITE_MODEL_CACHE)).keys()).length > 0;
  } catch { return false; }
}

/** Check the exact revision and working runtime files without issuing network requests. */
export async function getTurboLiteOfflineStatus() {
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
    const inspection = await inspectTurboLiteCache().catch(() => null);
    if (inspection) {
      status.download = downloadState({
        expected: inspection.expected,
        present: inspection.present,
        complete: inspection.complete,
      });
      status.cacheHealth = inspection.health;
      status.modelCached = inspection.complete;
      // A cancelled or failed download still holds space until the user removes it.
      status.modelPartial = !inspection.complete && (await hasAnyTurboLiteModelFiles());
    }
  } catch { /* Storage can be blocked in private browsing. */ }
  if (!status.supported) return status;
  try {
    const metadata = await (await caches.match('/.orbit-shell-current', { cacheName: shellMeta }))?.json();
    if (!metadata?.version || !Array.isArray(metadata.assets)) return status;
    const names = await caches.keys();
    const registration = await navigator.serviceWorker.getRegistration('/');
    const hasAllFiles = async (name, paths) => {
      if (!names.includes(name)) return false;
      const cached = new Set((await (await caches.open(name)).keys()).map(request => request.url));
      return paths.every(url => cached.has(new URL(url, location.origin).href));
    };
    [status.shellReady, status.workerCached] = await Promise.all([
      Boolean(registration?.active) && hasAllFiles(shellPrefix + metadata.version, ['/index.html', ...metadata.assets]),
      Boolean(metadata.lite?.length) && hasAllFiles(runtimeCachePrefix + metadata.version, metadata.lite),
    ]);
    status.ready = status.shellReady && status.workerCached && status.modelCached;
  } catch {
    // Private browsing, cleared storage, or policy can prevent checking the cache.
  }
  return status;
}

/** Delete the saved Lite model files. The shared runtime stays for search by meaning. */
export function removeTurboLiteModel() {
  return removeModelCaches([TURBO_LITE_MODEL_CACHE]);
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

function trimChat(messages) {
  if (!Array.isArray(messages) || messages.at(-1)?.role !== 'user' || !messages.at(-1).content?.trim()) {
    throw new TurboAIError('request', 'Enter a message to start a reply.');
  }
  let remaining = 2200;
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

/** Stream real generation from the smaller CPU model in an isolated worker. */
export function createTurboLite({ onProgress, onStats, settings } = {}) {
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
    setTimer(operation, loading ? 300_000 : 120_000, new TurboAIError('timeout', loading ? 'The model took too long to load. Check your connection and try again.' : 'The model stopped responding. Load it again to retry.'));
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
        modelId = TURBO_LITE_MODEL_ID;
        settle(null, modelId);
      } else if (job.output.trim()) {
        const stats = { ...job.meter.result(), ...(value?.stats ?? {}) };
        onStats?.(stats);
        settle(null, job.output);
      } else {
        settle(new TurboAIError('empty', 'The model returned an empty reply. Try rephrasing your message.'));
      }
      return;
    }
    idleTimer(job);
    try {
      if (kind === 'progress') onProgress?.(normalizeProgress(value));
      if (kind === 'chunk') {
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
        await prepareRuntime();
        if (job !== task) return;
        const next = new Worker(new URL('./turbo-lite.worker.js', import.meta.url), { type: 'module', name: 'orbit-turbo-lite' });
        worker = next;
        worker.addEventListener('message', event => { if (worker === next) handleMessage(event); });
        function failed() {
          if (worker === next) reset(new TurboAIError('worker', 'The lightweight AI runtime could not start. If you’re offline, reconnect to finish saving the files.'));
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
    async load({ signal } = {}) {
      if (signal?.aborted) throw stopped();
      if (modelId) return modelId;
      if (task?.kind === 'load') return task.promise;
      if (typeof Worker !== 'function' || typeof WebAssembly !== 'object') {
        throw new TurboAIError('wasm', 'The lightweight model needs a browser that supports WebAssembly and background workers.');
      }
      try { await navigator.storage?.persist?.(); } catch { /* Storage policy may refuse. */ }
      return request('load', { modelId: TURBO_LITE_MODEL_ID, revision: TURBO_LITE_REVISION, cacheName: TURBO_LITE_MODEL_CACHE }, { signal });
    },
    async stream(messages, options = {}) {
      if (options.signal?.aborted) throw stopped();
      if (!modelId) throw new TurboAIError('not-loaded', 'Load the lightweight model before sending a message.');
      if (task) throw new TurboAIError('busy', 'Wait for the current reply or stop it first.');
      return request('generation', {
        ...trimChat(messages),
        generation: generationOptions(options.settings ?? currentSettings),
      }, options);
    },
    cancel,
    unload() { reset(stopped()); },
  };
}
