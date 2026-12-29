import assert from 'node:assert/strict';
import test from 'node:test';
import { commonsCredits, findVideos, videoProblem, videoResults, videoTopic } from '../src/video-search.js';

const clip = 'https://upload.wikimedia.org/wikipedia/commons/2/2f/Moon_transit.webm';
const item = { title: 'File:Moon transit.webm', index: 2, ns: 6,
  imageinfo: [{ url: clip + '?utm_source=commons.wikimedia.org', size: 1855000, mime: 'video/webm', duration: 7.32 }] };
const credits = 'https://commons.wikimedia.org/wiki/File:Moon_transit.webm';

test('opt-in video queries remove video intent and recheck the remaining topic for private text', () => {
  for (const text of ['solar eclipse videos', 'videos of solar eclipse', 'YouTube videos about solar eclipse', 'solar eclipse on YouTube']) {
    assert.equal(videoTopic(text), 'solar eclipse');
  }
  for (const text of ['my saved notes', 'notes token=123', 'videos of example.com', 'http://localhost', 'x'.repeat(241)]) {
    assert.equal(videoTopic(text), '');
  }
});

test('Commons results use fixed original and credit hosts, bounded metadata and the real index order', () => {
  const first = { ...item, index: 1, title: 'File:Sunset\u202e.webm', imageinfo: [{ ...item.imageinfo[0], url: clip.replace('Moon_transit', 'Sunset') }] };
  const rows = [
    item, item, first, null, { ...item, ns: 1 },
    ...['https://evil.example.org/web.webm', 'https://upload.wikimedia.org.evil.com/wikipedia/commons/1/11/file.webm',
      clip.replace('Moon', 'A%2FDirectory'), clip + '?token=no', clip.replace('transit', 'other') + '?redirect=1']
      .map(url => ({ ...item, imageinfo: [{ ...item.imageinfo[0], url }] })),
  ];
  const results = videoResults({ query: { pages: rows } });
  assert.equal(results.length, 2);
  assert.equal(results[0].title, 'Sunset');
  assert.deepEqual(results[1], { title: 'Moon transit', url: clip, credits, mediaType: 'video/webm', size: 1855000, seconds: 8, index: 2 });
  assert.equal(commonsCredits(clip), credits);
  assert.equal(commonsCredits('https://example.org/film.mp4'), null);
  assert.deepEqual(videoResults({ batchcomplete: true }), []);
  assert.throws(() => videoResults({ query: {} }), SyntaxError);
  assert.throws(() => videoResults({ query: { pages: Array(11).fill(item) } }), SyntaxError);
  assert.match(videoProblem({ code: 'cirrussearch-too-busy-error' }), /busy/);
  assert.match(videoProblem({ name: 'TimeoutError' }), /too long/);
});

test('video search sends only the submitted topic, checks the response and does not retry on errors', async t => {
  const calls = [];
  let response = Response.json({ query: { pages: [item] } });
  t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); return response; });
  const signal = new AbortController().signal;
  await assert.rejects(findVideos('access_token=secret videos', signal), { reason: 'privacy-disabled' });
  await assert.rejects(findVideos('space', AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls.length, 0);
  const items = await findVideos('Moon transit videos', signal);
  assert.equal(items[0].url, clip);
  const [input, options] = calls[0];
  const url = new URL(input);
  assert.equal(url.origin + url.pathname, 'https://commons.wikimedia.org/w/api.php');
  assert.equal(url.searchParams.get('gsrsearch'), 'Moon transit filetype:video');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.redirect, 'error');
  response = new Response('Busy', { status: 429 });
  await assert.rejects(findVideos('Moon', signal), { status: 429 });
  response = Response.json({ error: { code: 'maxlag' } });
  await assert.rejects(findVideos('Moon', signal), { code: 'maxlag' });
  response = Response.json({ text: 'x'.repeat(130000) });
  await assert.rejects(findVideos('Moon', signal), SyntaxError);
  assert.equal(calls.length, 4);
});
