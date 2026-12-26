import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDevice, LOCAL_MODELS, mergeStats, recommendModel, storagePlan, supportsCpuRuntime } from '../src/local-ai.js';
import { createLocalModel, modelLabels, modelPresentation } from '../src/local-model.js';
import { cpuModels, expectedCpuFiles, expectedLiteFiles } from '../src/lite-files.js';
import { createTurboLite, removeTurboLiteModel } from '../src/turbo-lite.js';

function setBrowserApi(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

const offline = { ready: false, modelCached: false };
const device = classifyDevice({ memoryGB: 8, workers: true, wasm: true });

test('Standard CPU is a distinct, pinned Qwen download with its own quota and cache', () => {
  const files = expectedCpuFiles('cpu');
  const bytes = files.reduce((n, file) => n + file.bytes, 0);
  assert.equal(files.length, 5);
  assert.ok(bytes > 519e6 && bytes < 520e6);
  assert.ok(LOCAL_MODELS.cpu.downloadMB * 1e6 > bytes + 22539707);
  assert.match(modelLabels.cpu, /Standard.*CPU/);
  assert.notEqual(cpuModels.cpu.cacheName, cpuModels.lite.cacheName);
  assert.deepEqual(expectedCpuFiles('lite'), expectedLiteFiles());
  assert.throws(() => expectedCpuFiles('toString'));
  for (const file of files) {
    assert.equal(file.cache, cpuModels.cpu.cacheName);
    assert.match(file.url, /^https:\/\/huggingface.co\/onnx-community\/Qwen2\.5-0\.5B-Instruct\/resolve\/[\da-f]{40}\//);
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
  }
  assert.equal(storagePlan(LOCAL_MODELS.cpu, { quotaBytes: 500e6 }).ok, false);
  assert.equal(storagePlan(LOCAL_MODELS.cpu, { quotaBytes: 500e6, cached: true }).ok, true);
});

test('a GPU failure never triggers a second download or overrides the preferred saved model', () => {
  assert.equal(device.standard.ok, false);
  assert.ok(device.cpu.ok);
  assert.match(device.standard.reason, /Standard on CPU or Lite/);
  assert.equal(recommendModel(device).id, 'lite');
  assert.equal(recommendModel(device, { cpuCached: true }).id, 'cpu');
  const small = classifyDevice({ memoryGB: 2 });
  assert.equal(small.cpu.ok, false);
  assert.doesNotMatch(small.standard.reason, /Choose Standard on CPU/);
  assert.equal(recommendModel(small, { cpuCached: true }).id, 'lite');
  for (const facts of [{ wasm: false }, { workers: false }]) assert.equal(classifyDevice(facts).cpu.ok, false);
  const ui = modelPresentation({ kind: 'cpu', status: 'idle', device: small, online: true, offline });
  assert.ok(ui.disabled && ui.canUseLite);
  assert.match(ui.title, /4 GB/);
  const gpu = modelPresentation({ kind: 'gpu', device, status: 'idle', online: true, offline });
  assert.ok(gpu.canUseLite && gpu.canUseCpu);
  assert.equal(modelPresentation({ kind: 'gpu', device: small, status: 'idle', online: true, offline }).canUseCpu, false);
});

test('CPU selection, offline reuse and removal stay independent from Lite and GPU', async t => {
  const data = new Map();
  setBrowserApi(t, 'localStorage', {
    setItem(key, value) { data.set(key, value); }, getItem(key) { return data.get(key) ?? null; },
  });
  const calls = [];
  const base = { check: async () => offline, create: () => assert.fail('wrong engine') };
  const cpu = {
    check: async () => ({ modelCached: true, ready: true }),
    create: () => ({ async load({ cachedOnly }) { assert.ok(cachedOnly); calls.push('load'); return 'qwen'; },
      get modelId() { return 'qwen'; }, async stream() { return 'hello'; }, unload() { calls.push('unload'); } }),
  };
  const options = { models: { lite: base, gpu: base, cpu }, detect: async () => device, estimate: async () => ({}) };
  const session = createLocalModel(options);
  await session.select('gpu');
  await session.choose();
  assert.equal(session.snapshot().kind, 'cpu');
  assert.equal(createLocalModel(options).snapshot().kind, 'cpu');
  assert.deepEqual(calls, []);
  assert.equal(await session.stream([{ role: 'user', content: 'Greet me.' }]), 'hello');
  await session.select('lite');
  assert.deepEqual(calls, ['load', 'unload']);
  const deleted = [];
  setBrowserApi(t, 'caches', { delete: async key => { deleted.push(key); return true; }, keys: async () => [] });
  assert.equal(await removeTurboLiteModel('cpu'), true);
  assert.deepEqual(deleted, [cpuModels.cpu.cacheName]);
  const stats = mergeStats([], { model: 'cpu', stats: { firstTokenMs: 11, tokensPerSecond: 4 } });
  assert.equal(stats[0]?.model, 'cpu');
  assert.equal(mergeStats(stats, { model: 'lite', stats: { tokensPerSecond: 7 } }).length, 2);
});

test('WebAssembly without SIMD stops both CPU downloads before opening a worker', async t => {
  assert.equal(supportsCpuRuntime(), true);
  assert.equal(supportsCpuRuntime({}), false);
  assert.equal(supportsCpuRuntime({ validate() { throw new Error('blocked'); } }), false);
  const report = classifyDevice({ simd: false });
  assert.ok(!report.cpu.ok && !report.lite.ok);
  assert.match(report.cpu.reason, /SIMD/);
  assert.match(recommendModel(report).why, /SIMD/);
  assert.doesNotMatch(report.standard.reason, /Lite runs/);
  assert.ok(classifyDevice({ webgpu: true, simd: false }).standard.ok);
  setBrowserApi(t, 'Worker', class { constructor() { assert.fail('should not start a worker'); } });
  setBrowserApi(t, 'WebAssembly', { validate: () => false });
  for (const model of ['cpu', 'lite']) {
    await assert.rejects(createTurboLite({ model }).load(), /SIMD/);
  }
});
