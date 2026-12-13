import { publicPost, sendJSON } from '../server/requests.js';
import { readReferenceJSON } from '../src/turbo-search.js';

export const config = { api: { bodyParser: { sizeLimit: '8kb' } } };

const feed = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const dictionary = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
const clean = text => typeof text === 'string' ? text.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : '';

async function retrieve(url, accept, signal) {
  const response = await fetch(url, {
    signal, redirect: 'error', credentials: 'omit',
    headers: { Accept: accept, 'User-Agent': 'OrbitBrowser/1.0 (+https://orbitcloudbrowser.vercel.app/)' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  return response;
}

export function parseRates(xml) {
  const date = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  if (!date || !Number.isFinite(Date.parse(date))) return null;
  const rates = { EUR: 1 };
  for (const [, code, value] of xml.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]/g)) {
    if (code !== 'EUR' && Number(value) > 0 && Number(value) < 1e9) rates[code] = Number(value);
  }
  return rates.USD && rates.GBP && rates.JPY ? { date, rates } : null;
}

async function dailyRates(signal) {
  const response = await retrieve(feed, 'application/xml, text/xml', signal);
  if (!response?.body) return null;
  let size = 0;
  const parts = [];
  for await (const bytes of response.body) {
    size += bytes.length;
    if (size > 32 * 1024) throw new Error('Oversize exchange reference.');
    parts.push(bytes);
  }
  return parseRates(Buffer.concat(parts).toString('utf8'));
}

async function definition(word, signal) {
  const response = await retrieve(dictionary + encodeURIComponent(word), 'application/json', signal);
  if (!response?.headers.get('content-type')?.includes('json')) return null;
  const entries = await readReferenceJSON(response, signal);
  if (!Array.isArray(entries)) return null;
  const entry = entries.find(item => clean(item?.word).toLowerCase() === word);
  if (!Array.isArray(entry?.meanings)) return null;
  const meanings = entry.meanings.flatMap(meaning => Array.isArray(meaning?.definitions)
    ? meaning.definitions.map(item => ({ part: clean(meaning.partOfSpeech).slice(0, 25), text: clean(item?.definition) })) : []);
  return meanings.find(item => item.text.length > 2 && item.text.length <= 350) || null;
}

// Only a fixed feed or one dictionary word can leave the server. Currency amounts
// and the rest of the input stay in the client.
export function createInstantHandler({ rates = dailyRates, lookup = definition } = {}) {
  let cached;
  return publicPost(async (body, response, { signal }) => {
    const fields = Object.keys(body).length;
    if (body.kind === 'rates' && fields === 1) {
      if (!cached || cached.expires < Date.now()) {
        const data = await rates(signal);
        if (!data) return sendJSON(response, 503, { error: 'The daily reference rates are unavailable.' });
        cached = { data, expires: Date.now() + 60 * 60 * 1000 };
      }
      return sendJSON(response, 200, cached.data);
    }
    if (body.kind === 'definition' && fields === 2 && typeof body.word === 'string' && /^[a-z]{2,32}$/.test(body.word)) {
      const result = await lookup(body.word, signal);
      return sendJSON(response, 200, { definition: result });
    }
    return sendJSON(response, 400, { error: 'Choose the daily rates or one English word.' });
  }, { timeout: 3500, limit: 32 });
}

export default createInstantHandler();
