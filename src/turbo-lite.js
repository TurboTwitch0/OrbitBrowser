import { TurboAIError } from './turbo-ai.js';

export const TURBO_LITE_MODEL_NAME = 'SmolLM2 135M Instruct';
export const TURBO_LITE_MODEL_DOWNLOAD_MB = 162;
export const TURBO_LITE_MODEL_ID = 'HuggingFaceTB/SmolLM2-135M-Instruct';
export const TURBO_LITE_REVISION = '12fd25f77366fa6b3b4b768ec3050bf629380bac';
export const TURBO_LITE_MODEL_CACHE = 'orbit-turbo-lite-model-v1';
const runtimeCachePrefix = 'orbit-turbo-lite-runtime-v1-';
const shellMeta = 'orbit-shell-meta-v1';
const shellPrefix = 'orbit-shell-files-v1-';
const liteFiles = ['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'];
const modelBase = `https://huggingface.co/${TURBO_LITE_MODEL_ID}/resolve/${TURBO_LITE_REVISION}/`;
const stopped = () => new DOMException('TurboAgents stopped.', 'AbortError');
const encoder = new TextEncoder();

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
  if (!status.supported) return status;
  try {
    // A cancelled or failed download still holds space until the user removes it.
    status.modelPartial = await hasAnyTurboLiteModelFiles();
    const metadata = await (await caches.match('/.orbit-shell-current', { cacheName: shellMeta }))?.json();
    if (!metadata?.version || !Array.isArray(metadata.assets)) return status;
    const names = await caches.keys();
    const registration = await navigator.serviceWorker.getRegistration('/');
    const hasAllFiles = async (name, paths) => {
      if (!names.includes(name)) return false;
      const cached = new Set((await (await caches.open(name)).keys()).map(request => request.url));
      return paths.every(url => cached.has(new URL(url, location.origin).href));
    };
    [status.shellReady, status.workerCached, status.modelCached] = await Promise.all([
      Boolean(registration?.active) && hasAllFiles(shellPrefix + metadata.version, ['/index.html', ...metadata.assets]),
      Boolean(metadata.lite?.length) && hasAllFiles(runtimeCachePrefix + metadata.version, metadata.lite),
      hasAllFiles(TURBO_LITE_MODEL_CACHE, liteFiles.map(file => modelBase + file)),
    ]);
    if (status.modelCached) status.modelPartial = false;
    status.ready = status.shellReady && status.workerCached && status.modelCached;
  } catch {
    // Private browsing, cleared storage, or policy can prevent checking the cache.
  }
  return status;
}

/** Delete the saved Lite model files. The shared runtime stays for search by meaning. */
export async function removeTurboLiteModel() {
  try {
    if (!globalThis.caches) return false;
    return await caches.delete(TURBO_LITE_MODEL_CACHE);
  } catch { return false; }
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
export function createTurboLite({ onProgress } = {}) {
  let worker;
  let modelId;
  let task;
  let nextId = 0;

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
        settle(null, job.output);
      } else {
        settle(new TurboAIError('empty', 'The model returned an empty reply. Try rephrasing your message.'));
      }
      return;
    }
    idleTimer(job);
    try {
      if (kind === 'progress') onProgress?.(value);
      if (kind === 'chunk') {
        job.output += value;
        job.onChunk?.(value);
      }
    } catch (err) {
      reset(err);
    }
  }

  function cancel() {
    const job = task;
    if (!job || job.canceled) return;
    if (job.kind === 'load' || !worker) {
      reset(stopped());
      return;
    }
    job.canceled = true;
    setTimer(job, 5000, stopped());
    try {
      worker.postMessage({ id: job.id, kind: 'cancel' });
    } catch {
      reset(stopped());
    }
  }

  function request(kind, value, { signal, onChunk } = {}) {
    const job = { id: ++nextId, kind, output: '', signal, onChunk };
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
    async load({ signal } = {}) {
      if (signal?.aborted) throw stopped();
      if (modelId) return modelId;
      if (task?.kind === 'load') return task.promise;
      if (typeof Worker !== 'function' || typeof WebAssembly !== 'object') {
        throw new TurboAIError('wasm', 'The lightweight model needs a browser that supports WebAssembly and background workers.');
      }
      return request('load', { modelId: TURBO_LITE_MODEL_ID, revision: TURBO_LITE_REVISION, cacheName: TURBO_LITE_MODEL_CACHE }, { signal });
    },
    async stream(messages, options = {}) {
      if (options.signal?.aborted) throw stopped();
      if (!modelId) throw new TurboAIError('not-loaded', 'Load the lightweight model before sending a message.');
      if (task) throw new TurboAIError('busy', 'Wait for the current reply or stop it first.');
      return request('generation', trimChat(messages), options);
    },
    cancel,
    unload() { reset(stopped()); },
  };
}
