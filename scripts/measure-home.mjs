// Compare the local production build with other Orbit dist directories.
// ORBIT_TRIALS=16 node scripts/measure-home.mjs path/to/baseline [path/to/other]
// Choose --drawer or --search to measure either as the first interaction.
// Pass --restored to start with 60 visits and 500 saved links in other spaces.
// No performance threshold is enforced. Use the same machine and browser for both.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { preview } from 'vite';

const trials = Number(process.env.ORBIT_TRIALS ?? 8);
if (!Number.isInteger(trials) || trials < 1 || trials > 100) throw new Error('Choose 1 to 100 trials.');
const interaction = process.argv.includes('--drawer') ? 'drawer' : process.argv.includes('--search') ? 'search' : 'dashboard';
const motion = process.argv.includes('--motion') ? 'no-preference' : 'reduce';
const restored = process.argv.includes('--restored');
const builds = process.argv.slice(2).filter(arg => !arg.startsWith('--')).map((dir, index) => ({
  name: index ? 'comparison' + index : 'baseline', dir: resolve(dir), rows: [],
}));
builds.push({ name: 'current', dir: fileURLToPath(new URL('../dist/', import.meta.url)), rows: [] });

// Alternate two builds. For three or more, give each a turn at every position.
function order(trial) {
  const offset = trial % builds.length;
  const group = [...builds.slice(offset), ...builds.slice(0, offset)];
  return builds.length > 2 && Math.floor(trial / builds.length) % 2 ? group.reverse() : group;
}

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const upper = Math.floor(ordered.length / 2);
  return (ordered[upper] + ordered[ordered.length - upper - 1]) / 2;
}

async function coldStart(browser, origin) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    serviceWorkers: 'block', reducedMotion: motion,
  });
  try {
    const page = await context.newPage();
    if (restored) await page.addInitScript(() => {
      const links = Array.from({ length: 500 }, (_, i) => ({
        id: 'link-' + i, spaceId: i % 2 ? 'study' : 'workshop',
        title: 'Saved reading ' + i, url: 'https://example.org/reading/' + i,
      }));
      const visits = links.slice(-59).map(({ id, spaceId }) => ({ spaceId, tabId: id }));
      visits.push({ spaceId: 'home', tabId: 'today' });
      localStorage.setItem('orbit.links', JSON.stringify(links));
      localStorage.setItem('orbit.navigation', JSON.stringify({ visits, index: 59 }));
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 80, downloadThroughput: 1250000, uploadThroughput: 500000, connectionType: 'cellular4g',
    });
    await page.goto(origin, { waitUntil: 'commit' });
    await page.waitForFunction(() => Boolean(document.querySelector('#hero-search-input') &&
      performance.getEntriesByName('first-contentful-paint').length));
    return await page.evaluate(async target => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      await frame();
      const paint = performance.getEntriesByName('first-contentful-paint')[0].startTime;
      // An immediate click avoids giving one build extra time to preload on hover.
      const start = performance.now();
      let available;
      if (target === 'drawer') {
        document.querySelector('#sidebar-toggle').click();
        available = () => {
          const drawer = document.querySelector('#workspace-sidebar');
          return drawer?.getClientRects().length && getComputedStyle(drawer).visibility === 'visible' &&
            drawer.getBoundingClientRect().left >= -1 && Number(getComputedStyle(drawer).opacity) >= .99;
        };
      } else if (target === 'search') {
        const search = document.querySelector('#hero-search-input');
        search.focus();
        search.value = '2 + 2';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        available = () => document.querySelector('#hero-search-input-suggestions [data-instant]')?.getClientRects().length;
      } else {
        document.querySelector('#open-turbo-ai').click();
        available = () => document.querySelector('#orbit-dashboard-query')?.getClientRects().length;
      }
      do {
        if (performance.now() - start > 15000) throw new Error('Timed out waiting for ' + target);
        await frame();
      } while (!available());
      await frame();
      const ready = performance.now();
      if (target !== 'dashboard') {
        return { firstPaintMs: Math.round(paint), interactionMs: Math.round(ready - start), navigationToResultMs: Math.round(ready) };
      }
      return {
        firstPaintMs: Math.round(paint), clickToInputMs: Math.round(ready - start), navigationToInputMs: Math.round(ready),
      };
    }, interaction);
  } finally {
    await context.close();
  }
}

async function readingSearch(browser, origin) {
  // Use an isolated, unthrottled profile so input timings exclude network and painting.
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1280, height: 820 } });
  try {
    await page.goto(origin);
    await page.locator('#command-input').focus();
    const series = await page.evaluate(() => {
      const input = document.querySelector('#command-input');
      const measure = (count, term) => {
        const durations = [];
        for (let i = 0; i < count; i++) {
          const start = performance.now();
          input.value = term + i;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          durations.push(performance.now() - start);
        }
        return durations.slice(1);
      };
      measure(35, 'unlistedword');
      const paragraphs = Array.from({ length: 78 }, (_, i) =>
        i === 76 ? 'Needle café pressure vessel' : 'Text in the article. '.repeat(64) + i);
      const json = JSON.stringify(Array.from({ length: 12 }, (_, i) => ({
        title: 'Garden ' + i, paragraphs, url: 'https://example.org/' + i,
      })));
      localStorage.setItem('orbit.saved-readings.v1', json);
      return { size: json.length, single: measure(55, 'unlistedterm'), multi: measure(55, 'alpha beta ') };
    });
    return {
      libraryChars: series.size,
      singleTermMs: Number(median(series.single).toFixed(2)),
      multiTermMs: Number(median(series.multi).toFixed(2)),
    };
  } finally {
    await page.close();
  }
}

let browser;
try {
  for (const build of builds) {
    const html = await readFile(join(build.dir, 'index.html'), 'utf8');
    const entry = html.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1];
    if (!entry) throw new Error('Expected a built Orbit site in ' + build.dir);
    console.log(build.name, entry);
    build.server = await preview({
      build: { outDir: build.dir }, preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error',
    });
    build.origin = 'http://127.0.0.1:' + build.server.httpServer.address().port + '/';
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
  console.log('Chromium', browser.version(), '· 390 × 844 · 4× CPU slowdown · 80 ms latency · 10 Mbit/s download');
  console.log('First interaction', interaction, '· reduced motion', motion);
  if (restored) console.log('Restoring 60 visits with 500 saved links');
  for (let trial = 0; trial < trials; trial++) {
    for (const build of order(trial)) {
      const result = await coldStart(browser, build.origin);
      build.rows.push(result);
      console.log(build.name, trial + 1, result);
    }
  }
  for (const build of builds) {
    const times = Object.fromEntries(Object.keys(build.rows[0]).map(k => [k, median(build.rows.map(row => row[k]))]));
    if (interaction !== 'dashboard') {
      console.log(build.name, 'medians', times);
      continue;
    }
    const search = await readingSearch(browser, build.origin);
    console.log(build.name, 'medians', times, '· unthrottled search', search);
  }
} finally {
  await browser?.close();
  await Promise.all(builds.map(build => build.server?.close()));
}
