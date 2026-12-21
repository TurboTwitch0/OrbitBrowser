import test from 'node:test';
import assert from 'node:assert/strict';
import { removeTurboAiModel } from '../src/turbo-ai.js';
import { hasAnyTurboModelFiles, TURBO_AI_MODEL_CACHES } from '../src/turbo-ai-model.js';
import { hasAnyTurboLiteModelFiles, removeTurboLiteModel, TURBO_LITE_MODEL_CACHE } from '../src/turbo-lite.js';

test('removing a downloaded model deletes only its saved model files', async t => {
  const original = globalThis.caches;
  t.after(() => {
    if (original === undefined) delete globalThis.caches;
    else globalThis.caches = original;
  });
  const deleted = [];
  globalThis.caches = { delete: async name => { deleted.push(name); return true; }, keys: async () => [] };
  assert.equal(await removeTurboLiteModel(), true);
  assert.deepEqual(deleted, [TURBO_LITE_MODEL_CACHE]);
  deleted.length = 0;
  assert.equal(await removeTurboAiModel(), true);
  assert.deepEqual(deleted, ['webllm/model', 'webllm/wasm', 'webllm/config']);
  delete globalThis.caches;
  assert.equal(await removeTurboLiteModel(), false, 'no cache storage means nothing to remove');
  assert.equal(await removeTurboAiModel(), false);
});

test('partial model caches are detected so a cancelled or failed download can be removed', async t => {
  const original = globalThis.caches;
  t.after(() => {
    if (original === undefined) delete globalThis.caches;
    else globalThis.caches = original;
  });
  const store = new Map();
  const cacheOf = name => {
    if (!store.has(name)) store.set(name, new Set());
    return store.get(name);
  };
  globalThis.caches = {
    keys: async () => [...store.keys()],
    open: async name => ({ keys: async () => [...cacheOf(name)].map(url => ({ url })) }),
  };
  assert.equal(await hasAnyTurboModelFiles(), false);
  assert.equal(await hasAnyTurboLiteModelFiles(), false);
  cacheOf('webllm/config').add('https://example.test/mlc-chat-config.json');
  assert.equal(await hasAnyTurboModelFiles(), true);
  store.delete('webllm/config');
  cacheOf(TURBO_LITE_MODEL_CACHE).add('https://example.test/config.json');
  assert.equal(await hasAnyTurboLiteModelFiles(), true);
  assert.equal(await hasAnyTurboModelFiles(), false, 'Lite files are not counted as Standard files');
  cacheOf(TURBO_AI_MODEL_CACHES[0]);
  assert.equal(await hasAnyTurboModelFiles(), false, 'an empty Standard cache is not a partial download');
  delete globalThis.caches;
  assert.equal(await hasAnyTurboModelFiles(), false);
  assert.equal(await hasAnyTurboLiteModelFiles(), false);
});

test('refused, partial and silently blocked cache removal leave an explicit retry path', async t => {
  const original = globalThis.caches;
  t.after(() => {
    if (original === undefined) delete globalThis.caches;
    else globalThis.caches = original;
  });
  const saved = new Set(['orbit-shell-meta-v1', ...TURBO_AI_MODEL_CACHES, TURBO_LITE_MODEL_CACHE]);
  let denied = 'webllm/model';
  globalThis.caches = {
    keys: async () => [...saved],
    open: async () => ({ keys: async () => [{ url: 'https://example.test/file' }] }),
    delete: async name => {
      if (name === denied) throw new DOMException('Blocked', 'SecurityError');
      if (name === TURBO_LITE_MODEL_CACHE && denied) return false;
      return saved.delete(name);
    },
  };
  await assert.rejects(removeTurboAiModel(), /remove/i);
  assert.deepEqual([...saved], ['orbit-shell-meta-v1', 'webllm/model', TURBO_LITE_MODEL_CACHE]);
  await assert.rejects(removeTurboLiteModel(), /remove/i);
  denied = TURBO_LITE_MODEL_CACHE;
  await assert.rejects(removeTurboLiteModel(), /remove/i);
  denied = '';
  assert.equal(await removeTurboLiteModel(), true);
  assert.equal(await removeTurboAiModel(), true);
  assert.deepEqual([...saved], ['orbit-shell-meta-v1']);
  assert.equal(await removeTurboAiModel(), false);
  assert.equal(await removeTurboLiteModel(), false);
});
