import { modelPins } from './model-pins.js';
import { inspectModelFiles, repairModelFiles } from './model-cache.js';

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
  return Object.entries(modelPins[variant]).map(([path, [bytes, sha256]]) => ({
    cache: path === 'wasm' ? 'webllm/wasm' : path === 'mlc-chat-config.json' ? 'webllm/config' : 'webllm/model',
    url: path === 'wasm' ? model_lib : new URL(path, model).href,
    bytes, sha256, json: path.endsWith('.json'),
  }));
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
  return inspectModelFiles(expectedTurboFiles(variant));
}

/** Check the pinned version without network access. */
export async function hasTurboModelFiles(variant) {
  if (!globalThis.caches) return false;
  try {
    return (await inspectTurboModelCache(variant)).complete;
  } catch {
    return false;
  }
}

export async function repairTurboModelCache(variant) {
  return repairModelFiles(expectedTurboFiles(variant));
}
