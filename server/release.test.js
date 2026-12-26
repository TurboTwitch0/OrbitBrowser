import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkRelease } from '../scripts/check-release.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const base = 'https://orbit.example.org/';
const expected = 'a'.repeat(40);
const entry = '/assets/index-valid.js';
const makeDeployment = () => {
  const assets = [entry, '/assets/agent.js', '/orbit.svg'];
  const worker = '/assets/turbo-ai.worker-test.js';
  const lite = ['/assets/turbo-lite.worker-test.js'];
  const html = '<script src="' + entry + '"></script>';
  const files = { '/': html, '/orbit-ai-sw.js': 'service worker' };
  const integrity = { '/index.html': sha(html) };
  for (const path of [...assets, worker, ...lite]) {
    files[path] = 'file ' + path;
    integrity[path] = sha(files[path]);
  }
  files['/orbit-precache.json'] = JSON.stringify({ assets, lite, worker, integrity, version: 'abc' });
  files['/orbit-version.json'] = JSON.stringify({ commit: expected, dirty: false, entry, version: 'abc',
    serviceWorkerSha256: sha(files['/orbit-ai-sw.js']), manifestSha256: sha(files['/orbit-precache.json']) });
  return files;
};
const verify = (files, options = {}) => checkRelease(base, {
  expected, all: true,
  async fetchFile(url) {
    assert.equal(url.origin, new URL(base).origin);
    return new Response(files[url.pathname], { status: files[url.pathname] ? 200 : 404 });
  }, ...options,
});

test('release smoke test checks the intended commit, worker, HTML, optional and deferred assets', async () => {
  const files = makeDeployment();
  const release = await verify(files);
  assert.equal(release.count, 5);
  assert.equal(release.commit, expected);
  await assert.rejects(verify(files, { expected: 'b'.repeat(40) }), /commit/);
  for (const path of Object.keys(files)) {
    if (path === '/orbit-version.json') continue;
    await assert.rejects(verify({ ...files, [path]: files[path] + ' ' }));
  }
  await assert.rejects(verify({ ...files, '/assets/agent.js': null }), /404/);
  const info = JSON.parse(files['/orbit-version.json']);
  info.dirty = true;
  files['/orbit-version.json'] = JSON.stringify(info);
  await assert.rejects(verify(files), /uncommitted changes/);
});
