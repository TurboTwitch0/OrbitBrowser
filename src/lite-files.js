import { modelPins } from './model-pins.js';

export const TURBO_LITE_MODEL_ID = 'HuggingFaceTB/SmolLM2-135M-Instruct';
export const TURBO_LITE_REVISION = '12fd25f77366fa6b3b4b768ec3050bf629380bac';
export const TURBO_LITE_MODEL_CACHE = 'orbit-turbo-lite-model-v1';

export function expectedLiteFiles() {
  const base = `https://huggingface.co/${TURBO_LITE_MODEL_ID}/resolve/${TURBO_LITE_REVISION}/`;
  return Object.entries(modelPins.lite).map(([file, [bytes, sha256]]) => ({
    cache: TURBO_LITE_MODEL_CACHE, url: base + file, json: file.endsWith('.json'), bytes, sha256,
  }));
}
