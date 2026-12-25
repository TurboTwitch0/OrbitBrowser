import { normalizeQuery, readReferenceJSON, searchReferences } from '../src/turbo-search.js';
import { referenceIssue, referenceError } from '../src/reference-issue.js';
import { publicPost, sendJSON } from '../server/requests.js';

export const config = { api: { bodyParser: { sizeLimit: '8kb' } } };

const clean = (value, length) => typeof value === 'string'
  ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, length) : '';

async function jsonFrom(url, signal) {
  const response = await fetch(url, {
    signal, redirect: 'error', credentials: 'omit',
    headers: { Accept: 'application/json', 'User-Agent': 'OrbitBrowser/1.0 (https://orbitcloudbrowser.vercel.app/)' },
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
    await response.body?.cancel();
    if (response.status === 404) return null;
    if (response.ok) throw referenceError('invalid-response');
    throw Object.assign(new Error('Reference service unavailable.'), { status: response.status });
  }
  return readReferenceJSON(response, signal);
}

async function summary(topic, signal) {
  const name = topic.replace(/^(?:the|an?)\s+/i, '').replaceAll(' ', '_');
  if (!name || name.length > 90 || /[/?#]/.test(name) || /^\.+$/.test(name)) return [];
  const page = await jsonFrom('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(name), signal);
  const id = page?.pageid;
  const title = clean(page?.title, 250);
  const excerpt = clean(page?.extract, 1100);
  return page?.type === 'standard' && Number.isSafeInteger(id) && id > 0 && title && excerpt
    ? [{ id: 'wikipedia:' + id, title, url: 'https://en.wikipedia.org/?curid=' + id, excerpt }] : [];
}

async function developerDocs(topic, signal) {
  const url = new URL('https://developer.mozilla.org/api/v1/search');
  url.search = new URLSearchParams({ q: topic, locale: 'en-US', size: '5' });
  const data = await jsonFrom(url, signal);
  if (!Array.isArray(data?.documents)) throw referenceError('invalid-response');
  return data.documents.slice(0, 5).flatMap(document => {
    const title = clean(document?.title, 200);
    const excerpt = clean(document?.summary, 850);
    const path = document?.mdn_url;
    if (!title || !excerpt || typeof path !== 'string' || !path.startsWith('/en-US/docs/') || path.length > 600) return [];
    const page = new URL(path, url.origin);
    return page.origin === url.origin ? [{ id: 'mdn:' + page.pathname, title, excerpt, url: page.href }] : [];
  });
}

export function createSourcesHandler({ lookup = searchReferences, overview = summary, docs = developerDocs } = {}) {
  return publicPost(async (body, response, { signal }) => {
    let topic;
    try { topic = normalizeQuery(body.query); } catch { /* Invalid input is handled below. */ }
    if (!topic || !['reference', 'code'].includes(body.kind) || Object.keys(body).length !== 2) {
      return sendJSON(response, 400, { error: 'Use a short public topic of up to 200 characters.' });
    }
    response.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders?.();
    const write = event => {
      if (!signal.aborted && !response.destroyed && !response.writableEnded) response.write(JSON.stringify(event) + '\n');
    };
    const code = body.kind === 'code';
    write({ type: 'step', text: code ? 'Checking MDN Web Docs' : 'Searching Wikipedia' });
    const seen = new Set();
    const enough = new AbortController();
    // Finish the stream with a reason before the outer HTTP deadline closes it.
    const deadline = AbortSignal.timeout(7300);
    const lookupSignal = AbortSignal.any([signal, enough.signal, deadline]);
    let grace;
    async function publish(job) {
      const sources = await job;
      for (const source of sources) {
        if (lookupSignal.aborted || seen.has(source.id) || !source.excerpt) continue;
        seen.add(source.id);
        write({ type: 'source', source });
        // Don't make a complete result set wait on another, slower provider.
        if (seen.size === 5) enough.abort();
        else if (!grace) grace = setTimeout(() => enough.abort(), 1250);
      }
    }
    try {
      const requests = code ? [publish(docs(topic, lookupSignal))] : [
        publish(overview(topic, lookupSignal)),
        publish(lookup(topic, { signal: lookupSignal })),
      ];
      const outcomes = await Promise.allSettled(requests);
      const errors = outcomes.filter(outcome => outcome.status === 'rejected')
        .filter(outcome => !enough.signal.aborted || (outcome.reason?.code !== 'aborted' && outcome.reason?.name !== 'AbortError'))
        .map(outcome => referenceIssue(outcome.reason).code);
      const reason = seen.size === 5 ? null : deadline.aborted ? 'timeout'
        : errors.find(code => code === 'rate-limit' || code === 'restricted') || errors[0];
      write({ type: 'done', count: seen.size, failed: !seen.size && Boolean(reason),
        ...(reason && { reason, partial: seen.size > 0 }) });
    } finally {
      clearTimeout(grace);
    }
    if (!response.destroyed && !response.writableEnded) response.end();
  }, { timeout: 8000 });
}

export default createSourcesHandler();
