import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { extractReaderText, readPublicPage } from './reader.js';
import { currentSource, restoreDock } from '../src/browser-tabs.js';

const allowed = { address: '93.184.216.34', family: 4 };
const origin = 'https://www.mozilla.org/';
const resolve = async () => [allowed];

function reply({ headers = {}, body = '', statusCode = 200 } = {}) {
  return Object.assign(Readable.from([Buffer.isBuffer(body) ? body : Buffer.from(body)]), {
    statusCode, headers: { 'content-type': 'text/html', ...headers },
  });
}

const read = open => readPublicPage(origin, { resolve, open });

test('compressed public pages decode before extraction, and damaged streams fail clearly', async () => {
  const html = '<title>Compressed</title><main><p>A page sent with compression still reads well.</p></main>';
  for (const [encoding, bytes] of [['gzip', gzipSync(html)], ['br', brotliCompressSync(html)], ['identity', Buffer.from(html)]]) {
    const page = await read(async () => reply({ headers: { 'content-encoding': encoding }, body: bytes }));
    assert.deepEqual(page.paragraphs, ['A page sent with compression still reads well.'], encoding);
    assert.equal(page.title, 'Compressed');
  }
  await assert.rejects(read(async () => reply({ headers: { 'content-encoding': 'gzip' }, body: 'not gzip data' })),
    { status: 502, reason: 'damaged' });
  await assert.rejects(read(async () => reply({ headers: { 'content-encoding': 'zstd' }, body: 'text' })),
    { status: 415, reason: 'format' });
});

test('connection and lookup failures become plain explanations instead of raw system errors', async () => {
  await assert.rejects(read(async () => { throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }); }),
    { status: 502, reason: 'network' });
  await assert.rejects(readPublicPage(origin, {
    resolve: async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }); },
  }), { status: 502, reason: 'dns' });
});

test('upstream status codes become plain explanations with a stable reason', async () => {
  const cases = [
    [401, 'signin'], [403, 'signin'], [404, 'notfound'], [410, 'notfound'],
    [429, 'ratelimit'], [500, 'server'], [503, 'server'], [418, 'refused'],
  ];
  for (const [statusCode, reason] of cases) {
    await assert.rejects(read(async () => reply({ statusCode })), error => {
      assert.equal(error.status, 502);
      assert.equal(error.reason, reason);
      assert.ok(error.message.length > 20);
      return true;
    }, String(statusCode));
  }
});

test('redirects resolve to the final address and incomplete or looping hops are reported', async () => {
  let hop = 0;
  const final = await read(async () => {
    hop++;
    return hop === 1 ? reply({ statusCode: 302, headers: { location: '/final' } }) : reply({ body: '<p>Final page text.</p>' });
  });
  assert.equal(final.url, origin + 'final');
  assert.equal(final.redirected, true);
  assert.equal((await read(async () => reply({ body: '<p>Direct page text.</p>' }))).redirected, false);
  await assert.rejects(read(async () => reply({ statusCode: 302 })), { status: 502, reason: 'redirect' });
  await assert.rejects(read(async () => reply({ statusCode: 302, headers: { location: origin } })),
    { status: 502, reason: 'redirect', message: 'The site redirected in a loop.' });
  await assert.rejects(read(async () => reply({ statusCode: 301, headers: { location: 'http://mozilla.org/' } })),
    { status: 400, reason: 'redirect' });
});

test('pages that need JavaScript are labelled, and titles fall back to metadata or headings', async () => {
  const shell = await read(async () => reply({
    body: '<html><head><title>Console</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
  }));
  assert.deepEqual(shell.paragraphs, []);
  assert.equal(shell.requiresJavaScript, true);
  const labelled = await read(async () => reply({
    body: '<meta property="og:title" content="Metadata title"><div class="cookie-banner">We value your privacy.</div>' +
      '<main><h1>Heading title</h1><p>The real article starts here.</p></main>',
  }));
  assert.equal(labelled.title, 'Metadata title');
  assert.deepEqual(labelled.paragraphs, ['Heading title', 'The real article starts here.']);
  assert.equal(labelled.requiresJavaScript, false);
  assert.equal(extractReaderText('<main><h1>Only a heading</h1></main>').title, 'Only a heading');
});

test('a scripted home page does not substitute its legal links for content', () => {
  const shell = '<title>Example</title><script src="/app.js"></script>' +
    '<div>TermsPrivacyMoreAboutPressCopyrightContact usCreatorsAdvertiseDevelopers</div>';
  const preview = extractReaderText('<meta name="description" content="A video service.">' + shell);
  assert.deepEqual(preview.paragraphs, ['A video service.']);
  assert.equal(preview.descriptionOnly, true);
  assert.equal(extractReaderText(shell).requiresJavaScript, true);
  const article = 'Privacy terms govern advertising. Here is a summary of copyright rules.';
  assert.deepEqual(extractReaderText('<script></script><p>' + article + '</p>').paragraphs, [article]);
});

test('a table-of-contents class must be a whole token, not part of a feature name', () => {
  const page = extractReaderText('<html class="client-nojs vector-feature-toc-pinned"><head><title>River</title></head>' +
    '<body><main><p>A river carries sediment to the sea.</p></main></body></html>');
  assert.equal(page.title, 'River');
  assert.deepEqual(page.paragraphs, ['A river carries sediment to the sea.']);
  assert.equal(page.requiresJavaScript, false);
});

test('a generated table of contents cannot use the paragraph budget before the prose', () => {
  const toc = '<div class="region-contents" id="SEC_Contents"><h2 class="contents-heading">Table of Contents</h2>' +
    '<ul class="toc-numbered-mark">' + Array.from({ length: 120 }, (_, index) =>
      '<li><a href="#chapter-' + index + '">Chapter ' + index + '</a></li>').join('') + '</ul></div>';
  const page = extractReaderText('<main><h2>Bash Features</h2><p>This text is a brief description of the features.</p>' +
    toc + '<h2>1 Introduction</h2><p>Bash is the shell of the GNU operating system.</p></main>');
  assert.deepEqual(page.paragraphs, ['Bash Features', 'This text is a brief description of the features.',
    '1 Introduction', 'Bash is the shell of the GNU operating system.']);
});

test('a trimmed tab history keeps the entry that was open before the trim', () => {
  const entries = Array.from({ length: 30 }, (_, index) => ({ url: 'https://example.com/' + index }));
  const dock = restoreDock({ tabs: [{ entries, index: 25 }], activeId: undefined });
  assert.equal(dock.tabs[0].entries.length, 24);
  assert.equal(currentSource(dock.tabs[0]).url, 'https://example.com/25');
  const withInvalid = restoreDock({ tabs: [{ entries: [{ url: 'https://example.com/a' }, { url: 'javascript:alert(1)' },
    { url: 'https://example.com/c' }], index: 2 }] });
  assert.equal(currentSource(withInvalid.tabs[0]).url, 'https://example.com/c');
});
