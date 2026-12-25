import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createSourcesHandler } from '../api/orbit-sources.js';
import { createInstantHandler, parseRates } from '../api/orbit-instant.js';
import reader from '../api/orbit-reader.js';
import { publicPost, sendJSON } from './requests.js';

function run(handler, body, { method = 'POST', origin = 'https://orbit.example.com', headers, address = '192.0.2.5', onWrite } = {}) {
  const response = new EventEmitter();
  Object.assign(response, {
    headers: {}, statusCode: 200, body: '', headersSent: false, writableEnded: false,
    setHeader(key, value) { this.headers[key] = value; },
    flushHeaders() { this.headersSent = true; },
    write(chunk) {
      this.headersSent = true;
      this.body += chunk;
      onWrite?.(JSON.parse(chunk));
      return true;
    },
    end(chunk) {
      assert.equal(this.writableEnded, false);
      if (chunk) this.write(chunk);
      this.headersSent = this.writableEnded = true;
    },
  });
  return handler({
    method, socket: { remoteAddress: address, encrypted: true }, body,
    headers: { host: 'orbit.example.com', origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers },
  }, response).then(() => response);
}

test('reader rejects cross-site requests, malformed bodies and private addresses before dialing', async () => {
  const request = { url: 'https://127.0.0.1' };
  assert.equal((await run(reader, request, { method: 'GET' })).statusCode, 405);
  assert.equal((await run(reader, request, { origin: 'https://orbit.example.com.unrelated.org' })).statusCode, 403);
  assert.equal((await run(reader, request, { origin: 'http://orbit.example.com' })).statusCode, 403);
  assert.equal((await run(reader, request, { headers: { 'sec-fetch-site': 'cross-site' } })).statusCode, 403);
  assert.equal((await run(reader, request, { headers: { 'content-type': 'text/plain' } })).statusCode, 415);
  for (const body of [request, { url: 'https://orbit.example.com/' }, { url: 'http://example.com' }, { url: 'javascript:alert(0)' },
    { url: 'https://example.com/', headers: { Cookie: 'unsafe' } }, [], '{', { url: 'a'.repeat(9000) }]) {
    const response = await run(reader, body);
    assert.equal(response.statusCode, 400);
    assert.equal(response.headers['Cache-Control'], 'private, no-store');
    assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
  }
});

test('public functions limit callers independently and cancel work at the deadline', async () => {
  const limited = publicPost(async (data, response) => sendJSON(response, 200, data), { limit: 1 });
  assert.equal((await run(limited, {})).statusCode, 200);
  const repeated = await run(limited, {}, { headers: { 'x-forwarded-for': '198.51.100.10' } });
  assert.equal(repeated.statusCode, 429);
  assert.ok(Number(repeated.headers['Retry-After']) > 0);
  assert.equal((await run(limited, {}, { address: '192.0.2.9' })).statusCode, 200);
  let canceled = false;
  const timeout = publicPost(async (_, response, { signal }) => {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 2000);
      signal.addEventListener('abort', () => { canceled = true; clearTimeout(timer); resolve(); });
    });
    signal.throwIfAborted();
    sendJSON(response, 200, {});
  }, { timeout: 10 });
  assert.equal((await run(timeout, {})).statusCode, 504);
  assert.ok(canceled);
});

const result = i => ({ id: 'wikipedia:' + i, title: 'Earth ' + i, excerpt: 'A description of Earth and its orbit.', url: 'https://en.wikipedia.org/?curid=' + i });
test('the stream emits an early result, deduplicates sources and finishes once', async () => {
  const release = Promise.withResolvers();
  const first = Promise.withResolvers();
  const stream = createSourcesHandler({
    overview: async query => {
      assert.equal(query, 'Earth');
      return [result(1)];
    },
    lookup: async () => {
      await release.promise;
      return [1, 2, 3, 4, 5, 6].map(result);
    },
  });
  const pending = run(stream, { query: 'What is Earth?', kind: 'reference' }, {
    onWrite: event => { if (event.type === 'source') first.resolve(event.source); },
  });
  assert.deepEqual(await first.promise, result(1));
  release.resolve();
  const response = await pending;
  const events = response.body.trim().split('\n').map(line => JSON.parse(line));
  assert.match(response.headers['Content-Type'], /x-ndjson/);
  assert.deepEqual(events.map(event => event.type), ['step', 'source', 'source', 'source', 'source', 'source', 'done']);
  assert.deepEqual(events.at(-1), { type: 'done', count: 5, failed: false });
});

test('a complete list cancels a slower overview, and code searches use the dedicated docs adapter', async () => {
  let aborted = false;
  const stream = createSourcesHandler({
    overview: (_, signal) => new Promise(resolve => signal.addEventListener('abort', () => { aborted = true; resolve([]); })),
    lookup: async () => [1, 2, 3, 4, 5].map(result),
    docs: async query => [{ id: 'mdn:1', title: query, excerpt: 'The JavaScript map method.', url: 'https://developer.mozilla.org/en-US/docs/Web/' }],
  });
  const response = await run(stream, { query: 'Earth', kind: 'reference' });
  assert.equal(response.statusCode, 200);
  assert.ok(aborted);
  const docs = await run(stream, { query: 'Array.map', kind: 'code' });
  assert.match(docs.body, /"title":"Array.map"/);
  assert.doesNotMatch(docs.body, /wikipedia:/);
  for (const body of [{}, { query: 'Earth', kind: 'other' }, { query: 'Earth', kind: 'code', url: 'https://example.com' },
    { query: 'a'.repeat(201), kind: 'reference' }]) {
    assert.equal((await run(stream, body)).statusCode, 400);
  }
});


test('instant data accepts only one public word or the shared daily feed', async t => {
  const daily = parseRates("<Cube time='2026-06-05'><Cube currency='GBP' rate='0.88'/><Cube currency='USD' rate='1.12'/><Cube currency='JPY' rate='171.0'/></Cube>");
  assert.deepEqual(daily, { date: '2026-06-05', rates: { EUR: 1, GBP: .88, USD: 1.12, JPY: 171 } });
  assert.equal(parseRates("<Cube time='invalid'><Cube currency='GBP' rate='bad'/></Cube>"), null);
  const rates = t.mock.fn(async () => daily);
  const lookup = t.mock.fn(async word => ({ part: 'noun', text: 'Meaning of ' + word }));
  const handler = createInstantHandler({ rates, lookup });
  for (const body of [{}, { kind: 'rates', amount: 512 }, { kind: 'definition', word: 'my notes' },
    { kind: 'definition', word: 'open', tabId: 'test' }, { kind: 'definition', word: '../foo' },
    { kind: 'definition', word: 'a'.repeat(33) }, { kind: 'rates', url: 'https://example.com/' }]) {
    assert.equal((await run(handler, body)).statusCode, 400);
  }
  assert.equal((await run(handler, { kind: 'rates' }, { origin: 'https://other.example.com' })).statusCode, 403);
  assert.equal(rates.mock.callCount() + lookup.mock.callCount(), 0);
  for (let i = 0; i < 3; i++) assert.deepEqual(JSON.parse((await run(handler, { kind: 'rates' })).body), daily);
  assert.equal(rates.mock.callCount(), 1);
  const response = await run(handler, { kind: 'definition', word: 'starlight' });
  assert.equal(JSON.parse(response.body).definition.text, 'Meaning of starlight');
  assert.equal(lookup.mock.callCount(), 1);
});

test('source terminal events distinguish provider rate limits, partial coverage and valid empty results', async () => {
  const limited = async () => { throw Object.assign(new Error('private provider details'), { status: 429 }); };
  for (const [overview, lookup, expected] of [
    [async () => [], limited, { failed: true, reason: 'rate-limit', partial: false, count: 0 }],
    [async () => [result(1)], limited, { failed: false, reason: 'rate-limit', partial: true, count: 1 }],
    [async () => [], async () => [], { failed: false, count: 0 }],
  ]) {
    const response = await run(createSourcesHandler({ overview, lookup }), { query: 'Earth', kind: 'reference' });
    const done = JSON.parse(response.body.trim().split('\n').at(-1));
    assert.deepEqual(done, { type: 'done', ...expected });
    assert.doesNotMatch(response.body, /private provider details/);
  }
});
