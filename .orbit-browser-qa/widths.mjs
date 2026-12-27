// Measure rendered controls and card bounds in clean, disposable Chromium contexts.
import assert from 'node:assert/strict';
import { launchCheckBrowser } from '../scripts/browser-checks.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const browser = await launchCheckBrowser();
const errors = [];
const screens = [[1920,1080],[1440,900],[1024,640],[768,1024],[568,320],[430,932],[390,844],[375,667],[320,568]];
async function snapshot(page, width, height) {
  const image = await page.screenshot({ animations: 'disabled' });
  assert.equal(image.readUInt32BE(16), width);
  assert.equal(image.readUInt32BE(20), height);
}
async function reachable(page, selector) {
  const item = page.locator(selector);
  await item.scrollIntoViewIfNeeded();
  await item.click({ trial: true });
  assert.ok(await item.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
  }), selector);
}
try {
  const page = await browser.newPage({ serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1920,height:1080} });
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(6500);
  const button = name => page.getByRole('button',{name,exact:true});
  await page.goto(origin);
  await button('Canvas').click();
  await page.locator('.cb-inspector').waitFor();
  for (const [width,height] of screens) {
    await page.setViewportSize({ width,height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    if (width === 1024) {
      await page.locator('.cb-card').first().dblclick();
      await page.locator('.cb-inspector').waitFor();
      assert.equal((await page.locator('.cb-inspector').boundingBox()).width,300);
    }
    await button('Zoom to fit').click();
    await page.waitForFunction(() => {
      const v = document.querySelector('.cb-viewport').getBoundingClientRect();
      const side = document.querySelector('.cb-inspector')?.getBoundingClientRect();
      const cards = [...document.querySelectorAll('.cb-world .cb-card, .cb-world .cb-frame')].map(c => c.getBoundingClientRect());
      const min = Math.min(...cards.map(r => r.left)), max = Math.max(...cards.map(r => r.right));
      const end = side && innerWidth > 640 ? side.left : v.right;
      return min >= v.left - 1 && max <= end + 1 && Math.abs(min + max - v.left - end) < 3;
    });
    await snapshot(page,width,height);
    if (width === 1024) await button('Close card settings').click();
  }
  await page.close();
  for (const [width,height] of screens) {
    const view = await browser.newPage({ serviceWorkers:'block', reducedMotion:'reduce', viewport:{width,height} });
    view.on('pageerror', e => errors.push(e.message));
    view.setDefaultTimeout(6500);
    await view.goto(origin);
    await view.locator('.shell').waitFor({state:'attached'});
    if (width <= 730) await view.locator('#sidebar-toggle').click();
    await view.locator('#settings-toggle').click();
    await reachable(view,'#export-workspace');
    await reachable(view,'#restore-workspace');
    await snapshot(view,width,height);
    await view.close();
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  await server.close();
}
