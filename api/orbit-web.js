import { isIP } from 'node:net';

const ENDPOINTS = Object.freeze({
  technology: 'https://hn.algolia.com/api/v1/search_by_date',
  research: 'https://api.crossref.org/works',
});
const PROVIDERS = Object.freeze({ technology: 'Hacker News', research: 'Crossref' });
const MAX_RESULTS = 5;
const MAX_RESPONSE_BYTES = 128 * 1024;
const TIMEOUT_MS = 6000;

class SearchError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function text(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/<[a-z/][^<>]*>/gi, ' ').replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, limit);
}

function publicHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 1024) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !host.includes('.') || isIP(host) || /\.(?:local|localhost|internal|lan|home)$/i.test(host)) return null;
    return url;
  } catch {
    return null;
  }
}

function technologyResult(hit) {
  const title = text(hit?.title, 250);
  const id = hit?.objectID;
  if (!title || typeof id !== 'string' || !/^\d{1,16}$/.test(id)) return null;
  const target = publicHttpsUrl(hit.url);
  const discussion = `https://news.ycombinator.com/item?id=${id}`;
  const date = typeof hit.created_at === 'string' && /^\d{4}-\d\d-\d\dT/.test(hit.created_at)
    ? Date.parse(hit.created_at) : NaN;
  return {
    title,
    url: target?.href || discussion,
    publisher: target?.hostname || 'Hacker News',
    publishedAt: Number.isFinite(date) ? new Date(date).toISOString() : null,
  };
}

function publicationDate(parts) {
  if (!Array.isArray(parts)) return null;
  const [year, month, day] = parts;
  if (!Number.isInteger(year) || year < 1000 || year > 9999) return null;
  const monthValid = Number.isInteger(month) && month >= 1 && month <= 12;
  const dayValid = monthValid && Number.isInteger(day) && day >= 1 &&
    day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
  return [year, monthValid ? month : null, dayValid ? day : null].filter(value => value !== null)
    .map(value => String(value).padStart(2, '0')).join('-');
}

function researchResult(item) {
  const title = text(Array.isArray(item?.title) ? item.title[0] : null, 250);
  const doi = item?.DOI;
  if (!title || typeof doi !== 'string' || doi.length > 200 || !/^10\.\d{4,9}\/[\x21-\x7e]+$/.test(doi)) return null;
  const parts = doi.split('/');
  if (parts.some(part => part === '.' || part === '..')) return null;
  return {
    title,
    url: `https://doi.org/${parts.map(encodeURIComponent).join('/')}`,
    publisher: text(item.publisher, 160) || 'Crossref',
    publishedAt: publicationDate(item.published?.['date-parts']?.[0]),
  };
}

function upstreamUrl(source, query) {
  const url = new URL(ENDPOINTS[source]);
  const params = source === 'technology'
    ? { query, tags: 'story', hitsPerPage: '8' }
    : { query, rows: '8', select: 'title,published,publisher,DOI' };
  url.search = new URLSearchParams(params).toString();
  return url;
}

async function readJson(response) {
  const invalid = () => new SearchError(502, 'The reference index returned an unreadable response.');
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json') || !response.body?.getReader) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 429 || response.status === 503) {
      throw new SearchError(503, 'The reference index is busy. Try again in a moment.');
    }
    throw invalid();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let content = '';
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw invalid();
      content += decoder.decode(value, { stream: true });
    }
    return JSON.parse(content + decoder.decode());
  } catch {
    await reader.cancel().catch(() => {});
    throw invalid();
  } finally {
    reader.releaseLock();
  }
}

function json(response, status, payload) {
  if (response.destroyed || response.writableEnded) return;
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(JSON.stringify(payload));
}

export function createOrbitWebHandler({ fetch: fetchIndex = globalThis.fetch, now = Date.now, timeout = TIMEOUT_MS } = {}) {
  // Bound shared requests within one instance. The indexes enforce their own quotas.
  const starts = [];
  let active = 0;
  return async function orbitWeb(request, response) {
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      return json(response, 405, { error: 'Use GET to look up references.' });
    }
    const fetchSite = request.headers?.['sec-fetch-site'];
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return json(response, 403, { error: 'Open this search from OrbitBrowser.' });
    }
    let params;
    try {
      if (typeof request.url !== 'string' || request.url.length > 2200) throw new Error('url-length');
      params = new URL(request.url, 'https://orbit.invalid').searchParams;
    } catch {
      return json(response, 400, { error: 'Enter a valid search topic.' });
    }
    const source = params.get('source');
    const query = params.get('q')?.trim().replace(/\s+/g, ' ');
    if (!Object.hasOwn(ENDPOINTS, source) || params.getAll('source').length !== 1 || params.getAll('q').length !== 1 ||
        [...params.keys()].some(key => key !== 'q' && key !== 'source') ||
        !query || query.length > 160 || /[\x00-\x1f\x7f]/.test(query)) {
      return json(response, 400, { error: 'Choose a reference index and enter a topic of up to 160 characters.' });
    }
    const started = now();
    while (starts.length && starts[0] <= started - 60_000) starts.shift();
    if (active >= 4 || starts.length >= 30) {
      response.setHeader('Retry-After', '15');
      return json(response, 429, { error: 'Search is busy. Try again in a moment.' });
    }
    active++;
    starts.push(started);
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    const signals = [controller.signal, AbortSignal.timeout(timeout)];
    if (request.signal instanceof AbortSignal) signals.push(request.signal);
    const signal = AbortSignal.any(signals);
    response.once?.('close', disconnect);
    try {
      signal.throwIfAborted();
      const upstream = await fetchIndex(upstreamUrl(source, query), {
        signal, redirect: 'error', cache: 'no-store',
        headers: { Accept: 'application/json', 'User-Agent': 'OrbitBrowser/1.0 (public reference search)' },
      });
      const payload = await readJson(upstream);
      const hits = source === 'technology' ? payload?.hits : payload?.message?.items;
      if (!Array.isArray(hits)) throw new SearchError(502, 'The reference index returned an unexpected result.');
      const adapter = source === 'technology' ? technologyResult : researchResult;
      const seen = new Set();
      const results = hits.slice(0, 8).map(adapter).filter(result => {
        if (!result || seen.has(result.url)) return false;
        seen.add(result.url);
        return true;
      }).slice(0, MAX_RESULTS);
      json(response, 200, { source, provider: PROVIDERS[source], updatedAt: new Date(now()).toISOString(), results });
    } catch (error) {
      if (controller.signal.aborted || request.signal?.aborted) return;
      if (signal.aborted) return json(response, 504, { error: 'The reference search took too long.' });
      json(response, error instanceof SearchError ? error.status : 502, {
        error: error instanceof SearchError ? error.message : 'The reference index is temporarily unavailable.',
      });
    } finally {
      response.off?.('close', disconnect);
      active--;
    }
  };
}

export default createOrbitWebHandler();
