import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesPage, updateInstalledWorker } from '../src/offline-shell.js';
import { expectedCpuFiles } from '../src/lite-files.js';
import { expectedMeaningFiles } from '../src/meaning-files.js';

const entry = '/assets/index-next.js';
const worker = '/assets/turbo-lite.worker-next.js';
const oldWorker = '/assets/turbo-lite.worker-old.js';
const wasm = '/assets/ort-wasm-simd-threaded-test.wasm';
const runtime = 'orbit-turbo-lite-runtime-v1-';
const oldVersion = '1'.repeat(20);
const newVersion = '2'.repeat(20);

function environment(t) {
  const current = { assets: [entry], version: newVersion, runtimeVersion: newVersion,
    integrity: { [worker]: 'a'.repeat(64) }, lite: [worker, wasm] };
  const previous = { version: oldVersion, lite: [oldWorker, wasm] };
  const before = [oldWorker, wasm];
  const after = [wasm];
  const files = new Map([[runtime + oldVersion, before], [runtime + newVersion, after]]);
  const requested = [];
  const navigator = { serviceWorker: { controller: {} }, onLine: true, connection: { saveData: false } };
  function install(name, value) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  install('navigator', navigator);
  install('document', { querySelector: () => ({ getAttribute: () => entry }) });
  install('caches', {
    keys: async () => [...files.keys()],
    match: async key => Response.json(key.endsWith('previous') ? previous : current),
    open: async name => ({ keys: async () => files.get(name).map(path => new Request(new URL(path, 'https://example.test'))) }),
  });
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    requested.push(path);
    return new Response('worker');
  });
  return { files, current, before, after, navigator, requested };
}

test('the previous release cannot mark a new page ready for offline inference', () => {
  const manifest = { assets: [entry], version: newVersion };
  assert.ok(matchesPage(manifest, entry));
  assert.ok(!matchesPage(manifest, '/assets/index-old.js'));
  assert.ok(!matchesPage(manifest, ''));
  assert.ok(!matchesPage(null, entry));
});

test('a worker-only update reuses installed Lite, Standard CPU and MiniLM files', async t => {
  const { files, requested } = environment(t);
  for (const list of [expectedCpuFiles('lite'), expectedCpuFiles('cpu'), expectedMeaningFiles()]) {
    files.set(list[0].cache, list.map(f => f.url));
    await updateInstalledWorker();
    assert.deepEqual(requested.splice(0), [worker]);
    files.delete(list[0].cache);
  }
});

test('no optional requests for empty, removed, partial, mismatched, up-to-date, offline or data saver profiles', async t => {
  const { files, requested, current, before, after, navigator } = environment(t);
  await updateInstalledWorker();
  const model = expectedCpuFiles('cpu');
  files.set(model[0].cache, model.filter(f => f.json).map(f => f.url));
  await updateInstalledWorker();
  files.set(model[0].cache, model.map(f => f.url));
  navigator.connection.saveData = true;
  await updateInstalledWorker();
  navigator.connection.saveData = false;
  navigator.onLine = false;
  await updateInstalledWorker();
  navigator.onLine = true;
  after.push(worker);
  await updateInstalledWorker();
  after.pop();
  before.pop();
  await updateInstalledWorker();
  before.push(wasm);
  current.assets = ['/assets/index-old.js'];
  await updateInstalledWorker();
  current.assets = [entry];
  current.lite[0] = 'https://untrusted.test/assets/turbo-lite.worker-next.js';
  current.integrity[current.lite[0]] = 'b'.repeat(64);
  await updateInstalledWorker();
  assert.deepEqual(requested, []);
});
