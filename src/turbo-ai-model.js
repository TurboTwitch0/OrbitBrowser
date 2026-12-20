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

/** Check only the file keys needed by this exact WebLLM integration. No fetches or weight reads. */
export async function hasTurboModelFiles(variant) {
  const { model, model_lib } = turboModelRecord(variant);
  const expected = {
    'webllm/config': [new URL('mlc-chat-config.json', model).href],
    'webllm/wasm': [model_lib],
    'webllm/model': [
      new URL('tokenizer.json', model).href,
      new URL('tensor-cache.json', model).href,
      ...Array.from({ length: 8 }, (_, index) => new URL(`params_shard_${index}.bin`, model).href),
    ],
  };
  const cacheNames = new Set(await caches.keys());
  for (const [name, paths] of Object.entries(expected)) {
    if (!cacheNames.has(name)) return false;
    const present = new Set((await (await caches.open(name)).keys()).map(request => request.url));
    if (!paths.every(path => present.has(path))) return false;
  }
  return true;
}
