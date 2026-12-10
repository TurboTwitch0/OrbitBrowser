const CHART_ORIGIN = 'https://query1.finance.yahoo.com';
const FINANCE_ORIGIN = 'https://finance.yahoo.com';
const MAX_BODY_BYTES = 256 * 1024;
const MAX_HISTORY = 90;
const TIMEOUT_MS = 8000;
const SYMBOL_FORMAT = /^\^?[A-Z0-9]{1,10}(?:[.-][A-Z0-9]{1,5})?$/;
const SYMBOL_ALIASES = new Map([['BRK.A', 'BRK-A'], ['BRK.B', 'BRK-B'], ['BF.A', 'BF-A'], ['BF.B', 'BF-B']]);

function send(response, status, body) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', status === 200 ? 'public, max-age=120, s-maxage=300' : 'no-store');
  response.end(JSON.stringify(body));
}

function requestSymbol(request) {
  if (typeof request.url !== 'string' || request.url.length > 300) return null;
  let params;
  try { ({ searchParams: params } = new URL(request.url, 'https://orbit.invalid')); }
  catch { return null; }
  const values = params.getAll('symbol');
  if (values.length !== 1 || [...params.keys()].some(key => key !== 'symbol')) return null;
  const symbol = values[0].trim().toUpperCase();
  if (!SYMBOL_FORMAT.test(symbol)) return null;
  return SYMBOL_ALIASES.get(symbol) ?? symbol;
}

function chartUrl(symbol) {
  const url = new URL(`/v8/finance/chart/${encodeURIComponent(symbol)}`, CHART_ORIGIN);
  url.search = new URLSearchParams({ range: '6mo', interval: '1d', includePrePost: 'false' });
  return url;
}

async function boundedJson(response) {
  const type = response.headers.get('content-type') ?? '';
  const length = Number(response.headers.get('content-length') ?? 0);
  if (!/^application\/json(?:\s*;|$)/i.test(type) || length > MAX_BODY_BYTES || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Invalid quote feed.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) throw new Error('Quote feed too large.');
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

const validPrice = price => typeof price === 'number' && Number.isFinite(price) && price > 0 && price <= 1e12;

function isoDate(format, stamp) {
  const parts = Object.fromEntries(format.formatToParts(stamp * 1000).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parseFeed(payload, symbol) {
  const result = payload?.chart?.result?.[0];
  const { meta, timestamp, indicators } = result ?? {};
  if (meta?.symbol !== symbol || typeof meta.currency !== 'string' || !/^[A-Za-z]{3}$/.test(meta.currency)) return null;
  if (typeof meta.exchangeTimezoneName !== 'string' || meta.exchangeTimezoneName.length > 48) return null;
  const timezone = meta.exchangeTimezoneName;
  let dayFormat;
  try { dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
  catch { return null; }
  const bars = indicators?.quote?.[0];
  if (!Array.isArray(timestamp) || !timestamp.length || timestamp.length > 400 ||
    !['open', 'high', 'low', 'close'].every(key => Array.isArray(bars?.[key]))) return null;

  const days = new Map();
  for (const [index, stamp] of timestamp.entries()) {
    if (!Number.isSafeInteger(stamp) || stamp <= 0 || stamp > 4102444800) continue;
    const open = bars.open[index];
    const high = bars.high[index];
    const low = bars.low[index];
    const close = bars.close[index];
    if (![open, high, low, close].every(validPrice) || high < Math.max(open, close, low) || low > Math.min(open, close)) continue;
    const volume = bars.volume?.[index];
    const date = isoDate(dayFormat, stamp);
    days.set(date, { date, open, high, low, close, volume: Number.isSafeInteger(volume) && volume >= 0 ? volume : null });
  }
  const rows = [...days.values()].sort((first, second) => first.date.localeCompare(second.date)).slice(-MAX_HISTORY);
  if (!rows.length) return null;

  const exchange = [meta.fullExchangeName, meta.exchangeName]
    .find(name => typeof name === 'string' && /^[A-Za-z0-9 ._()/-]{1,36}$/.test(name)) ?? '';
  const quote = new URL(`/quote/${encodeURIComponent(symbol)}/`, FINANCE_ORIGIN);
  const source = { label: 'Yahoo Finance historical data', url: new URL('history/', quote).href };
  // These are live sources to consult for possible price drivers, not claims about any cause.
  const contextLinks = [{ label: 'Yahoo Finance company and market news', url: new URL('news/', quote).href }];
  if (meta.instrumentType === 'EQUITY' && timezone === 'America/New_York') {
    contextLinks.push({ label: 'SEC company filings search', url: `https://www.sec.gov/edgar/search/#/q=${encodeURIComponent(symbol)}` });
  }
  return { symbol, currency: meta.currency, exchange, timezone, asOf: rows.at(-1).date, rows, source, contextLinks };
}

export function createOrbitMarketHandler({ fetcher = globalThis.fetch } = {}) {
  return async function orbitMarket(request, response) {
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      return send(response, 405, { error: 'Use GET to look up market history.' });
    }
    const symbol = requestSymbol(request);
    if (!symbol) return send(response, 400, { error: 'Enter a valid ticker symbol, such as AAPL or BRK-B.' });
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const upstream = await fetcher(chartUrl(symbol), {
        signal,
        redirect: 'error',
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
      });
      if (upstream.status === 404) {
        await upstream.body?.cancel().catch(() => {});
        return send(response, 404, { error: `No daily history was found for ${symbol}. Check the ticker and try again.` });
      }
      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        return send(response, 503, { error: 'Market data is temporarily unavailable. Try again in a moment.' });
      }
      const market = parseFeed(await boundedJson(upstream), symbol);
      if (!market) return send(response, 502, { error: 'The market feed did not return usable daily prices for this ticker.' });
      return send(response, 200, market);
    } catch {
      return send(response, signal.aborted ? 504 : 503, {
        error: signal.aborted ? 'The market data request timed out. Try again.' : 'Market data could not load. Check your connection and try again.',
      });
    }
  };
}

export default createOrbitMarketHandler();
