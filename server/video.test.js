import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { readPublicPage } from './reader.js';
import { videoPlayer } from '../src/video.js';

const id = 'M7lc1UVf-VE';
const safePlayer = 'https://www.youtube-nocookie.com/embed/' + id + '?playsinline=1';

test('YouTube share, Shorts, mobile, live and embed links keep only the ID and start time', () => {
  for (const url of [
    'youtu.be/' + id + '?si=xyz&t=2m3s',
    'www.youtube.com/watch?list=playlist&v=' + id + '#t=123',
    'https://m.youtube.com/shorts/' + id + '?start=123&autoplay=1',
    'youtube.com/live/' + id + '?t=123s',
    'music.youtube.com/watch?v=' + id + '&t=123',
    'www.youtube-nocookie.com/embed/' + id + '?start=123&origin=https://example.com',
  ]) assert.deepEqual(videoPlayer(url), { name: 'YouTube', src: safePlayer + '&start=123' }, url);
  for (const value of ['-1', '123.5', '9999999999', '1s1m', '24h', '1e1', '']) {
    assert.equal(videoPlayer('youtu.be/' + id + '?t=' + value).src, safePlayer);
  }
  assert.equal(videoPlayer('youtu.be/' + id + '?t=1h2m3s').src, safePlayer + '&start=3723');
});

test('Vimeo public videos use the official player and discard third-party parameters', () => {
  for (const url of ['vimeo.com/76979871', 'www.vimeo.com/76979871/?autoplay=1', 'player.vimeo.com/video/76979871']) {
    assert.deepEqual(videoPlayer(url), { name: 'Vimeo', src: 'https://player.vimeo.com/video/76979871?dnt=1' });
  }
});

test('a public video player cannot be selected by a spoofed domain, private link or ambiguous ID', () => {
  for (const url of [
    'youtube.com', 'youtube.com/playlist?list=' + id, 'youtube.com/channel/' + id,
    'youtube.com/watch?v=' + id + '&v=' + id, 'youtube.com/watch?v=1234',
    'youtube.com/watch?v=abcdefghijk%2F', 'youtube.com/watch?v=' + id + '&token=secret',
    'youtu.be/' + id + '/home', 'youtu.be/abcdefgh%22jk', 'http://youtu.be/' + id, 'youtu.be:8000/' + id,
    'https://youtube.com@example.com/watch?v=' + id, 'youtube.com.example.org/watch?v=' + id,
    'example.com/embed/' + id, 'www.youtube-nocookie.com/watch?v=' + id, 'm.youtu.be/' + id,
    'vimeo.com/1234/private', 'vimeo.com/1234?h=abc', 'player.vimeo.com/1234', 'vimeo.com/video/42',
    'vimeo.com/12345abc', 'vimeo.com/0', 'localhost', 'data:text/html,123', null,
  ]) assert.equal(videoPlayer(url), null, url);
});

const resolve = async () => [{ address: '93.184.216.34', family: 4 }];
const file = 'https://example.com/public';
function stream(headers, statusCode = 200) {
  return Object.assign(new Readable({ read() { assert.fail('Reader must not consume any media bytes'); } }), { headers, statusCode });
}
test('for a supported video Reader checks the final public address and closes the body immediately', async () => {
  for (const type of ['video/webm', 'video/ogg', 'video/mp4']) {
    const redirect = stream({ location: '/file' }, 302);
    const media = stream({ 'content-type': type.toUpperCase() + '; charset=utf-8', 'content-length': '580000000' });
    const result = await readPublicPage(file, { resolve, open: async url => url.href === file ? redirect : media });
    assert.equal(result.url, 'https://example.com/file');
    assert.equal(result.mediaType, type);
    assert.deepEqual(result.paragraphs, []);
    assert.equal(redirect.destroyed && media.destroyed, true);
  }
});

test('filenames never override the returned type, site restrictions, DNS or attachment policy', async () => {
  for (const headers of [
    { 'content-type': 'application/octet-stream' }, { 'content-type': 'video/unknown' },
    { 'content-disposition': 'attachment; filename=movie.webm' }, { 'x-frame-options': 'DENY' },
    { 'content-security-policy': "frame-ancestors 'none'" },
  ]) {
    const media = stream({ 'content-type': 'video/webm', ...headers });
    await assert.rejects(readPublicPage(file + '.webm', { resolve, open: async () => media }), { reason: 'format' });
    assert.equal(media.destroyed, true);
  }
  await assert.rejects(readPublicPage(file + '.mp4', { resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    open: async () => assert.fail('no request allowed') }), { reason: 'private' });
});
