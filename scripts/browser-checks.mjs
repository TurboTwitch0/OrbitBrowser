import { setTimeout as delay } from 'node:timers/promises';
import { chromium, firefox, webkit } from 'playwright';

// The offline, update, layout and model suites can also run on Gecko and WebKit.
// CDP-specific quota and profiling tests continue to require Chromium.
export function checkBrowserConfig() {
  const name = process.env.ORBIT_TEST_BROWSER || 'chromium';
  const driver = [chromium, firefox, webkit].find(engine => engine.name() === name);
  if (!driver) throw new Error('Choose chromium, firefox or webkit for ORBIT_TEST_BROWSER.');
  return { driver, executablePath: process.env[name.toUpperCase() + '_EXECUTABLE_PATH'] || undefined };
}

export async function launchCheckBrowser() {
  const { driver, executablePath } = checkBrowserConfig();
  const browser = await driver.launch({ executablePath });
  console.log('Browser', driver.name(), browser.version());
  return browser;
}

// Firefox supports touch and a narrow viewport, but has no isMobile option.
export function touchContext(browser, { width, height }, options = {}) {
  return browser.newContext({
    viewport: { width, height }, hasTouch: true,
    isMobile: browser.browserType() !== firefox && width <= 430, ...options,
  });
}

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
