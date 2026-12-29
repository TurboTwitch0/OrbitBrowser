import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { Parser } from 'htmlparser2';
import { publicAddress } from '../src/state.js';
import { supportedVideoType } from '../src/video.js';
import { readerLinks } from '../src/reader-links.js';

const maxBytes = 1_200_000;
const maxRedirects = 4;
const maxCharacters = 24_000;
const maxWikiCharacters = 48_000;
const maxParagraphs = 90;
const excluded = new BlockList();
const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');

// Public names can resolve to special-use networks, including cloud service addresses.
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) excluded.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['2620:4f:8000::', 48], ['3fff::', 20],
]) excluded.addSubnet(address, prefix, 'ipv6');

function publicRecord({ address, family }) {
  if (isIP(address) !== family) return false;
  if (family === 4) return !excluded.check(address);
  return family === 6 && globalIPv6.check(address, 'ipv6') && !excluded.check(address, 'ipv6');
}

export class ReaderError extends Error {
  constructor(status, message, reason = 'unavailable') {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

// Map an upstream HTTP status to a plain explanation the reader UI can show.
export function statusError(statusCode) {
  if (statusCode === 401 || statusCode === 403) {
    return new ReaderError(502, 'This page needs sign-in or blocks automated reading. Open it on your device instead.', 'signin');
  }
  if (statusCode === 404 || statusCode === 410) {
    return new ReaderError(502, 'This page was not found on this site.', 'notfound');
  }
  if (statusCode === 429) {
    return new ReaderError(502, 'This site is limiting requests right now. Try again in a moment.', 'ratelimit');
  }
  if (statusCode >= 500) return new ReaderError(502, 'This site is having trouble right now. Try again later.', 'server');
  return new ReaderError(502, 'The site did not return a readable page. It may require sign-in or verification.', 'refused');
}

function connect(url, peer, signal) {
  // Dial the validated numerical peer once. Keep the original TLS name and HTTP virtual host.
  return new Promise((resolve, reject) => {
    const upstream = request({
      hostname: peer.address, family: peer.family, port: 443, servername: url.hostname,
      path: url.pathname + url.search, signal, agent: false, maxHeaderSize: 32768,
      headers: {
        Host: url.hostname, Accept: 'text/html, application/xhtml+xml, text/plain, video/webm;q=0.8, video/mp4;q=0.8, video/ogg;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br', 'User-Agent': 'OrbitBrowser/1.0 (public reader; https://orbitcloudbrowser.vercel.app/)',
      },
    }, resolve);
    upstream.once('error', reject);
    upstream.end();
  });
}

const omitTags = new Set('nav footer aside form button select textarea dialog canvas video audio script style template iframe noscript svg object'.split(' '));
const blocks = new Set('h1 h2 h3 h4 h5 h6 p div br section li pre blockquote main article tr header figure figcaption dd dt hr'.split(' '));
const wikiFurniture = /(?:^|\s)(?:vector-menu|mw-portlet|mw-indicators|mw-editsection|mw-references-wrap|mw-collapsible-toggle|infobox|navbox|sidebar|shortdescription|hatnote|reference|reflist|metadata|thumb|toc|ambox)(?=\s|$)/i;
const clean = text => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
// Cookie notices and sign-up prompts repeat on many news sites and are not article text.
const furniture = /(?:^|[\s_-])(?:cookie[-_ ]?(?:banner|notice|consent|policy)|consent[-_ ]?(?:banner|dialog|wall)|gdpr[-_ ]?(?:banner|notice)|newsletter[-_ ]?(?:signup|promo|banner)|subscribe[-_ ]?(?:promo|banner))(?:$|[\s_-])/i;
// Match whole class tokens only. A subclass such as "vector-feature-toc" is not a table of contents.
const contentsClasses = new Set(['toc', 'table-of-contents', 'region-contents', 'contents-heading', 'toc-numbered-mark', 'nav-panel']);
const isContents = attrs => contentsClasses.has(String(attrs.id || '').toLowerCase()) ||
  String(attrs.class || '').toLowerCase().split(/\s+/).some(name => contentsClasses.has(name));
const appShell = /(?:id=["'](?:root|app|__next|__nuxt|main-app)["']|__NEXT_DATA__|__NUXT__|data-reactroot|window\.__[A-Z_]+__)/i;

export function extractReaderText(html, address, ownHost) {
  const paragraphs = [];
  const source = publicAddress(address);
  const candidates = { article: [], main: [], other: [] };
  let anchor;
  let base = source;
  let baseSpecified = false;
  function collectLink() {
    const { href, label, group } = anchor;
    anchor = null;
    if (!label.trim() || group.length >= 80) return;
    try {
      // A cross-site base can silently change the destination of every
      // relative link. In that case only keep explicitly absolute links.
      const url = new URL(href, base || undefined);
      if (url.protocol === 'https:') group.push({ url: url.href, title: label });
    } catch { /* Skip invalid anchors without losing the article. */ }
  }
  let title = '';
  let ogTitle = '';
  let heading = '';
  let description = '';
  let text = '';
  let depth = 0;
  let hiddenAt = 0;
  let mainAt = 0;
  let bodyAt = 0;
  let mediaWiki = false;
  let inTitle = false;
  let inHeading = false;
  let truncated = false;
  let total = 0;
  function flush() {
    const paragraph = clean(text);
    text = '';
    if (paragraph.length < 2) return;
    if (total > 120000 || paragraphs.length >= 2400) {
      truncated = true;
      return;
    }
    total += paragraph.length;
    paragraphs.push({ paragraph, main: Boolean(mainAt), article: Boolean(bodyAt) });
  }
  const parser = new Parser({
    onopentag(name, attrs) {
      depth++;
      if (hiddenAt) return;
      if (attrs.id === 'mw-content-text' || attrs.id === 'content' && /\bmw-body\b/.test(attrs.class)) mediaWiki = true;
      if (omitTags.has(name) || 'hidden' in attrs || attrs['aria-hidden'] === 'true' ||
          /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attrs.style || '') ||
          ['navigation', 'banner', 'complementary', 'menu', 'menubar'].includes(attrs.role) ||
          furniture.test((attrs.id || '') + ' ' + (attrs.class || '')) || isContents(attrs) ||
          mediaWiki && (wikiFurniture.test(attrs.class) || ['figure', 'figcaption'].includes(name))) {
        hiddenAt = depth;
        return;
      }
      if (blocks.has(name)) flush();
      if (source && name === 'base' && !baseSpecified && attrs.href) {
        baseSpecified = true;
        try {
          const candidate = publicAddress(new URL(attrs.href, source).href);
          base = candidate?.origin === source.origin ? candidate : null;
        } catch { base = null; }
      }
      if (source && name === 'a' && !anchor && !('download' in attrs)) {
        const href = attrs.href?.trim();
        if (href && href.length <= 2048 && !href.startsWith('#') && !/[\p{Cc}\p{Cf}\\]/u.test(href)) {
          anchor = { depth, href, label: '', group: bodyAt ? candidates.article : mainAt ? candidates.main : candidates.other };
        }
      }
      if (!bodyAt && (attrs.id === 'mw-content-text' || attrs.itemprop === 'articleBody')) bodyAt = depth;
      if (name === 'title') inTitle = true;
      if (name === 'h1') inHeading = true;
      if (name === 'meta' && (attrs.name === 'description' || attrs.property === 'og:description')) {
        description ||= clean(attrs.content || '').slice(0, 600);
      }
      if (name === 'meta' && (attrs.property === 'og:title' || attrs.name === 'twitter:title')) {
        ogTitle ||= clean(attrs.content || '').slice(0, 180);
      }
      if (!mainAt && (name === 'article' || name === 'main' || attrs.role === 'main')) mainAt = depth;
    },
    ontext(value) {
      if (hiddenAt) return;
      if (anchor && anchor.label.length < 320) anchor.label += value.slice(0, 320 - anchor.label.length);
      if (inTitle) {
        if (title.length < 400) title += value;
      } else {
        if (inHeading && heading.length < 200) heading += value;
        if (text.length < 20000) text += value;
        else if (value.trim()) truncated = true;
      }
    },
    onclosetag(name) {
      if (anchor?.depth === depth) collectLink();
      if (!hiddenAt && blocks.has(name)) flush();
      if (hiddenAt === depth) hiddenAt = 0;
      if (bodyAt === depth) bodyAt = 0;
      if (mainAt === depth) mainAt = 0;
      if (name === 'title') inTitle = false;
      if (name === 'h1') inHeading = false;
      depth--;
    },
  });
  parser.end(html);
  flush();
  const preferArticle = paragraphs.some(item => item.article && item.paragraph.length > 40);
  const preferMain = paragraphs.some(item => item.main && item.paragraph.length > 40);
  const unique = new Set();
  // On MediaWiki pages even the <main> region can contain hundreds of links
  // before the article. Reserve the bounded reading budget for the prose.
  let remaining = mediaWiki && preferArticle ? maxWikiCharacters : maxCharacters;
  for (const { paragraph, main, article } of paragraphs) {
    if ((preferArticle ? !article : preferMain && !main) || paragraph.length < 12 || unique.has(paragraph)) continue;
    if (!remaining || unique.size === maxParagraphs) {
      truncated = true;
      break;
    }
    const snippet = paragraph.slice(0, remaining);
    unique.add(snippet);
    remaining -= snippet.length;
    if (snippet.length < paragraph.length) {
      truncated = true;
      break;
    }
  }
  // Some interactive sites return only legal/navigation links to a text
  // reader. Those are not the requested content, even when joined into one
  // long paragraph. Prefer the site's own description when it has one.
  if (unique.size && unique.size <= 4 && /<script\b/i.test(html)) {
    const sample = [...unique].join(' ');
    if (sample.length <= 450 && /privacy/i.test(sample) && /terms|copyright/i.test(sample)
        && /advertising|advertise|business solutions|©/i.test(sample) && !/[.!?]\s+\p{Lu}/u.test(sample)) unique.clear();
  }
  const descriptionOnly = !unique.size && Boolean(description);
  if (descriptionOnly) unique.add(description);
  const requiresJavaScript = !unique.size && (appShell.test(html) || /<script\b/i.test(html));
  // Index pages often have no main element. Put story titles ahead of short
  // menus, bylines and timestamps while preserving the order of the stories.
  const headline = item => Number(item.title.trim().length >= 18 && /\S\s+\S/.test(item.title));
  candidates.other.sort((a, b) => headline(b) - headline(a));
  const links = source ? readerLinks([...candidates.article, ...candidates.main, ...candidates.other], source, ownHost) : [];
  return {
    title: clean(title || ogTitle || heading).slice(0, 180), paragraphs: [...unique], truncated,
    ...(links.length && { links }),
    requiresJavaScript, ...(descriptionOnly && { descriptionOnly: true }),
  };
}

function framePolicy(headers) {
  if (headers['x-frame-options']) return 'x-frame-options';
  const policies = String(headers['content-security-policy'] ?? '').split(/[,;]/);
  for (const policy of policies) {
    const [name, ...values] = policy.trim().toLowerCase().split(/\s+/);
    // Treat an explicit ancestor allowlist conservatively. A cross-origin iframe's load
    // event alone cannot tell the viewer whether the browser showed a blocked page.
    if (name === 'frame-ancestors' && !values.includes('*') && !values.includes('https:')) return 'frame-ancestors';
  }
  return null;
}

function decoderFor(encoding) {
  if (!encoding || encoding === 'identity') return null;
  if (encoding === 'gzip' || encoding === 'x-gzip') return createGunzip();
  if (encoding === 'deflate') return createInflate();
  if (encoding === 'br') return createBrotliDecompress();
  return undefined;
}

async function readDocument(response, signal, address, ownHost) {
  const type = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const attachment = /attachment/i.test(response.headers['content-disposition'] || '');
  // Stop after the headers. Reader never proxies or buffers a video. The
  // browser must still be able to play the file directly with anonymous CORS.
  if (supportedVideoType(type) && !attachment && !framePolicy(response.headers)) {
    return { mediaType: type, title: '', paragraphs: [], truncated: false, blockedBy: null };
  }
  if (!['text/plain', 'text/html', 'application/xhtml+xml'].includes(type) || attachment) {
    throw new ReaderError(415, 'This file format cannot be displayed in Reader View.', 'format');
  }
  const encoding = String(response.headers['content-encoding'] || 'identity').split(',')[0].trim().toLowerCase();
  const decoder = decoderFor(encoding);
  if (decoder === undefined) throw new ReaderError(415, 'This file format cannot be displayed in Reader View.', 'format');
  const source = decoder ? response.pipe(decoder) : response;
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of source) {
      signal.throwIfAborted();
      const remaining = maxBytes - size;
      chunks.push(chunk.subarray(0, remaining));
      size += chunk.length;
      if (size >= maxBytes) break;
    }
  } catch (error) {
    if (signal.aborted) throw error;
    const damaged = decoder && typeof error.code === 'string' && error.code.startsWith('Z_');
    throw new ReaderError(502, damaged ? 'The site sent a damaged compressed page.'
      : 'The connection to the site ended before the page arrived.', damaged ? 'damaged' : 'network');
  } finally {
    if (decoder) source.destroy();
  }
  const body = Buffer.concat(chunks).toString('utf8');
  const plain = type === 'text/plain' ? clean(body) : null;
  const document = plain === null ? extractReaderText(body, address, ownHost) : {
    title: '', paragraphs: [plain.slice(0, maxCharacters)].filter(Boolean), truncated: plain.length > maxCharacters,
    requiresJavaScript: false,
  };
  return { ...document, truncated: size >= maxBytes || document.truncated, blockedBy: framePolicy(response.headers) };
}

export async function readPublicPage(value, {
  signal = AbortSignal.timeout(18000), resolve = lookup, open = connect, ownHost,
} = {}) {
  let destination = value;
  let previous = null;
  const first = publicAddress(destination);
  const seen = new Set();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    signal.throwIfAborted();
    const url = publicAddress(destination);
    if (!url || url.hostname === ownHost) {
      if (previous) {
        const insecure = /^http:\/\//i.test(destination);
        throw new ReaderError(400, insecure
          ? 'This site redirected to an insecure address, so Orbit stopped.'
          : 'This site redirected to an address Orbit cannot open.', 'redirect');
      }
      throw new ReaderError(400, 'Enter a public HTTPS website address.', 'address');
    }
    url.hash = '';
    if (seen.has(url.href)) throw new ReaderError(502, 'The site redirected in a loop.', 'redirect');
    seen.add(url.href);
    let answers;
    try {
      answers = await resolve(url.hostname, { all: true, verbatim: true });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new ReaderError(502, 'This site address could not be found. Check the address and try again.', 'dns');
    }
    signal.throwIfAborted();
    if (!answers.length || !answers.every(publicRecord)) {
      throw new ReaderError(403, 'This address is unavailable to the public reader.', 'private');
    }
    const peer = answers.find(record => record.family === 4) ?? answers[0];
    let response;
    try {
      response = await open(url, peer, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      throw new ReaderError(502, 'The site closed the connection before it sent the page. Try again.', 'network');
    }
    try {
      signal.throwIfAborted();
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        const next = response.headers.location;
        if (!next || /[\p{Cc}\\]/u.test(next)) {
          throw new ReaderError(502, 'The site sent an incomplete redirect.', 'redirect');
        }
        try {
          previous = url.href;
          destination = new URL(next, url).href;
        } catch {
          throw new ReaderError(502, 'The site sent an invalid redirect.', 'redirect');
        }
        continue;
      }
      if (response.statusCode !== 200) throw statusError(response.statusCode);
      const document = await readDocument(response, signal, url.href, ownHost);
      return { url: url.href, redirected: Boolean(first && url.href !== first.href), ...document };
    } finally {
      response.destroy();
    }
  }
  throw new ReaderError(502, 'The site redirected too many times.', 'redirect');
}
