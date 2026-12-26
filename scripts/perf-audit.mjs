// Reproducible performance audit for a built Orbit dist.
// Usage: node scripts/perf-audit.mjs [distDir] [--out evals/perf-baseline.json]
// It starts a local preview server, runs Chromium with the same scripts for a
// baseline and a candidate build, and writes only measured values.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { dirname, resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { waitForOfflineShell } from './browser-checks.mjs';

const args = process.argv.slice(2);
const distDir = resolve(args.find(arg => !arg.startsWith('--')) || 'dist');
const outIndex = args.indexOf('--out');
const outPath = resolve(outIndex >= 0 ? args[outIndex + 1] : 'evals/perf-audit.json');
const trials = Number(process.env.PERF_TRIALS || 3);

const round = value => Number(Number(value).toFixed(2));
const median = values => {
  const list = [...values].sort((a, b) => a - b);
  if (!list.length) return 0;
  const mid = Math.floor(list.length / 2);
  return round(list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2);
};

async function buildInventory(dir) {
  const html = await readFile(join(dir, 'index.html'), 'utf8');
  const entry = html.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1];
  if (!entry) throw new Error('Expected a built Orbit site in ' + dir);
  const initial = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+\.(?:js|css|woff2))"/g)].map(m => m[1]);
  const sizes = {};
  for (const path of [...new Set(initial)]) {
    const bytes = await readFile(join(dir, path));
    sizes[path] = { rawBytes: bytes.length, gzipBytes: gzipSync(bytes).length };
  }
  const all = await readFile(join(dir, 'orbit-precache.json'), 'utf8').catch(() => '{}');
  return {
    entry,
    initialFiles: initial.length,
    initialRawBytes: Object.values(sizes).reduce((n, item) => n + item.rawBytes, 0),
    initialGzipBytes: Object.values(sizes).reduce((n, item) => n + item.gzipBytes, 0),
    files: sizes,
    precacheFiles: JSON.parse(all).assets?.length || 0,
  };
}

const SETTLE = 1200;
const LONGTASK_SCRIPT = () => {
  window.__perf = { longTasks: [], lcp: 0, cls: 0 };
  try {
    new PerformanceObserver(list => {
      for (const item of list.getEntries()) window.__perf.longTasks.push({ start: item.startTime, duration: item.duration });
    }).observe({ type: 'longtask', buffered: true });
    new PerformanceObserver(list => {
      const last = list.getEntries().at(-1);
      if (last) window.__perf.lcp = last.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch { /* older browser */ }
};

function boardSeed(count) {
  const nodes = [];
  for (let i = 0; i < count; i += 1) {
    const col = i % 20;
    const row = Math.floor(i / 20);
    nodes.push({
      id: 'node-bench-' + String(i).padStart(4, '0'), kind: i % 7 === 0 ? 'task' : 'sticky',
      x: col * 260, y: row * 210, w: 204, h: 158,
      title: 'Benchmark card ' + i, text: 'Measured card for the Canvas performance audit. '.repeat(2),
      color: 'peach', tasks: i % 7 === 0 ? [{ id: 'task-b' + i, title: 'Check result', done: false }] : [],
    });
  }
  const edges = [];
  for (let i = 0; i < count - 1; i += 1) {
    edges.push({ id: 'edge-bench-' + String(i).padStart(4, '0'), from: nodes[i].id, to: nodes[i + 1].id, arrow: true, color: 'slate' });
  }
  return { version: 1, boards: [{ id: 'board-benchmark', version: 1, title: 'Benchmark board', createdAt: 1, updatedAt: 1, nodes, edges }], activeId: 'board-benchmark' };
}

function workspaceSeed() {
  const links = Array.from({ length: 320 }, (_, i) => ({
    id: 'link-bench-' + i, spaceId: ['home', 'study', 'workshop'][i % 3],
    title: (i % 5 === 0 ? 'Activation energy' : 'Research notes') + ' saved link ' + i,
    url: 'https://example' + (i % 17) + '.org/article-' + i,
    folder: i % 4 ? 'Reference' : 'Chemistry', createdAt: Date.now() - i * 86400000,
  }));
  const highlights = Array.from({ length: 240 }, (_, i) => ({
    id: 'hl-bench-' + i, url: 'https://example' + (i % 12) + '.org/article-' + (i % 12),
    title: 'Saved reading ' + (i % 12), quote: 'Activation energy and reaction rates explain the measured change in this passage.',
    note: i % 7 === 0 ? 'exam revision' : '', createdAt: Date.now() - (i % 60) * 86400000,
  }));
  const readings = Array.from({ length: 12 }, (_, i) => ({
    url: 'https://example' + i + '.org/article-' + i, title: 'Saved reading ' + i,
    paragraphs: ['Passage text about activation energy, catalysts and reaction rates. '.repeat(40)],
    savedAt: Date.now() - i * 86400000,
  }));
  return { links, highlights, readings };
}

function dashboardSeed(turns) {
  const body = Array.from({ length: 70 }, (_, i) => '- Measured line ' + i + ' with a real source and a short explanation.').join('\n');
  return {
    browse: 'auto', draft: '', workflow: 'auto',
    turns: Array.from({ length: turns }, (_, i) => ({
      id: 'turn-bench-' + i, question: 'Benchmark question number ' + i + ' about reaction rates?', when: Date.now() - i * 60000,
      result: { kind: 'local', label: 'Ask Turbo AI', private: false, sources: [], heading: 'Measured answer ' + i, text: body },
    })),
  };
}

async function newContext(browser, options = {}) {
  const context = await browser.newContext({
    viewport: options.mobile ? { width: 390, height: 844 } : { width: 1366, height: 860 },
    hasTouch: options.mobile === true, isMobile: options.mobile === true,
    serviceWorkers: options.serviceWorkers ?? 'block', reducedMotion: 'reduce',
  });
  await context.addInitScript(LONGTASK_SCRIPT);
  return context;
}

async function throttled(context, page, mobile) {
  if (!mobile) return;
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 100000, connectionType: 'cellular4g',
  });
}

async function collectLoad(page, requested) {
  await page.waitForFunction(() => Boolean(document.querySelector('#hero-search-input') &&
    performance.getEntriesByName('first-contentful-paint').length), null, { timeout: 30000 });
  await page.waitForTimeout(SETTLE);
  return page.evaluate((requests) => {
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const paint = performance.getEntriesByName('first-contentful-paint')[0];
    const tasks = window.__perf?.longTasks || [];
    const blocking = tasks.reduce((sum, item) => sum + Math.max(0, item.duration - 50), 0);
    const resources = performance.getEntriesByType('resource');
    const byPath = new Map();
    for (const item of resources) {
      const path = new URL(item.name).pathname;
      byPath.set(path, (byPath.get(path) || 0) + 1);
    }
    const duplicates = [...byPath].filter(([, count]) => count > 1).map(([path, count]) => ({ path, count }));
    const js = resources.filter(item => /\.js$/.test(item.name));
    const css = resources.filter(item => /\.css$/.test(item.name));
    const n = value => Math.round(value * 100) / 100;
    return {
      fcpMs: n(paint?.startTime || 0),
      lcpMs: n(window.__perf?.lcp || 0),
      domContentLoadedMs: n(nav.domContentLoadedEventEnd || 0),
      loadMs: n(nav.loadEventEnd || 0),
      longTaskCount: tasks.length,
      longTaskTotalMs: n(tasks.reduce((sum, item) => sum + item.duration, 0)),
      totalBlockingMs: n(blocking),
      longestTaskMs: n(Math.max(0, ...tasks.map(item => item.duration))),
      requests: requests.length,
      resourceCount: resources.length,
      jsRequests: js.length,
      jsTransferBytes: js.reduce((sum, item) => sum + (item.transferSize || 0), 0),
      cssRequests: css.length,
      cssTransferBytes: css.reduce((sum, item) => sum + (item.transferSize || 0), 0),
      totalTransferBytes: resources.reduce((sum, item) => sum + (item.transferSize || 0), 0),
      duplicateResources: duplicates,
    };
  }, requested);
}

async function coldLoad(browser, origin, options) {
  const context = await newContext(browser, options);
  const page = await context.newPage();
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  const result = {};
  try {
    await page.goto(origin, { waitUntil: 'commit' });
    await throttled(context, page, options.mobile);
    Object.assign(result, await collectLoad(page, requests));
  } finally { await context.close(); }
  return result;
}

async function dashboardRun(browser, origin, turns) {
  const context = await newContext(browser);
  const page = await context.newPage();
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  try {
    await page.goto(origin);
    await page.waitForSelector('#hero-search-input');
    if (turns) await page.evaluate(seed => {
      localStorage.setItem('orbit.agent-workspace.v1', JSON.stringify(seed));
    }, dashboardSeed(turns));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#open-turbo-ai');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    const before = await cdp.send('Performance.getMetrics');
    await page.evaluate(() => {
      window.__dashStart = performance.now();
      document.querySelector('#open-turbo-ai').click();
    });
    await page.waitForSelector('#orbit-dashboard-query', { state: 'visible', timeout: 20000 });
    if (turns) await page.waitForFunction(() => document.querySelectorAll('.orbit-agent-turn').length >= 1, null, { timeout: 20000 });
    const clickToInputMs = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
      requestAnimationFrame(() => resolve(Math.round(performance.now() - window.__dashStart))))));
    const turnsShown = await page.locator('.orbit-agent-turn').count();
    const scrollHeight = await page.evaluate(() => document.querySelector('.orbit-agent-scroll')?.scrollHeight || 0);
    const tasks = await page.evaluate(() => window.__perf?.longTasks || []);
    const beforeKeys = await cdp.send('Performance.getMetrics');
    const typing = await page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const input = document.querySelector('#orbit-dashboard-query');
      input.focus();
      const handlers = [];
      const frames = [];
      const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set;
      for (const term of ['How do reaction rates change?', 'Explain activation energy']) {
        setValue.call(input, '');
        for (let i = 1; i <= term.length; i += 1) {
          const at = performance.now();
          // The native setter avoids updating React's value tracker without
          // running onChange. Include the subsequent render in frame timing.
          setValue.call(input, term.slice(0, i));
          input.dispatchEvent(new InputEvent('input', { bubbles: true, data: term[i - 1], inputType: 'insertText' }));
          handlers.push(performance.now() - at);
          await frame();
          frames.push(performance.now() - at);
        }
      }
      const sorted = [...handlers].sort((a, b) => a - b);
      frames.sort((a, b) => a - b);
      return {
        keys: handlers.length,
        handlerAverageMs: Number((handlers.reduce((n, v) => n + v, 0) / handlers.length).toFixed(2)),
        handlerP95Ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
        handlerWorstMs: Number(sorted.at(-1).toFixed(2)),
        frameP95Ms: Number(frames[Math.floor(frames.length * 0.95)].toFixed(2)),
        slowFrames: frames.filter(ms => ms > 32).length,
      };
    });
    const after = await cdp.send('Performance.getMetrics');
    const metric = (set, name) => set.metrics.find(item => item.name === name)?.value || 0;
    typing.scriptMsPerKey = round(1000 * (metric(after, 'ScriptDuration') - metric(beforeKeys, 'ScriptDuration')) / typing.keys);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('orbit.agent-workspace.v1') || '{}').draft === 'Explain activation energy',
      null, { timeout: 3000 });
    return {
      clickToInputMs,
      turnsShown,
      transcriptScrollHeight: scrollHeight,
      heapUsedBytes: metric(after, 'JSHeapUsedSize'),
      heapDeltaBytes: metric(after, 'JSHeapUsedSize') - metric(before, 'JSHeapUsedSize'),
      longTaskTotalMs: round(tasks.reduce((sum, item) => sum + item.duration, 0)),
      typing,
      requestCount: requests.length,
    };
  } finally { await context.close(); }
}

async function searchRun(browser, origin) {
  const context = await newContext(browser);
  const page = await context.newPage();
  try {
    await page.goto(origin);
    await page.waitForSelector('#hero-search-input');
    const seed = workspaceSeed();
    await page.evaluate(value => {
      localStorage.setItem('orbit.links', JSON.stringify(value.links));
      localStorage.setItem('orbit.reader-highlights.v1', JSON.stringify(value.highlights));
      localStorage.setItem('orbit.saved-readings.v1', JSON.stringify(value.readings));
    }, seed);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#command-input');
    return await page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const input = document.querySelector('#command-input');
      input.focus();
      const type = async term => {
        const start = performance.now();
        for (let i = 1; i <= term.length; i += 1) {
          input.value = term.slice(0, i);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await frame();
        }
        await frame();
        return performance.now() - start;
      };
      const keys = [];
      const frames = [];
      for (const term of ['reaction rates', 'activation energy', 'in:study is:link chemistry']) {
        await frame();
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        for (let i = 1; i <= term.length; i += 1) {
          const at = performance.now();
          input.value = term.slice(0, i);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          keys.push(performance.now() - at);
          await frame();
          frames.push(performance.now() - at);
        }
        await frame();
      }
      const sorted = [...keys].sort((a, b) => a - b);
      return {
        keystrokes: keys.length,
        keyAverageMs: Number((keys.reduce((n, v) => n + v, 0) / keys.length).toFixed(2)),
        keyP95Ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
        keyWorstMs: Number(sorted.at(-1).toFixed(2)),
        frameAverageMs: Number((frames.reduce((n, v) => n + v, 0) / frames.length).toFixed(2)),
        suggestionsVisible: Boolean(document.querySelector('[role="listbox"]')?.getClientRects().length),
      };
    });
  } finally { await context.close(); }
}

async function canvasRun(browser, origin, nodes) {
  const context = await newContext(browser);
  const page = await context.newPage();
  try {
    await page.goto(origin);
    await page.waitForSelector('#hero-search-input');
    await page.evaluate(seed => localStorage.setItem('orbit.boards.v1', JSON.stringify(seed)), boardSeed(nodes));
    await page.evaluate(() => localStorage.setItem('orbit.canvas-mode.v1', 'board'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#canvas-toggle');
    await page.evaluate(() => {
      window.__canvasStart = performance.now();
      document.querySelector('#canvas-toggle').click();
    });
    await page.waitForSelector('.cb-toolbar', { timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('.cb-card').length > 0, null, { timeout: 30000 });
    const landed = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
      requestAnimationFrame(() => resolve({ openMs: Math.round(performance.now() - window.__canvasStart),
        rendered: document.querySelectorAll('.cb-card').length })))));
    // Keep every wheel and frame inside one evaluation: CDP round trips cost more
    // than the frame on this machine and would hide the real cost.
    const zoom = await page.evaluate(async () => {
      const viewport = document.querySelector('.cb-viewport');
      const box = viewport.getBoundingClientRect();
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const times = [];
      for (let i = 0; i < 15; i += 1) {
        const at = performance.now();
        viewport.dispatchEvent(new WheelEvent('wheel', {
          deltaY: -40, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2,
          bubbles: true, cancelable: true,
        }));
        await frame();
        times.push(performance.now() - at);
      }
      await new Promise(resolve => setTimeout(resolve, 250));
      const after = performance.now();
      await frame();
      const sorted = [...times].sort((a, b) => a - b);
      return {
        zoomFrameMedianMs: Math.round(sorted[7] * 10) / 10,
        zoomFrameWorstMs: Math.round(sorted.at(-1) * 10) / 10,
        settleFrameMs: Math.round((performance.now() - after) * 10) / 10,
      };
    });
    return { openMs: landed.openMs, renderedCards: landed.rendered, totalCards: nodes, ...zoom };
  } finally { await context.close(); }
}

async function serviceWorkerRun(browser, origin) {
  const context = await newContext(browser, { serviceWorkers: 'allow' });
  const page = await context.newPage();
  const first = [];
  page.on('request', request => first.push(request.url()));
  try {
    await page.goto(origin, { waitUntil: 'load' });
    await page.waitForSelector('#hero-search-input');
    await waitForOfflineShell(page);
    const installedMs = await page.evaluate(() => Math.round(performance.now()));
    const state = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      const names = await caches.keys();
      const sizes = {};
      for (const name of names) sizes[name] = (await (await caches.open(name)).keys()).length;
      return { controlled: Boolean(navigator.serviceWorker.controller), registered: Boolean(registration), cacheNames: names.length, cachedByCache: sizes,
        shellRequests: performance.getEntriesByType('resource').filter(item => /\/assets\//.test(item.name)).length };
    });
    const requestCount = first.length;
    await context.setOffline(true);
    const offline = [];
    for (let run = 0; run < trials; run++) {
      const response = await page.reload({ waitUntil: 'domcontentloaded' });
      if (!response?.ok() || !response.fromServiceWorker()) throw new Error('The offline shell did not serve the document.');
      await page.waitForFunction(() => Boolean(document.querySelector('#hero-search-input') &&
        performance.getEntriesByName('first-contentful-paint').length));
      offline.push(await page.evaluate(() => ({
        fcp: performance.getEntriesByName('first-contentful-paint')[0].startTime,
        ready: Math.round(performance.now()),
      })));
    }
    return { ...state, requestCount, installedMs, offlineFcpMs: median(offline.map(row => row.fcp)),
      offlineReadyMs: median(offline.map(row => row.ready)), offlineTrials: offline.length };
  } finally { await context.close(); }
}

async function medianCanvas(browser, origin, nodes, count) {
  const runs = [];
  for (let i = 0; i < count; i += 1) runs.push(await canvasRun(browser, origin, nodes));
  const keys = Object.keys(runs[0]).filter(key => typeof runs[0][key] === 'number');
  return { ...runs[0], ...Object.fromEntries(keys.map(key => [key, median(runs.map(run => run[key]))])) };
}

let server, browser;
try {
  server = await preview({ build: { outDir: distDir }, preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port + '/';
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });

  const inventory = await buildInventory(distDir);
  const only = (process.env.PERF_ONLY || '').split(',').filter(Boolean);
  const want = name => !only.length || only.includes(name);
  const desktop = [];
  const mobile = [];
  if (want('load')) for (let i = 0; i < trials; i += 1) {
    desktop.push(await coldLoad(browser, origin, {}));
    mobile.push(await coldLoad(browser, origin, { mobile: true }));
  }
  const pickMedian = rows => Object.fromEntries(Object.keys(rows[0]).filter(key => typeof rows[0][key] === 'number')
    .map(key => [key, median(rows.map(row => row[key]))]));
  const result = {
    measuredAt: new Date().toISOString(),
    dist: distDir,
    chromium: browser.version(),
    trials,
    inventory,
    ...(want('load') ? {
      desktopCold: { ...pickMedian(desktop), duplicateResources: desktop[0].duplicateResources },
      mobileCold: { ...pickMedian(mobile), duplicateResources: mobile[0].duplicateResources },
    } : {}),
    ...(want('dashboard') ? {
      dashboardEmpty: await dashboardRun(browser, origin, 0),
      dashboardLong: await dashboardRun(browser, origin, 16),
    } : {}),
    ...(want('search') ? { searchLargeWorkspace: await searchRun(browser, origin) } : {}),
    ...(want('canvas') ? {
      canvas150: await medianCanvas(browser, origin, 150, Number(process.env.CANVAS_TRIALS || 3)),
      canvas600: await medianCanvas(browser, origin, 600, Number(process.env.CANVAS_TRIALS || 3)),
    } : {}),
    ...(want('sw') ? { serviceWorker: await serviceWorkerRun(browser, origin) } : {}),
  };
  if (only.length) {
    const previous = JSON.parse(await readFile(outPath, 'utf8').catch(() => '{}'));
    Object.assign(previous, result);
    Object.assign(result, previous);
  }
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser?.close();
  await server?.close();
}
