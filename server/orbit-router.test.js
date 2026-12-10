import test from 'node:test';
import assert from 'node:assert/strict';
import { routeOrbitPrompt, dispatchOrbitPrompt } from '../src/router.js';

const wiki = { id: 'wikipedia:24544', title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=24544',
  excerpt: 'Photosynthesis is a process used by plants to convert light energy into chemical energy. Plants use carbon dioxide and water in this process.' };
const market = { symbol: 'AAPL', currency: 'USD', exchange: 'NASDAQ', timezone: 'America/New_York', asOf: '2026-12-08T21:00:00Z',
  rows: [{ date: '2026-12-07', open: 100, high: 103, low: 99, close: 102, volume: 1500 },
    { date: '2026-12-08', open: 102, high: 105, low: 101, close: 104, volume: null }],
  source: { label: 'Yahoo Finance', url: 'https://query1.finance.yahoo.com/' },
  contextLinks: [{ label: 'Company overview', url: 'https://finance.yahoo.com/quote/AAPL/' }] };

test('routes finance, high-confidence symbols and study intent without ordinary-word ticker guesses', () => {
  for (const prompt of ['AAPL', '$nvda', 'NASDAQ:MSFT', 'AAPL price chart']) assert.equal(routeOrbitPrompt(prompt).agent, 'stocks');
  assert.equal(routeOrbitPrompt('$AI').ticker, 'AI');
  for (const prompt of ['AI in the US', 'What is AI?', 'US history', 'What is MA?']) assert.equal(routeOrbitPrompt(prompt).ticker, null);
  assert.equal(routeOrbitPrompt('Study AI for an exam in the US').agent, 'study');
  assert.equal(routeOrbitPrompt('Apple shares update').ticker, 'AAPL');
  assert.equal(routeOrbitPrompt('Explain photosynthesis').query, 'photosynthesis');
  assert.equal(routeOrbitPrompt('Searchlight project').query, 'Searchlight project');
  assert.equal(routeOrbitPrompt('What is a lunar eclipse?').agent, 'browser');
  assert.equal(routeOrbitPrompt('learn algebra').agent, 'study');
});

test('market-wide requests explicitly use SPY proxy and fixed known index notation stays literal', () => {
  for (const prompt of ['US market update today', 'US stock market daily update', 'S&P 500']) {
    const route = routeOrbitPrompt(prompt); assert.equal(route.ticker, 'SPY'); assert.equal(route.marketProxy, true);
  }
  assert.equal(routeOrbitPrompt('How many countries are in the world?').agent, 'browser');
  assert.equal(routeOrbitPrompt('^GSPC').ticker, '^GSPC');
  assert.equal(routeOrbitPrompt('^FTSE').ticker, '^FTSE');
  assert.equal(routeOrbitPrompt('^arbitrary').ticker, null);
  assert.equal(routeOrbitPrompt('$AAPL versus $MSFT').ticker, null);
});

test('explicit HTTPS addresses are metadata only and private/HTTP destinations are blocked', async () => {
  let calls = 0;
  const search = async () => { calls += 1; return []; };
  const result = await dispatchOrbitPrompt('Open https://www.mozilla.org/', { search });
  assert.equal(result.kind, 'address'); assert.equal(result.address, 'https://www.mozilla.org/'); assert.equal(calls, 0);
  assert.equal(routeOrbitPrompt('Visit mozilla.org').address, 'https://mozilla.org/');
  for (const address of ['https://localhost/', 'https://127.0.0.1/', 'https://10.1.2.3/', 'https://[::1]/', 'http://www.mozilla.org/', 'https://name:secret@www.mozilla.org/']) {
    const blocked = await dispatchOrbitPrompt(address, { search });
    assert.equal(blocked.kind, 'unavailable'); assert.equal(blocked.error.code, 'blocked-address');
  }
  assert.equal(calls, 0);
});

test('Off always uses only the injected local responder across all intents and hides source/address actions', async () => {
  let calls = 0;
  const forbidden = () => { throw new Error('Network dependency was called while Off'); };
  for (const prompt of ['AAPL', 'Study photosynthesis', 'https://www.mozilla.org/', 'What is a comet?']) {
    const result = await dispatchOrbitPrompt(prompt, { browse: 'off', context: { references: [wiki] }, fetchMarket: forbidden, search: forbidden,
      answerLocal: async text => { calls += 1; return `Local answer to ${text}`; } });
    assert.equal(result.kind, 'local'); assert.equal(result.browse, false); assert.equal(result.address, null); assert.deepEqual(result.sources, []);
    assert.match(result.text, /^Local answer to/);
  }
  assert.equal(calls, 4);
});

test('Off does not manufacture a local-model answer when no local responder is available or it fails', async () => {
  const result = await dispatchOrbitPrompt('Study photosynthesis', { browse: 'off' });
  assert.equal(result.kind, 'unavailable'); assert.equal(result.error.code, 'local-unavailable'); assert.deepEqual(result.sources, []);
  const failed = await dispatchOrbitPrompt('AAPL', { browse: 'off', answerLocal: async () => { throw new Error('private backend details'); } });
  assert.equal(failed.kind, 'unavailable'); assert.equal(failed.text.includes('private backend details'), false);
});

test('Auto market orchestration validates daily data and cites observed closing facts, never a live quote', async () => {
  const controller = new AbortController(); let calls = 0;
  const result = await dispatchOrbitPrompt('$AAPL', { signal: controller.signal,
    fetchMarket: async (ticker, options) => { calls += 1; assert.equal(ticker, 'AAPL'); assert.equal(options.signal, controller.signal); return market; },
    search: async () => { throw new Error('Unexpected source search'); } });
  assert.equal(calls, 1); assert.equal(result.kind, 'market'); assert.equal(result.market.rows.at(-1).volume, null);
  assert.equal(result.sources[0].url, 'https://finance.yahoo.com/quote/AAPL/history/');
  assert.match(result.sources[0].excerpt, /104 USD on 2026-12-08/); assert.match(result.sources[0].excerpt, /daily closing/);
});

test('market context presents valid dated headlines without treating them as price causes', async () => {
  const headline = { title: 'Apple announces quarterly results', publisher: 'Apple', url: 'https://www.apple.com/newsroom/', publishedAt: '2026-12-08T21:00:00Z' };
  const result = await dispatchOrbitPrompt('AAPL daily update', { fetchMarket: async () => ({ ...market, headlines: [headline, { ...headline, url: 'http://example.com' }] }) });
  assert.deepEqual(result.market.headlines, [headline]);
  assert.doesNotMatch(result.text, /because|caused/i);
});

test('invalid market data and failed provider requests cannot become successful charts', async () => {
  for (const data of [{ ...market, symbol: 'MSFT' }, { ...market, rows: [] }, { ...market, rows: [{ ...market.rows[0], close: NaN }] }]) {
    const result = await dispatchOrbitPrompt('AAPL', { fetchMarket: async () => data });
    assert.equal(result.kind, 'unavailable'); assert.equal(result.error.code, 'invalid-market');
  }
  const failed = await dispatchOrbitPrompt('AAPL', { fetchMarket: async () => { throw new Error('upstream secret fixture'); } });
  assert.equal(failed.kind, 'unavailable'); assert.equal(failed.text.includes('secret fixture'), false);
});

test('a study follow-up can reuse stored public facts for notes and recall answers', async () => {
  const result = await dispatchOrbitPrompt('Tell me more', { context: { agent: 'study', query: 'photosynthesis', references: [wiki] }, search: async () => { throw new Error('Unexpected search'); } });
  assert.equal(result.kind, 'study'); assert.equal(result.study.subject, 'Photosynthesis');
  for (const note of result.study.notes) { assert.ok(wiki.excerpt.includes(note.text)); assert.equal(note.sourceId, wiki.id); }
  for (const question of result.study.questions) { assert.ok(wiki.excerpt.includes(question.answer)); assert.equal(question.sourceId, wiki.id); }
});

test('new study topics retrieve sources and never fabricate facts when sources are missing', async () => {
  let query;
  const result = await dispatchOrbitPrompt('Teach me about photosynthesis', { search: async value => { query = value; return [wiki]; } });
  assert.equal(query, 'photosynthesis'); assert.equal(result.kind, 'study');
  const missing = await dispatchOrbitPrompt('Study missingtopic', { search: async () => [], answerLocal: async () => { throw new Error('Must not invent study facts'); } });
  assert.equal(missing.kind, 'unavailable'); assert.equal(missing.error.code, 'no-study-facts');
});

test('injected HN publisher and Crossref DOI sources retain safe URLs while untrusted entries are rejected', async () => {
  const technology = { id: 'technology:123', title: 'Compiler design discussion', url: 'https://www.mozilla.org/en-US/firefox/', excerpt: 'A public technology discussion about compiler design and its implementation.' };
  const research = { id: 'research:10.1234/example', title: 'Compiler research', url: 'https://doi.org/10.1234/example', excerpt: 'A published work about compiler research.' };
  const result = await dispatchOrbitPrompt('Compiler design', { search: async () => [technology, research, { ...wiki, url: 'javascript:alert(1)' }, { ...technology, url: 'https://10.0.0.1/' }] });
  assert.equal(result.kind, 'reference'); assert.equal(result.sources.length, 2); assert.equal(result.sources[0].url, technology.url);
  assert.equal(result.text.includes('public Wikipedia references'), false);
});

test('only the current prompt and explicitly public subject/references reach dependency snapshots', async () => {
  let received;
  const result = await dispatchOrbitPrompt('An ordinary question', { browse: 'off', context: { private: true, subject: 'private attachment', references: [wiki], messages: [{ text: 'private chat' }], secret: 'private secret' },
    answerLocal: async (_text, options) => { received = options.context; return 'A local reply.'; } });
  assert.equal(result.kind, 'local'); assert.deepEqual(received, { subject: '', references: [] });
  assert.equal(routeOrbitPrompt('Tell me more', { context: { ticker: 'AAPL', query: 'AAPL' } }).ticker, 'AAPL');
});

test('cancellation propagates and retrieval errors return safe discriminated results', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(dispatchOrbitPrompt('AAPL', { signal: controller.signal }), { name: 'AbortError' });
  const failed = await dispatchOrbitPrompt('A comet', { search: async () => { throw new Error('private query transport details'); } });
  assert.equal(failed.kind, 'unavailable'); assert.equal(failed.error.code, 'search-unavailable'); assert.deepEqual(failed.sources, []);
});
