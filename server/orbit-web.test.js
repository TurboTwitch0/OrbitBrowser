import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrbitWebHandler } from '../api/orbit-web.js';

const timestamp = Date.UTC(2026, 11, 10, 3);

function testHandler(fetch) {
  return createOrbitWebHandler({ fetch, now: () => timestamp });
}

async function run(handler, query, options = {}) {
  const response = new EventEmitter();
  response.headers = {};
  response.setHeader = (name, value) => { response.headers[name] = value; };
  response.end = contents => { response.body = JSON.parse(contents); response.writableEnded = true; };
  const request = {
    method: 'GET',
    headers: { 'sec-fetch-site': 'same-origin' },
    url: `/api/orbit-web?${query}`,
    ...options,
  };
  await handler(request, response);
  return response;
}

test('technology results use the fixed chronological HN index and safe dated source pointers', async () => {
  const handler = testHandler(async (url, options) => {
    assert.equal(url.origin + url.pathname, 'https://hn.algolia.com/api/v1/search_by_date');
    assert.equal(url.searchParams.get('query'), 'WebGPU & browsers');
    assert.equal(url.searchParams.get('tags'), 'story');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json({ hits: [
      { title: '<b>Chrome</b> and WebGPU', url: 'https://developer.chrome.com/webgpu', objectID: '12', created_at: '2026-12-09T06:10:54Z' },
      { title: 'Local network article', url: 'https://127.0.0.1/page', objectID: '13' },
      { title: 'Private site', url: 'https://account:password@example.com/', objectID: '14' },
      { title: 'Bad title ID', url: 'https://example.com/', objectID: '<broken>' },
      { title: 'Duplicate', url: 'https://developer.chrome.com/webgpu', objectID: '15' },
    ] });
  });
  const result = await run(handler, new URLSearchParams({ source: 'technology', q: ' WebGPU & browsers ' }));
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.deepEqual(result.body, {
    source: 'technology',
    provider: 'Hacker News',
    updatedAt: new Date(timestamp).toISOString(),
    results: [
      { title: 'Chrome and WebGPU', url: 'https://developer.chrome.com/webgpu', publisher: 'developer.chrome.com', publishedAt: '2026-12-09T06:10:54.000Z' },
      { title: 'Local network article', url: 'https://news.ycombinator.com/item?id=13', publisher: 'Hacker News', publishedAt: null },
      { title: 'Private site', url: 'https://news.ycombinator.com/item?id=14', publisher: 'Hacker News', publishedAt: null },
    ],
  });
});

test('research uses only Crossref, canonical DOI URLs and the publication date precision received', async () => {
  const handler = testHandler(async url => {
    assert.equal(url.origin + url.pathname, 'https://api.crossref.org/works');
    assert.equal(url.searchParams.get('query'), 'space craft');
    const items = [
      { title: ['Film on Mars'], publisher: 'University Press', DOI: '10.1234/one', published: { 'date-parts': [[2024, 2, 29]] }, URL: 'https://untrusted.example.com/' },
      { title: ['A paper'], DOI: '10.1234/paper2', published: { 'date-parts': [[2025]] } },
      { title: ['Another paper'], DOI: '10.1234/paper3', published: { 'date-parts': [[2025, 2, 29]] } },
      { title: ['Unsafe'], DOI: '10.1234/../unsafe' },
    ];
    return Response.json({ message: { items } });
  });
  const result = await run(handler, 'source=research&q=space+craft');
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.results, [
    { title: 'Film on Mars', publisher: 'University Press', url: 'https://doi.org/10.1234/one', publishedAt: '2024-02-29' },
    { title: 'A paper', publisher: 'Crossref', url: 'https://doi.org/10.1234/paper2', publishedAt: '2025' },
    { title: 'Another paper', publisher: 'Crossref', url: 'https://doi.org/10.1234/paper3', publishedAt: '2025-02' },
  ]);
});

test('invalid input, cross-site requests and arbitrary URL arguments never reach a provider', async () => {
  const handler = testHandler(async () => assert.fail('unexpected upstream lookup'));
  const valid = 'source=technology&q=hello';
  for (const query of ['source=general&q=hello', 'q=hello&source=__proto__', valid + '&url=https%3A%2F%2Fexample.com',
    valid + '&q=again', 'source=research&q=%00bad', 'source=research&q=' + 'x'.repeat(161)]) {
    assert.equal((await run(handler, query)).statusCode, 400);
  }
  assert.equal((await run(handler, valid, { method: 'POST' })).statusCode, 405);
  assert.equal((await run(handler, valid, { headers: { 'sec-fetch-site': 'cross-site' } })).statusCode, 403);
});

test('oversized, invalid and rate-limited upstream replies become bounded errors', async () => {
  const query = 'source=technology&q=hello';
  const upstreamFixtures = [
    [new Response('x'.repeat(131073), { headers: { 'Content-Type': 'application/json' } }), 502],
    [Response.json({ hits: null }), 502],
    [new Response('provider details', { status: 429 }), 503],
  ];
  for (const [response, expected] of upstreamFixtures) {
    const result = await run(testHandler(async () => response), query);
    assert.equal(result.statusCode, expected);
    assert.ok(result.body.error);
    assert.ok(!result.body.error.includes('provider details'));
  }
});

test('canceled requests do not call the index and keep their cancellation signal', async () => {
  const controller = new AbortController();
  controller.abort();
  const handler = testHandler(async () => assert.fail('unexpected upstream lookup'));
  const result = await run(handler, 'source=research&q=hello', { signal: controller.signal });
  assert.equal(result.body, undefined);
});
