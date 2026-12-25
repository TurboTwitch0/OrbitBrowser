// Draw the PWA icons from public/orbit.svg with Chromium, so the manifest and
// the Apple touch icon match the app mark. Run: node scripts/generate-icons.mjs
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mark = readFileSync(join(process.cwd(), 'public/orbit.svg'), 'utf8');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 512, height: 512 } });

async function draw(size, padding, background, file) {
  await page.setViewportSize({ width: size, height: size });
  const inner = size - padding * 2;
  await page.setContent('<!doctype html><html><body style="margin:0;background:' + background + '">' +
    '<div style="width:' + size + 'px;height:' + size + 'px;display:grid;place-items:center">' +
    '<div style="width:' + inner + 'px;height:' + inner + 'px">' + mark + '</div></div></body></html>');
  await page.locator('svg').first().evaluate(node => { node.setAttribute('width', '100%'); node.setAttribute('height', '100%'); });
  const image = await page.screenshot({ omitBackground: true });
  writeFileSync(join(process.cwd(), 'public', file), image);
  console.log(file, size);
}

await draw(192, 0, '#0d0e16', 'icon-192.png');
await draw(512, 0, '#0d0e16', 'icon-512.png');
// Maskable icons keep the mark inside the safe circle.
await draw(512, 96, '#0d0e16', 'icon-maskable-512.png');
await draw(180, 0, '#0d0e16', 'icon-180.png');
await browser.close();
