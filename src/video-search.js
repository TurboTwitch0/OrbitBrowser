import { publicAddress } from './state.js';
import { publicSearchText } from './search-request.js';
import { browsingEnabled } from './web-search.js';

// Only use public originals. Derive the credits page from the file path,
// never from a URL or markup supplied in a description.
export function commonsCredits(value) {
  const url = publicAddress(value);
  if (!url || url.hostname !== 'upload.wikimedia.org') return null;
  const name = /^\/wikipedia\/commons\/[a-f0-9]\/[a-f0-9]{2}\/([^/]+\.(?:webm|mp4))$/i.exec(url.pathname)?.[1];
  if (!name || /%(?:2f|5c|00|0d|0a)/i.test(name)) return null;
  return 'https://commons.wikimedia.org/wiki/File:' + name;
}

export function videoTopic(value) {
  const query = publicSearchText(value);
  if (!query || query.length > 240) return '';
  const topic = query.replace(/^(?:watch\s+)?(?:(?:youtube\s+)?videos?\s+(?:of|about|on|for)\s+|youtube(?:\s+videos?)?(?:\s+of|\s+about|\s+for)?\s+)/i, '')
    .replace(/\s+(?:(?:youtube\s+)?videos?|on youtube)$/i, '').trim();
  return publicSearchText(topic);
}

export function videoResults(data) {
  if (data?.error) throw Object.assign(new Error('Video search failed'), { code: data.error.code });
  const rows = data?.query?.pages;
  if (!rows && data?.batchcomplete === true) return [];
  if (!Array.isArray(rows) || rows.length > 10) throw new SyntaxError();
  const items = [];
  for (const row of rows) {
    const info = row?.imageinfo?.[0];
    if (row?.ns !== 6 || typeof row.title !== 'string' || !row.title.startsWith('File:') ||
        !['video/webm', 'video/mp4'].includes(info?.mime) || !Number.isSafeInteger(info.size) || info.size <= 0) continue;
    const url = publicAddress(info.url);
    if (!url || !/^https:\/\//i.test(info.url) || [...url.searchParams.keys()].some(key => !key.startsWith('utm_'))) continue;
    url.search = '';
    url.hash = '';
    const credits = commonsCredits(url.href);
    if (!credits || items.some(item => item.url === url.href)) continue;
    const title = row.title.slice(5).replace(/\.(?:mp4|webm)$/i, '').replace(/[_\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 180);
    if (!title) continue;
    const seconds = Number.isFinite(info.duration) && info.duration > 0 ? Math.ceil(info.duration) : null;
    items.push({ title, url: url.href, credits, mediaType: info.mime, size: info.size, seconds, index: Number(row.index) || 11 });
  }
  return items.sort((a, b) => a.index - b.index).slice(0, 6);
}

export async function findVideos(query, signal) {
  const topic = videoTopic(query);
  if (!topic || !browsingEnabled()) throw Object.assign(new Error('Search disabled'), { reason: 'privacy-disabled' });
  signal.throwIfAborted();
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  url.search = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: topic + ' filetype:video', gsrnamespace: '6', gsrlimit: '10',
    prop: 'imageinfo', iiprop: 'url|mime|size', format: 'json', formatversion: '2', origin: '*',
  });
  const response = await fetch(url.href, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
    headers: { 'Api-User-Agent': 'OrbitBrowser/0.1 (https://github.com/TurboTwitch0/OrbitBrowser)' },
  });
  if (!response.ok) throw Object.assign(new Error('Video search failed'), { status: response.status });
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json') || !response.body) throw new SyntaxError();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (text.length + value.length > 128000) throw new SyntaxError();
      text += value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  signal.throwIfAborted();
  return videoResults(JSON.parse(text));
}

export function videoProblem(error) {
  if (error.reason === 'privacy-disabled') return 'Online search is off in Privacy Center.';
  if (error.status === 429 || ['cirrussearch-too-busy-error', 'maxlag', 'ratelimited'].includes(error.code)) {
    return 'Wikimedia Commons is busy. Try again in a moment.';
  }
  if (error.name === 'TimeoutError') return 'The video search took too long.';
  if (error instanceof SyntaxError) return 'Wikimedia Commons returned an unreadable response.';
  return 'Couldn’t reach Wikimedia Commons. Try again or use the web results.';
}
