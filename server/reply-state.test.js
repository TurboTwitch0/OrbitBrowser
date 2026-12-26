import test from 'node:test';
import assert from 'node:assert/strict';
import { clearSourceCache, streamSources, getReaderPage } from '../src/online.js';
import { dispatchOrbitPrompt } from '../src/router.js';
import { replyAnnouncement, previousAnswer } from '../src/reply-state.js';
import { retainedTurn } from '../src/private-input.js';
import { referenceIssue } from '../src/reference-issue.js';
import { runWorkflow } from '../src/workflows.js';

const headers = { 'content-type': 'application/x-ndjson' };
const source = { id: 'wikipedia:1', url: 'https://en.wikipedia.org/?curid=1', title: 'Orbit', excerpt: 'An orbit is a curved path around a celestial body.' };
const record = JSON.stringify({ type: 'source', source }) + '\n';

test('only genuinely complete answers go into recall and qualify for success speech', () => {
  const turn = { question: 'How many?', result: { text: '42', kind: 'local' } };
  assert.equal(replyAnnouncement(turn.result), 'Answer ready. 42');
  const statuses = [{ kind: 'unavailable' }, { partial: true }, { coordinator: { failed: 1 } }, { error: {} }];
  for (const props of statuses) {
    const failed = { ...turn, result: { ...turn.result, ...props } };
    assert.doesNotMatch(replyAnnouncement(failed.result), /Answer ready/);
    assert.equal(previousAnswer([turn, failed]), turn);
    assert.equal(retainedTurn(failed), false);
  }
  for (const props of [{ clarify: true }, { limitation: true }, { fallback: true }, { text: ' ' }]) {
    assert.doesNotMatch(replyAnnouncement({ ...turn.result, ...props }), /Answer ready/);
  }
});

test('calculator speech preserves operators without reading Markdown or rewriting dates', () => {
  const say = text => replyAnnouncement({ text });
  assert.match(say('Calculator\n\n24\n2 * 3 * 4'), /24\. Expression: 2 times 3 times 4/);
  assert.match(say('## Calculator\n\n5\n\n(12 + 8) / 4'), /open parenthesis 12 plus 8 close parenthesis divided by 4/);
  assert.match(say('Result: 51\nExpression: 17 * 3\n\nCalculated on this device.'), /17 times 3/);
  assert.match(say('Calculator\n\n-3\n6 - 9'), /minus 3\. Expression: 6 minus 9/);
  assert.match(say('Calculator\n\n1\n5% of 20'), /5 percent of 20/);
  assert.match(say('Calculator\n\n1\n10%3'), /10 remainder after division by 3/);
  assert.equal(say('**Meeting**\n2026-12-26\n* 2 **books**'), 'Answer ready. Meeting 2026-12-26 2 books');
});

test('the router preserves safe provider outcomes and does not echo transport details', async () => {
  for (const [error, code] of [
    [{ status: 429 }, 'rate-limit'], [{ status: 403 }, 'restricted'], [{ code: 'offline' }, 'offline'],
    [new TypeError(), 'network'], [new SyntaxError(), 'invalid-response'], [{ name: 'TimeoutError' }, 'timeout'],
    [{ code: 'toString' }, 'search-unavailable'], [new Error(), 'search-unavailable'],
  ]) {
    const result = await dispatchOrbitPrompt('Exoplanets', { search: async () => { throw Object.assign(error, { message: 'private data' }); } });
    assert.equal(result.kind, 'unavailable');
    assert.equal(result.error.code, code);
    assert.doesNotMatch(result.text, /private data/);
  }
  await assert.rejects(dispatchOrbitPrompt('Orbits', { search: async () => { throw { code: 'aborted' }; } }), { name: 'AbortError' });
  assert.equal((await dispatchOrbitPrompt('Orbits', { search: async () => [] })).error.code, 'no-results');
  assert.equal((await dispatchOrbitPrompt('Orbits', { search: async () => ({}) })).error.code, 'invalid-response');
});

test('a failed source may yield a labeled local response but cannot invent a citation', async () => {
  const answerLocal = async () => 'A suggestion from the loaded model.';
  const search = async () => { throw new Error('unreachable'); };
  const reply = await dispatchOrbitPrompt('Name some ways to get started', { search, answerLocal });
  assert.equal(reply.kind, 'local');
  assert.equal(reply.fallback, true);
  assert.equal(reply.private, true);
  assert.deepEqual(reply.sources, []);
  for (const workflow of ['research', 'study']) {
    const refused = await dispatchOrbitPrompt('Exoplanets', { search, answerLocal, workflow });
    assert.equal(refused.kind, 'unavailable');
  }
});

test('validated partial results survive a broken stream without poisoning the next search', async t => {
  clearSourceCache();
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(record, { headers }));
  let issue;
  assert.deepEqual(await streamSources('Orbit', { onIssue: value => { issue = value; } }), [source]);
  assert.equal(issue.code, 'interrupted');
  const reply = await runWorkflow('What is an orbit?', { workflow: 'research', signal: new AbortController().signal });
  assert.equal(reply.partial, true);
  assert.equal(reply.sources[0].url, source.url);
  mock.mock.mockImplementation(async () => new Response(record + '{"type":"done","count":1}', { headers }));
  assert.deepEqual(await streamSources('Orbit'), [source]);
  assert.deepEqual(await streamSources('Orbit'), [source]);
  assert.equal(mock.mock.callCount(), 3);
  clearSourceCache();
});

test('restricted, rate limited and malformed streams do not trigger a direct second query', async t => {
  clearSourceCache();
  const mock = t.mock.method(globalThis, 'fetch');
  for (const [body, expected] of [
    ['{"type":"done","failed":true,"reason":"rate-limit"}', 'rate-limit'],
    ['{"type":"done","failed":true,"reason":"restricted"}', 'restricted'],
    ['{"type":"source","source":{}}\n{"type":"done"}', 'invalid-response'],
    ['{"type":"done","count":2}', 'invalid-response'], ['bad json', 'invalid-response'],
  ]) {
    mock.mock.mockImplementation(async () => new Response(body, { headers }));
    await assert.rejects(streamSources('Orbit'), error => referenceIssue(error).code === expected);
  }
  assert.equal(mock.mock.callCount(), 5);
});

test('an immediate retry after the final Reader subscriber cancels starts a fresh request', async t => {
  clearSourceCache();
  const url = 'https://example.org/';
  const mock = t.mock.method(globalThis, 'fetch', (path, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const first = new AbortController();
  const second = new AbortController();
  const a = getReaderPage(url, first.signal);
  const b = getReaderPage(url, second.signal);
  first.abort();
  await assert.rejects(a, { name: 'AbortError' });
  assert.equal(mock.mock.calls[0].arguments[1].signal.aborted, false);
  second.abort();
  await assert.rejects(b, { name: 'AbortError' });
  mock.mock.mockImplementation(async () => Response.json({ url, paragraphs: ['Recovered.'] }));
  assert.deepEqual((await getReaderPage(url)).paragraphs, ['Recovered.']);
  assert.equal(mock.mock.callCount(), 2);
});
