import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const allowed = /^\/(?:assets\/[\w.-]+|orbit\.webmanifest|orbit\.svg|icon-(?:maskable-)?\d+\.png)$/;

// Compare actual response bytes, including the HTML and service worker. Use
// only same-origin static paths and never submit prompts or credentials.
export async function checkRelease(base, { expected, all = false, fetchFile = fetch } = {}) {
  const root = new URL(base);
  async function read(path) {
    const url = new URL(path, root);
    assert.equal(url.origin, root.origin);
    assert.equal(url.pathname, path);
    const response = await fetchFile(url, {
      signal: AbortSignal.timeout(45_000), redirect: 'error', credentials: 'omit', cache: 'no-store',
    });
    assert.equal(response.status, 200, path + ' returned ' + response.status);
    return Buffer.from(await response.arrayBuffer());
  }
  const [about, metadata, html, worker] = await Promise.all(
    ['/orbit-version.json', '/orbit-precache.json', '/', '/orbit-ai-sw.js'].map(read));
  const release = JSON.parse(about.toString());
  const manifest = JSON.parse(metadata.toString());
  assert.match(release.commit, /^[a-f0-9]{40}$/i);
  if (expected) assert.equal(release.commit, expected, 'Unexpected deployment commit.');
  assert.equal(release.dirty, false, 'A local build has uncommitted changes.');
  assert.equal(release.version, manifest.version);
  assert.equal(release.manifestSha256, digest(metadata), 'The release and manifest differ.');
  assert.equal(release.serviceWorkerSha256, digest(worker), 'Wrong service worker bytes.');
  assert.equal(digest(html), manifest.integrity['/index.html'], 'HTML mismatch.');
  assert.match(release.entry, /^\/assets\/index-[\w-]+\.js$/);
  assert.ok(html.toString().includes('src="' + release.entry + '"'), 'Home page points to another entry.');
  const files = all ? [...manifest.assets, manifest.worker, ...manifest.lite] : [release.entry];
  assert.ok(files.length > 0 && files.length <= 156);
  const pending = [...new Set(files)];
  const count = pending.length;
  let bytes = 0;
  async function verifyFile() {
    while (pending.length) {
      const path = pending.shift();
      assert.match(path, allowed);
      const value = await read(path);
      assert.equal(digest(value), manifest.integrity[path], path + ' contents differ from the release.');
      bytes += value.length;
    }
  }
  await Promise.all(Array.from({ length: Math.min(count, 4) }, verifyFile));
  return { commit: release.commit, version: manifest.version, entry: release.entry, count, bytes };
}
