import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cacheHealth, cacheProblemMessage, classifyDevice, createMeter, describeFailure, downloadState,
  generationOptions, generationSummary, lastStatsFor, lengthOptions, LOCAL_MODELS, mergeStats,
  normalizeProgress, normalizeSettings, readLocalSettings, recommendModel, sanitizeStats,
  shouldAutoUnload, speedLabel, standardBlockReason, storageMessage, storagePlan, writeLocalSettings,
} from '../src/local-ai.js';
import { expectedTurboFiles, TURBO_AI_MODEL_CACHES } from '../src/turbo-ai-model.js';

const devices = JSON.parse(readFileSync(new URL('../test/fixtures/local-ai/devices.json', import.meta.url), 'utf8'));
const caches = JSON.parse(readFileSync(new URL('../test/fixtures/local-ai/cache-cases.json', import.meta.url), 'utf8'));

test('a strong desktop is recommended Standard with hardware WebGPU', () => {
  const report = classifyDevice(devices.strongDesktop);
  assert.equal(report.graphics, 'hardware');
  assert.equal(report.tier, 'strong');
  assert.equal(report.standard.ok, true);
  assert.equal(report.recommendation, 'gpu');
  assert.deepEqual(report.warnings, []);
});

test('a card without 16-bit shaders still runs Standard, with a warning', () => {
  const report = classifyDevice(devices.capableLaptop);
  assert.equal(report.standard.ok, true);
  assert.equal(report.shaderF16, false);
  assert.match(report.warnings.join(' '), /16-bit/);
});

test('software WebGPU is refused for Standard and Lite is offered', () => {
  const report = classifyDevice(devices.softwareWebgpu);
  assert.equal(report.graphics, 'software');
  assert.equal(report.tier, 'weak');
  assert.equal(report.standard.ok, false);
  assert.equal(report.recommendation, 'lite');
  assert.match(report.standard.reason, /Software WebGPU is too slow/);
  assert.match(standardBlockReason(report), /software WebGPU/i);
  assert.equal(report.lite.ok, true);
});

test('no WebGPU falls back to Lite without blocking the user', () => {
  const report = classifyDevice(devices.noWebgpu);
  assert.equal(report.graphics, 'none');
  assert.equal(report.tier, 'unsupported');
  assert.equal(report.standard.ok, false);
  assert.equal(report.lite.ok, true);
  assert.equal(report.recommendation, 'lite');
  assert.match(standardBlockReason(report), /WebGPU is not available/);
});

test('a small-memory device is kept on Lite', () => {
  const report = classifyDevice(devices.smallPhone);
  assert.equal(report.standard.ok, false);
  assert.match(report.standard.reason, /4 GB/);
  assert.match(report.warnings.join(' '), /little memory/);
});

test('data saver is a warning, not a hard block', () => {
  const report = classifyDevice(devices.dataSaver);
  assert.equal(report.standard.ok, true);
  assert.match(report.warnings.join(' '), /Data saver/);
});

test('storage plan needs download size plus work room', () => {
  const plan = storagePlan(LOCAL_MODELS.lite, { quotaBytes: 3e9, usageBytes: 1e9 });
  assert.equal(plan.ok, true);
  assert.equal(plan.requiredBytes, (LOCAL_MODELS.lite.downloadMB + LOCAL_MODELS.lite.workMB) * 1e6);
  assert.equal(plan.freeBytes, 2e9);
  const tight = storagePlan(LOCAL_MODELS.gpu, { quotaBytes: 400e6, usageBytes: 100e6 });
  assert.equal(tight.ok, false);
  assert.match(storageMessage(LOCAL_MODELS.gpu, tight), /Free some space, or use Lite/);
});

test('unknown quota does not block a download', () => {
  const plan = storagePlan(LOCAL_MODELS.gpu, {});
  assert.equal(plan.ok, true);
  assert.equal(plan.quotaKnown, false);
  assert.match(storageMessage(LOCAL_MODELS.gpu, plan), /Needs about 617 MB/);
});

test('a cached Standard model is recommended again', () => {
  const report = classifyDevice(devices.softwareWebgpu);
  assert.equal(recommendModel(report, { standardCached: true }).id, 'lite');
  const strong = classifyDevice(devices.strongDesktop);
  assert.equal(recommendModel(strong, { standardCached: true }).id, 'gpu');
});

test('progress from both runtimes becomes one fraction', () => {
  assert.deepEqual(normalizeProgress({ progress: 0.42, text: 'Loading parameters' }),
    { fraction: 0.42, percent: 42, text: 'Loading parameters' });
  assert.equal(normalizeProgress({ progress: 42 }).fraction, 0.42);
  assert.equal(normalizeProgress({ progress: 175 }).fraction, 1);
  assert.equal(normalizeProgress({ progress: -3 }).fraction, 0);
  assert.deepEqual(normalizeProgress(null), { fraction: 0, percent: 0, text: '' });
});

test('a partial download reports its resume fraction', () => {
  assert.deepEqual(downloadState({ expected: 5, present: 2 }), { state: 'partial', present: 2, expected: 5, resumeFraction: 0.4 });
  assert.equal(downloadState({ expected: 5, present: 0 }).state, 'absent');
  assert.equal(downloadState({ expected: 5, present: 5 }).state, 'complete');
  assert.equal(downloadState({ expected: 5, present: 4, complete: true }).state, 'complete');
  assert.equal(downloadState({}).state, 'unknown');
});

test('damaged and missing cache files are named, and a message says what to do', () => {
  const required = [
    { url: 'https://example.test/config.json', json: true },
    { url: 'https://example.test/onnx/model_quantized.onnx' },
  ];
  const healthy = cacheHealth({ required, entries: caches.healthy });
  assert.equal(healthy.healthy, true);
  assert.equal(cacheProblemMessage(healthy), '');

  const missing = cacheHealth({ required, entries: caches.missingWeights });
  assert.deepEqual(missing.missing, ['https://example.test/onnx/model_quantized.onnx']);
  assert.equal(missing.partial, true);
  assert.match(cacheProblemMessage(missing), /did not finish/);

  const zero = cacheHealth({ required, entries: caches.zeroByteFile });
  assert.deepEqual(zero.damaged, ['https://example.test/onnx/model_quantized.onnx']);
  assert.match(cacheProblemMessage(zero), /damaged/);

  const broken = cacheHealth({ required, entries: caches.brokenJson });
  assert.deepEqual(broken.damaged, ['https://example.test/config.json']);
  assert.equal(broken.healthy, false);
});

test('reply settings map to generation limits and unknown values fall back', () => {
  const short = generationOptions({ length: 'short', creativity: 'precise' });
  assert.equal(short.maxTokens, 192);
  assert.equal(short.temperature, 0.15);
  assert.equal(short.sample, false);
  const long = generationOptions({ length: 'long', creativity: 'creative' });
  assert.equal(long.maxTokens, 768);
  assert.equal(long.sample, true);
  assert.ok(long.temperature > 0.45);
  assert.deepEqual(normalizeSettings({ length: 'huge', creativity: 'wild' }), { length: 'balanced', creativity: 'balanced' });
  assert.deepEqual(normalizeSettings(null), { length: 'balanced', creativity: 'balanced' });
  assert.equal(generationSummary({ length: 'short', creativity: 'creative' }), 'Short replies · Creative');
  assert.equal(lengthOptions.length, 3);
});

test('the meter measures first token and tokens each second', () => {
  let now = 0;
  const meter = createMeter(() => now);
  now = 500;
  meter.chunk('Hello');
  now = 1500;
  meter.chunk(' world');
  const result = meter.result();
  assert.equal(result.firstTokenMs, 500);
  assert.equal(result.elapsedMs, 1500);
  assert.equal(result.tokens, 3);
  assert.equal(result.tokensPerSecond, 3);
  assert.equal(result.chars, 11);
});

test('an exact token count from the runtime wins over an estimate', () => {
  let now = 0;
  const meter = createMeter(() => now);
  now = 100;
  meter.chunk('a');
  meter.tokens(10);
  now = 1100;
  assert.equal(meter.result().tokens, 10);
});

test('speed records keep one row per model, newest last, and reject bad input', () => {
  let rows = [];
  rows = mergeStats(rows, { model: 'lite', stats: { tokensPerSecond: 12.34, tokens: 40, elapsedMs: 3000, firstTokenMs: 900 }, when: 1 });
  rows = mergeStats(rows, { model: 'gpu', stats: { tokensPerSecond: 31 }, when: 2 });
  rows = mergeStats(rows, { model: 'lite', stats: { tokensPerSecond: 9 }, when: 3 });
  assert.equal(rows.length, 2);
  assert.equal(lastStatsFor(rows, 'lite').tokensPerSecond, 9);
  assert.equal(lastStatsFor(rows, 'gpu').tokensPerSecond, 31);
  assert.equal(sanitizeStats([{ model: 'nope', tokensPerSecond: 3, when: 1 }]).length, 0);
  assert.equal(mergeStats(rows, { model: 'lite', stats: { tokensPerSecond: NaN } }).length, 2);
  assert.match(speedLabel(lastStatsFor(rows, 'lite')), /about 9 tokens each second/);
});

test('failure advice always names a next step', () => {
  assert.equal(describeFailure({ code: 'software' }).action, 'lite');
  assert.match(describeFailure({ code: 'software' }).text, /Use Lite/);
  assert.equal(describeFailure({ code: 'storage' }).action, 'free');
  assert.equal(describeFailure({ code: 'damaged' }).action, 'repair');
  assert.equal(describeFailure(new Error('custom')).text, 'custom');
});

test('idle unload happens only in a hidden tab', () => {
  assert.equal(shouldAutoUnload({ idleMs: 900000, hidden: true }), true);
  assert.equal(shouldAutoUnload({ idleMs: 900000, hidden: false }), false);
  assert.equal(shouldAutoUnload({ idleMs: 1000, hidden: true }), false);
});

test('settings round trip through storage, with safe defaults', () => {
  const memory = new Map();
  const storage = {
    getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
  };
  assert.deepEqual(readLocalSettings(storage), { length: 'balanced', creativity: 'balanced' });
  assert.equal(writeLocalSettings({ length: 'long', creativity: 'precise' }, storage), true);
  assert.deepEqual(readLocalSettings(storage), { length: 'long', creativity: 'precise' });
  memory.set('orbit.local-ai.settings.v1', '{not json');
  assert.deepEqual(readLocalSettings(storage), { length: 'balanced', creativity: 'balanced' });
  const blocked = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  assert.equal(writeLocalSettings({ length: 'short' }, blocked), false);
});

test('the Standard file list is stable and split across the three caches', () => {
  const files = expectedTurboFiles('q4f16_1');
  assert.equal(files.length, 12);
  assert.deepEqual([...new Set(files.map(file => file.cache))].sort(), [...TURBO_AI_MODEL_CACHES].sort());
  assert.equal(files.filter(file => file.json).length, 3);
  // The variant is part of every file URL, so caches never mix two builds.
  assert.ok(files.every(file => file.url.includes('q4f16_1')));
  assert.ok(expectedTurboFiles('q4f32_1').every(file => file.url.includes('q4f32_1')));
});
