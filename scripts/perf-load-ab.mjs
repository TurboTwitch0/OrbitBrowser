// Interleaved cold-load comparison of two builds on one machine.
// Usage: node scripts/perf-load-ab.mjs <baselineDist> <candidateDist> [trials]
import { chromium } from 'playwright';
import { preview } from 'vite';

const [baselineDir = '/tmp/perf-baseline-dist', candidateDir = 'dist'] = process.argv.slice(2);
const trials = Number(process.argv[4] || 5);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const builds = [];
for (const [name, dir] of [['baseline', baselineDir], ['after', candidateDir]]) {
  const server = await preview({ build: { outDir: dir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  builds.push({ name, server, origin: 'http://127.0.0.1:' + server.httpServer.address().port + '/', rows: [] });
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });

async function cold(build, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 860 },
    hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  await context.addInitScript(() => {
    window.__perf = { tasks: [] };
    new PerformanceObserver(list => {
      for (const item of list.getEntries()) window.__perf.tasks.push({ start: item.startTime, duration: item.duration });
    }).observe({ type: 'longtask', buffered: true });
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (mobile) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 100000, connectionType: 'cellular4g',
    });
  }
  try {
    await page.goto(build.origin, { waitUntil: 'commit' });
    await page.waitForFunction(() => Boolean(document.querySelector('#hero-search-input') &&
      performance.getEntriesByName('first-contentful-paint').length), null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    return await page.evaluate(() => {
      const paint = performance.getEntriesByName('first-contentful-paint')[0];
      const tasks = window.__perf.tasks;
      return {
        fcpMs: Math.round(paint.startTime),
        blockingMs: Math.round(tasks.reduce((sum, item) => sum + Math.max(0, item.duration - 50), 0)),
        longestTaskMs: Math.round(Math.max(0, ...tasks.map(item => item.duration))),
      };
    });
  } finally { await context.close(); }
}

try {
  console.log('Chromium', browser.version(), '· trials', trials, '· alternating builds');
  for (let trial = 0; trial < trials; trial += 1) {
    for (const build of trial % 2 ? [...builds].reverse() : builds) {
      build.rows.push({ desktop: await cold(build, false), mobile: await cold(build, true) });
      console.log(trial + 1, build.name, build.rows.at(-1));
    }
  }
  for (const build of builds) {
    const on = key => build.rows.map(row => row.mobile[key]);
    const off = key => build.rows.map(row => row.desktop[key]);
    console.log(build.name, 'medians', {
      desktopFcpMs: median(off('fcpMs')), desktopBlockingMs: median(off('blockingMs')),
      mobileFcpMs: median(on('fcpMs')), mobileBlockingMs: median(on('blockingMs')),
      mobileLongestTaskMs: median(on('longestTaskMs')),
    });
  }
} finally {
  await browser.close();
  for (const build of builds) await build.server.close();
}
