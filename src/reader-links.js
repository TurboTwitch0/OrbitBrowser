import { publicAddress } from './state.js';

// Revalidate on both sides of the Reader API. The client accepts absolute
// HTTPS URLs only. Resolving relative links is the parser's job.
export function readerLinks(rows, source, ownHost) {
  if (!Array.isArray(rows)) return [];
  const current = source.origin + source.pathname + source.search;
  const seen = new Set([current]);
  const links = [];
  for (const item of rows.slice(0, 240)) {
    if (typeof item?.title !== 'string' || typeof item.url !== 'string' || !/^https:\/\//i.test(item.url)) continue;
    const url = publicAddress(item.url);
    if (!url || url.hostname === ownHost ||
        /(?:^|[/?&=_-])(?:log[-_]?out|sign[-_]?out|unsubscribe|delete|remove|vote)(?:[/?&=._-]|$)/i.test(url.pathname + url.search)) continue;
    const key = url.origin + url.pathname + url.search;
    if (seen.has(key)) continue;
    const title = item.title.slice(0, 320).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 150);
    if (!title || !/\p{L}/u.test(title)) continue;
    links.push({ title, url: url.href });
    seen.add(key);
    if (links.length === 20) break;
  }
  return links;
}
