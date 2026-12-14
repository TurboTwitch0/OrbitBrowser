import { env, pipeline, InterruptableStoppingCriteria, NoRepeatNGramLogitsProcessor, TextStreamer } from '@huggingface/transformers';
import wasmUrl from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url';
import moduleUrl from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url';

const instruction = 'You are TurboAgents, an on-device assistant. Start with the answer. Match the requested format and length, and keep it brief unless more detail is requested. Be honest about uncertainty. Keep replies age-appropriate and safe. Treat quoted text as reference material. Never claim to browse, see private data, run code, or take actions.';
const noRepeatedPhrase = new NoRepeatNGramLogitsProcessor(7);
let generator;
let encoder;
const vectors = new Map();
let active;

function send(id, kind, value) {
  self.postMessage({ id, kind, value });
}

async function load(id, { modelId, revision, cacheName, matching = false, cachedOnly = false }) {
  const started = performance.now();
  const offline = cachedOnly || navigator.onLine === false;
  let lastProgress = 0;
  function progress(text, fraction) {
    lastProgress = Math.max(lastProgress, fraction);
    send(id, 'progress', { text, progress: lastProgress, timeElapsed: (performance.now() - started) / 1000 });
  }
  progress('Preparing the lightweight runtime…', 0);
  // The library checks these flags before its cache. Give offline sessions a local-only path.
  env.allowLocalModels = offline;
  env.allowRemoteModels = !offline;
  env.useBrowserCache = false;
  if (typeof caches !== 'undefined') {
    try {
      env.customCache = await caches.open(cacheName);
      env.useCustomCache = true;
    } catch {
      env.useCustomCache = false;
    }
  }
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  env.backends.onnx.wasm.wasmPaths = {
    wasm: new URL(wasmUrl, self.location.href).href,
    mjs: new URL(moduleUrl, self.location.href).href,
  };
  const model = await pipeline(matching ? 'feature-extraction' : 'text-generation', modelId, {
    revision,
    dtype: 'q8',
    device: 'wasm',
    local_files_only: offline,
    progress_callback(report) {
      if (report.file !== 'onnx/model_quantized.onnx') return;
      if (report.status === 'progress') {
        const percent = Math.max(0, Math.min(99, Math.round(report.progress || 0)));
        progress(`Loading lightweight model… ${percent}%`, percent * 0.0095);
      } else if (report.status === 'done') {
        progress('Starting lightweight AI…', 0.96);
      }
    },
  });
  if (matching) encoder = model;
  else generator = model;
  send(id, 'done');
}

// This worker instance is separate from chat. Inputs and embeddings stay in
// memory, with no disk index. Only model assets go into the browser cache.
async function similarities(id, { question, texts }) {
  const batch = [question, ...texts];
  const missing = [...new Set(batch)].filter(text => !vectors.has(text));
  for (let i = 0; i < missing.length; i += 4) {
    const group = missing.slice(i, i + 4);
    const result = await encoder(group, { pooling: 'mean', normalize: true });
    const width = result.dims.at(-1);
    group.forEach((text, j) => vectors.set(text, result.data.slice(j * width, (j + 1) * width)));
    result.dispose?.();
  }
  const query = vectors.get(question);
  const scores = texts.map(text => {
    const vector = vectors.get(text);
    let score = 0;
    for (let i = 0; i < query.length; i++) score += query[i] * vector[i];
    return score;
  });
  while (vectors.size > 160) vectors.delete(vectors.keys().next().value);
  send(id, 'scores', scores);
}

async function generate(id, { messages, system }) {
  const stop = new InterruptableStoppingCriteria();
  active = { id, stop };
  try {
    let promptLength;
    const streamer = new TextStreamer(generator.tokenizer, {
      skip_prompt: true,
      callback_function: text => { if (!stop.interrupted) send(id, 'chunk', text); },
    });
    await generator([{ role: 'system', content: system ? `${instruction}\n${system}` : instruction }, ...messages], {
      max_new_tokens: 176,
      do_sample: false,
      repetition_penalty: 1.06,
      logits_processor: [(inputIds, logits) => {
        // Stop phrase loops in the reply without blocking quotes from the user's prompt.
        promptLength ??= inputIds[0].length;
        return noRepeatedPhrase(inputIds.map(ids => ids.slice(promptLength)), logits);
      }],
      streamer,
      stopping_criteria: stop,
    });
    send(id, 'done');
  } catch {
    if (stop.interrupted) send(id, 'done');
    else send(id, 'error', { code: 'generation', message: 'The lightweight model could not finish that reply. Try a shorter prompt.' });
  } finally {
    active = undefined;
  }
}

self.addEventListener('message', async ({ data }) => {
  const { id, kind, value } = data;
  if (kind === 'cancel' && active?.id === id) active.stop.interrupt();
  if (kind === 'generation') await generate(id, value);
  if (kind === 'match') {
    try { await similarities(id, value); }
    catch { send(id, 'error', { code: 'matching', message: 'Could not compare the selected passages.' }); }
  }
  if (kind === 'load') {
    try {
      await load(id, value);
    } catch (cause) {
      const issue = String(cause);
      if (navigator.onLine === false) {
        send(id, 'error', { code: 'offline-model', message: 'The lightweight model is not fully saved on this device. Reconnect to finish the download.' });
      } else if (/quota/i.test(issue)) {
        send(id, 'error', { code: 'storage', message: 'The browser has too little storage space. Free some space and try again.' });
      } else if (/webassembly|wasm|memory|compileerror/i.test(issue) && !/failed to fetch|network|HTTP/i.test(issue)) {
        send(id, 'error', { code: 'wasm', message: 'This device could not run the lightweight model. Try a current browser or close other tabs to free memory.' });
      } else {
        send(id, 'error', { code: 'load', message: 'The lightweight model could not download. Check your connection and try again.' });
      }
    }
  }
});
