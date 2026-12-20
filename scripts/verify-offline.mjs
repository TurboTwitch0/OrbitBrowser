// Production-only integration test. No external API calls or model downloads.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
let browser;
try {
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const enter = async (selector, text) => {
    await page.locator(selector).fill(text);
    await page.locator(selector).press('Enter');
  };

  await page.goto(origin);
  await page.locator('.shell').waitFor();
  // Wait for an actual committed cache, including every deferred chunk.
  await page.evaluate(async () => {
    const deadline = Date.now() + 25000;
    while (!await caches.match('/.orbit-shell-current')) {
      if (Date.now() > deadline) throw new Error('The offline shell did not finish installing.');
      await new Promise(requestAnimationFrame);
    }
  });
  const assets = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => new URL(entry.name).pathname).filter(name => name.startsWith('/assets/') && name.endsWith('.js')));
  assert.ok(assets.some(name => name.startsWith('/assets/index-')));
  assert.deepEqual(assets.filter(name => /\/(?:react-vendor|App|AgentDashboard|turbo|canvas)-/.test(name)), []);
  const scripts = await Promise.all([...new Set(assets)].map(name => readFile(new URL('../dist' + name, import.meta.url))));
  const bytes = scripts.reduce((n, file) => n + file.length, 0);
  const gzip = scripts.reduce((n, file) => n + gzipSync(file).length, 0);
  console.log('Home scripts excluding background offline cache', bytes, 'bytes,', gzip, 'bytes gzip');

  await page.evaluate(() => localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([{
    url: 'https://example.org/saved', title: 'Garden pages', paragraphs: ['A chapter about growing cilantro.'],
  }])));
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#command-input').fill('cilantro');
  await page.getByRole('option', { name: /Garden pages/ }).click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-excerpt').first().innerText(), /growing cilantro/);
  await page.getByRole('button', { name: 'Close browser', exact: true }).click();
  await page.goto(origin + '/#orbit-dashboard');
  await enter('#orbit-dashboard-query', 'What is 5 × 7?');
  assert.match(await page.locator('.orbit-agent-turn').first().innerText(), /\b35\b/);
  await page.goto(origin + '/orbitbrowser/#turbo-ai');
  await enter('#turbo-input', 'What is 9 × 8?');
  assert.match(await page.locator('.turbo-message[data-role=assistant]:not([aria-busy=true])').first().innerText(), /\b72\b/);
  assert.deepEqual(errors, []);
  console.log('Verified offline reload, saved Reader, dashboard and standalone chat.');
} finally {
  await browser?.close();
  await server.close();
}
