import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceCacheSummary } from '../src/device-data.js';

test('cache summary reports total site storage only when Orbit caches exist', async t => {
  const originalCaches = globalThis.caches;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: { storage: { estimate: async () => ({ usage: 5 * 1024 * 1024 }) } },
    configurable: true,
  });
  globalThis.caches = { keys: async () => ['another-site-cache'] };
  assert.equal(await deviceCacheSummary(), '');
  globalThis.caches = { keys: async () => ['orbit-turbo-lite-model-v1'] };
  assert.equal(await deviceCacheSummary(),
    'This site uses about 5.0 MB of browser storage in total, including cached app files and any downloaded AI models.');
});
