import assert from 'node:assert/strict';
import test from 'node:test';
import { webMatches } from '../api/orbit-search.js';
import { validBackupValue } from '../src/backup-validation.js';
import { DOCK_STORAGE, addSourceTabs, currentSource, navigateSource, restoreDock, sourceEntry } from '../src/browser-tabs.js';
import { suggestions } from '../src/intent.js';
import { publicSearchText, searchDestination, searchDetails, searchVisit } from '../src/search-request.js';
import { engineLinks, findWebPages, homeSearchName, searchProblem, siteSearch, webShortcut } from '../src/web-search.js';
import { runWorkflow } from '../src/workflows.js';
import { fixSpelling, workspaceCorrection } from '../src/query-fix.js';

test('a workspace spelling suggestion cannot silently change a public question', () => {
  const spaces = [{ id: 'home', label: 'Home', tabs: [
    { id: 'today', title: 'Good morning', category: 'dashboard' },
    { id: 'chem', title: 'Reaction rates', folder: 'Chemistry', category: 'notes' },
  ] }];
  const query = 'what is the price of gold today?';
  assert.match(workspaceCorrection(query, spaces), /price of good/);
  const choice = suggestions(query, spaces, []).groups[0].items[0];
  assert.equal(choice.type, 'search');
  assert.equal(choice.title, query);
  assert.equal(suggestions('chemsitry', spaces, []).groups[0].items[0].workflow, 'tabs');
  assert.equal(fixSpelling('Constructor in JavaScript'), '');
});

test('summarizing a search uses the displayed excerpts and never requests an external search page', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request'); });
  const visit = searchVisit('oranges', 'google');
  const results = [{ url: 'https://example.org/citrus', title: 'Citrus fruit', excerpt: 'Oranges are citrus fruits.' },
    { url: 'https://example.org/growing', title: 'Growing oranges', excerpt: '2 Comments This recipe is missing some of the ingredi…' },
    { url: 'https://example.com/guide', title: 'Citrus guide', excerpt: '' }];
  const summarize = page => runWorkflow('Summarize this page', {
    workflow: 'summarize', signal: new AbortController().signal, context: { page, spaces: [], webTabs: [] },
  });
  const summary = await summarize({ ...visit, results });
  assert.deepEqual(summary.citations, results.map(row => row.url));
  assert.deepEqual(summary.points, [results[0].excerpt, results[1].title, results[2].title]);
  assert.equal(summary.private, true);
  assert.equal(summary.confidence, undefined);
  assert.equal((await summarize(visit)).kind, 'unavailable');
  assert.equal(network.mock.callCount(), 0);
});

test('ordinary topics open web results while questions, computations and workspace actions retain their routes', () => {
  const first = query => suggestions(query, [], []).groups[0]?.items[0];
  for (const q of ['youtube', 'minecraft videos', 'pizza near me', 'weather in London',
    'how to fix a bike chain', 'where to buy shoes', '日本のお菓子', 'receta de paella',
    'Who won the latest World Cup?', 'Will it rain in Texas?', 'Who is the current prime minister of Canada?',
    'Which store is open now?', 'What time does the zoo close?', 'What is the latest version of React?']) {
    assert.equal(first(q).type, 'search', q);
  }
  assert.equal(first('example.com').type, 'website');
  assert.equal(first('15% of 200').type, 'instant');
  assert.equal(first('What is photosynthesis?').webFallback, true);
  assert.equal(first('What is the difference between weather and climate?').type, 'ask');
  assert.equal(first('Why does it rain?').type, 'ask');
  for (const q of ['my calendar', 'my saved chats', 'show my tasks', 'saved readings about exams', 'my notes', '/model draft a note']) {
    const choices = suggestions(q, [], []).groups.flatMap(group => group.items);
    assert.equal(choices.some(item => item.type === 'search' || item.webFallback || ['web', 'research'].includes(item.workflow)), false, q);
  }
});

test('web visits preserve international queries and punctuation through tabs, backups and engine links', () => {
  for (const engine of ['google', 'duckduckgo']) {
    for (const query of ["women's shoes", 'hiking #1', 'C++ & C#', '東京 café', '3 > 2', '100% cotton', '¿Qué es una estrella?', '🔎 中華料理']) {
      const entry = sourceEntry(searchVisit(query, engine));
      assert.deepEqual(searchDetails(entry), { query, engine }, query);
      const backup = JSON.stringify({ tabs: [{ entries: [entry], index: 0 }] });
      assert.equal(validBackupValue(DOCK_STORAGE, backup), true, query);
      assert.deepEqual(currentSource(restoreDock(JSON.parse(backup)).tabs[0]), entry);
      for (const { url } of engineLinks(query, engine)) assert.equal(new URL(url).searchParams.get('q'), query);
    }
  }
  for (const preface of ['look up', 'please search the web for', 'search', 'search for']) {
    assert.equal(searchDetails(searchVisit(preface + ' lemon cake')).query, 'lemon cake');
  }
  assert.equal(searchDetails(searchVisit('search engine design')).query, 'search engine design');
});

test('an offline search remains deferred through restore and releases only its own history entry on resubmission', () => {
  const first = searchVisit('cycle routes');
  const second = searchVisit('river crossings');
  const waiting = { ...second, deferred: true };
  const { state } = addSourceTabs(restoreDock(null), [first], 'home');
  const stored = JSON.stringify(navigateSource(state, waiting));
  assert.ok(validBackupValue(DOCK_STORAGE, stored));
  const restored = restoreDock(JSON.parse(stored));
  assert.equal(currentSource(restored.tabs[0]).deferred, true);
  const tab = restored.tabs[0];
  const option = { ...currentSource(tab), id: tab.id, sourceId: tab.id, category: 'web' };
  const groups = suggestions(second.title, [{ id: 'home', label: 'Home', tabs: [option] }], []).groups;
  assert.equal(groups[0].items[0].type, 'search');
  assert.ok(groups.some(group => group.items.some(item => item.sourceId === tab.id)));
  for (const dock of [navigateSource(restored, second), addSourceTabs(restored, [second], 'home').state]) {
    assert.equal(dock.tabs.length, 1);
    assert.equal(dock.tabs[0].entries.length, 2);
    assert.deepEqual(dock.tabs[0].entries[0], sourceEntry(first));
    assert.deepEqual(currentSource(dock.tabs[0]), sourceEntry(second));
  }
  assert.equal(currentSource(restored.tabs[0]).deferred, true);
});

test('nonpublic inputs and tampered search visits never become automatic index requests', () => {
  for (const query of ['my calendar', 'saved filters', 'pin search draft', '@writer a message', 'example.org',
    'my journal', '/model hello', 'hello@example.org', 'search my notes', 'folder: study', '＃garden', 'notes #drafts',
    'open tabs', 'ｔｏｋｅｎ＝hidden', '\ud800', 'poem\nmy words', 'is:note', 'http://intranet', 'javascript:fake']) {
    assert.equal(publicSearchText(query), '', query);
    assert.equal(searchVisit(query, 'google'), null, query);
  }
  assert.equal(searchVisit('search for https://example.com/'), null);
  const address = searchDestination('solar energy', 'google');
  assert.equal(searchDetails({ url: address }), null);
  for (const url of [address + '&q=dogs', address + '#different', address.replace('www.', 'else.'),
    'https://example.org/?q=dogs', searchDestination('my calendar'), searchDestination('is:note travel')]) {
    const candidate = { url, title: 'Trusted result', search: true };
    assert.equal(sourceEntry(candidate), null, url);
    assert.equal(validBackupValue(DOCK_STORAGE, JSON.stringify({ tabs: [{ entries: [candidate] }] })), false);
  }
});

test('site search destinations are fixed and only appear for recognized home pages', () => {
  const site = siteSearch(new URL('https://www.youtube.com/'));
  assert.equal(site.action, 'https://www.youtube.com/results');
  assert.equal(site.field, 'search_query');
  for (const address of ['www.youtube.com/watch?v=1', 'www.google.com/?x=2', 'www.google.com.example.org', 'notgoogle.com', 'm.github.com']) {
    assert.equal(siteSearch(new URL('https://' + address)), null);
  }
  assert.equal(webShortcut('open YouTube').url, 'https://www.youtube.com/');
  assert.equal(homeSearchName(new URL('https://www.khanacademy.org/')), 'Khan Academy');
  assert.equal(homeSearchName(new URL('https://minecraft.net/')), 'Minecraft');
  for (const address of ['www.reddit.com/r/topic', 'reddit.com/?q=private', 'reddit.com/#private', 'reddit.com.example.org', 'user.reddit.com', 'example.org']) {
    assert.equal(homeSearchName(new URL('https://' + address)), '', address);
  }
  assert.equal(webShortcut('crazy games').url, 'https://www.crazygames.com/');
  assert.equal(webShortcut('a new unknown company'), null);
  assert.equal(new URL(webShortcut('cats & dogs on YouTube').url).searchParams.get('search_query'), 'cats & dogs');
  assert.equal(new URL(webShortcut('bakery near me').url).searchParams.get('query'), 'bakery near me');
  assert.match(webShortcut('bakery near me').note, /location/);
  assert.match(webShortcut('Who won the latest World Cup?').note, /publication date/);
  assert.equal(new URL(webShortcut('Will it rain tomorrow?').url).searchParams.get('q'), 'Will it rain tomorrow?');
});

test('ranking favors a matching domain, avoids incidental mentions and removes account menus', () => {
  const candidates = [
    { title: 'Crazy Games', url: 'https://sample.example.org/' },
    { title: 'Free Games on CrazyGames', url: 'https://www.crazygames.com/' },
    { title: 'Games', url: 'https://example.org/' },
  ];
  assert.deepEqual(webMatches('crazy games', 'mwmbl', { results: candidates }).map(item => item.url),
    ['https://www.crazygames.com/', 'https://sample.example.org/']);
  const rows = webMatches('C++', 'mwmbl', { results: [
    { title: 'C++ examples', url: 'https://github.com/user/project', content: 'Saved searches Use saved searches to filter…' },
    { title: 'Cooking', url: 'https://example.org/' },
  ] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].snippet, '');
  for (const [term, title] of [['rain', 'Ukraine'], ['AI', 'Mail'], ['car', 'Credit cards']]) {
    assert.deepEqual(webMatches(term, 'mwmbl', { results: [{ title, url: 'https://example.org/' }] }), []);
  }
  const entry = title => ({ results: [{ title, url: 'https://example.org/' }] });
  assert.equal(webMatches('rain', 'mwmbl', entry('Spring rains')).length, 1);
  assert.equal(webMatches('東京都', 'mwmbl', entry('東京都の観光スポット')).length, 1);
});

test('the browser bounds and checks web links before displaying an index response', async t => {
  const controller = new AbortController();
  const load = () => findWebPages('ice cream', controller.signal);
  const row = { title: 'Ice cream', url: 'https://example.org/ice', snippet: 'Chocolate' };
  const untrusted = { title: 'Unsafe', url: 'javascript:fake' };
  let body = { results: [row, row, untrusted], provider: 'wiby' };
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/orbit-search');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.cache, 'no-store');
    assert.deepEqual(JSON.parse(init.body), { query: 'ice cream' });
    return Response.json(body);
  });
  assert.deepEqual((await load()).items, [{ ...row, host: 'example.org' }]);
  for (body of [{ provider: 'fake', results: [row] }, { provider: 'mwmbl', results: Array(13).fill(row) },
    { results: [untrusted], provider: 'wiby' }, {}, null]) await assert.rejects(load, SyntaxError);
  assert.match(searchProblem({ status: 429 }), /busy/);
  assert.match(searchProblem({ status: 403 }), /restricted/);
  assert.match(searchProblem({ name: 'TimeoutError' }), /too long/);
  body = { results: [] };
  controller.abort();
  await assert.rejects(load, { name: 'AbortError' });
});
