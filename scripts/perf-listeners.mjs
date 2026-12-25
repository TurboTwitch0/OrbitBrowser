// Count event listeners on the page targets in real app states.
// Usage: node scripts/perf-listeners.mjs [distDir]
import { preview } from 'vite';
import { chromium } from 'playwright';

const distDir = process.argv[2] || 'dist';
const server = await preview({ build: { outDir: distDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
const origin = 'http://127.0.0.1:' + server.httpServer.address().port + '/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
const context = await browser.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('DOM.enable');
await cdp.send('Runtime.enable');

async function count(label) {
  const targets = await page.evaluate(() => {
    const ids = [];
    window.__targets = [window, document, document.body, document.documentElement];
    return ['window', 'document', 'body', 'html'];
  });
  let total = 0;
  const parts = {};
  for (let i = 0; i < targets.length; i += 1) {
    const { result } = await cdp.send('Runtime.evaluate', { expression: `window.__targets[${i}]` });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    parts[targets[i]] = listeners.length;
    total += listeners.length;
  }
  console.log(label, JSON.stringify(parts), 'total', total);
  return total;
}

await page.goto(origin);
await page.waitForSelector('#hero-search-input');
await page.waitForTimeout(800);
await count('home');
await page.evaluate(() => document.querySelector('#open-turbo-ai').click());
await page.waitForSelector('#orbit-dashboard-query');
await page.waitForTimeout(800);
await count('dashboard');
await page.goto(origin);
await page.waitForSelector('#canvas-toggle');
await page.evaluate(() => document.querySelector('#canvas-toggle').click());
await page.waitForSelector('.cb-toolbar', { state: 'visible' });
await page.waitForTimeout(800);
await count('canvas');
await browser.close();
await server.close();
