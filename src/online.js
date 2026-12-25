import { publicAddress } from './state.js';
import { normalizeQuery, searchReferences } from './turbo-search.js';
import { referenceError, referenceIssue } from './reference-issue.js';

const cache = new Map();

async function request(path, body, signal, timeout) {
  const deadline = AbortSignal.timeout(timeout);
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline, redirect: 'error',
    credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const message = typeof error?.error === 'string' ? error.error : 'Orbit could not reach this site.';
    throw Object.assign(new Error(message), {
      status: response.status, reason: typeof error?.reason === 'string' ? error.reason : undefined,
    });
  }
  return response;
}

export async function getInstantData(body, signal) {
  const response = await request('/api/orbit-instant', body, signal, 4000);
  return response.json();
}

const articleCache = new Map();
const pendingPages = new Map();

// Share one request between the two mounts a view switch can create. A request
// stops only after every caller has cancelled, so one tab cannot abort another.
async function sharedPageRequest(url, signal, timeout) {
  signal?.throwIfAborted();
  const key = url.href;
  let entry = pendingPages.get(key);
  if (!entry || entry.controller.signal.aborted) {
    const controller = new AbortController();
    entry = { controller, waiters: 0, promise: null };
    entry.promise = request('/api/orbit-reader', { url: key }, controller.signal, timeout)
      .then(response => response.json())
      .finally(() => { if (pendingPages.get(key) === entry) pendingPages.delete(key); });
    pendingPages.set(key, entry);
  }
  entry.waiters++;
  let abort;
  try {
    if (!signal) return await entry.promise;
    return await Promise.race([entry.promise, new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    })]);
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
    if (--entry.waiters === 0 && pendingPages.get(key) === entry) entry.controller.abort();
  }
}

export async function getReaderPage(value, signal, { citation = false, fresh = false } = {}) {
  const url = publicAddress(value);
  if (!url || url.origin === globalThis.location?.origin) throw new Error('Enter a public HTTPS website address.');
  url.hash = '';
  signal?.throwIfAborted();
  // Reuse the same public Wikipedia text when a footnote opens immediately
  // after research. Explicit retries always fetch afresh, and a normal tab
  // open always checks the site again.
  const reuse = citation && url.hostname === 'en.wikipedia.org';
  const prior = reuse && articleCache.get(url.href);
  if (!fresh && prior && prior.until > Date.now()) return prior.page;
  if (globalThis.navigator?.onLine === false) {
    throw Object.assign(new Error('You are offline. Reconnect to open this page.'), { reason: 'offline' });
  }
  const data = await sharedPageRequest(url, signal, 21000).catch(error => {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error;
    if (error instanceof TypeError && !globalThis.navigator?.onLine) {
      throw Object.assign(new Error('You are offline. Reconnect to open this page.'), { reason: 'offline' });
    }
    throw error;
  });
  const destination = publicAddress(data?.url);
  if (!destination || destination.origin === globalThis.location?.origin || !Array.isArray(data.paragraphs)) {
    throw new Error('The site returned an unreadable page.');
  }
  const page = {
    url: destination.href,
    redirected: data.redirected === true || destination.href !== url.href,
    title: typeof data.title === 'string' ? data.title.trim().slice(0, 180) : '',
    paragraphs: data.paragraphs.filter(line => typeof line === 'string' && line.trim()).slice(0, 90),
    blockedBy: data.blockedBy || null, truncated: data.truncated === true,
    requiresJavaScript: data.requiresJavaScript === true,
  };
  if (reuse && destination.hostname === 'en.wikipedia.org' && page.paragraphs.length) {
    if (articleCache.size >= 4) articleCache.delete(articleCache.keys().next().value);
    articleCache.set(url.href, { page, until: Date.now() + 60000 });
  }
  return page;
}

function safeResult(source, code) {
  const url = publicAddress(source?.url);
  if (!url || typeof source.id !== 'string' || typeof source.title !== 'string' || typeof source.excerpt !== 'string') return null;
  const valid = code ? url.hostname === 'developer.mozilla.org' && url.pathname.startsWith('/en-US/docs/')
    : url.hostname === 'en.wikipedia.org' && /^wikipedia:\d+$/.test(source.id);
  if (!valid || !source.title.trim() || !source.excerpt.trim()) return null;
  return { url: url.href, id: source.id.slice(0, 620), title: source.title.slice(0, 300), excerpt: source.excerpt.slice(0, 1100) };
}

async function consumeSources(response, onEvent) {
  if (!response.headers.get('content-type')?.includes('application/x-ndjson') || !response.body) {
    throw referenceError('invalid-response');
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      size += value?.length || 0;
      if (size > 64 * 1024) throw referenceError('response-too-large');
      pending += done ? '\n' : value;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (!event || !['step', 'source', 'done'].includes(event.type)) throw referenceError('invalid-response');
        if (event.type === 'done') {
          if (event.failed || event.partial) throw referenceError(event.reason);
          return event;
        }
        onEvent(event);
      }
      if (done) break;
    }
    throw referenceError('interrupted');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function streamSources(query, { signal, kind = 'reference', onSources, onStep, onIssue } = {}) {
  const topic = normalizeQuery(query);
  const key = kind + ':' + topic.toLowerCase();
  signal?.throwIfAborted();
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) {
    onSources?.(cached.sources);
    return cached.sources;
  }
  if (globalThis.navigator?.onLine === false) throw referenceError('offline');
  const sources = [];
  let invalid = false;
  function accept(source) {
    const item = safeResult(source, kind === 'code');
    if (!item) { invalid = true; return; }
    if (sources.length >= 5 || sources.some(existing => existing.id === item.id || existing.url === item.url)) return;
    sources.push(item);
    onSources?.([...sources]);
  }
  let failure;
  try {
    const response = await request('/api/orbit-sources', { query: topic, kind }, signal, 9500);
    const done = await consumeSources(response, event => {
      signal?.throwIfAborted();
      if (event.type === 'source') accept(event.source);
      if (event.type === 'step' && typeof event.text === 'string') onStep?.(event.text);
    });
    if ((invalid && !sources.length) || (done.count != null && done.count !== sources.length)) throw referenceError('invalid-response');
  } catch (error) {
    signal?.throwIfAborted();
    failure = error;
  }
  // A direct lookup is useful for a transport outage. Never bypass a provider
  // denial or a rate limit, or turn a malformed reply into "no matches".
  if (!sources.length && kind === 'reference' && failure &&
    ['network', 'search-unavailable', 'timeout', 'interrupted'].includes(referenceIssue(failure).code)) {
    onStep?.('Checking the reference index directly');
    const deadline = AbortSignal.timeout(4500);
    const fallbackSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      for (const source of await searchReferences(topic, { signal: fallbackSignal })) accept(source);
      failure = invalid && !sources.length ? referenceError('invalid-response') : undefined;
    } catch (error) {
      signal?.throwIfAborted();
      failure = deadline.aborted ? referenceError('timeout') : error;
    }
  }
  signal?.throwIfAborted();
  if (!sources.length && failure) throw failure;
  if (failure) onIssue?.(referenceIssue(failure));
  if (sources.length && !failure) {
    if (cache.size >= 20) cache.delete(cache.keys().next().value);
    cache.set(key, { sources, expires: Date.now() + 60000 });
  }
  return sources;
}

export function clearSourceCache() {
  cache.clear();
  articleCache.clear();
}
