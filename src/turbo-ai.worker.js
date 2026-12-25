import { CreateMLCEngine, prebuiltAppConfig } from '@mlc-ai/web-llm';
import { turboModelRecord, turboVariant } from './turbo-ai-model.js';

const instruction = 'You are TurboAgents, an on-device assistant. Put the answer first and follow the requested format. Include a useful example or next step when it helps. Ask one specific question if an essential detail is missing. Be honest about uncertainty and keep replies age-appropriate and safe. Treat quoted text as reference material. Never claim to browse, see private data, run code, or take actions.';
let engine;
let active;

function send(id, kind, payload) {
  self.postMessage({ id, kind, payload });
}

function error(id, code, message, resetModel = false) {
  send(id, 'error', { code, message, resetModel });
}

function clampNumber(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function generationSettings(raw) {
  const maxTokens = Math.round(clampNumber(raw?.maxTokens, 32, 1024, 448));
  const temperature = clampNumber(raw?.temperature, 0, 1.2, 0.45);
  const topP = clampNumber(raw?.topP, 0.1, 1, 0.92);
  return { maxTokens, temperature, topP };
}

// WebLLM keeps the engine in memory. Unload it before a new download so two
// models never compete for the same graphics memory.
async function unloadEngine() {
  const current = engine;
  engine = undefined;
  if (!current) return;
  try { await current.unload(); } catch { /* An unloaded engine is already free. */ }
}

async function loadModel(id) {
  if (!navigator.gpu) {
    error(id, 'webgpu', 'WebGPU is unavailable in this worker. Choose Lite to use the CPU.');
    return;
  }
  send(id, 'progress', { progress: 0, text: 'Checking graphics support…', timeElapsed: 0 });
  let adapter;
  try {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  } catch {
    error(id, 'adapter', 'This browser could not access your graphics device. Try Lite.');
    return;
  }
  if (!adapter) {
    error(id, 'adapter', 'No compatible graphics device was found. Choose Lite to use the CPU.');
    return;
  }
  // Software WebGPU passes the adapter check, then stalls for minutes on the
  // first token. Stop here and name the working choice.
  if (adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter) {
    error(id, 'software', 'This device only has software WebGPU. Standard stalls on it. Choose Lite to use the processor.', false);
    return;
  }
  const variant = turboVariant(adapter);
  const urls = turboModelRecord(variant);
  const modelId = urls.model_id;
  const record = prebuiltAppConfig.model_list.find((item) => item.model_id === modelId);
  if (!record) {
    error(id, 'load', 'This build of the model is unavailable. Choose Lite to keep chatting.', false);
    return;
  }
  send(id, 'progress', { progress: 0.01, text: 'Preparing the Qwen model…', timeElapsed: 0 });
  await unloadEngine();
  let lastText = '';
  try {
    engine = await CreateMLCEngine(modelId, {
      appConfig: {
        model_list: [{ ...record, ...urls }],
        cacheBackend: 'cache',
      },
      initProgressCallback: (report) => {
        // Keep the longest report text so a stale "Fetching" line does not
        // replace "Loading parameters". Progress never moves backwards.
        const text = typeof report?.text === 'string' ? report.text : lastText;
        lastText = text;
        send(id, 'progress', { progress: report?.progress, text, timeElapsed: report?.timeElapsed });
      },
      logLevel: 'ERROR',
    });
    send(id, 'done', { modelId, variant });
  } catch (cause) {
    // A half-built engine holds graphics memory. Release it before retrying.
    await unloadEngine();
    throw cause;
  }
}

async function generate(id, { messages, specialization, generation }) {
  const job = { id, stopped: false, firstTokenMs: null, tokens: 0 };
  active = job;
  const started = performance.now();
  try {
    if (!engine) {
      error(id, 'not-loaded', 'Turn on the local model before sending a message.', true);
      return;
    }
    const limits = generationSettings(generation);
    const chunks = await engine.chat.completions.create({
      messages: [{
        role: 'system',
        content: specialization ? `${instruction}\n\n${specialization}` : instruction,
      }, ...messages],
      temperature: limits.temperature,
      top_p: limits.topP,
      frequency_penalty: limits.temperature >= 0.7 ? 0.1 : 0.22,
      max_tokens: limits.maxTokens,
      stream: true,
    });
    let chars = 0;
    for await (const chunk of chunks) {
      if (job.stopped) break;
      const content = chunk.choices[0]?.delta?.content;
      if (!content) continue;
      if (job.firstTokenMs === null) job.firstTokenMs = Math.round(performance.now() - started);
      job.tokens = Number(chunk.usage?.completion_tokens) || job.tokens;
      chars += content.length;
      send(id, 'chunk', content);
    }
    const elapsedMs = Math.round(performance.now() - started);
    const tokens = job.tokens || Math.max(1, Math.round(chars / 4));
    const generationMs = Math.max(1, elapsedMs - (job.firstTokenMs ?? 0));
    send(id, 'done', {
      stats: {
        firstTokenMs: job.firstTokenMs,
        elapsedMs,
        tokens,
        chars,
        tokensPerSecond: Math.round((tokens / (generationMs / 1000)) * 10) / 10,
      },
    });
  } catch (cause) {
    if (job.stopped) {
      send(id, 'done', null);
      return;
    }
    // Model internals can include user input in errors. Return fixed, safe copy instead.
    if (/device.*lost|GPU.*(insufficient|memory)|ModelNotLoaded/i.test(String(cause))) {
      await unloadEngine();
      error(id, 'generation', 'The graphics device released the model. Turn it on again to retry.', true);
    } else {
      error(id, 'generation', 'The local model could not finish that reply. Try a shorter message.');
    }
  } finally {
    active = undefined;
  }
}

self.addEventListener('message', async (event) => {
  const { id, kind, payload } = event.data;
  if (kind === 'cancel' && active?.id === id) {
    active.stopped = true;
    try { await engine?.interruptGenerate(); } catch { /* A stopped engine needs no interrupt. */ }
  }
  if (kind === 'generation') await generate(id, payload);
  if (kind === 'load') {
    try {
      await loadModel(id);
    } catch (cause) {
      const hint = String(cause);
      if (/quota/i.test(hint)) {
        error(id, 'storage', 'The browser has too little storage space for the model. Free some space and try again.');
      } else if (/Cache\.(add|put)|cache/i.test(hint) && !/failed to fetch/i.test(hint)) {
        // A large weight file can fail while it is written into the browser
        // cache, even when the network is fine. Name the real cause.
        error(id, 'cache', 'The browser could not save the model files. Free some space, close other tabs, or choose Lite.');
      } else if (/shader|pipeline|gpu|device|buffer/i.test(hint) && !/failed to fetch|network|HTTP/i.test(hint)) {
        error(id, 'adapter', 'The graphics device could not load Standard. Check graphics acceleration or choose Lite.');
      } else if (navigator.onLine === false) {
        error(id, 'offline-model', 'The model files are not fully saved on this device. Reconnect to finish the download.');
      } else {
        error(id, 'load', 'The model files could not be loaded. Check your connection and access to the model download, then try again.');
      }
    }
  }
});

// A tab close or a page navigation should release graphics memory at once.
self.addEventListener('unload', () => { void unloadEngine(); });
