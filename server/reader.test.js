import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { extractReaderText, readPublicPage } from './reader.js';
import { readerLinks } from '../src/reader-links.js';
import { publicAddress, addressIntent } from '../src/state.js';
import { addSourceTabs, closeSourceTab, currentSource, navigateSource, reopenClosedSourceTab, restoreDock } from '../src/browser-tabs.js';

const origin = 'https://www.mozilla.org/';

test('an offline reading opens in Reader even when its tab was in Web view', () => {
  const dock = addSourceTabs({ tabs: [], visible: false }, [origin], 'study').state;
  const web = { ...dock, tabs: dock.tabs.map(tab => ({ ...tab, entries: tab.entries.map(entry => ({ ...entry, view: { mode: 'web', scrollTop: 0 } })) })) };
  const opened = addSourceTabs(web, [{ url: origin, title: 'Leaf energy', view: { mode: 'reader', scrollTop: 0 } }], 'study');
  assert.equal(opened.state.tabs.length, 1);
  assert.deepEqual(currentSource(opened.state.tabs[0]).view, { mode: 'reader', scrollTop: 0 });
  assert.equal(currentSource(opened.state.tabs[0]).title, 'Leaf energy');
});
const allowed = { address: '93.184.216.34', family: 4 };
const response = (headers = {}, html = '', statusCode = 200) =>
  Object.assign(Readable.from([Buffer.from(html)]), { statusCode, headers: { 'content-type': 'text/html', ...headers } });

test('website intent accepts normalized public hosts and rejects ambiguous or unsafe addresses', () => {
  assert.equal(publicAddress(' mozilla.org/learn?x=1#details ').href, 'https://mozilla.org/learn?x=1#details');
  assert.equal(addressIntent('visit BÜCHER.de').url.hostname, 'xn--bcher-kva.de');
  assert.equal(addressIntent('read about nasa.gov').invalid, false);
  for (const value of [
    'https://user@mozilla.org', 'https://private.test', 'localhost:8000', 'https://admin.local',
    'javascript:alert(1)', 'file:///etc/example', 'http://mozilla.org', 'https://mozilla.org:9000/',
    'https://2130706433', 'https://[::ffff:127.0.0.1]/', 'https://127.0.0.1', 'https://google.com\\@example.com',
    'https://mozilla.org\ninternal', 'https://bad host.com', 'https://a..com', 'https://a-.org',
  ]) {
    assert.equal(publicAddress(value), null, value);
    assert.equal(addressIntent(value).invalid, true, value);
  }
});

test('reader uses a validated numeric peer, checks redirects and exposes only text with the framing policy', async () => {
  const opened = [];
  const resolved = [];
  const responseBody = '<title>Reading &amp; learning</title><nav>Skip navigation</nav><main><h1>A shared document</h1><p>This paragraph contains <b>useful reader text</b> and more facts.</p><script>secretScript()</script><div hidden>hidden words never displayed</div></main>';
  const document = await readPublicPage(origin + '#not-sent', {
    resolve: async host => { resolved.push(host); return [allowed]; },
    open: async (url, peer) => {
      assert.equal(peer, allowed);
      opened.push(url.href);
      if (opened.length === 1) return response({ location: 'https://developer.mozilla.org/overview' }, '', 302);
      return response({ 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" }, responseBody);
    },
  });
  assert.deepEqual(resolved, ['www.mozilla.org', 'developer.mozilla.org']);
  assert.deepEqual(opened, [origin, 'https://developer.mozilla.org/overview']);
  assert.equal(document.blockedBy, 'frame-ancestors');
  assert.deepEqual(document.paragraphs, ['A shared document', 'This paragraph contains useful reader text and more facts.']);
  assert.equal(document.title, 'Reading & learning');
  assert.deepEqual(extractReaderText('<script>alert(1)</script><p>Text with &lt;b&gt; literal tags.</p>').paragraphs, ['Text with <b> literal tags.']);
  const denied = await readPublicPage(origin, {
    resolve: async () => [allowed], open: async () => response({ 'x-frame-options': 'SAMEORIGIN' }, responseBody),
  });
  assert.equal(denied.blockedBy, 'x-frame-options');
});

test('Reader links use the final address, prioritize article links and never cause a follow-up request', async () => {
  const requests = [];
  const page = await readPublicPage(origin, {
    resolve: async () => [allowed], ownHost: 'orbitcloudbrowser.vercel.app',
    open: async url => {
      requests.push(url.href);
      if (requests.length === 1) return response({ location: 'https://developer.mozilla.org/docs/index' }, '', 302);
      return response({ 'x-frame-options': 'SAMEORIGIN' }, [
        '<header><a href="/features">Features</a></header>',
        '<main><p>Read about these useful topics in more depth.</p>',
        '<a href="guide">The <strong>guide</strong> &amp; tips</a>',
        '<a href="guide#other">Repeated</a>',
        '<a href="//youtu.be/M7lc1UVf-VE">Watch <i hidden>do not show</i> this video</a>',
        '<a href="#section">Jump</a><a href="/docs/index#top">Also jump</a>',
        '<a download href="/app">Download</a><a href="mailto:contact@example.org">Email</a>',
        '<a href="https://orbitcloudbrowser.vercel.app/">Recursive</a>',
        '<a href="https://admin.local/secret">Local</a><a href="/?token=secret">Private</a>',
        '<a href="javascript:alert(1)">Script</a><a href="http://example.org/">Plain HTTP</a>',
        '<a href="/logout">Sign out</a><a style="display: none" href="/secret">Invisible</a></main>',
        '<form><a href="/settings">Settings</a></form><footer><a href="/legal">Terms</a></footer>',
      ].join(' '));
    },
  });
  assert.deepEqual(requests, [origin, 'https://developer.mozilla.org/docs/index']);
  assert.equal(page.blockedBy, 'x-frame-options');
  assert.deepEqual(page.links, [
    { title: 'The guide & tips', url: 'https://developer.mozilla.org/docs/guide' },
    { title: 'Watch this video', url: 'https://youtu.be/M7lc1UVf-VE' },
    { title: 'Features', url: 'https://developer.mozilla.org/features' },
  ]);
});

test('Reader honors a local base, rejects cross-origin base rewrites, and bounds labels and result counts', () => {
  const stories = '<a href="/login">Login</a><a href="/past">Yesterday</a><a href="/story">Discover the night sky</a>';
  assert.equal(extractReaderText(stories, origin).links[0].url, origin + 'story');
  const links = '<a href="guide">Guide</a><a href="https://example.com/intro">Intro</a>';
  assert.equal(extractReaderText('<base href="/static/">' + links, origin).links[0].url, origin + 'static/guide');
  assert.deepEqual(extractReaderText('<base href="https://elsewhere.org/">' + links, origin).links,
    [{ title: 'Intro', url: 'https://example.com/intro' }]);
  const html = Array.from({ length: 140 }, (_, i) => '<a href="/post/' + i + '">' + 'x'.repeat(500) + '</a>').join('');
  const result = extractReaderText(html, origin);
  assert.equal(result.links.length, 20);
  assert.equal(result.links[0].title.length, 150);
  assert.equal(extractReaderText(html).links, undefined);
});

test('Reader rechecks untrusted link objects and only accepts absolute safe destinations', () => {
  const unsafe = ['#here', 'example.org', 'http://example.org/', 'https://localhost', 'https://127.0.0.1',
    'https://user@example.com/', 'https://example.org/?%74oken=secret', 'https://orbitcloudbrowser.vercel.app/',
    origin + '#section', 'javascript:alert(1)', 'https://example.org:88/page'];
  assert.deepEqual(readerLinks([null, {}, ...unsafe.map(url => ({ url, title: 'Invalid' })),
    { url: 'https://example.com/', title: '\u202eHello\nWorld' }, { url: 'https://example.com/', title: 'Repeat' }],
  new URL(origin), 'orbitcloudbrowser.vercel.app'), [{ url: 'https://example.com/', title: 'Hello World' }]);
});

test('mixed DNS replies, rebinding on the same host, local redirects and nonstandard ports cannot open a private connection', async () => {
  for (const address of ['127.0.0.1','10.1.1.1','100.64.2.8','192.168.1.1','169.254.169.254','172.22.3.4',
    '::1','::ffff:10.1.1.1','fc00::1','fe80::1','2001:db8::5','2002:7f00:1::1']) {
    let requests = 0;
    await assert.rejects(readPublicPage(origin, {
      resolve: async () => requests ? [allowed, { address, family: address.includes(':') ? 6 : 4 }] : [allowed],
      open: async () => { requests++; return response({ location: '/private' }, '', 307); },
    }), { status: 403 });
    assert.equal(requests, 1);
  }
  for (const location of ['https://localhost', 'https://127.0.0.1', 'http://mozilla.org', 'https://example.com:8080']) {
    let requests = 0;
    await assert.rejects(readPublicPage(origin, {
      resolve: async () => [allowed],
      open: async () => { requests++; return response({ location }, '', 301); },
    }), { status: 400 });
    assert.equal(requests, 1);
  }
});

test('reader honors cancellation, redirect and body bounds, status codes and text-only format checks', async () => {
  const resolve = async () => [allowed];
  await assert.rejects(readPublicPage(origin, { signal: AbortSignal.abort(), resolve }), { name: 'AbortError' });
  await assert.rejects(readPublicPage(origin, { resolve, open: async () => response({ location: origin }, '', 302) }), { status: 502 });
  await assert.rejects(readPublicPage(origin, { resolve, open: async () => response({}, 'private notice', 403) }), { status: 502 });
  await assert.rejects(readPublicPage(origin, { resolve, open: async () => response({ 'content-type': 'image/svg+xml' }) }), { status: 415 });
  const large = await readPublicPage(origin, { resolve, open: async () => response({ 'content-type': 'text/plain' }, 'a'.repeat(1250000)) });
  assert.ok(large.truncated);
  assert.equal(large.paragraphs[0].length, 24000);
});

test('source tabs migrate earlier histories, retain per-tab navigation, switch and close independently', () => {
  const old = restoreDock({ entries: [{ url: origin }, { url: 'javascript:alert(0)' }], visible: true, left: true });
  assert.equal(old.tabs.length, 1);
  const dock = addSourceTabs(old, ['example.com', 'https://example.com/', 'https://github.com'], 'study').state;
  assert.equal(dock.tabs.length, 3);
  assert.equal(dock.activeId, dock.tabs[1].id);
  const moved = navigateSource(dock, 'https://example.com/about');
  assert.equal(moved.tabs[1].entries.length, 2);
  assert.equal(currentSource(moved.tabs[0]).url, origin);
  const closed = closeSourceTab(moved, moved.activeId);
  assert.equal(closed.activeId, moved.tabs[2].id);
  assert.deepEqual(restoreDock(closed), closed);
  const reopened = reopenClosedSourceTab(closed);
  assert.equal(reopened.tabs.length, 3);
  assert.equal(currentSource(reopened.tabs.find(tab => tab.id === reopened.activeId)).url, 'https://example.com/about');
  assert.equal(reopened.closed.length, 0);
  assert.equal(reopenClosedSourceTab(reopened), reopened);
  const input = { ...moved, closed: [{ entry: { url: 'javascript:alert(0)' }, spaceId: 'home' }] };
  assert.equal(closeSourceTab(input, 'missing'), input);
  assert.deepEqual(reopenClosedSourceTab({ ...moved, closed: [{ entry: { url: 'javascript:alert(0)' } }] }), { ...moved, closed: [] });
  const viewing = { ...moved, tabs: moved.tabs.map((tab, i) => i === 1
    ? { ...tab, entries: tab.entries.map((entry, j) => j === tab.index ? { ...entry, view: { mode: 'reader', scrollTop: 310 } } : entry) } : tab) };
  const closedReader = closeSourceTab(viewing, viewing.activeId);
  const reopenedReader = reopenClosedSourceTab(restoreDock(JSON.parse(JSON.stringify(closedReader))));
  const readerTab = reopenedReader.tabs.find(tab => tab.id === reopenedReader.activeId);
  assert.deepEqual(currentSource(readerTab).view, { mode: 'reader', scrollTop: 310 });
});

test('Reader prioritizes article prose over long site menus, reference lists, and MediaWiki infoboxes', () => {
  const longMenu = Array.from({ length: 120 }, (_, i) => '<li>Language option ' + i + '</li>').join('');
  const article = '<main id="content" class="mw-body"><header><ul>' + longMenu + '</ul></header>' +
    '<div id="mw-content-text"><table class="infobox example"><tr><td>' + longMenu + '</td></tr></table>' +
    '<div class="hatnote">This article is about something else.</div>' +
    '<p>The river forms a delta when sediment is deposited near the mouth.<sup class="reference">[21]</sup></p>' +
    '<h2>Habitats and wildlife<span class="mw-editsection">[edit source]</span></h2>' +
    '<p>Birds feed on the mudflats during their annual migration.</p>' +
    '<div class="reflist">A long list of printed citations and links.</div></div></main>';
  assert.deepEqual(extractReaderText(article).paragraphs, [
    'The river forms a delta when sediment is deposited near the mouth.',
    'Habitats and wildlife', 'Birds feed on the mudflats during their annual migration.',
  ]);
  const general = '<main><div>' + longMenu + '</div><article itemprop="articleBody"><p>A long and informative paragraph about baking bread.</p></article></main>';
  assert.deepEqual(extractReaderText(general).paragraphs, ['A long and informative paragraph about baking bread.']);
});

test('Reader identifies clipped pages even when their downloads fit within the network limit', async () => {
  const read = (body, type = 'text/html') => readPublicPage(origin, {
    resolve: async () => [allowed], open: async () => response({ 'content-type': type }, body),
  });
  const paragraphs = Array.from({ length: 91 }, (_, i) => '<p>Another paragraph number ' + i + '.</p>');
  assert.equal((await read(paragraphs.slice(0, 90).join(''))).truncated, false);
  const many = await read(paragraphs.join(''));
  assert.equal(many.paragraphs.length, 90);
  assert.equal(many.truncated, true);
  const long = ['a', 'b', 'c', 'd'].map(ch => '<p>' + ch.repeat(13000) + '</p>').join('');
  const ordinary = await read('<article>' + long + '</article>');
  assert.equal(ordinary.paragraphs.join('').length, 24000);
  assert.equal(ordinary.truncated, true);
  const wiki = await read('<div id="mw-content-text">' + long + '</div>');
  assert.equal(wiki.paragraphs.join('').length, 48000);
  assert.equal(wiki.truncated, true);
  assert.equal((await read('a'.repeat(24_000), 'text/plain')).truncated, false);
  assert.equal((await read('a'.repeat(24_001), 'text/plain')).truncated, true);
});

test('private URL parameters stay out of Reader, redirects, tab histories and saved sources', async () => {
  for (const path of [
    '?access_token=example', '?a=1&api%5Fkey=example', '#id_token=example',
    '#/done?refresh%5ftoken=example', '?client_secret=example', '?x-amz-signature=example',
  ]) {
    const address = origin + path;
    assert.equal(publicAddress(address), null, path);
    assert.equal(addressIntent(address).invalid, true);
    assert.equal(addSourceTabs({ tabs: [], visible: false }, [address], 'home').state.tabs.length, 0);
  }
  assert.ok(publicAddress(origin + '?q=token+storage&document=1234567890123456#examples'));
  let hits = 0;
  await assert.rejects(readPublicPage(origin, {
    resolve: async () => [allowed],
    open: async () => { hits++; return response({ location: '/article?access_token=example' }, '', 302); },
  }), { status: 400 });
  assert.equal(hits, 1);
});
