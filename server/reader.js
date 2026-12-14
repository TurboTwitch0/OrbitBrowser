import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Parser } from 'htmlparser2';
import { publicAddress } from '../src/state.js';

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
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function connect(url, peer, signal) {
  // Dial the validated numerical peer once. Keep the original TLS name and HTTP virtual host.
  return new Promise((resolve, reject) => {
    const upstream = request({
      hostname: peer.address, family: peer.family, port: 443, servername: url.hostname,
      path: url.pathname + url.search, signal, agent: false, maxHeaderSize: 32768,
      headers: {
        Host: url.hostname, Accept: 'text/html, application/xhtml+xml, text/plain',
        'Accept-Encoding': 'identity', 'User-Agent': 'OrbitBrowser/1.0 (public reader; https://orbitcloudbrowser.vercel.app/)',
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

export function extractReaderText(html) {
  const paragraphs = [];
  let title = '';
  let description = '';
  let text = '';
  let depth = 0;
  let hiddenAt = 0;
  let mainAt = 0;
  let bodyAt = 0;
  let mediaWiki = false;
  let inTitle = false;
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
          ['navigation', 'banner', 'complementary', 'menu', 'menubar'].includes(attrs.role) ||
          mediaWiki && (wikiFurniture.test(attrs.class) || ['figure', 'figcaption'].includes(name))) {
        hiddenAt = depth;
        return;
      }
      if (blocks.has(name)) flush();
      if (!bodyAt && (attrs.id === 'mw-content-text' || attrs.itemprop === 'articleBody')) bodyAt = depth;
      if (name === 'title') inTitle = true;
      if (name === 'meta' && (attrs.name === 'description' || attrs.property === 'og:description')) {
        description ||= clean(attrs.content || '').slice(0, 600);
      }
      if (!mainAt && (name === 'article' || name === 'main' || attrs.role === 'main')) mainAt = depth;
    },
    ontext(value) {
      if (hiddenAt) return;
      if (inTitle) {
        if (title.length < 400) title += value;
      } else if (text.length < 20000) text += value;
      else if (value.trim()) truncated = true;
    },
    onclosetag(name) {
      if (!hiddenAt && blocks.has(name)) flush();
      if (hiddenAt === depth) hiddenAt = 0;
      if (bodyAt === depth) bodyAt = 0;
      if (mainAt === depth) mainAt = 0;
      if (name === 'title') inTitle = false;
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
  if (!unique.size && description) unique.add(description);
  return { title: clean(title).slice(0, 180), paragraphs: [...unique], truncated };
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

async function readDocument(response, signal) {
  const type = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!['text/plain', 'text/html', 'application/xhtml+xml'].includes(type) ||
      /attachment/i.test(response.headers['content-disposition'] || '') ||
      !['identity', undefined].includes(response.headers['content-encoding'])) {
    throw new ReaderError(415, 'This file format cannot be displayed in Reader View.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    signal.throwIfAborted();
    const remaining = maxBytes - size;
    chunks.push(chunk.subarray(0, remaining));
    size += chunk.length;
    if (size >= maxBytes) break;
  }
  const body = Buffer.concat(chunks).toString('utf8');
  const plain = type === 'text/plain' ? clean(body) : null;
  const document = plain === null ? extractReaderText(body) : {
    title: '', paragraphs: [plain.slice(0, maxCharacters)].filter(Boolean), truncated: plain.length > maxCharacters,
  };
  return { ...document, truncated: size >= maxBytes || document.truncated, blockedBy: framePolicy(response.headers) };
}

export async function readPublicPage(value, {
  signal = AbortSignal.timeout(9000), resolve = lookup, open = connect, ownHost,
} = {}) {
  let destination = value;
  const seen = new Set();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    signal.throwIfAborted();
    const url = publicAddress(destination);
    if (!url || url.hostname === ownHost) throw new ReaderError(400, 'Enter a public HTTPS website address.');
    url.hash = '';
    if (seen.has(url.href)) break;
    seen.add(url.href);
    const answers = await resolve(url.hostname, { all: true, verbatim: true });
    signal.throwIfAborted();
    if (!answers.length || !answers.every(publicRecord)) {
      throw new ReaderError(403, 'This address is unavailable to the public reader.');
    }
    const peer = answers.find(record => record.family === 4) ?? answers[0];
    const response = await open(url, peer, signal);
    try {
      signal.throwIfAborted();
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        const next = response.headers.location;
        if (!next || /[\p{Cc}\\]/u.test(next)) break;
        destination = new URL(next, url).href;
        continue;
      }
      if (response.statusCode !== 200) {
        throw new ReaderError(502, 'The site did not return a readable page. It may require sign-in or verification.');
      }
      return { url: url.href, ...await readDocument(response, signal) };
    } finally {
      response.destroy();
    }
  }
  throw new ReaderError(502, 'The site redirected too many times.');
}
