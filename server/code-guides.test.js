import test from 'node:test';
import assert from 'node:assert/strict';
import { codeHelpAnswer, containsCode } from '../src/code-help.js';
import { traceArray, prettyJson } from '../src/code-trace.js';
import { modelRequest, isPrivatePrompt } from '../src/private-input.js';
import { chooseWorkflow, runWorkflow } from '../src/workflows.js';

test('the JSON tool preserves original numeric tokens, duplicate keys, escapes and ordering', () => {
  const raw = String.raw`{"id":9007199254740993,"amount":1.00e20,"id":null,"arr":[[],{},"a, b\"[ok]",true,false]}`;
  const output = prettyJson(raw);
  assert.match(output.result, /9007199254740993/);
  assert.match(output.result, /1\.00e20/);
  assert.equal(output.result.match(/"id"/g).length, 2);
  assert.deepEqual(JSON.parse(output.result), JSON.parse(raw));
  assert.equal(prettyJson('[1,]').error, true);
  assert.equal(prettyJson('['.repeat(80) + '1' + ']'.repeat(80)).limited, true);
  for (const raw of ['false', '0', 'null', '""', '"1.40e3"', '[{},[]]']) {
    assert.deepEqual(JSON.parse(prettyJson(raw).result), JSON.parse(raw));
  }
  assert.equal(codeHelpAnswer('format this json:').clarify, true);
  assert.equal(codeHelpAnswer('format this json: {"a":1,}').limitation, true);
  assert.equal(codeHelpAnswer('is this json valid: {"a":1,}').limitation, undefined);
});

test('static array traces explain intermediate results and reject any unsupported syntax', () => {
  const result = traceArray('const a=[1, 2, 3].filter(n=>n>1).map((x)=>x*x).reduce((s, n) => s+n, 0);');
  assert.match(result, /\[2, 3\][\s\S]*\[4, 9\][\s\S]*= 13/);
  assert.match(traceArray('[-3,2].map(t => t+2)'), /\[-1, 4\]/);
  assert.match(traceArray('[].reduce((acc, y) => acc * y, 1)'), /= 1/);
  for (const code of ['[3, x, 7].map(n => n * 2)', '[1, ,2].map(n => n * 2)',
    '["3", 7].map(n => n * 2)', '[2].map(i=>j+2)', '[1, 2].filter(n=>n>1); alert(0)',
    'const data = [1,2].map(x => x / 0)', '[1,2].map(n=>fetch(n))']) {
    assert.equal(traceArray(code), null, code);
  }
});

test('developer tools keep Unicode, distinguish URL from Base64, and fail on invalid input', async () => {
  const utf8 = '¡Hola 世界!';
  const b64 = Buffer.from(utf8).toString('base64');
  assert.ok(codeHelpAnswer('base64 encode ' + utf8).text.includes(b64));
  for (const order of ['decode base64 ', 'Base64 decode ']) assert.ok(codeHelpAnswer(order + b64).text.includes(utf8));
  assert.ok(codeHelpAnswer('base64 decode !@!').limitation);
  assert.ok(codeHelpAnswer('base64 decode /w==').limitation);
  assert.match(codeHelpAnswer('encode url text & value').text, /text%20%26%20value/);
  assert.ok(codeHelpAnswer('decode url %ZZ').limitation);
  assert.equal(codeHelpAnswer('escape a burning building'), null);
  assert.equal(codeHelpAnswer('Why am I getting 500 apples?'), null);
  const answer = await runWorkflow('URL encode A  b—c', { browse: 'off' });
  assert.match(answer.text, /A%20%20b%E2%80%94c/);
  assert.equal(answer.private, true);
});

test('guides include handling of missing keys, unmatched rows and object identity', () => {
  assert.match(codeHelpAnswer('Explain Python KeyError').text, /\.get\(/);
  assert.match(codeHelpAnswer('How does a SQL LEFT OUTER JOIN work?').text, /ON o\.customer_id = c\.id/);
  assert.match(codeHelpAnswer('Explain map vs reduce in JavaScript').text, /reduce\(\(sum, n\)/);
  assert.match(codeHelpAnswer('Write a JS function to remove duplicate objects using id').text, /row\[key\]/);
  assert.match(codeHelpAnswer('Write a Python function to remove duplicate dictionaries by key').text, /seen = set/);
  assert.equal(codeHelpAnswer('How to remove duplicates in Python without a dictionary?'), null);
  assert.equal(codeHelpAnswer('What is a closure in JavaScript'), null);
  assert.match(codeHelpAnswer('What is a closure in JavaScript', { offline: true }).text, /next\(\)/);
});

test('unrecognized code and /model requests do not fall through to a public lookup', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('unexpected fetch'); });
  const prompts = [];
  const ask = async (q, agent) => runWorkflow(q, { workflow: agent || chooseWorkflow(q), browse: 'auto',
    context: { spaceId: 'home', spaces: [], pageState: {} },
    answerLocal: async (text, options) => { prompts.push([text, options.agent]); return 'A local response.'; } });
  const code = 'Explain this code: const xs = [5, value].map(n => n * 2)';
  assert.equal(containsCode(code), true);
  assert.equal((await ask(code)).private, true);
  assert.equal((await ask('/model Add 2 and 2')).onDevice, true);
  assert.deepEqual(prompts, [[code, 'build'], ['Add 2 and 2', 'general']]);
  for (const prompt of ['/model What do you remember?', '/model remember that this is private', '/model password: hidden']) {
    assert.ok(isPrivatePrompt(prompt));
    assert.equal((await ask(prompt)).kind, 'unavailable');
  }
  assert.equal(prompts.length, 2);
  assert.equal(modelRequest('/modelX hello'), null);
  assert.equal(modelRequest('/model   '), '');
  assert.equal(calls, 0);
});

test('polite edit demonstrations stay scoped, exclude unrelated history and do not change the original prompt', async () => {
  const { localPrompt } = await import('../src/local-prompt.js');
  const history = [{ role: 'user', text: 'My office is moving.' }, { role: 'assistant', text: 'I can help with your office.' }];
  const question = 'Make this more polite: Bring the files to my office.';
  const prompt = localPrompt({ question, history });
  assert.equal(prompt.length, 5);
  assert.match(prompt.at(-1).content, /Bring the files to my office\./);
  assert.ok(prompt.slice(0, -1).every(item => !item.content.includes('office')));
  assert.equal(history.length, 2);
  assert.equal(localPrompt({ question, kind: 'standard' }).length, 1);
  assert.equal(localPrompt({ question: 'Please explain how to organize files.' }).length, 1);
  const scoped = localPrompt({ question, reference: 'Private file' });
  assert.ok(scoped.every(item => !item.content.includes('Close the door')));
});
