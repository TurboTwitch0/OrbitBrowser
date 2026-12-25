import { cacheHealth } from './local-ai.js';

const modelRevisions = {
  'q4f16_1': '32ff081fe7e4dfe4ffb167b94c66fdf11e02b8ad',
  'q4f32_1': '8e6ec5f417c7d0e1414703ef619b8a24686e3ab0',
};
const libraryRevision = '5b7251f3bdce957be2a7bf73a6f6c560d9874df4';

export function turboModelRecord(variant) {
  const model_id = `Qwen2.5-0.5B-Instruct-${variant}-MLC`;
  return {
    model_id,
    model: `https://huggingface.co/mlc-ai/${model_id}/resolve/${modelRevisions[variant]}/`,
    model_lib: `https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/${libraryRevision}/web-llm-models/v0_2_86/base/Qwen2-0.5B-Instruct-${variant}_cs1k-webgpu.wasm`,
  };
}

export const turboVariant = (adapter) => adapter.features.has('shader-f16') ? 'q4f16_1' : 'q4f32_1';
export const TURBO_AI_MODEL_CACHES = ['webllm/model', 'webllm/wasm', 'webllm/config'];

/** Every file the exact integration needs, with the cache that holds it. */
export function expectedTurboFiles(variant) {
  const { model, model_lib } = turboModelRecord(variant);
  return [
    { cache: 'webllm/config', url: new URL('mlc-chat-config.json', model).href, json: true },
    { cache: 'webllm/wasm', url: model_lib },
    { cache: 'webllm/model', url: new URL('tokenizer.json', model).href, json: true },
    { cache: 'webllm/model', url: new URL('tensor-cache.json', model).href, json: true },
    ...Array.from({ length: 8 }, (_, index) => ({ cache: 'webllm/model', url: new URL(`params_shard_${index}.bin`, model).href })),
  ];
}

/** True when any saved Standard model cache holds at least one file. */
export async function hasAnyTurboModelFiles() {
  if (!globalThis.caches) return false;
  try {
    const names = new Set(await caches.keys());
    for (const name of TURBO_AI_MODEL_CACHES) {
      if (!names.has(name)) continue;
      if ((await (await caches.open(name)).keys()).length) return true;
    }
  } catch { /* Storage can be blocked in private browsing. */ }
  return false;
}

/** Read every expected file's presence and size. No network requests. */
export async function inspectTurboModelCache(variant) {
  const expected = expectedTurboFiles(variant);
  const names = new Set(await caches.keys());
  const entries = [];
  for (const file of expected) {
    if (!names.has(file.cache)) continue;
    const cache = await caches.open(file.cache);
    const response = await cache.match(file.url);
    if (!response) continue;
    let bytes = Number(response.headers.get('content-length'));
    // A cached response may omit a length. Treat a body that exists as present.
    if (!Number.isFinite(bytes) || bytes <= 0) bytes = 1;
    if (file.json) {
      try {
        const text = await (await response.clone()).text();
        bytes = text.length;
        JSON.parse(text);
        entries.push({ url: file.url, bytes, validJson: true });
        continue;
      } catch {
        entries.push({ url: file.url, bytes: 0, validJson: false });
        continue;
      }
    }
    entries.push({ url: file.url, bytes, validJson: true });
  }
  const health = cacheHealth({ required: expected, entries });
  const present = expected.length - health.missing.length;
  return {
    health, entries,
    present, expected: expected.length,
    complete: health.healthy,
    partial: health.partial,
  };
}

/** Check only the file keys needed by this exact WebLLM integration. No fetches or weight reads. */
export async function hasTurboModelFiles(variant) {
  if (!globalThis.caches) return false;
  try {
    return (await inspectTurboModelCache(variant)).complete;
  } catch {
    return false;
  }
}

/**
 * Remove only the files that are missing zero bytes or broken JSON, so the next
 * load downloads just those files again. Working files stay.
 */
export async function repairTurboModelCache(variant) {
  if (!globalThis.caches) return false;
  const expected = expectedTurboFiles(variant);
  const report = await inspectTurboModelCache(variant);
  // A missing file needs no deletion. Damaged files are the only cleanup.
  const broken = new Set(report.health.damaged);
  if (!broken.size) return false;
  let removed = false;
  for (const file of expected) {
    if (!broken.has(file.url)) continue;
    const cache = await caches.open(file.cache);
    if (await cache.delete(file.url)) removed = true;
  }
  return removed;
}
