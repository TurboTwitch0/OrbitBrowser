const CHART_ORIGIN = 'https://query1.finance.yahoo.com';
const FINANCE_ORIGIN = 'https://finance.yahoo.com';
const MAX_BODY_BYTES = 256 * 1024;
const MAX_HISTORY = 90;
const TIMEOUT_MS = 8000;
const NEWS_TIMEOUT_MS = 2500;
const MAX_NEWS_BYTES = 64 * 1024;
const MAX_HEADLINES = 4;
const SYMBOL_FORMAT = /^\^?[A-Z0-9]{1,10}(?:[.-][A-Z0-9]{1,5})?$/;
const SYMBOL_ALIASES = new Map([['BRK.A', 'BRK-A'], ['BRK.B', 'BRK-B'], ['BF.A', 'BF-A'], ['BF.B', 'BF-B']]);
const ADVICE_TITLE = /\b(?:stock picks?|(?:stocks?|investments?) to (?:buy|sell|own|avoid|hold)|buy the dip|(?:should|would) (?:you|investors) (?:buy|sell|own|hold)|time to (?:buy|sell)|predictions?|forecast|price targets?|cheap stocks?|fair value|undervalued|overvalued|expensive valuation|top \d+ stocks?|reason why|could be worth|can it repeat|betting nearly|betting \$)\b/i;
const CORPORATE_EVENT = /\b(?:earnings|results|revenue|fil(?:e|es|ed|ing)|announce[sd]?|launch(?:es|ed)?|expands?|recalls?|deal|merger|settlement|lawsuit|court|hearing|appeal|regulat\w+|halts?|agreement|approv\w+|fine|sales|layoffs|contract|funding|export)\b/i;
const requestHeaders = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' };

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

async function boundedJson(response, maxBytes = MAX_BODY_BYTES) {
  const type = response.headers.get('content-type') ?? '';
  const length = Number(response.headers.get('content-length') ?? 0);
  if (!/^application\/json(?:\s*;|$)/i.test(type) || length > maxBytes || !response.body) {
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
      if (size > maxBytes) throw new Error('Quote feed too large.');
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

function headlineText(value, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength || /[<>\p{Cc}\p{Cf}]/u.test(value)) return null;
  return value.replace(/\s+/g, ' ').trim() || null;
}

function headlineUrl(value) {
  if (typeof value !== 'string' || value.length > 1200) return null;
  try {
    const url = new URL(value);
    if (url.origin !== FINANCE_ORIGIN || url.username || url.password ||
      !/^\/(?:news|m|[a-z][\w-]*(?:\/[\w-]+){0,3}\/articles)\/[\w/-]+\.html$/i.test(url.pathname)) return null;
    url.search = '';
    url.hash = '';
    return url.href;
  } catch { return null; }
}

function titleMatcher(value, flags) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?![a-z0-9])`, flags);
}

function parseHeadlines(payload, symbol, metadata) {
  if (!Array.isArray(payload?.news)) return [];
  const issuer = headlineText(metadata?.longName, 120) ?? headlineText(metadata?.shortName, 120) ?? '';
  const name = issuer.replace(/(?:[ ,]+(?:incorporated|corporation|limited|inc|corp|ltd|plc|sa|ag|nv|co)\.?)+$/i, '');
  const tickerMention = titleMatcher(symbol, symbol.length <= 2 ? '' : 'i');
  const issuerMention = name.length > 2 ? titleMatcher(name, 'i') : null;
  const candidates = [];
  for (const item of payload.news.slice(0, 24)) {
    const title = headlineText(item?.title, 260);
    const url = headlineUrl(item?.link);
    const publisher = headlineText(item?.publisher, 80);
    const stamp = item?.providerPublishTime;
    if (!title || !url || !publisher || !Number.isSafeInteger(stamp) || stamp < 946684800 ||
      stamp > Date.now() / 1000 + 86400 || ADVICE_TITLE.test(title)) continue;
    const related = Array.isArray(item.relatedTickers) ? item.relatedTickers.slice(0, 24) : [];
    const primary = related[0] === symbol;
    const named = Boolean(tickerMention.test(title) || issuerMention?.test(title));
    const event = CORPORATE_EVENT.test(title);
    if (!named && !(primary && related.length === 1 && event)) continue;
    candidates.push({
      score: 3 * Number(primary) + 2 * Number(named) + Number(event),
      stamp,
      headline: { title, url, publisher, publishedAt: new Date(stamp * 1000).toISOString() },
    });
  }
  candidates.sort((first, second) => second.score - first.score || second.stamp - first.stamp);
  const seen = new Set();
  const headlines = [];
  for (const { headline } of candidates) {
    const key = headline.title.toLowerCase();
    if (seen.has(key) || seen.has(headline.url)) continue;
    seen.add(key);
    seen.add(headline.url);
    headlines.push(headline);
    if (headlines.length === MAX_HEADLINES) break;
  }
  return headlines;
}

async function fetchHeadlines(fetcher, symbol, metadata) {
  if (typeof fetcher !== 'function') return [];
  try {
    const url = new URL('/v1/finance/search', CHART_ORIGIN);
    url.search = new URLSearchParams({ q: symbol, quotesCount: '0', newsCount: '18' });
    const upstream = await fetcher(url, {
      signal: AbortSignal.timeout(NEWS_TIMEOUT_MS),
      redirect: 'error',
      headers: requestHeaders,
    });
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      return [];
    }
    return parseHeadlines(await boundedJson(upstream, MAX_NEWS_BYTES), symbol, metadata);
  } catch {
    return [];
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

export function createOrbitMarketHandler({ fetcher = globalThis.fetch, newsFetcher = globalThis.fetch } = {}) {
  const clients = new Map();
  return async function orbitMarket(request, response) {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      return send(response, 405, { error: 'Use GET to look up market history.' });
    }
    const site = request.headers?.['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'same-site' && site !== 'none') {
      return send(response, 403, { error: 'Open this request in Orbit.' });
    }
    const now = Date.now();
    const client = request.socket?.remoteAddress || 'local';
    const record = clients.get(client) || { count: 0, reset: now + 60_000 };
    if (record.reset <= now) { record.count = 0; record.reset = now + 60_000; }
    if (record.count >= 30 || !record.count && clients.size >= 2048) {
      response.setHeader('Retry-After', String(Math.ceil((record.reset - now) / 1000)));
      return send(response, 429, { error: 'Too many market lookups. Try again in a minute.' });
    }
    record.count++;
    clients.set(client, record);
    const symbol = requestSymbol(request);
    if (!symbol) return send(response, 400, { error: 'Enter a valid ticker symbol, such as AAPL or BRK-B.' });
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const upstream = await fetcher(chartUrl(symbol), {
        signal,
        redirect: 'error',
        headers: requestHeaders,
      });
      if (upstream.status === 404) {
        await upstream.body?.cancel().catch(() => {});
        return send(response, 404, { error: `No daily history was found for ${symbol}. Check the ticker and try again.` });
      }
      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        return send(response, 503, { error: 'Market data is temporarily unavailable. Try again in a moment.' });
      }
      const payload = await boundedJson(upstream);
      const market = parseFeed(payload, symbol);
      if (!market) return send(response, 502, { error: 'The market feed did not return usable daily prices for this ticker.' });
      const headlines = await fetchHeadlines(newsFetcher, symbol, payload.chart.result[0].meta);
      return send(response, 200, { ...market, headlines });
    } catch {
      return send(response, signal.aborted ? 504 : 503, {
        error: signal.aborted ? 'The market data request timed out. Try again.' : 'Market data could not load. Check your connection and try again.',
      });
    }
  };
}

export default createOrbitMarketHandler();
