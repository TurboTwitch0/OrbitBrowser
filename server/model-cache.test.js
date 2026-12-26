import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { expectedLiteFiles } from '../src/lite-files.js';
import { expectedTurboFiles } from '../src/turbo-ai-model.js';
import { inspectCpuDownload, inspectModelFiles, prepareModelFiles, repairModelFiles } from '../src/model-cache.js';
import { LOCAL_MODELS } from '../src/local-ai.js';

const file = (name, data) => ({ cache: 'models', url: 'https://example.test/' + name, bytes: data.length,
  sha256: createHash('sha256').update(data).digest('hex'), json: name.endsWith('.json') });
const required = [file('config.json', '{}'), file('shard.bin', 'data')];

function setup(t) {
  const saved = new Map();
  const calls = [];
  const cache = {
    match: async url => saved.get(url)?.clone(),
    keys: async url => saved.has(url) ? [new Request(url)] : [],
    put: async (url, response) => saved.set(url, response),
    delete: async url => saved.delete(url),
  };
  const original = globalThis.caches;
  globalThis.caches = { keys: async () => ['models'], has: async name => name === 'models', open: async () => cache };
  t.after(() => { if (original) globalThis.caches = original; else delete globalThis.caches; });
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return new Response(url.endsWith('.json') ? '{}' : 'data');
  });
  return { saved, calls, cache };
}

test('file manifests cover each pinned model within the displayed download size', () => {
  for (const [id, list] of [['lite', expectedLiteFiles()], ['gpu', expectedTurboFiles('q4f16_1')], ['gpu', expectedTurboFiles('q4f32_1')]]) {
    assert.ok(list.every(f => f.bytes > 0 && /^[a-f0-9]{64}$/.test(f.sha256) && /^https:.*\/[a-f0-9]{40}\//.test(f.url)));
    assert.ok(list.reduce((sum, item) => sum + item.bytes, 0) <= LOCAL_MODELS[id].downloadMB * 1e6);
    if (id === 'gpu') assert.equal(list.find(f => f.url.endsWith('params_shard_0.bin')).bytes, 68067328);
  }
});

test('Standard CPU picker lists saved weights cheaply but loading still rejects same-size corruption', async t => {
  const { saved, calls, cache } = setup(t);
  const weight = file('model.onnx', 'data');
  const files = [required[0], weight];
  await prepareModelFiles(files);
  const matches = t.mock.method(cache, 'match');
  const result = await inspectCpuDownload(files);
  assert.equal(result.verificationPending, true);
  assert.equal(result.present, 2);
  assert.equal(result.validBytes, required[0].bytes);
  assert.deepEqual(matches.mock.calls.map(call => call.arguments[0]), [required[0].url]);

  saved.set(weight.url, new Response('fake'));
  await assert.rejects(prepareModelFiles(files, { cachedOnly: true }), { code: 'damaged' });
  assert.equal(await repairModelFiles(files), true);
  assert.equal(saved.size, 1);
  assert.equal((await inspectCpuDownload(files)).partial, true);
  await prepareModelFiles(files);
  await prepareModelFiles(files, { cachedOnly: true });
  assert.deepEqual(calls, [required[0].url, weight.url, weight.url]);
  saved.delete(required[0].url);
  const partial = await inspectCpuDownload(files);
  assert.equal(partial.complete, false);
  assert.equal(partial.validBytes, weight.bytes);
});

test('network interruption retains verified shards, then resumes with stable byte-based progress', async t => {
  const { saved, calls } = setup(t);
  fetch.mock.mockImplementationOnce(async () => new Response('da'), 1);
  await assert.rejects(prepareModelFiles(required), { code: 'network' });
  assert.ok(saved.has(required[0].url));
  assert.equal(saved.size, 1);
  const progress = [];
  await prepareModelFiles(required, { onProgress: value => progress.push(value.progress) });
  assert.deepEqual(calls, required.map(f => f.url));
  assert.deepEqual(progress, [...progress].sort((a, b) => a - b));
  assert.equal(progress.at(-1), 0.9);
  assert.equal((await inspectModelFiles(required)).validBytes, 6);
  await prepareModelFiles(required, { cachedOnly: true });
  assert.equal(fetch.mock.callCount(), 3);
});

test('bad size or digest never reaches the runtime, and repair keeps valid files', async t => {
  const { saved, calls } = setup(t);
  await prepareModelFiles(required);
  for (const bytes of ['', '123', 'fake']) {
    saved.set(required[1].url, new Response(bytes));
    const state = await inspectModelFiles(required, { full: true });
    assert.equal(state.complete, false);
    assert.equal(state.present, 1);
    assert.deepEqual(state.health.damaged, [required[1].url]);
    await assert.rejects(prepareModelFiles(required), { code: 'damaged' });
    assert.equal(await repairModelFiles(required), true);
    assert.ok(saved.has(required[0].url));
    assert.equal(saved.size, 1);
  }
  await assert.rejects(prepareModelFiles(required, { cachedOnly: true }), { code: 'offline-model' });
  assert.equal(calls.length, 2);
});

test('a wrong file, 429, partial HTTP response or exhausted browser quota is never saved as ready', async t => {
  const { saved, cache } = setup(t);
  for (const [response, code] of [
    [new Response('00'), 'integrity'], [new Response('too long'), 'integrity'],
    [new Response('{}', { status: 206 }), 'network'], [new Response('retry', { status: 429 }), 'rate-limit'],
  ]) {
    fetch.mock.mockImplementationOnce(async () => response);
    await assert.rejects(prepareModelFiles(required), { code });
  }
  cache.put = async () => { throw new DOMException('no space', 'QuotaExceededError'); };
  await assert.rejects(prepareModelFiles(required), { code: 'quota' });
  assert.equal(saved.size, 0);
});

test('an explicit abort cannot begin or commit a model download', async t => {
  const { saved } = setup(t);
  const controller = new AbortController();
  await assert.rejects(prepareModelFiles(required, { signal: controller.signal, onProgress: () => controller.abort() }), { name: 'AbortError' });
  await assert.rejects(prepareModelFiles(required, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(saved.size, 0);
});

test('runtime cache checks verify bytes and file types without a network lookup', async t => {
  const { runtimeStatus } = await import('../src/runtime-cache.js');
  const { saved, calls } = setup(t);
  globalThis.caches.has = async name => name === 'models';
  const path = '/assets/turbo-lite.worker-test.js';
  const integrity = { [path]: createHash('sha256').update('good').digest('hex') };
  const check = () => runtimeStatus('models', [path], integrity);
  assert.deepEqual(await check(), { workerCached: false, runtimeDamaged: false });
  for (const [body, type] of [['good', 'text/html'], ['evil', 'text/javascript']]) {
    saved.set(path, new Response(body, { headers: { 'Content-Type': type } }));
    assert.deepEqual(await check(), { workerCached: false, runtimeDamaged: true });
  }
  saved.set(path, new Response('good', { headers: { 'Content-Type': 'text/javascript' } }));
  assert.deepEqual(await check(), { workerCached: true, runtimeDamaged: false });
  assert.deepEqual(calls, []);
});
