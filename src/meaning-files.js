import { modelPins } from './model-pins.js';

export const semanticModel = Object.freeze({
  modelId: 'Xenova/all-MiniLM-L6-v2',
  revision: '751bff37182d3f1213fa05d7196b954e230abad9',
  cacheName: 'orbit-minilm-v1',
  matching: true,
});

export function expectedMeaningFiles() {
  const { modelId, revision, cacheName } = semanticModel;
  const base = `https://huggingface.co/${modelId}/resolve/${revision}/`;
  return Object.entries(modelPins.meaning).map(([file, [bytes, sha256]]) => ({
    cache: cacheName, url: base + file, json: file.endsWith('.json'), bytes, sha256,
  }));
}
