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

async function loadModel(id) {
  if (!navigator.gpu) {
    error(id, 'webgpu', 'WebGPU is not available inside this browser’s background worker.');
    return;
  }
  send(id, 'progress', { progress: 0, text: 'Checking graphics support…', timeElapsed: 0 });
  let adapter;
  try {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  } catch {
    error(id, 'adapter', 'The browser could not access a compatible graphics device.');
    return;
  }
  if (!adapter) {
    error(id, 'adapter', 'No compatible graphics device was found. Check your browser’s graphics acceleration settings.');
    return;
  }
  const urls = turboModelRecord(turboVariant(adapter));
  const modelId = urls.model_id;
  const record = prebuiltAppConfig.model_list.find((item) => item.model_id === modelId);
  send(id, 'progress', { progress: 0, text: 'Preparing the Qwen model…', timeElapsed: 0 });
  engine = await CreateMLCEngine(modelId, {
    appConfig: {
      model_list: [{ ...record, ...urls }],
      cacheBackend: 'cache',
    },
    initProgressCallback: (report) => send(id, 'progress', report),
    logLevel: 'ERROR',
  });
  send(id, 'done', { modelId });
}

async function generate(id, { messages, specialization }) {
  const job = { id, stopped: false };
  active = job;
  try {
    if (!engine) {
      error(id, 'not-loaded', 'Turn on the local model before sending a message.', true);
      return;
    }
    const chunks = await engine.chat.completions.create({
      messages: [{
        role: 'system',
        content: specialization ? `${instruction}\n\n${specialization}` : instruction,
      }, ...messages],
      temperature: 0.45,
      top_p: 0.92,
      frequency_penalty: 0.22,
      max_tokens: 448,
      stream: true,
    });
    for await (const chunk of chunks) {
      if (job.stopped) break;
      const content = chunk.choices[0]?.delta?.content;
      if (content) send(id, 'chunk', content);
    }
    send(id, 'done', null);
  } catch (cause) {
    if (job.stopped) {
      send(id, 'done', null);
      return;
    }
    // Model internals can include user input in errors. Return fixed, safe copy instead.
    if (/device.*lost|GPU.*(insufficient|memory)|ModelNotLoaded/i.test(String(cause))) {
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
    await engine?.interruptGenerate();
  }
  if (kind === 'generation') await generate(id, payload);
  if (kind === 'load') {
    try {
      await loadModel(id);
    } catch (cause) {
      const hint = String(cause);
      if (/quota/i.test(hint)) {
        error(id, 'load', 'The browser has too little storage space for the model. Free some space and try again.');
      } else if (/gpu|shader|device|buffer/i.test(hint) && !/failed to fetch|network|HTTP/i.test(hint)) {
        error(id, 'adapter', 'The graphics device could not load the model. Check graphics acceleration or try another browser.');
      } else if (navigator.onLine === false) {
        error(id, 'offline-model', 'The model files are not fully saved on this device. Reconnect to finish the download.');
      } else {
        error(id, 'load', 'The model files could not be loaded. Check your connection and access to the model download, then try again.');
      }
    }
  }
});
