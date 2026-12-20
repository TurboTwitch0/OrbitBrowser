import { setTimeout as delay } from 'node:timers/promises';

// waitForFunction treats the Promise returned by an async predicate as truthy.
// Evaluate each check to completion before deciding whether to retry.
export async function waitForBrowserCheck(page, predicate, description, timeout = 6000) {
  const deadline = performance.now() + timeout;
  do {
    if (await page.evaluate(predicate)) return;
    await delay(50);
  } while (performance.now() < deadline);
  throw new Error('Timed out waiting for ' + description + '.');
}

export function waitForOfflineShell(page) {
  return waitForBrowserCheck(page, async () => {
    const metadata = await caches.match('/.orbit-shell-current', { cacheName: 'orbit-shell-meta-v1' });
    const shell = await metadata?.json();
    if (!shell?.version || !shell.assets?.length) return false;
    const name = 'orbit-shell-files-v1-' + shell.version;
    if (!await caches.has(name)) return false;
    const paths = new Set((await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname));
    return paths.has('/index.html') && shell.assets.every(path => paths.has(path));
  }, 'the offline app to finish installing', 25000);
}
