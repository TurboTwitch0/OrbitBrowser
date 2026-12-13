import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let browser;
let server;
let origin;
before(async () => {
  server = await createServer({
    server: { host: '127.0.0.1', port: 0, hmr: false },
    cacheDir: 'node_modules/.vite-orbit-tests', logLevel: 'error',
  });
  await server.listen();
  origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const web = {
  url: 'https://example.com/', title: 'Example',
  paragraphs: ['An example of a readable page about moving through space.', 'The next section is about the atmosphere.'],
};

const references = ['Photosynthesis', 'Chlorophyll', 'Light reaction'].map((title, i) => ({
  id: 'wikipedia:' + (i + 1), title, url: 'https://en.wikipedia.org/?curid=' + (i + 1),
  excerpt: title + ' is a topic in plant biology. Plants absorb light to convert carbon dioxide into sugars.',
}));

async function launch(t, path = '/', options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block', ...options,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(6000);
  const calls = [];
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/orbit-sources') {
      const body = req.postDataJSON();
      calls.push(body);
      const sources = body.kind === 'code' ? [{
        id: 'mdn:map', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map',
        title: 'Array.prototype.map()', excerpt: 'The map method creates a new array by calling a function on each element.',
      }] : references;
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: [{ type: 'step', text: 'Checking references' }, ...sources.map(source => ({ type: 'source', source })),
          { type: 'done' }].map(event => JSON.stringify(event) + '\n').join(''),
      });
    }
    if (url.pathname === '/api/orbit-reader') {
      const body = req.postDataJSON();
      calls.push(body);
      return route.fulfill({ json: { ...web, url: body.url, blockedBy: 'frame-ancestors' } });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
    return route.continue();
  });
  await page.goto(origin + path);
  await page.locator('.shell').waitFor({ state: 'attached', timeout: 30000 });
  const enter = async (selector, value) => {
    const input = page.locator(selector);
    await input.fill(value);
    await input.press('Enter');
  };
  return { page, calls, enter, button: name => page.getByRole('button', { name, exact: true }) };
}

test('both search bars group results, switch spaces and tabs, and reject unsafe addresses', async t => {
  const { page, calls, enter } = await launch(t);
  await page.keyboard.press('Control+k');
  const input = page.locator('#command-input');
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  const menu = page.locator('#command-input-suggestions');
  assert.deepEqual(await menu.locator('[role=group]').evaluateAll(nodes => nodes.map(node => node.ariaLabel)),
    ['Spaces', 'Open tabs', 'TurboAgents']);
  await input.press('Escape');
  assert.equal(await menu.isVisible(), false);
  await enter('#hero-search-input', 'Study');
  assert.match(await page.locator('.statusbar').innerText(), /Study space/);
  await enter('#command-input', 'Ideas in the making');
  assert.match(await page.locator('.statusbar').innerText(), /Workshop space/);
  await enter('#command-input', 'Home');
  await enter('#command-input', 'javascript:alert(1)');
  await menu.getByRole('alert').waitFor();
  assert.equal(await page.locator('.orbit-remote').count(), 0);
  assert.deepEqual(calls, []);
  await input.fill('What is photosynthesis?');
  const current = menu.locator('[aria-selected=true]');
  assert.match(await current.innerText(), /Ask Turbo AI/);
  await input.press('ArrowDown');
  assert.match(await current.innerText(), /Search with sources/);
  await input.press('ArrowUp');
  assert.match(await current.innerText(), /Ask Turbo AI/);
});

test('typed and clicked mentions route private workspace lookups and follow-ups without HTTP', async t => {
  const { page, calls, button } = await launch(t);
  const input = page.locator('#hero-search-input');
  await input.fill('@');
  const options = page.locator('#hero-search-input-suggestions [role=option]');
  assert.equal(await options.count(), 5);
  await input.press('ArrowUp');
  await input.press('Enter');
  await button('Remove @TabManager').waitFor();
  assert.equal(await input.inputValue(), '');
  await input.fill('Summarize my open tabs');
  await input.press('Enter');
  await page.locator('.or-tab-list').waitFor();
  assert.equal(await page.locator('.or-tab-list button').count(), 11);
  await button('Find notes in Study').click();
  const answer = page.locator('.orbit-agent-turn').last();
  assert.match(await answer.innerText(), /Reaction rates/);
  assert.match(await answer.innerText(), /1 note in Study/);
  await answer.locator('.or-tab-list button').click();
  await page.locator('.page-notes').waitFor();
  await page.locator('#command [data-mention]').click();
  await page.locator('#command-input-suggestions').getByRole('option', { name: /@Study/ }).click();
  await button('Remove @Study').click();
  assert.deepEqual(calls, []);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), null);
});

test('recent searches persist, support individual deletion, and clear from both menus', async t => {
  const { page, enter, button } = await launch(t);
  for (const query of ['Photosynthesis', 'Chlorophyll']) {
    await enter('#hero-search-input', query);
    await page.locator('.orbit-agent-turn').last().locator('.or-answer-actions').waitFor();
    await button('Workspaces').click();
    await button('Close browser').click();
  }
  await page.reload();
  await page.locator('#command-input').click();
  const remove = button('Delete recent search Photosynthesis');
  await remove.locator('..').hover();
  await remove.click();
  assert.equal(await remove.count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('#hero-search-input').click();
  assert.equal(await button('Delete recent search Chlorophyll').count(), 1);
  await button('Clear all').click();
  await page.reload();
  await page.locator('#command-input').click();
  assert.equal(await button('Clear all').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.recent-searches.v1')), '[]');
});

test('blocked sites stay in the tab and support retry, Reader, external open, summary, copy and saved notes', async t => {
  const { page, calls, enter, button } = await launch(t, '/', { permissions: ['clipboard-read', 'clipboard-write'] });
  await enter('#hero-search-input', 'example.com');
  await page.locator('.orbit-recovery').waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
  const external = page.getByRole('link', { name: 'Open Externally' });
  assert.equal(await external.getAttribute('href'), web.url);
  assert.equal(await external.getAttribute('target'), '_blank');
  assert.equal(await external.getAttribute('rel'), 'noopener noreferrer');
  await button('Retry').click();
  await button('Open in Reader View').waitFor();
  assert.equal(calls.length, 2);
  await button('Open in Reader View').click();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
  await button('Web page').click();
  await button('Summarize with Turbo AI').click();
  await page.locator('.or-kind-digest').waitFor();
  assert.match(await page.locator('.or-kind-digest').innerText(), /the atmosphere/);
  assert.equal(calls.length, 2);
  await button('Copy').click();
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('the atmosphere'));
  await button('Save to Notes/Canvas').click();
  await button('View note').click();
  const editor = page.getByRole('textbox', { name: 'Note text' });
  assert.match(await editor.inputValue(), /the atmosphere/);
  await editor.fill('Edited findings about the atmosphere.');
  await button('Close browser').click();
  await page.reload();
  assert.equal(await editor.inputValue(), 'Edited findings about the atmosphere.');
  await page.locator('#canvas-toggle').click();
  await page.locator('#workspace').getByText('Summarize Example', { exact: true }).first().waitFor();
  await page.locator('#canvas-toggle').click();
  await button('Remove note').click();
  await button('Remove').click();
  await editor.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.answer-notes.v1')), '[]');
});

test('direct dashboard links, agent menu in React, code docs, study, and opening all sources', async t => {
  const { page, calls, button, enter } = await launch(t, '/#orbit-dashboard');
  await button('Choose a TurboAgent').click();
  await page.getByRole('option', { name: /@Code/ }).click();
  await button('Remove @Code').waitFor();
  await enter('#orbit-dashboard-query', 'Array.map');
  await page.locator('.or-source-card').waitFor();
  assert.equal(calls[0].kind, 'code');
  assert.match(await page.locator('.or-kind-digest').innerText(), /Array.prototype.map/);
  const query = page.locator('#orbit-dashboard-query');
  await query.fill('@Stu');
  await query.press('Enter');
  assert.equal(await query.inputValue(), '');
  await button('Remove @Study').waitFor();
  await enter('#orbit-dashboard-query', 'Photosynthesis');
  await page.locator('.or-kind-study').waitFor();
  await button('Reveal source answer').first().click();
  assert.equal(await button('Hide source answer').count(), 1);
  await button('Open sources in tabs').last().click();
  assert.equal(await page.locator('.orbit-source-tab').count(), 4);
  await page.locator('.or-kind-study .or-source-card').last().click();
  assert.equal(await page.locator('.orbit-source-tab [aria-current=page]').innerText(), 'Light reaction');
  await page.locator('.orbit-source-tab button').first().click();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /creates a new array/);
});

test('a slow site times out and a new page can load in the same pane', async t => {
  const { page, enter, button } = await launch(t);
  await page.route('**/api/orbit-reader', route => route.fulfill({ json: web }));
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route('https://example.com/**', async route => {
    await hold;
    await route.fulfill({ contentType: 'text/html', body: '<main>Loaded</main>' }).catch(() => {});
  });
  await page.clock.install();
  await enter('#command-input', 'example.com');
  await page.locator('iframe').waitFor();
  await page.clock.fastForward(13000);
  await page.getByText(/took too long to open/).waitFor();
  release();
  await button('Retry').click();
  await page.frameLocator('iframe').getByText('Loaded').waitFor();
  await page.locator('.orbit-remote-loading').waitFor({ state: 'detached' });
  await page.evaluate(() => document.dispatchEvent(new SecurityPolicyViolationEvent('securitypolicyviolation', {
    effectiveDirective: 'frame-src', blockedURI: 'https://example.com/', disposition: 'enforce',
  })));
  await page.getByText(/security policy prevents/).waitFor();
  await enter('.orbit-remote-address input', 'file:///invalid');
  await page.locator('.orbit-remote-address-error').waitFor();
  await button('Open in Reader View').click();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /Example/);
});

test('cursor glow changes only during motion, fades on leave and respects reduced motion on mobile', async t => {
  const { page } = await launch(t, '/', { reducedMotion: 'no-preference', viewport: { width: 390, height: 844 } });
  await page.mouse.move(146, 212);
  const root = page.locator('#orbit-root');
  await page.waitForFunction(() => document.querySelector('#orbit-root').style.getPropertyValue('--cursor-x') === '146px');
  assert.equal(await root.evaluate(el => el.style.getPropertyValue('--cursor-y')), '212px');
  assert.equal(await root.evaluate(el => getComputedStyle(el, '::after').pointerEvents), 'none');
  await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerleave')));
  assert.equal(await root.getAttribute('data-cursor-glow'), null);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(77, 92);
  assert.equal(await root.evaluate(el => getComputedStyle(el, '::after').display), 'none');
  assert.equal(await root.getAttribute('data-cursor-glow'), null);
  await page.locator('#command-input').focus();
  const box = await page.locator('#command-input-suggestions').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844);
});

test('a thrown document renderer is contained and can reopen in Reader View', async t => {
  const { page, enter, button } = await launch(t);
  // Inject a test-only render fault into Vite's response, without a fault hook in production.
  await page.route('**/src/RemoteView.jsx*', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace(/function RemoteDocument\([^\n]+\)\s*\{/,
      "$&\n if (!readerOnly && entry.url === 'https://example.com/') throw new Error('intentional test fault');");
    assert.notEqual(body, source);
    await route.fulfill({ response, body });
  });
  await page.reload();
  await enter('#hero-search-input', 'example.com');
  await page.getByText('The page viewer stopped unexpectedly.').waitFor();
  await enter('#command-input', 'Study');
  assert.match(await page.locator('.statusbar').innerText(), /Study space/);
  await button('Open in Reader View').click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-reader').innerText(), /moving through space/);
});

test('a failed API request never embeds an unverified site, and a late reply cannot overwrite the next tab', async t => {
  const { page, enter, button } = await launch(t);
  const slow = Promise.withResolvers();
  const started = Promise.withResolvers();
  await page.route('**/api/orbit-reader', async route => {
    const url = route.request().postDataJSON().url;
    if (url.includes('slow.')) {
      started.resolve();
      await slow.promise;
      return route.fulfill({ json: { ...web, url, title: 'Slow site' } }).catch(() => {});
    }
    return route.fulfill({ status: 504, json: { error: 'Site unavailable.' } });
  });
  await enter('#command-input', 'slow.example.com');
  await started.promise;
  await enter('#command-input', 'fast.example.com');
  await page.getByText('Site unavailable.').waitFor();
  slow.resolve();
  assert.equal(await page.locator('.orbit-source-tab').count(), 2);
  assert.equal(await page.locator('iframe').count(), 0);
  assert.equal(await page.locator('.orbit-remote-address input').inputValue(), 'https://fast.example.com/');
  await button('Close tab fast.example.com').click();
  await page.getByText('Slow site').first().waitFor();
  assert.equal(await page.locator('.orbit-source-tab').count(), 1);
});

test('stop restores an interrupted prompt, and another query can finish right away', async t => {
  const { page, enter, button } = await launch(t, '/#orbit-dashboard');
  const slow = Promise.withResolvers();
  await page.route('**/api/orbit-sources', async route => {
    await slow.promise;
    await route.abort().catch(() => {});
  });
  await enter('#orbit-dashboard-query', '@Research photosynthesis');
  await page.locator('.orbit-agent-loading').waitFor();
  assert.match(await page.locator('.orbit-agent-loading').innerText(), /Research/);
  await button('Stop').click();
  slow.resolve();
  await page.waitForFunction(() => document.querySelector('#orbit-dashboard-query').value === 'photosynthesis');
  await enter('#orbit-dashboard-query', 'What is 14 + 16?');
  await page.locator('.or-answer-actions').waitFor();
  assert.match(await page.locator('.or-formatted').innerText(), /30/);
  assert.equal(await page.locator('.orbit-agent-turn').count(), 1);
});

test('the existing TurboAgents screen handles source actions and shares the mention picker', async t => {
  const { page, calls, enter } = await launch(t, '/#turbo-search');
  await enter('#turbo-input', 'Photosynthesis');
  await page.locator('.turbo-search-card').first().waitFor();
  assert.equal(await page.locator('.turbo-search-card').count(), 3);
  await page.locator('[data-reply="open"]').click();
  assert.equal(await page.locator('.orbit-source-tab').count(), 3);
  await page.locator('[data-reply="save"]').click();
  assert.equal(await page.locator('[data-reply="save"]').innerText(), 'Saved');
  await page.locator('.turbo-compose [data-mention]').click();
  await page.getByRole('option', { name: /@TabManager/ }).click();
  await enter('#turbo-input', 'Find notes in Study');
  await page.locator('.or-workspace').waitFor();
  assert.match(await page.locator('.or-workspace').innerText(), /Reaction rates/);
  assert.equal(calls.length, 1);
});

test('switching source tabs restores safe reader text and scroll position, and a new embed checks the site again', async t => {
  const { page, enter, button } = await launch(t);
  const opened = [];
  await page.route('**/api/orbit-reader', async route => {
    const url = route.request().postDataJSON().url;
    opened.push(url);
    await route.fulfill({ json: { url, title: new URL(url).hostname, blockedBy: 'x-frame-options',
      paragraphs: ['<img src=x onerror="throw Error()"> is just text.', ...Array(60).fill(web.paragraphs[0])] } });
  });
  await enter('#command-input', web.url);
  await button('Open in Reader View').click();
  const article = page.locator('.orbit-remote-reader');
  await article.waitFor();
  assert.equal(await article.locator('img').count(), 0);
  await article.evaluate(element => new Promise(resolve => {
    element.addEventListener('scroll', () => requestAnimationFrame(resolve), { once: true });
    element.scrollTop = 310;
  }));
  await enter('#command-input', 'another.example.com');
  await page.locator('.orbit-recovery').waitFor();
  await button('example.com').click();
  await article.waitFor();
  assert.equal(await article.evaluate(element => element.scrollTop), 310);
  assert.equal(opened.length, 2);
  await button('Web page').click();
  await page.locator('.orbit-recovery').waitFor();
  assert.equal(opened.length, 3);
});

test('wider searches use the chosen provider in Orbit, with an explicit device link if blocked', async t => {
  const { page, calls, button } = await launch(t);
  await page.locator('#settings-toggle').click();
  await page.locator('#settings-engine').selectOption('google');
  await button('Save settings').click();
  await page.locator('#command-input').fill('planets & moons');
  await page.getByRole('option', { name: /Search Google/ }).click();
  await page.locator('.orbit-recovery').waitFor();
  assert.deepEqual(calls, [{ url: 'https://www.google.com/search?q=planets%20%26%20moons' }]);
  const outgoing = page.getByRole('link', { name: 'Open Externally' });
  assert.equal(await outgoing.getAttribute('href'), calls[0].url);
  assert.equal(new URL(page.url()).origin, origin);
});

test('reflow keeps the latest answer on screen and releases the scroll position for manual reading', async t => {
  const { page, enter } = await launch(t, '/#orbit-dashboard', { reducedMotion: 'no-preference' });
  await enter('#orbit-dashboard-query', 'Summarize my open tabs');
  await page.locator('.or-workspace').waitFor();
  await enter('#orbit-dashboard-query', '@Study Photosynthesis');
  await page.locator('.or-kind-study').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const panel = document.querySelector('.orbit-agent-scroll').getBoundingClientRect();
    const active = document.querySelector('.or-kind-study').getBoundingClientRect();
    return panel.height < 400 && active.top >= panel.top && active.top < panel.bottom;
  });
  const transcript = page.locator('.orbit-agent-scroll');
  await transcript.evaluate(panel => {
    panel.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
    panel.scrollTop = 0;
  });
  await page.setViewportSize({ width: 380, height: 844 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await transcript.evaluate(panel => panel.scrollTop), 0);
});
