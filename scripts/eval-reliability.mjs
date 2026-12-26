// Regression suite for evidence and offline reasoning. External requests are
// disallowed. Fixtures use reserved example domains, never production data.
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertions, measurements, passageChecks, requests } from '../evals/reliability.mjs';

const args = process.argv.slice(2);
const opt = (key, fallback) => args.includes(key) ? args[args.indexOf(key) + 1] : fallback;
const root = resolve(opt('--root', '.'));
const output = resolve(opt('--out', 'evals/reliability.json'));
const load = name => import(pathToFileURL(resolve(root, 'src', name + '.js')).href);
const store = new Map();
globalThis.localStorage = {
  getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key), clear: () => store.clear(),
};
let calls = 0;
globalThis.fetch = async () => { calls++; throw new Error('Unexpected network access'); };
const { verifyClaim, findContradictions } = await load('verify');
const { factCheckClaims } = await load('agent-tools').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url?.endsWith('/agent-tools.js')) return {};
  throw error;
});
const { runWorkflow, chooseWorkflow } = await load('workflows');
const context = { spaceId: 'home', tabId: 'today', pageState: {}, recent: {},
  spaces: [{ id: 'home', label: 'Home', tabs: [{ id: 'today', title: 'Orbit Today', category: 'dashboard' }] }] };
const sources = rows => rows.map((excerpt, i) => ({
  id: 'fixture:' + i, title: 'Sample ' + (i + 1), url: 'https://example.org/fixture-' + i, excerpt,
}));
const results = [];
async function run(category, question, check) {
  store.clear();
  calls = 0;
  let outcome;
  try { outcome = await check(); }
  catch (error) { outcome = { pass: false, error: String(error.message).slice(0, 220) }; }
  if (calls) outcome = { ...outcome, pass: false, requests: calls };
  results.push({ category, question, ...outcome });
}

for (const [question, rows, target, best] of assertions) {
  await run('claim', question, () => {
    const evidence = sources(rows);
    const result = verifyClaim(question, evidence);
    const actual = result?.verified;
    const citations = result?.citations || [];
    const quoted = (result?.points || []).join(' ');
    const anchored = target === 'uncertain' || citations.length >= (target === 'mixed' ? 2 : 1)
      && citations.every(url => evidence.some(item => item.url === url
        && item.excerpt.split(/(?<=[.!?])\s+/).some(sentence => quoted.includes(sentence))));
    const relevant = best === undefined || citations[0] === evidence[best].url;
    return { pass: actual === target && anchored && relevant, target, actual, anchored, relevant };
  });
}
for (const [claim, rows, target] of passageChecks) {
  await run('factCheck', claim, () => {
    const result = factCheckClaims?.([claim], sources(rows));
    const actual = result?.factcheck?.rows?.[0]?.verdict || 'unavailable';
    return { pass: actual === target, target, actual };
  });
}
for (const [question, a, b, expected] of measurements) {
  await run('measurement', [question, a, b], () => {
    const values = findContradictions(sources([a, b]), question);
    const actual = Boolean(values.length);
    return { pass: actual === expected, target: expected, actual };
  });
}
for (const [category, input, ...criteria] of requests) {
  await run(category, input, async () => {
    let previous;
    for (const question of Array.isArray(input) ? input : [input]) {
      const result = await runWorkflow(question, { workflow: chooseWorkflow(question, 'auto', context),
        context, previous, browse: 'off', signal: new AbortController().signal, localReady: false,
        answerLocal: async () => { throw new Error('Request needs an installed model'); } });
      previous = { question, result };
    }
    const reply = previous?.result?.text || '';
    const passed = criteria.filter(pattern => pattern.test(reply)).length;
    const pass = passed === criteria.length && previous?.result?.kind !== 'unavailable' && !/NaN|Infinity/.test(reply);
    return { pass, matched: passed, required: criteria.length, answer: reply.slice(0, 550) };
  });
}

const groups = Object.create(null);
for (const row of results) {
  const group = groups[row.category] ??= { passed: 0, total: 0 };
  group.total++;
  if (row.pass) group.passed++;
}
const report = {
  scope: 'Offline rule and workflow checks using synthetic passages. No model or live network. Not a general accuracy estimate.',
  passed: results.filter(row => row.pass).length, total: results.length, networkCalls: results.reduce((n, row) => n + (row.requests || 0), 0),
  groups, results,
};
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.table(groups);
console.log(report.passed + '/' + report.total + ' passed. Network calls: ' + report.networkCalls + '. Wrote ' + output);
if (args.includes('--strict') && report.passed !== results.length || report.networkCalls) process.exitCode = 1;
