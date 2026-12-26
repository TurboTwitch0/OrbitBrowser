// Opt-in integration and quality evaluation. An assistant message alone is
// not proof of inference. Check the per-request model record and saved text.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { waitForOfflineShell } from './browser-checks.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const requested = args[0]?.startsWith('--') ? 'lite' : args[0] || 'lite';
assert.ok(['lite', 'standard', 'gpu', 'cpu'].includes(requested), 'Choose lite, cpu (Standard on CPU) or standard (WebGPU).');
const choice = requested === 'standard' ? 'gpu' : requested;
const out = resolve(option('--out', choice === 'gpu' ? 'evals/local-ai-standard.json' : choice === 'cpu' ? 'evals/local-ai-cpu.json' : 'evals/local-ai.json'));
const prompts = [
  { id: 'greeting', text: 'Write one short friendly sentence to a new neighbor.',
    all: [/\b(welcome|hi|hello|hey|meet you|glad you|happy to)\b/i], avoid: /don.t|not .*fit|always respond|should say/i, sentences: 1 },
  { id: 'definition', text: 'In one sentence, what is photosynthesis?',
    all: [/plant|algae|bacteria/i, /light|sun/i, /energy|sugar|glucose|food/i], sentences: 1 },
  { id: 'steps', text: 'Give three short steps to study for a vocabulary test.',
    all: [/words?|vocabulary|flashcards?/i, /practice|review|memor|recall|quiz|test yourself|flashcards?/i], items: 3 },
  { id: 'phase-change', text: 'In one short sentence, what is evaporation?',
    all: [/liquid|water/i, /gas|vapou?r|steam/i], sentences: 1 },
  { id: 'conservation', text: 'Give two simple ways to save water at home.',
    all: [/water|tap|leak|shower|faucet/i, /turn off|shorter|fix|reuse|collect|reduce|low.flow|limit|less|shut off/i], items: 2 },
  { id: 'thanks', text: 'Write a short thank-you note to my teacher for helping with a science project.',
    all: [/\b(?:thanks?|grateful|appreciate)\b/i, /science|project/i], avoid: /as an AI|cannot write|glad you found|my notes|your (?:science )?project/i },
  { id: 'biology', text: 'In one sentence, why do animals need oxygen?',
    all: [/respiration|cells?|energy|ATP/i], avoid: /photosynthesis/i, sentences: 1 },
  { id: 'editing', text: 'Rewrite this request politely: Send me the notes now.',
    all: [/notes/i, /please|could you|would you|would it|mind|appreciate/i], avoid: /as an AI|cannot|don.t have|unable|sorry/i },
];

function score(text, prompt) {
  const grams = new Map();
  const words = text.trim().split(/\s+/);
  for (let i = 0; i + 4 <= words.length; ++i) {
    const key = words.slice(i, i + 4).join(' ').toLowerCase();
    grams.set(key, (grams.get(key) ?? 0) + 1);
  }
  const items = text.match(/^\s*(?:[-*•]|\d+[.)])\s+/gm)?.length ?? 0;
  const sentences = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)].length;
  return {
    nonEmpty: Boolean(text.trim()),
    onTopic: prompt.all.every(regex => regex.test(text)) && !prompt.avoid?.test(text),
    format: (!prompt.sentences || sentences === prompt.sentences) && (!prompt.items || items === prompt.items),
    noPhraseLoop: ![...grams.values()].some(n => n >= 3),
    withinLimit: text.length <= (prompt.sentences ? 230 : prompt.items ? 190 * prompt.items : 750),
  };
}

const profile = await mkdtemp(join(tmpdir(), 'orbit-local-ai-'));
let server;
let context;
const report = { model: choice, when: new Date().toISOString(), verified: false, runs: [], notes: [],
  scope: 'Real offline replies, Precise decoding. Topic, format and loop checks are heuristics. Review the included text for correctness.' };
try {
  server = await preview({ build: { outDir: resolve(option('--dist', 'dist')) },
    preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const endpoint = process.env.HTTPS_PROXY || process.env.https_proxy;
  const url = endpoint && new URL(endpoint);
  const proxy = url && {
    server: url.origin, bypass: '127.0.0.1,localhost',
    ...(url.username && { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }),
  };
  context = await chromium.launchPersistentContext(profile, { proxy,
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined, reducedMotion: 'reduce',
  });
  const page = context.pages()[0] || await context.newPage();
  const errors = [];
  let hostedPosts = 0;
  page.on('pageerror', error => errors.push(error.message));
  context.on('request', r => { if (r.method() === 'POST') hostedPosts++; });
  await page.goto(origin + '/#turbo-ai');
  await waitForOfflineShell(page);
  report.entry = await page.locator('script[src*="/assets/index-"]').first().getAttribute('src');
  report.device = await page.evaluate(() => ({ webgpuAPI: Boolean(navigator.gpu), cores: navigator.hardwareConcurrency || 0 }));
  await page.locator('#turbo-model-select').selectOption(choice);
  await page.locator('#turbo-reply-creativity').selectOption('precise');
  const load = page.locator('#turbo-load-model');
  const status = page.locator('#turbo-model-status');
  await page.waitForFunction(() => !document.querySelector('#turbo-load-model').disabled, null, { timeout: 10000 });
  assert.notEqual(await load.innerText(), 'Check WebGPU', await status.innerText());
  const start = performance.now();
  await load.click();
  await page.waitForFunction(() => ['ready', 'error'].includes(document.querySelector('.turbo-model')?.dataset.status),
    null, { timeout: 900000 });
  assert.equal(await page.locator('.turbo-model').getAttribute('data-status'), 'ready', await status.innerText());
  report.coldLoadMs = Math.round(performance.now() - start);
  await context.setOffline(true);
  console.log('Loaded', choice, 'in', report.coldLoadMs, 'ms including transfer. Chromium is now offline.');
  const result = () => page.evaluate(model => {
    const state = JSON.parse(localStorage.getItem('orbit.turbo.conversations.v1') || 'null');
    const messages = state?.threads.find(t => t.id === state.active)?.messages || [];
    const stats = JSON.parse(localStorage.getItem('orbit.local-ai.stats.v1') || '[]').find(row => row.model === model);
    return { reply: messages.at(-1)?.text || '', question: messages.at(-2)?.text, stats: stats ?? null };
  }, choice);

  // Direct mode tests actual model output, even for questions that Orbit
  // can answer with an offline tool. Older builds lack this command.
  const prefix = await page.locator('#turbo-model-hint').count() ? '/model ' : '';
  report.direct = Boolean(prefix);
  for (const prompt of prompts) {
    const previous = await result();
    const input = page.locator('#turbo-input');
    const query = prefix + prompt.text;
    await input.fill(query);
    await input.press('Enter');
    await page.waitForFunction(question => {
      const state = JSON.parse(localStorage.getItem('orbit.turbo.conversations.v1') || 'null');
      const messages = state?.threads.find(t => t.id === state.active)?.messages;
      return messages?.at(-2)?.text === question || document.querySelector('.turbo-model')?.dataset.status === 'error' ||
        (document.querySelector('#turbo-input')?.value === question && !document.querySelector('#turbo-stream')
          && document.querySelector('#toast:not([hidden]) .toast-message')?.innerText);
    }, query, { timeout: 300000 });
    const { reply, question, stats } = await result();
    const inference = Boolean(question === query && stats?.when > (previous.stats?.when ?? 0) && stats.tokens > 0);
    const checks = score(inference ? reply : '', prompt);
    const passed = inference && Object.values(checks).every(Boolean);
    report.runs.push({ id: prompt.id, prompt: prompt.text, inference, reply: inference ? reply : '', checks, passed,
      stats: inference ? stats : null });
    console.log(prompt.id, inference ? (passed ? 'rubric passed' : 'review answer') : 'inference unconfirmed');
    assert.equal(inference, true, 'No new model statistics and saved response for ' + prompt.id);
  }
  assert.equal(hostedPosts, 0);
  assert.deepEqual(errors, []);
  report.verified = report.runs.length === prompts.length && report.runs.every(run => run.inference && run.checks.nonEmpty);
  report.qualityPasses = report.runs.filter(row => row.passed).length;
  assert.equal(report.verified, true);
  console.log(report.runs.length, 'verified replies.', report.qualityPasses, 'passed the quality rubric.');
} finally {
  if (!report.verified) report.notes.push('Evaluation incomplete. No successful model claim can be made from this run.');
  await Promise.allSettled([context?.close(), server?.close()]);
  await rm(profile, { recursive: true, force: true });
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(report, null, 2) + '\n');
}
