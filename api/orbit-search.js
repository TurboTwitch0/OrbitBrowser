import { setTimeout as wait } from 'node:timers/promises';
import { decodeHTMLStrict } from 'entities';
import { publicPost, sendJSON } from '../server/requests.js';
import { publicAddress } from '../src/state.js';
import { publicSearchText } from '../src/search-request.js';

export const config = { api: { bodyParser: { sizeLimit: '8kb' } } };

const services = {
  mwmbl: 'https://api.mwmbl.org/api/v2/search/',
  wiby: 'https://wiby.me/json/',
};
// Indexes may escape punctuation and accented words. Decode complete
// entities once before ranking and display. Never decode a destination URL.
function clean(value, cap) {
  if (typeof value !== 'string') return '';
  return decodeHTMLStrict(value.slice(0, cap * 5)).replace(/<[a-z!/?][^<>]*>/gi, ' ')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, cap);
}
const fold = value => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
const stopWords = new Set('a an with this for the of and or how what where can does do will to from on in is it which who when why you find search best'.split(' '));
const tokens = text => text.match(/[\p{L}\p{N}]+(?:\+\+|#)?/gu) || [];

// "rain" is not a match for "Ukraine", nor "AI" for "mail". Keep phrases
// searchable in scripts which commonly omit spaces between words.
function hasTerm(text) {
  const words = new Set(tokens(text));
  return term => words.has(term) || (term.length > 2 && (words.has(term + 's') ||
    term.endsWith('s') && words.has(term.slice(0, -1)))) ||
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(term) && text.includes(term);
}

// Preserve the verb's meaning when the index treats a question as a loose
// bag of words. Keep quoted searches and the user's original URL intact.
function indexTopic(query) {
  const repair = /^how (?:to|do i|can i) (?:fix|repair) (?:(?:a|an|my|the) )?([\p{L}\p{N} -]{2,90})[?!.]*$/iu.exec(query);
  if (repair) return repair[1].trim() + ' repair';
  const rain = /^(?:will it (?:rain|snow)|is it (?:raining|snowing)|will there be (?:rain|snow)) (?:in|near) ([\p{L} ,'-]{2,65}?)(?: today| tomorrow| tonight)?[?!.]*$/iu.exec(query);
  if (rain) return rain[1].trim() + ' weather forecast';
  const nearby = /^(?:where (?:is|are) (?:the )?|find (?:the )?)nearest ([\p{L} -]{2,60})[?!.]*$/iu.exec(query);
  if (nearby) return nearby[1].trim() + ' near me';
  const price = /^what(?:'s| is) the (?:current )?price of ([\p{L}\p{N} -]{2,55}?)( today| now)?[?!.]*$/iu.exec(query);
  if (price) return price[1].trim() + ' price' + (price[2] || '');
  const news = /^what(?:'s| is) the (latest [\p{L}\p{N} -]{2,60} news)[?!.]*$/iu.exec(query);
  if (news) return news[1];
  const forecast = /^(?:what(?:'s| is) (?:the )?)?(?:weather|forecast)(?: in| for)? ([\p{L} ,'-]{2,65})[?!.]*$/iu.exec(query);
  return forecast ? forecast[1].trim() + ' weather forecast' : query;
}

// Results are untrusted links. Keep the original HTTPS destination and
// rank exact title/domain matches ahead of a passing mention in a snippet.
export function webMatches(query, provider, payload, ownHost) {
  const items = provider === 'mwmbl' ? payload?.results : payload;
  if (!Array.isArray(items)) throw new Error('Invalid search response');
  const phrase = fold(query);
  const words = tokens(phrase);
  const domainTerm = words.join('');
  const terms = [...new Set(words.filter(word => !stopWords.has(word)))].slice(0, 18);
  const ranked = [];
  for (const [index, item] of items.slice(0, 150).entries()) {
    const secondary = provider === 'wiby';
    const address = secondary ? item?.URL : item?.url;
    const url = typeof address === 'string' && /^https:\/\//i.test(address) && publicAddress(address);
    const title = clean(secondary ? item?.Title : item?.title, 180);
    if (!url || url.hostname === ownHost || !title) continue;
    const name = fold(title);
    const host = url.hostname.replace(/^www\./, '');
    const description = clean(secondary ? item?.Snippet || item?.Description : item?.content, 380);
    // Some indexes quote the account menu instead of the repository.
    const snippet = host === 'github.com' && /^Saved searches Use saved searches\b/i.test(description) ? '' : description;
    const exactDomain = host.split('.')[0] === domainTerm;
    const inTitle = hasTerm(name + ' ' + host);
    const inBody = hasTerm(fold(snippet));
    const titles = exactDomain ? terms.length : terms.filter(inTitle).length;
    const hits = exactDomain ? terms.length : titles + terms.filter(word => !inTitle(word) && inBody(word)).length;
    if ((terms.length && !hits) || (secondary && hits < Math.ceil(terms.length * 0.6))) continue;
    const profile = /^(?:github\.com|twitter\.com|x\.com|instagram\.com)$/.test(host) &&
      /^\/[^/]+\/?$/.test(url.pathname) && !phrase.includes(host.split('.')[0]);
    const score = (exactDomain ? 17 : name === phrase ? 12 : name.includes(phrase) ? 6 : 0)
      - (profile ? 13 : 0)
      + (terms.length ? (titles * 5 + hits * 7) / terms.length : 0) + 6 / Math.sqrt(index + 1);
    ranked.push({ title, snippet, url: url.href, host, score, hits });
  }
  const seen = new Set();
  const counts = new Map();
  const results = [];
  const best = Math.max(0, ...ranked.map(item => item.hits));
  for (const { title, snippet, url, host, hits } of ranked.sort((a, b) => b.score - a.score)) {
    if (hits < Math.ceil(best * 0.7)) continue;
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
  const decoder = new TextDecoder('utf-8', { fatal: true });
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
    const topic = indexTopic(query);
    for (const [provider, endpoint] of Object.entries(services)) {
      signal.throwIfAborted();
      const gap = readyAt[provider] - now();
      if (gap > 0 && gap <= 1000) await wait(gap, undefined, { signal });
      const nowMs = now();
      if (readyAt[provider] > nowMs) { issue ||= 'busy'; continue; }
      const url = new URL(endpoint);
      url.searchParams.set('q', topic);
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
        const results = webMatches(topic, provider, payload, ownHost);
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
