import test from 'node:test';
import assert from 'node:assert/strict';
import { removeTurboAiModel } from '../src/turbo-ai.js';
import { removeTurboLiteModel, TURBO_LITE_MODEL_CACHE } from '../src/turbo-lite.js';

test('removing a downloaded model deletes only its saved model files', async t => {
  const original = globalThis.caches;
  t.after(() => {
    if (original === undefined) delete globalThis.caches;
    else globalThis.caches = original;
  });
  const deleted = [];
  globalThis.caches = { delete: async name => { deleted.push(name); return true; } };
  assert.equal(await removeTurboLiteModel(), true);
  assert.deepEqual(deleted, [TURBO_LITE_MODEL_CACHE]);
  deleted.length = 0;
  assert.equal(await removeTurboAiModel(), true);
  assert.deepEqual(deleted, ['webllm/model', 'webllm/wasm', 'webllm/config']);
  delete globalThis.caches;
  assert.equal(await removeTurboLiteModel(), false, 'no cache storage means nothing to remove');
  assert.equal(await removeTurboAiModel(), false);
});
