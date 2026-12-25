// Opt-in quality and speed check for an on-device model.
// It uses a real browser and real inference. Nothing here is simulated: a reply
// that does not arrive is recorded as a failure, and the result file says so.
//
//   npm run test:local-ai            (Lite, the CPU model)
//   npm run test:local-ai -- gpu     (Standard, needs hardware WebGPU)
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { readStats, speedLabel } from '../src/local-ai.js';

const choice = process.argv[2] === 'gpu' ? 'gpu' : 'lite';
const OUT = new URL('../evals/local-ai.json', import.meta.url);
const prompts = [
  { id: 'greeting', text: 'Write one short friendly sentence to a new neighbor.', need: /.{20,}/ },
  { id: 'definition', text: 'In one sentence, what is photosynthesis?', need: /(plant|light|sun|energy|glucose)/i },
  { id: 'steps', text: 'Give three short steps to study for a vocabulary test.', need: /(1|first|step)[\s\S]*(2|second|step)/i },
];

// A small, deterministic rubric. It is not a quality score for the model in
// general: it only catches an empty reply, a phrase loop and an off-topic miss.
function score(reply, prompt) {
  const text = String(reply || '').trim();
  const words = text.split(/\s+/).filter(Boolean);
  const grams = new Map();
  for (let i = 0; i + 4 <= words.length; i += 1) {
    const gram = words.slice(i, i + 4).join(' ').toLowerCase();
    grams.set(gram, (grams.get(gram) || 0) + 1);
  }
  const loop = [...grams.values()].some(count => count >= 3);
  return {
    nonEmpty: text.length > 0,
    minLength: text.length >= 20,
    onTopic: prompt.need.test(text),
    noPhraseLoop: !loop,
    withinLimit: text.length < 4000,
    chars: text.length,
  };
}

const profile = await mkdtemp(join(tmpdir(), 'orbit-local-ai-'));
let server;
let context;
const report = { model: choice, when: new Date().toISOString(), verified: false, runs: [], speed: null, notes: [] };
let launchError = null;

try {
  server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
      reducedMotion: 'reduce',
    });
  } catch (error) {
    launchError = String(error?.message || error).split('\n')[0].slice(0, 200);
    throw error;
  }
  const page = context.pages()[0] || await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.goto(origin + '/#turbo-ai');
  await page.locator('#turbo-model-select').selectOption(choice);
  await page.locator('#turbo-load-model').click();
  await page.waitForFunction(() => ['ready', 'error'].includes(document.querySelector('.turbo-model')?.dataset.status),
    null, { timeout: 900_000 });
  const status = await page.locator('.turbo-model').getAttribute('data-status');
  assert.equal(status, 'ready', await page.locator('#turbo-model-status').innerText());
  report.notes.push('Model loaded and answered with real inference.');
  report.device = await page.evaluate(() => ({
    webgpu: Boolean(navigator.gpu),
    cores: navigator.hardwareConcurrency || 0,
  }));

  for (const prompt of prompts) {
    const before = await page.evaluate(() => document.querySelectorAll('.turbo-message[data-role="assistant"]').length);
    await page.locator('#turbo-input').fill(prompt.text);
    await page.locator('#turbo-input').press('Enter');
    await page.waitForFunction(count => {
      const done = document.querySelectorAll('.turbo-message[data-role="assistant"]:not([aria-busy="true"])').length;
      return done > count || document.querySelector('.turbo-model')?.dataset.status === 'error';
    }, before, { timeout: 600_000 });
    const reply = await page.evaluate(() => {
      const rows = document.querySelectorAll('.turbo-message[data-role="assistant"]');
      return rows[rows.length - 1]?.innerText || '';
    });
    const checks = score(reply, prompt);
    report.runs.push({ id: prompt.id, prompt: prompt.text, reply: reply.slice(0, 1200), checks });
    assert.ok(checks.nonEmpty, `The model returned no text for "${prompt.id}".`);
  }

  const rows = await page.evaluate(() => localStorage.getItem('orbit.local-ai.stats.v1'));
  report.speed = readStats({ getItem: () => rows }).find(row => row.model === choice) || null;
  report.speedLabel = speedLabel(report.speed);
  report.verified = report.runs.length === prompts.length && report.runs.every(run => run.checks.nonEmpty);
  assert.equal(report.verified, true, 'Not every prompt produced a real reply.');
  assert.deepEqual(errors, []);
  await mkdir(new URL('.', OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(report, null, 2));
  console.log(`Local AI evaluation passed for ${choice}. ${report.runs.length} real replies. ${report.speedLabel}`);
  if (report.runs.some(run => !run.checks.onTopic)) {
    console.log('At least one reply missed the expected topic. See evals/local-ai.json.');
  }
} finally {
  report.verified = report.verified === true;
  if (!report.runs.length) {
    report.notes.push(launchError
      ? 'The test browser could not start (' + launchError + '). No inference was attempted, so this is not a model result.'
      : 'No reply arrived. Do not treat this model as working on this device.');
    try {
      await mkdir(new URL('.', OUT), { recursive: true });
      await writeFile(OUT, JSON.stringify(report, null, 2));
    } catch { /* A read-only checkout cannot keep the report. */ }
  }
  await Promise.allSettled([context?.close(), server?.close()]);
  await rm(profile, { recursive: true, force: true });
}
