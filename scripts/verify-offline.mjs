// Production-only integration test. No external API calls or model downloads.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { preview } from 'vite';
import { launchCheckBrowser, touchContext, waitForOfflineShell } from './browser-checks.mjs';

const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' });
let browser;
try {
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await launchCheckBrowser();
  const context = await touchContext(browser, { width: 390, height: 780 }, { reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  const posts = [];
  page.on('pageerror', error => errors.push(error.message));
  context.on('request', request => {
    if (request.method() === 'POST') posts.push(new URL(request.url()).pathname);
  });
  const enter = async (selector, text) => {
    await page.locator(selector).fill(text);
    await page.locator(selector).press('Enter');
  };

  await page.goto(origin);
  await page.locator('.shell').waitFor();
  // Wait for an actual committed cache, including every deferred chunk.
  await waitForOfflineShell(page);
  const assets = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => new URL(entry.name).pathname).filter(name => name.startsWith('/assets/') && name.endsWith('.js')));
  assert.ok(assets.some(name => name.startsWith('/assets/index-')));
  assert.deepEqual(assets.filter(name => /\/(?:react-vendor|App|AgentDashboard|turbo|canvas|TabManagerPanel)-/.test(name)), []);
  const scripts = await Promise.all([...new Set(assets)].map(name => readFile(new URL('../dist' + name, import.meta.url))));
  const bytes = scripts.reduce((n, file) => n + file.length, 0);
  const gzip = scripts.reduce((n, file) => n + gzipSync(file).length, 0);
  console.log('Home scripts excluding background offline cache', bytes, 'bytes,', gzip, 'bytes gzip');

  await page.evaluate(() => localStorage.setItem('orbit.saved-readings.v1', JSON.stringify([{
    url: 'https://example.org/saved', title: 'Garden pages', paragraphs: ['A chapter about growing cilantro.'],
  }])));
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await page.evaluate(() => !navigator.onLine && !!navigator.serviceWorker.controller), true);
  // Neither the exporter nor the lazy restore preview should need a connection.
  const spaces = page.locator('[data-mobile="spaces"]');
  await spaces.click();
  await page.locator('#settings-toggle').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-workspace').click()]);
  const buffer = await readFile(await download.path());
  const savedPages = JSON.parse(buffer.toString()).keys['orbit.saved-readings.v1'];
  assert.equal(JSON.parse(savedPages)[0].title, 'Garden pages');
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#restore-workspace').click()]);
  await picker.setFiles({ name: download.suggestedFilename(), mimeType: 'application/json', buffer });
  const privacy = page.locator('#privacy-dialog');
  await privacy.locator('[data-confirm-restore]').waitFor({ timeout: 6000 });
  await privacy.locator('[data-cancel-restore]').click();
  await privacy.locator('[data-privacy-close]').click();
  if (await spaces.getAttribute('aria-expanded') === 'true') await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.saved-readings.v1')), savedPages);
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.backup-journal.v1')), null);
  assert.deepEqual(posts, []);
  console.log('Verified offline backup download, review and cancellation on a phone.');

  // A selective restore must survive its own reload without a network, and
  // changes to a different collection must remain untouched.
  await page.evaluate(() => {
    localStorage.removeItem('orbit.saved-readings.v1');
    localStorage.setItem('orbit.pages', JSON.stringify({ journalBody: 'New offline entry' }));
  });
  await spaces.click();
  await page.locator('#settings-toggle').click();
  await page.locator('#restore-workspace-file').setInputFiles({ name: 'offline.json', mimeType: 'application/json', buffer });
  await privacy.locator('[data-choose="none"]').click();
  await privacy.locator('[data-restore-item="orbit.saved-readings.v1"]').check();
  await Promise.all([page.waitForEvent('domcontentloaded'), privacy.locator('[data-confirm-restore]').click()]);
  await page.locator('.shell').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('orbit.saved-readings.v1')), savedPages);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.pages')).journalBody), 'New offline entry');
  assert.deepEqual(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('orbit.backup-journal.v1')).previous)), ['orbit.saved-readings.v1']);
  assert.deepEqual(posts, []);
  console.log('Restored just the missing readings offline while preserving a newer journal.');

  await page.locator('#command-input').fill('cilantro');
  await page.getByRole('option', { name: /Garden pages/ }).click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-excerpt').first().innerText(), /growing cilantro/);
  const manager = page.locator('dialog.orbit-tabs-dialog');
  const manage = name => manager.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: 'Manage source tabs', exact: true }).click({ timeout: 5000 });
  await manage('Sessions').click();
  await manager.getByLabel('Session name').fill('Garden review');
  await manage('Save 1 tab').click();
  await manager.getByText(/Saved “Garden review”/).waitFor();
  await manage('Tabs').click();
  await manage('Close Garden pages').click({ timeout: 5000 });
  await page.getByRole('alertdialog').getByRole('button', { name: 'Close tab', exact: true }).click();
  await manager.getByText(/Restore point saved/).waitFor();
  await manage('Close tab manager').click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await enter('#command-input', 'Restore my Garden review session');
  await manage('Apply').click();
  await page.locator('.orbit-remote-reader').waitFor();
  assert.match(await page.locator('.orbit-remote-excerpt').first().innerText(), /growing cilantro/);
  console.log('Restored a closed reading session from a deferred chunk after an offline reload.');
  await enter('.orbit-remote-address input', 'growing cilantro');
  const results = page.getByRole('region', { name: 'Web results' });
  await results.getByRole('status').filter({ hasText: /offline/i }).waitFor();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await results.locator('.web-saved').getByText(/A chapter about growing cilantro/).waitFor();
  assert.equal(await results.locator('.web-engines a, .web-retry a').count(), 0);
  await results.getByRole('link', { name: /Garden pages.*Read offline/ }).click();
  await page.locator('.orbit-remote-excerpt').filter({ hasText: /growing cilantro/ }).waitFor();
  await page.getByRole('button', { name: 'Back in browser' }).click();
  await results.getByRole('status').filter({ hasText: /offline/i }).waitFor();
  assert.equal(await page.locator('.orbit-remote-address input').inputValue(), 'growing cilantro');
  await context.setOffline(false);
  await results.getByRole('button', { name: 'Retry web search' }).waitFor();
  assert.doesNotMatch(await results.getByRole('status').innerText(), /offline/i);
  await context.setOffline(true);
  await results.getByRole('status').filter({ hasText: /offline/i }).waitFor();
  assert.deepEqual(posts, []);
  await page.getByRole('button', { name: 'Back to workspace', exact: true }).click();
  console.log('Reopened a search offline and followed a matching saved page without a network request.');
  await page.evaluate(() => {
    const board = { id: 'board-garden', title: 'Garden', edges: [], nodes: [
      { id: 'node-prep', title: 'Planting', kind: 'task', tasks: [{ id: 'task-herbs', title: 'Water the herbs' }] },
    ] };
    localStorage.setItem('orbit.boards.v1', JSON.stringify({ version: 1, boards: [board], activeId: board.id }));
    localStorage.setItem('orbit.canvas-mode.v1', 'tabs');
  });
  await enter('#command-input', 'is:task herbs');
  await page.locator('[data-task-id="task-herbs"]:focus').waitFor({ timeout: 8000 });
  await page.keyboard.press('Space');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('orbit.boards.v1')).boards[0].nodes[0].tasks[0].done);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.cb-title-input').waitFor();
  await page.locator('#command-input').fill('is:task herbs');
  await page.locator('#command-input-suggestions').getByText(/No matching open tasks/).waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(posts, []);
  console.log('Found a Canvas task, completed it by keyboard and verified persistence after an offline reload.');
  await page.goto(origin + '/#orbit-dashboard');
  await page.locator('#orbit-dashboard-query').waitFor();
  // Let the lazily mounted dashboard finish its first render before typing.
  await page.waitForTimeout(400);
  await enter('#orbit-dashboard-query', 'What is 5 × 7?');
  const answer = page.locator('.orbit-agent-turn').filter({ hasText: 'Calculator' });
  await answer.first().waitFor({ timeout: 8000 });
  assert.match(await answer.first().innerText(), /\b35\b/);
  await enter('#orbit-dashboard-query', 'Explain evaporation with an everyday example.');
  const turn = page.locator('.orbit-agent-turn[data-turn]').last();
  await turn.getByText(/puddle shrinks/).first().waitFor({ timeout: 5000 });
  await turn.getByRole('button', { name: 'Quiz me on this' }).click({ timeout: 5000 });
  await turn.getByLabel('Missing word or number').fill('surface', { timeout: 5000 });
  await turn.getByRole('button', { name: 'Check', exact: true }).click();
  await turn.getByText(/Saved on this device · 100% correct/).waitFor({ timeout: 3000 });
  await page.goto(origin + '/orbitbrowser/#turbo-ai');
  await enter('#turbo-input', 'What is 9 × 8?');
  assert.match(await page.locator('.turbo-message[data-role=assistant]:not([aria-busy=true])').first().innerText(), /\b72\b/);
  const localReply = page.locator('.turbo-message[data-role=assistant]').last();
  await enter('#turbo-input', 'Explain evaporation with an everyday example.');
  await localReply.filter({ hasText: /puddle shrinks/ }).waitFor({ timeout: 5000 });
  await enter('#turbo-input', 'Quiz me on this');
  await localReply.filter({ hasText: /Try the blanks/ }).waitFor({ timeout: 5000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await enter('#turbo-input', 'Show answers');
  await localReply.filter({ hasText: /from the surface of a liquid/ }).waitFor({ timeout: 5000 });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbit.study-progress.v1')).subjects.evaporation.correct), 1);
  console.log('Verified offline reload, saved Reader, both chats, built-in lessons, quiz and persistent study progress.');

  // Partial files are removable even when no GPU is available. A rejected
  // deletion must leave a retry path in the dashboard and standalone chat.
  const button = name => page.getByRole('button', { name, exact: true });
  for (const target of ['lite', 'standard', 'dashboard']) {
    const dashboard = target === 'dashboard';
    const key = target === 'standard' ? 'webllm/model' : 'orbit-turbo-lite-model-v1';
    await page.evaluate(async key => {
      await (await caches.open(key)).put('/test-file', new Response('sample'));
      if (key === 'webllm/model') await (await caches.open('webllm/config')).put('/test-config', new Response('config'));
    }, key);
    await page.goto(origin + (dashboard ? '/#orbit-dashboard' : '/orbitbrowser/#turbo-ai'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    if (dashboard) {
      await button('Off').click();
      await button('Model settings').click();
      await page.locator('#orbit-model-select').selectOption('lite');
      await button('Close model settings').click();
    }
    else await page.locator('#turbo-model-select').selectOption(target === 'standard' ? 'gpu' : 'lite');
    const message = page.locator(dashboard ? '.orbit-agent-notice' : '#turbo-model-status');
    await button('Remove download').waitFor();
    await page.evaluate(key => {
      const remove = CacheStorage.prototype.delete;
      CacheStorage.prototype.delete = function (name) {
        if (name === key) return Promise.reject(new DOMException('Blocked', 'SecurityError'));
        return remove.call(this, name);
      };
      window.restoreRemoval = () => { CacheStorage.prototype.delete = remove; };
    }, key);
    await button('Remove download').click();
    await button('Confirm remove').click();
    await message.filter({ hasText: /could not.*remove/i }).waitFor({ timeout: 6000 });
    assert.ok(await page.evaluate(key => caches.has(key), key));
    await page.evaluate(() => window.restoreRemoval());
    await button('Remove download').click();
    await button('Confirm remove').click();
    await message.filter({ hasText: /downloaded model removed/i }).waitFor();
    assert.equal(await page.evaluate(key => caches.has(key), key), false);
    await button('Remove download').waitFor({ state: 'hidden' });
  }
  await waitForOfflineShell(page);
  console.log('Verified failed model removal, retry and preservation of the offline app.');

  // OCR assets are bundled separately and fetched from this preview on demand.
  await context.setOffline(false);
  await page.goto(origin + '/orbitbrowser/#turbo-ai');
  await page.locator('#turbo-screen').click();
  const png = await page.evaluate(() => {
    const sample = document.createElement('canvas');
    sample.width = 1000;
    sample.height = 300;
    const pen = sample.getContext('2d');
    pen.fillStyle = 'white';
    pen.fillRect(0, 0, sample.width, sample.height);
    pen.fillStyle = 'black';
    pen.font = '52px sans-serif';
    pen.fillText('Project Lantern', 48, 104);
    pen.fillText('Meeting at noon on Friday', 48, 185);
    return sample.toDataURL().split(',')[1];
  });
  await page.locator('#turbo-screen-file').setInputFiles({
    name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  await page.locator('#turbo-screen-text').waitFor({ timeout: 48000 });
  assert.match(await page.locator('#turbo-screen-text').inputValue(), /Project Lantern/i);
  await page.locator('#turbo-screen-use').click();
  await page.locator('#turbo-input').fill('Review Project Lantern');
  await page.locator('#turbo-private-end').click();
  await page.locator('#turbo-computer').click();
  await page.locator('#turbo-computer-file').setInputFiles({
    name: 'private.txt', mimeType: 'text/plain', buffer: Buffer.from('Project Lantern\nBring the financial report.'),
  });
  const previewText = page.locator('#turbo-computer-document');
  await previewText.waitFor();
  await previewText.evaluate(el => el.setSelectionRange(0, 'Project Lantern'.length));
  await page.locator('#turbo-computer-select').click();
  const passage = page.locator('#turbo-computer-passage');
  assert.equal(await passage.inputValue(), 'Project Lantern');
  await page.locator('#turbo-computer-use').click();
  await page.locator('#turbo-input').fill('Summarize the financial report');
  await page.locator('#turbo-private-end').click();
  await page.locator('#turbo-computer').click();
  assert.equal(await passage.inputValue(), '');
  assert.equal(await previewText.inputValue(), '');
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /Lantern|financial report/i);
  assert.deepEqual(posts, []);
  assert.deepEqual(errors, []);
  console.log('Verified screenshot OCR, file selection and private draft cleanup.');

  // A new, disposable profile on the loopback preview keeps quota pressure
  // separate from the offline and model-cache checks. Never fill user storage.
  const notes = await browser.newPage({ serviceWorkers: 'block' });
  notes.on('pageerror', error => errors.push(error.message));
  await notes.goto(origin);
  assert.equal(new URL(notes.url()).origin, origin);
  await notes.getByRole('button', { name: 'New note', exact: true }).click();
  await notes.locator('#note-title').fill('Quota check');
  await notes.locator('#note-body').fill('Last saved version');
  await notes.getByRole('button', { name: 'Create note', exact: true }).click();
  const body = notes.getByRole('textbox', { name: 'Note text' });
  await body.waitFor();
  await notes.evaluate(() => {
    for (const size of [128 * 1024, 4096]) {
      const block = 'x'.repeat(size);
      try {
        for (let i = 0; i < 80; i++) localStorage.setItem('quota-test-' + size + '-' + i, block);
        throw new Error('The test reached its storage safety limit.');
      } catch (error) {
        if (error.name !== 'QuotaExceededError') throw error;
      }
    }
  });
  const savedBody = () => notes.evaluate(() => JSON.parse(localStorage.getItem('orbit.answer-notes.v1'))[0].text);
  // Notes now open in the Notes studio, which reports its own save state.
  const status = notes.locator('.ns-save');
  await body.fill('Edit '.repeat(2000));
  await body.blur();
  await status.filter({ hasText: 'Not saved' }).waitFor({ timeout: 6000 });
  assert.equal(await savedBody(), 'Last saved version');
  await notes.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('quota-test-')) localStorage.removeItem(key);
  });
  await body.fill('Saved after making space');
  await body.blur();
  await status.filter({ hasText: 'Saved on this device' }).waitFor({ timeout: 6000 });
  assert.equal(await savedBody(), 'Saved after making space');
  assert.deepEqual(errors, []);
  await notes.close();
  console.log('Verified note safety and recovery at the actual localStorage quota.');
} finally {
  await browser?.close();
  await server.close();
}
