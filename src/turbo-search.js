const API_URL = 'https://en.wikipedia.org/w/api.php';
const RESULT_LIMIT = 5;
const RESPONSE_LIMIT = 256 * 1024;
const TIMEOUT_MS = 10000;
const CACHE_MS = 60000;
const cache = new Map();
const ignoredAnswerWords = new Set('about and are did does from had has have how its that the their them these they this was were what when where which who why with would'.split(' '));
const answerSentences = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;

export const REFERENCE_ATTRIBUTION = Object.freeze({
  name: 'Wikipedia',
  url: 'https://en.wikipedia.org/',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  notice: 'Excerpts from Wikipedia contributors, shortened for display. Follow each article link for its authors and history.',
  reuseUrl: 'https://en.wikipedia.org/wiki/Wikipedia:Reusing_Wikipedia_content',
  termsUrl: 'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use',
});

export class ReferenceSearchError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ReferenceSearchError';
    this.code = code;
  }
}

export function normalizeQuery(query) {
  if (typeof query !== 'string') throw new ReferenceSearchError('invalid-query', 'Enter a topic to search for.');
  if (query.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(query)) {
    throw new ReferenceSearchError('invalid-query', 'Use a short, plain-text topic to search for.');
  }
  const normalized = query.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (normalized.length > 200) throw new ReferenceSearchError('invalid-query', 'Keep the search topic to 200 characters or fewer.');
  const unpunctuated = normalized.replace(/[?？!.]+$/, '').trim();
  const question = /^(?:what (?:is|are)|who (?:is|was|are|were)|tell me about|define)\s+(.+)$/i.exec(unpunctuated);
  const process = /^how (?:do|does)\s+(.+?)\s+(?:happen|work|form)$/i.exec(unpunctuated);
  const topic = (question?.[1] || process?.[1] || unpunctuated).trim();
  // Remove only explicit question wrappers; never infer an unstated topic.
  return topic || normalized;
}

function plainText(value, limit) {
  // Extracts are requested as plaintext. Do not interpret this string as HTML;
  // the caller must render titles and excerpts with textContent/escaped text.
  const text = value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  let shortened = text.slice(0, limit - 1);
  const boundary = shortened.lastIndexOf(' ');
  if (boundary > limit * 0.7) shortened = shortened.slice(0, boundary);
  return `${shortened.trimEnd()}…`;
}

export async function readReferenceJSON(response, signal) {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength && Number(declaredLength) > RESPONSE_LIMIT) {
    throw new ReferenceSearchError('response-too-large', 'Wikipedia returned too much data. Try a more specific topic.');
  }
  let text;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parts = [];
    let bytes = 0;
    try {
      while (true) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > RESPONSE_LIMIT) {
          throw new ReferenceSearchError('response-too-large', 'Wikipedia returned too much data. Try a more specific topic.');
        }
        parts.push(decoder.decode(chunk.value, { stream: true }));
      }
      parts.push(decoder.decode());
      text = parts.join('');
    } finally {
      try { await reader.cancel(); } catch { /* A canceled network response is already closed. */ }
      reader.releaseLock();
    }
  } else {
    text = await response.text();
    if (new TextEncoder().encode(text).byteLength > RESPONSE_LIMIT) {
      throw new ReferenceSearchError('response-too-large', 'Wikipedia returned too much data. Try a more specific topic.');
    }
  }
  try { return JSON.parse(text); }
  catch { throw new ReferenceSearchError('invalid-response', 'Wikipedia returned an unreadable reply. Please try again.'); }
}

function extractResults(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ReferenceSearchError('invalid-response', 'Wikipedia returned an unexpected reply. Please try again.');
  }
  if (payload.error) throw new ReferenceSearchError('unavailable', 'Wikipedia could not complete this search. Please try again in a moment.');
  // MediaWiki omits query entirely when a generator search has no matches.
  if (payload.query === undefined && payload.batchcomplete === true) return [];
  const pages = payload.query?.pages;
  if (!Array.isArray(pages) || pages.length > 50) {
    throw new ReferenceSearchError('invalid-response', 'Wikipedia returned an unexpected result list. Please try again.');
  }
  const seen = new Set();
  const results = pages.map((page, order) => ({ page, order }))
    .sort((left, right) => (Number.isFinite(left.page?.index) ? left.page.index : left.order + 1) -
      (Number.isFinite(right.page?.index) ? right.page.index : right.order + 1))
    .flatMap(({ page }) => {
      if (!page || !Number.isSafeInteger(page.pageid) || page.pageid < 1 ||
          page.ns !== undefined && page.ns !== 0 || page.missing ||
          typeof page.title !== 'string' || page.extract !== undefined && typeof page.extract !== 'string') return [];
      const title = plainText(page.title, 300);
      if (!title || seen.has(page.pageid)) return [];
      seen.add(page.pageid);
      return [{ id: `wikipedia:${page.pageid}`, title,
        url: `https://en.wikipedia.org/?curid=${page.pageid}`,
        excerpt: plainText(page.extract || '', 500) }];
    });
  if (pages.length && !results.length) {
    throw new ReferenceSearchError('invalid-response', 'Wikipedia returned no usable article details. Please try another topic.');
  }
  return results.slice(0, RESULT_LIMIT);
}

function answerTerms(text) {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .filter(word => !ignoredAnswerWords.has(word)).map(word => word.replace(/s$/, '')));
}

/** Select a verbatim, attributable passage. Leave the source list alone when evidence is weak. */
export function bestReferencePassage(question, topic, references) {
  if (typeof question !== 'string' || !Array.isArray(references)) return null;
  const asked = answerTerms(question);
  const subject = answerTerms(typeof topic === 'string' ? topic : question);
  const query = question.trim();
  const definition = /^(?:what (?:is|are)|define)\b/i.test(query);
  const cue = /^when\b/i.test(query) ? /\b(?:\d{3,4}|century)\b/i
    : /^how (?:many|much|long|far|old)\b/i.test(query) ? /\d/
      : /^(?:why|what causes?)\b/i.test(query) ? /\b(?:because|caus\w*|due to|result\w*|lead\w* to|occurs? when|produced by|so that)\b/i
        : null;
  let best = null;
  let bestScore = 0;
  for (const [rank, source] of references.entries()) {
    if (typeof source?.title !== 'string' || typeof source.excerpt !== 'string' || !source.excerpt.trim()) continue;
    const sentences = answerSentences ? Array.from(answerSentences.segment(source.excerpt), part => part.segment.trim())
      : source.excerpt.split(/(?<=[.!?])\s+/).map(sentence => sentence.trim());
    const titleTerms = answerTerms(source.title);
    for (const [index, sentence] of sentences.entries()) {
      const quote = sentence.replace(/\p{Cf}+$/u, '').trimEnd();
      if (quote.length < 28 || quote.length > 320 || !/[.!?][”’"')\]]*$/.test(quote) || cue && !cue.test(quote)) continue;
      const terms = answerTerms(quote);
      const topicMatches = [...subject].filter(term => terms.has(term) || titleTerms.has(term)).length;
      if (!topicMatches) continue;
      const questionMatches = [...asked].filter(term => terms.has(term)).length;
      const definitionLead = definition && index === 0 && /\b(?:is|are|refers? to|means?)\b/i.test(quote) ? 2 : 0;
      const score = Math.min(topicMatches, 4) + questionMatches * 2 + definitionLead - rank * 0.45 - index * 0.18;
      if (score <= bestScore) continue;
      best = { source, quote };
      bestScore = score;
    }
  }
  return best;
}

/** Search Wikipedia introductions; this retrieves sources, not an AI answer. */
export async function searchReferences(query, { signal } = {}) {
  const normalized = normalizeQuery(query);
  if (signal?.aborted) throw new ReferenceSearchError('aborted', 'Reference search was canceled.');
  if (signal && (typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new ReferenceSearchError('invalid-query', 'Search cancellation needs a valid AbortSignal.');
  }
  if (!normalized) return [];
  const cached = cache.get(normalized);
  if (cached && cached.expires > Date.now()) return cached.results.map(result => ({ ...result }));
  if (cached) cache.delete(normalized);
  if (typeof globalThis.fetch !== 'function') throw new ReferenceSearchError('network', 'Reference search is not supported in this browser.');

  const url = new URL(API_URL);
  const params = {
    action: 'query', generator: 'search', gsrsearch: normalized, gsrnamespace: '0',
    gsrlimit: String(RESULT_LIMIT), prop: 'extracts|info', exintro: '1', explaintext: '1',
    exchars: '600', inprop: 'url', redirects: '1', format: 'json', formatversion: '2',
    origin: '*', maxlag: '5', maxage: '60', smaxage: '60',
  };
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT_MS);
  try {
    const response = await globalThis.fetch(url.href, {
      method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: controller.signal,
      headers: {
        Accept: 'application/json',
        // Official browser API etiquette: https://www.mediawiki.org/wiki/API:Etiquette
        'Api-User-Agent': 'OrbitBrowser/0.1 (https://github.com/TurboTwitch0/OrbitBrowser)',
      },
    });
    if (signal?.aborted || controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* No response text is exposed. */ }
      throw Object.assign(new ReferenceSearchError('unavailable', response.status === 429 || response.status === 503
        ? 'Reference search is busy. Please try again in a moment.'
        : 'Wikipedia reference search is unavailable from this connection. Please try again later.'), { status: response.status });
    }
    if (response.url) {
      const destination = new URL(response.url);
      if (destination.origin !== 'https://en.wikipedia.org' || destination.pathname !== '/w/api.php' || destination.username || destination.password) {
        throw new ReferenceSearchError('invalid-response', 'Reference search returned an unexpected destination.');
      }
    }
    if (!/^application\/(?:[\w.+-]+\+)?json\b/i.test(response.headers.get('content-type') || '')) {
      throw new ReferenceSearchError('invalid-response', 'Wikipedia returned an unreadable reply. Please try again.');
    }
    const results = extractResults(await readReferenceJSON(response, controller.signal));
    if (signal?.aborted || controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (cache.size >= 20) cache.delete(cache.keys().next().value);
    cache.set(normalized, { results, expires: Date.now() + CACHE_MS });
    return results.map(result => ({ ...result }));
  } catch (error) {
    if (timedOut) throw new ReferenceSearchError('timeout', 'Reference search took too long. Please try again.');
    if (signal?.aborted || controller.signal.aborted) throw new ReferenceSearchError('aborted', 'Reference search was canceled.');
    if (error instanceof ReferenceSearchError) throw error;
    if (error?.reason === 'privacy-disabled') throw error;
    throw new ReferenceSearchError('network', 'Could not reach Wikipedia. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
    controller.abort();
  }
}
