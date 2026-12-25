// Check for heap growth and listener growth over repeated dashboard opens.
// Usage: node scripts/perf-memory.mjs [distDir] [cycles]
import { preview } from 'vite';
import { chromium } from 'playwright';

const distDir = process.argv[2] || 'dist';
const cycles = Number(process.argv[3] || 5);
const server = await preview({ build: { outDir: distDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
const origin = 'http://127.0.0.1:' + server.httpServer.address().port + '/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
const context = await browser.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' });
const page = await context.newPage();
await page.goto(origin);
await page.waitForSelector('#hero-search-input');
await page.evaluate(() => localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify({
  browse: 'auto', draft: '', workflow: 'auto',
  turns: Array.from({ length: 16 }, (_, i) => ({
    id: 'turn-mem-' + i, question: 'Memory check ' + i + '?', when: Date.now() - i * 60000,
    result: { kind: 'local', label: 'Ask Turbo AI', private: false, sources: [], heading: 'Answer ' + i,
      text: Array.from({ length: 70 }, (_, n) => '- Line ' + n + ' with a measured sentence.').join('\n') },
  })),
})));
await page.reload();
await page.waitForSelector('#hero-search-input');
const cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');
await cdp.send('Runtime.enable');
await cdp.send('DOM.enable');

async function snapshot() {
  const metrics = await cdp.send('Performance.getMetrics');
  const heap = metrics.metrics.find(item => item.name === 'JSHeapUsedSize')?.value || 0;
  const targets = ['window', 'document'];
  let listeners = 0;
  for (const target of targets) {
    const { result } = await cdp.send('Runtime.evaluate', { expression: target });
    const found = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    listeners += found.listeners.length;
  }
  return { heapMB: Math.round(heap / 104857.6) / 10, listeners };
}

const rows = [{ cycle: 0, ...(await snapshot()) }];
for (let i = 1; i <= cycles; i += 1) {
  await page.evaluate(() => document.querySelector('#open-turbo-ai').click());
  await page.waitForSelector('#orbit-dashboard-query');
  await page.waitForTimeout(500);
  await page.evaluate(() => history.back());
  await page.waitForTimeout(500);
  rows.push({ cycle: i, ...(await snapshot()) });
}
console.log(JSON.stringify(rows, null, 1));
await browser.close();
await server.close();
