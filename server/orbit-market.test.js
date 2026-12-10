import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrbitMarketHandler } from '../api/orbit-market.js';

const chart = (symbol, rows, metadata = {}) => ({
  chart: { result: [{
    meta: { symbol, currency: 'USD', fullExchangeName: 'NasdaqGS', exchangeTimezoneName: 'America/New_York', instrumentType: 'EQUITY', ...metadata },
    timestamp: rows.map(row => row[0]),
    indicators: { quote: [Object.fromEntries(['open', 'high', 'low', 'close', 'volume'].map((field, index) => [field, rows.map(row => row[index + 1])]))] },
  }] },
});
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const session = day => Date.UTC(2025, 8, day, 14) / 1000;
async function call(fetcher, url = '/api/orbit-market?symbol=AAPL', method = 'GET', newsFetcher = null) {
  const headers = new Map();
  const response = {
    setHeader(name, value) { headers.set(name.toLowerCase(), value); },
    end(value) { this.body = JSON.parse(value); },
  };
  await createOrbitMarketHandler({ fetcher, newsFetcher })({ url, method }, response);
  return { status: response.statusCode, headers, body: response.body };
}

test('validated market ticker uses only the fixed chart origin and returns chronological daily OHLC', async () => {
  const result = await call(async (url, options) => {
    assert.equal(url.origin, 'https://query1.finance.yahoo.com');
    assert.equal(url.pathname, '/v8/finance/chart/BRK-B');
    assert.deepEqual(Object.fromEntries(url.searchParams), { range: '6mo', interval: '1d', includePrePost: 'false' });
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return json(chart('BRK-B', [
      [session(2), 11, 14, 10, 12, 110],
      [session(1), 10, 13, 9, 11, null],
    ]));
  }, '?symbol=brk.b');
  assert.equal(result.status, 200);
  assert.equal(result.body.symbol, 'BRK-B');
  assert.equal(result.body.asOf, '2025-09-02');
  assert.deepEqual(result.body.rows, [
    { date: '2025-09-01', open: 10, high: 13, low: 9, close: 11, volume: null },
    { date: '2025-09-02', open: 11, high: 14, low: 10, close: 12, volume: 110 },
  ]);
  assert.equal(result.body.source.url, 'https://finance.yahoo.com/quote/BRK-B/history/');
  assert.equal(result.body.contextLinks[1].url, 'https://www.sec.gov/edgar/search/#/q=BRK-B');
  assert.match(result.headers.get('cache-control'), /s-maxage=300/);
});

test('unsupported method, duplicate fields and path or URL inputs never reach the provider', async () => {
  const unexpected = () => assert.fail('Unexpected provider request');
  const rejectedMethod = await call(unexpected, '/api/orbit-market?symbol=AAPL', 'POST');
  assert.equal(rejectedMethod.status, 405);
  assert.equal(rejectedMethod.headers.get('allow'), 'GET');
  for (const query of ['', '?symbol=AAPL&symbol=MSFT', '?symbol=AAPL&range=20y', '?symbol=%2f..%2fa', '?symbol=http%3A%2F%2Fa.test', '?symbol=AAPL%0A.MSFT']) {
    const rejected = await call(unexpected, `/api/orbit-market${query}`);
    assert.equal(rejected.status, 400, query);
    assert.equal(rejected.headers.get('cache-control'), 'no-store');
  }
});

test('provider rows omit null or inconsistent OHLC and never invent currency or volume', async () => {
  const result = await call(async () => json(chart('VOD.L', [
    [session(1), null, 14, 10, 12, 100],
    [session(2), 10, 9, 8, 11, 100],
    [session(3), 11, 14, 10, 12, 'retail'],
    [session(4), 11, 14, 10, 13, -5],
    [null, 11, 14, 10, 13, 100],
  ], { currency: 'GBp', fullExchangeName: 'LSE', exchangeTimezoneName: 'Europe/London' })), '?symbol=VOD.L');
  assert.equal(result.status, 200);
  assert.equal(result.body.currency, 'GBp');
  assert.deepEqual(result.body.rows.map(row => [row.date, row.volume]), [['2025-09-03', null], ['2025-09-04', null]]);
  assert.equal(result.body.contextLinks.length, 1);

  const invalidTimezone = await call(() => json(chart('AAPL', [[session(1), 10, 14, 9, 11, 100]], { exchangeTimezoneName: '<img>' })));
  const wrongSymbol = await call(() => json(chart('MSFT', [[session(1), 10, 14, 9, 11, 100]])));
  assert.equal(invalidTimezone.status, 502);
  assert.equal(wrongSymbol.status, 502);
});

test('chart keeps only the most recent 90 dates and uses the exchange date, not the UTC day', async () => {
  const result = await call(() => json(chart('AAPL', Array.from({ length: 95 }, (_, index) => [session(index + 1), 10, 14, 9, 11, 100]))));
  assert.equal(result.body.rows.length, 90);
  assert.equal(result.body.rows[0].date, '2025-09-06');
  assert.equal(result.body.asOf, '2025-12-04');
  const closeAtNight = await call(() => json(chart('AAPL', [[Date.UTC(2025, 8, 2, 1) / 1000, 10, 14, 9, 11, 100]])));
  assert.equal(closeAtNight.body.asOf, '2025-09-01');
});

test('unknown ticker, network failure, HTML error and oversized feed have clear non-cached responses', async () => {
  const missing = await call(() => json({ err: 'private provider details' }, 404));
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /No daily history/);
  const limited = await call(() => json({ err: 'private provider details' }, 429));
  assert.equal(limited.status, 503);
  assert.match(limited.body.error, /temporarily unavailable/);
  const failed = await call(() => { throw new Error('private network details'); });
  const html = await call(() => new Response('<body>private upstream redirect</body>', { headers: { 'Content-Type': 'text/html' } }));
  const oversized = await call(() => json({ name: 'private provider details'.repeat(20_000) }));
  for (const result of [failed, html, oversized]) {
    assert.equal(result.status, 503);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(result.body.error, /private|upstream/i);
  }
});

test('market news uses the fixed ticker search and returns bounded factual headline links only', async () => {
  const story = (title, slug, attributes = {}) => ({
    title,
    link: `https://finance.yahoo.com/markets/stocks/articles/${slug}.html?track=test#item`,
    publisher: 'Example Wire',
    providerPublishTime: session(2),
    relatedTickers: ['AAPL'],
    ...attributes,
  });
  const stories = [
    story('Apple is one of the best stocks to buy', 'stock-pick'),
    story('Cintas files annual results', 'unrelated', { relatedTickers: ['CTAS', 'AAPL'] }),
    story('Apple announces a recall', 'non-https', { link: 'http://finance.yahoo.com/news/notice.html' }),
    story('Apple announces a recall', 'private-url', { link: 'https://127.0.0.1/news/notice.html' }),
    story('Apple reports earnings', 'earnings'),
    story('Apple reports earnings', 'same-title'),
    story('Apple updates board members', 'earnings'),
    story('Court hears a filing from Apple', 'court', { providerPublishTime: session(3) }),
    story('Apple announces a supply contract', 'contract'),
    story('Apple settles lawsuit', 'settlement', { providerPublishTime: session(1) }),
    story('Apple updates product rollout', 'product', { providerPublishTime: session(1) }),
  ];
  const result = await call(() => json(chart('AAPL', [[session(1), 10, 14, 9, 11, 100]], { longName: 'Apple Inc.' })),
    '?symbol=AAPL', 'GET', (url, options) => {
      assert.equal(url.origin, 'https://query1.finance.yahoo.com');
      assert.equal(url.pathname, '/v1/finance/search');
      assert.deepEqual(Object.fromEntries(url.searchParams), { q: 'AAPL', quotesCount: '0', newsCount: '18' });
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      return json({ news: stories });
    });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.headlines.map(item => item.title), [
    'Court hears a filing from Apple', 'Apple reports earnings', 'Apple announces a supply contract', 'Apple settles lawsuit',
  ]);
  assert.deepEqual(result.body.headlines[0], {
    title: 'Court hears a filing from Apple',
    url: 'https://finance.yahoo.com/markets/stocks/articles/court.html',
    publisher: 'Example Wire',
    publishedAt: '2025-09-03T14:00:00.000Z',
  });
});

test('unavailable or oversized optional news leaves validated price history available', async () => {
  const prices = () => json(chart('AAPL', [[session(1), 10, 14, 9, 11, 100]]));
  for (const fetchNews of [
    () => { throw new Error('news network error'); },
    () => json({ error: 'limit' }, 429),
    () => json({ news: ['oversized'.repeat(10_000)] }),
  ]) {
    const result = await call(prices, '?symbol=AAPL', 'GET', fetchNews);
    assert.equal(result.status, 200);
    assert.equal(result.body.rows.length, 1);
    assert.deepEqual(result.body.headlines, []);
  }
});
