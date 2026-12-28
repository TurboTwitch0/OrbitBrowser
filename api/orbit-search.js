import { setTimeout as wait } from 'node:timers/promises';
import { publicPost, sendJSON } from '../server/requests.js';
import { publicAddress } from '../src/state.js';
import { publicSearchText } from '../src/search-request.js';

const services = {
  mwmbl: 'https://api.mwmbl.org/api/v2/search/',
  wiby: 'https://wiby.me/json/',
};
const clean = (value, cap) => typeof value === 'string'
  ? value.slice(0, cap * 5).replace(/<[^<>]*>/g, ' ').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, cap) : '';
const fold = value => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
const stopWords = new Set('with this for the of and or how what where can does to from on in is it which who when why you find search best'.split(' '));

// Results are untrusted links. Keep the original HTTPS destination and
// rank exact title/domain matches ahead of a passing mention in a snippet.
export function webMatches(query, provider, payload, ownHost) {
  const items = provider === 'mwmbl' ? payload?.results : payload;
  if (!Array.isArray(items)) throw new Error('Invalid search response');
  const phrase = fold(query);
  const words = phrase.match(/[\p{L}\p{N}]+/gu) || [];
  const terms = [...new Set(words.filter(word => !stopWords.has(word)))].slice(0, 18);
  const ranked = [];
  for (const [index, item] of items.slice(0, 150).entries()) {
    const secondary = provider === 'wiby';
    const address = secondary ? item?.URL : item?.url;
    const url = typeof address === 'string' && /^https:\/\//i.test(address) && publicAddress(address);
    const title = clean(secondary ? item?.Title : item?.title, 180);
    const snippet = clean(secondary ? item?.Snippet || item?.Description : item?.content, 380);
    if (!url || url.hostname === ownHost || !title) continue;
    const name = fold(title);
    const host = url.hostname.replace(/^www\./, '');
    const heading = name + ' ' + host;
    const body = fold(snippet);
    const titles = terms.filter(word => heading.includes(word)).length;
    const hits = terms.filter(word => heading.includes(word) || body.includes(word)).length;
    if ((terms.length && !hits) || (secondary && hits < Math.ceil(terms.length * 0.6))) continue;
    const score = (name === phrase || host.split('.')[0] === phrase ? 14 : name.includes(phrase) ? 6 : 0)
      + (terms.length ? (titles * 5 + hits * 7) / terms.length : 0) + 6 / Math.sqrt(index + 1);
    ranked.push({ title, snippet, url: url.href, host, score });
  }
  const seen = new Set();
  const counts = new Map();
  const results = [];
  for (const { title, snippet, url, host } of ranked.sort((a, b) => b.score - a.score)) {
    const key = url.split('#')[0].replace(/\/$/, '');
    if (seen.has(key) || counts.get(host) >= 3) continue;
    seen.add(key);
    counts.set(host, (counts.get(host) || 0) + 1);
    results.push({ title, snippet, url });
    if (results.length === 12) break;
  }
  return results;
}

async function readIndex(response) {
  const limit = 384 * 1024;
  if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('application/json') ||
      Number(response.headers.get('content-length')) > limit || !response.body?.getReader) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Unreadable response');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new Error('Oversize response');
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createSearchHandler({ fetchIndex = globalThis.fetch, now = Date.now, deadline = 3600 } = {}) {
  // Never send cookies or keys. Anonymous Mwmbl has a one-request-per-second
  // limit. Respect Retry-After independently for both public indexes.
  const readyAt = { mwmbl: 0, wiby: 0 };
  return publicPost(async (body, response, { signal, ownHost }) => {
    const query = publicSearchText(body.query);
    if (!query || Object.keys(body).length !== 1) {
      return sendJSON(response, 400, { error: 'Enter a public search without private details.' });
    }
    let issue = '';
    for (const [provider, endpoint] of Object.entries(services)) {
      signal.throwIfAborted();
      const gap = readyAt[provider] - now();
      if (gap > 0 && gap <= 1000) await wait(gap, undefined, { signal });
      const nowMs = now();
      if (readyAt[provider] > nowMs) { issue ||= 'busy'; continue; }
      const url = new URL(endpoint);
      url.searchParams.set('q', query);
      if (provider === 'mwmbl') readyAt.mwmbl = nowMs + 1000;
      const timeout = AbortSignal.timeout(provider === 'mwmbl' ? deadline : Math.min(deadline, 2200));
      try {
        const result = await fetchIndex(url, {
          signal: AbortSignal.any([signal, timeout]), redirect: 'error', credentials: 'omit', cache: 'no-store',
          headers: { Accept: 'application/json', 'User-Agent': 'OrbitBrowser/1.0 (https://orbitcloudbrowser.vercel.app/)' },
        });
        if ([401, 403, 451].includes(result.status)) {
          await result.body?.cancel().catch(() => {});
          return sendJSON(response, 403, { reason: 'restricted' });
        }
        if (result.status === 429) {
          const header = result.headers.get('retry-after') || '';
          const until = /^\d+$/.test(header) ? now() + Number(header) * 1000 : Date.parse(header);
          readyAt[provider] = Number.isFinite(until) && until > now() ? until : now() + 60000;
          await result.body?.cancel().catch(() => {});
          issue = 'busy';
          continue;
        }
        const payload = await readIndex(result);
        signal.throwIfAborted();
        timeout.throwIfAborted();
        const results = webMatches(query, provider, payload, ownHost);
        if (results.length) return sendJSON(response, 200, { provider, results });
      } catch {
        signal.throwIfAborted();
        issue ||= timeout.aborted ? 'timeout' : 'network';
      }
    }
    if (issue) return sendJSON(response, issue === 'busy' ? 429 : issue === 'timeout' ? 504 : 502, { reason: issue });
    sendJSON(response, 200, { results: [] });
  }, { timeout: 7200, limit: 30 });
}

export default createSearchHandler();
