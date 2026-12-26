import { modelPins } from './model-pins.js';

export const TURBO_LITE_MODEL_ID = 'HuggingFaceTB/SmolLM2-135M-Instruct';
export const TURBO_LITE_REVISION = '12fd25f77366fa6b3b4b768ec3050bf629380bac';
export const TURBO_LITE_MODEL_CACHE = 'orbit-turbo-lite-model-v1';

// Both CPU choices share one runtime. Each revision has an independent
// list of verified files and its own storage so removal is model-specific.
export const cpuModels = Object.freeze({
  lite: Object.freeze({
    modelId: TURBO_LITE_MODEL_ID, revision: TURBO_LITE_REVISION, cacheName: TURBO_LITE_MODEL_CACHE,
  }),
  cpu: Object.freeze({
    modelId: 'onnx-community/Qwen2.5-0.5B-Instruct',
    revision: '22942cb7d7ba4cc81bb4673549ca4d4614469b5e',
    cacheName: 'orbit-turbo-standard-cpu-v1',
  }),
});

export function expectedCpuFiles(kind) {
  if (!Object.hasOwn(cpuModels, kind)) throw new TypeError('Unknown CPU model.');
  const { modelId, revision, cacheName } = cpuModels[kind];
  const base = `https://huggingface.co/${modelId}/resolve/${revision}/`;
  return Object.entries(modelPins[kind]).map(([file, [bytes, sha256]]) => ({
    cache: cacheName, url: base + file, json: file.endsWith('.json'), bytes, sha256,
  }));
}

export const expectedLiteFiles = () => expectedCpuFiles('lite');
