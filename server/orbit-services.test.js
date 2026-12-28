import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createSourcesHandler } from '../api/orbit-sources.js';
import { createSearchHandler, webMatches } from '../api/orbit-search.js';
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

test('ordinary web searches only send submitted public text to a fixed index', async () => {
  let sent = 0;
  const search = createSearchHandler({ fetchIndex: async (url, options) => {
    sent++;
    assert.equal(url.origin + url.pathname, 'https://api.mwmbl.org/api/v2/search/');
    assert.deepEqual([...url.searchParams], [['q', 'C++ books & tutorials #1']]);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return Response.json({ results: [{ title: 'C++ books', url: 'https://books.example.org/cpp', content: 'Programming tutorials' }] });
  } });
  for (const query of ['file:///local', 'https://example.com/', 'is:note private', 'my saved chats', 'show my notes',
    '/model tell a story', 'Remember that I like skiing', 'secret=hidden', 'user@example.org', 'x'.repeat(1201), null]) {
    assert.equal((await run(search, { query })).statusCode, 400, query);
  }
  const body = { query: 'C++ books & tutorials #1' };
  assert.equal((await run(search, body, { origin: 'https://another.example.org' })).statusCode, 403);
  assert.equal((await run(search, { ...body, url: 'https://example.org/' })).statusCode, 400);
  assert.equal(sent, 0);
  const response = await run(search, body);
  assert.equal(sent, 1);
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(JSON.parse(response.body), { provider: 'mwmbl', results: [
    { title: 'C++ books', snippet: 'Programming tutorials', url: 'https://books.example.org/cpp' },
  ] });
});

test('the public index receives the topic, place or product in a natural-language lookup', async () => {
  for (const [query, expected] of [
    ['how to fix a bike chain', 'bike chain repair'],
    ['weather in London', 'London weather forecast'],
    ['Will it rain in Texas?', 'Texas weather forecast'],
    ['Is it snowing in New York today?', 'New York weather forecast'],
    ['What is the price of gold today?', 'gold price today'],
    ['Where is the nearest supermarket?', 'supermarket near me'],
    ['what is the latest AI news?', 'latest AI news'],
    ['"weather in London"', '"weather in London"'],
  ]) {
    const seen = [];
    const search = createSearchHandler({ fetchIndex: async url => {
      seen.push(url.searchParams.get('q'));
      return Response.json({ results: [{ url: 'https://example.org/topic', title: expected }] });
    } });
    assert.equal((await run(search, { query })).statusCode, 200);
    assert.deepEqual(seen, [expected], query);
  }
});

test('web results exclude untrusted URLs, deduplicate pages and rank the requested subject', () => {
  const result = (url, title = 'Orbit guide') => ({ url, title, content: '<b>A</b> guide to Orbit' });
  const rows = webMatches('Orbit', 'mwmbl', { results: [
    ...['javascript:alert(1)', 'example.org', 'http://example.org', 'https://127.0.0.1', 'https://a:b@example.org',
      'https://example.org/?token=123', 'https://orbit.example.com/', 'https://bad.test/'].map(url => result(url)),
    result('https://learn.example.org/guide'), result('https://learn.example.org/guide#top'),
    result('https://official.example.com/', '<b>Orbit</b>'),
    { url: 'https://example.org', title: 'Wrong subject' }, null,
  ] }, 'orbit.example.com');
  assert.deepEqual(rows.map(row => row.title), ['Orbit', 'Orbit guide']);
  assert.equal(rows[0].snippet, 'A guide to Orbit');
  assert.deepEqual(webMatches('purple mountain bikes', 'wiby', [
    { Title: 'Purple', URL: 'https://example.com/', Snippet: 'A colour' },
  ]), []);
});

test('search titles and excerpts decode entities once before ranking and keep the original address', () => {
  const url = 'https://example.org/guide?a=1&b=2';
  const wiby = webMatches('astronomy', 'wiby', [{
    URL: url, Title: 'Astronomy &amp; Space', Snippet: 'It&#39;s a &#34;clear&#34; night.&nbsp;A &lt; B. &#x202e;Stars',
  }]);
  assert.deepEqual(wiby, [{ title: 'Astronomy & Space', snippet: 'It\'s a "clear" night. A < B. Stars', url }]);
  const primary = webMatches('café', 'mwmbl', { results: [{
    url, title: '<b>Caf&eacute;</b> &amp; tea', content: 'A literal &amp;amp; plus &lt;b&gt;milk&lt;/b&gt;',
  }] });
  assert.deepEqual(primary, [{ title: 'Café & tea', snippet: 'A literal &amp; plus milk', url }]);
});

test('a missing, broken, oversized or rate-limited web index can yield real results from a second provider', async () => {
  for (const first of [() => Response.json({ results: [] }), () => Response.json({}), () => new Response('private provider text'),
    () => Response.json({ results: ['x'.repeat(400000)] }), () => { throw new TypeError('disconnected'); },
    () => new Response(null, { status: 429, headers: { 'Retry-After': '42' } })]) {
    const calls = [];
    const search = createSearchHandler({ fetchIndex: async url => {
      calls.push(url.hostname);
      if (url.hostname === 'api.mwmbl.org') return first();
      return Response.json([{ Title: 'Garden tools', Snippet: 'Garden supplies', URL: 'https://garden.example.org/' }]);
    } });
    const response = await run(search, { query: 'garden tools' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(calls, ['api.mwmbl.org', 'wiby.me']);
    assert.deepEqual(JSON.parse(response.body), { provider: 'wiby', results: [
      { title: 'Garden tools', url: 'https://garden.example.org/', snippet: 'Garden supplies' },
    ] });
  }
});

test('web index limits, empty sets, restrictions and cancellations remain distinct', async () => {
  let time = 1000;
  const calls = [];
  const throttled = createSearchHandler({ now: () => time, fetchIndex: async url => {
    calls.push(url.hostname);
    return new Response('private details', { status: 429, headers: { 'Retry-After': '45' } });
  } });
  const body = { query: 'orange' };
  for (const n of [1000, 24000, 47000]) {
    time = n;
    const result = await run(throttled, body);
    assert.equal(result.statusCode, 429);
    assert.deepEqual(JSON.parse(result.body), { reason: 'busy' });
  }
  assert.equal(calls.length, 4);
  const restricted = createSearchHandler({ fetchIndex: async () => { calls.push('deny'); return new Response(null, { status: 403 }); } });
  assert.equal((await run(restricted, body)).statusCode, 403);
  assert.equal(calls.length, 5);
  const empty = createSearchHandler({ fetchIndex: async url => Response.json(url.hostname === 'wiby.me' ? [] : { results: [] }) });
  assert.deepEqual(JSON.parse((await run(empty, body)).body), { results: [] });
  const slow = createSearchHandler({ deadline: 12, fetchIndex: (_, { signal }) => new Promise((resolve, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })) });
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    assert.equal((await run(slow, body)).statusCode, 504);
  } finally { clearTimeout(keepAlive); }
});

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
