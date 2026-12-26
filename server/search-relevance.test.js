import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWorkspace, findPassage, autocomplete, loadSearchFrequency, recordSearchHit, clearSearchFrequency,
  parseSearchQuery, loadSavedSearches, saveSearch } from '../src/search-engine.js';
import { suggestions, rememberSearch, recentSearches } from '../src/intent.js';

function storage(t) {
  const store = new Map();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key) };
  t.after(() => { delete globalThis.localStorage; });
  return store;
}
function space(...tabs) {
  return [{ id: 'study', label: 'Study', tabs: tabs.map((tab, i) => ({ id: 'n' + i, title: 'Note ' + i, category: 'notes', ...tab })) }];
}

test('equal-length middle edits and two similar notebooks cannot reuse another document’s vocabulary', t => {
  storage(t);
  const line = word => 'The weekly shopping list. '.repeat(15) + word + ' delivered. ' + 'Delivery complete. '.repeat(8);
  const spaces = space({ text: line('saffron') }, { text: line('caramel') });
  const find = word => searchWorkspace('is:note ' + word, spaces).results.map(r => r.tabId);
  assert.deepEqual(find('saffron'), ['n0']);
  assert.deepEqual(find('caramel'), ['n1']);
  spaces[0].tabs[0].text = line('paprika');
  assert.deepEqual(find('paprika'), ['n0']);
  assert.deepEqual(find('saffron'), []);
});

test('a match after 80K characters is still searchable and the snippet contains it', t => {
  storage(t);
  const text = 'A long collection of ordinary items. '.repeat(2600) + 'The key word is xenolith.';
  const row = searchWorkspace('is:note xenolith', space({ text })).results[0];
  assert.equal(row?.tabId, 'n0');
  assert.equal(row?.quote, 'xenolith');
  assert.match(row.description, /xenolith/);
});

test('the excerpt and jump target are real, preserving accents, ligatures and case', () => {
  for (const [raw, query, original] of [
    ['A short guide to Café culture.', 'cafe', 'Café'],
    ['The oﬃce is just around the corner.', 'office', 'oﬃce'],
    ['The notes were about the CATALYST.', 'cataylst', 'CATALYST'],
    ['The Aegean Sea is blue.', 'aegean sea', 'Aegean Sea'],
  ]) {
    const result = findPassage(raw, query);
    assert.equal(result?.quote, original);
    assert.ok(result.snippet.includes(result.quote));
    assert.ok(raw.includes(result.quote));
  }
});

test('autocomplete respects recency and offers unique non-private completions in both fields', t => {
  storage(t);
  const spaces = space({ title: 'Roman roads' }, { title: 'Roman walls' }, { title: 'Roman bridges' });
  const items = autocomplete('rom', spaces, [{ query: 'Roman roads' }], [{ query: 'ROMAN roads' }], { study: ['n2'] }, 2);
  assert.deepEqual(items.map(item => item.title), ['ROMAN roads', 'Roman bridges']);
  assert.equal(autocomplete('rem', spaces, [{ query: 'Remember my office address' }], []).length, 0);
  assert.equal(autocomplete('ca', spaces, [{ query: '/model Calculate this' }], []).length, 0);
});

test('search dates respect whole months, leap days and yesterday without leaking other dates', t => {
  storage(t);
  const spaces = space(...[Date.UTC(2024, 1, 1), Date.UTC(2024, 1, 28), Date.UTC(2024, 1, 29, 22), Date.UTC(2024, 2, 1, 8)]
    .map(updatedAt => ({ title: 'Flight tickets', updatedAt })));
  const now = Date.UTC(2024, 2, 1, 12);
  const find = query => searchWorkspace(query, spaces, { now, parsed: parseSearchQuery(query, { spaces, nl: true, now }) }).results.map(row => row.tabId).sort();
  assert.deepEqual(find('is:note before:2024-02'), ['n0', 'n1', 'n2']);
  assert.deepEqual(find('find my notes about tickets yesterday'), ['n2']);
  assert.deepEqual(find('search notes from yesterday'), ['n2']);
  assert.deepEqual(find('find my notes from 2024-02'), ['n0', 'n1', 'n2']);
  assert.deepEqual(find('is:note after:2024-02-29 before:2024-02-29'), ['n2']);
  for (const bad of ['before:2024-02-31', 'year:2026x', 'after:2023-02-29', 'after:not-a-date', 'in:missing', 'is:constructor', 'tag:']) {
    const preview = suggestions(bad, spaces, []);
    assert.ok(preview.error, bad);
    assert.deepEqual(preview.groups, [], bad);
    assert.deepEqual(find(bad), [], bad);
  }
});

test('local filters preserve quoted phrases and match natural title and folder references', t => {
  storage(t);
  const spaces = space({ title: 'Travel plan', folder: 'Field notes', text: 'Planning a lake visit to Fort William.' },
    { title: 'Local train', folder: 'Field work', text: 'The lake is near here. We should visit William.' },
    { title: 'Bus', category: 'bookmark', url: 'https://example.org/bus' });
  for (const query of ['is:note "lake visit"', 'folder:"Field notes" lake', 'title:"Travel plan"', 'find my notes about "lake visit"', 'find notes in Study about "lake visit"']) {
    const preview = suggestions(query, spaces, []);
    assert.equal(preview.groups[0]?.title, 'In your workspace', query);
    assert.deepEqual(preview.groups[0].items.map(item => item.tabId), ['n0'], query);
  }
  assert.equal(suggestions('is:link', spaces, []).groups[0]?.items[0].tabId, 'n2');
  assert.equal(suggestions('show my links from example.org', spaces, []).groups[0]?.items[0].tabId, 'n2');
  assert.equal(suggestions('search notes about "lake visot"', spaces, []).groups.length, 0);
});

test('private commands cannot be pinned, suggested, or written as frequency keys', t => {
  const store = storage(t);
  for (const text of ['/model private plan', 'Remember my favorite thing is orange', 'Rewrite this politely: Bring my notes.', 'Format JSON: {"firstName":"Jules"}']) {
    assert.equal(saveSearch(text).ok, false, text);
    rememberSearch(text);
  }
  assert.deepEqual(recentSearches(), []);
  store.set('orbit.saved-searches.v1', JSON.stringify([{ query: '/model a previous conversation' }]));
  assert.deepEqual(loadSavedSearches(), []);
  assert.equal(recordSearchHit({ type: 'conversation', question: 'Personal detail in an old chat' }), false);
  assert.doesNotMatch(store.get('orbit.search-frequency.v1') || '', /personal detail/i);
});

test('frequency reflects other windows immediately and never reports a failed write as a recent open', t => {
  const store = storage(t);
  const key = 'orbit.search-frequency.v1';
  const choice = { type: 'tab', spaceId: 'home', tabId: 'today' };
  assert.ok(recordSearchHit(choice));
  store.set(key, JSON.stringify({ 'home:today': { count: 7, at: 10 }, 'chat:private text': { count: 1, at: 12 } }));
  assert.equal(loadSearchFrequency().get('home:today').count, 7);
  assert.ok(recordSearchHit(choice));
  assert.equal(loadSearchFrequency().get('home:today').count, 8);
  assert.doesNotMatch(store.get(key), /private text/);
  globalThis.localStorage.setItem = () => { throw new Error('Quota'); };
  assert.equal(recordSearchHit(choice), false);
  assert.equal(clearSearchFrequency(), false);
  assert.equal(loadSearchFrequency().get('home:today').count, 8);
  store.delete(key);
  assert.equal(loadSearchFrequency().size, 0);
});

test('literal phrases outrank separated words, misspellings, and related topics despite later opens', t => {
  storage(t);
  const spaces = space(
    { text: 'Enter the airport fare on Monday.' },
    { text: 'Airport. The flight cost is variable.' },
    { text: 'Airport cost is set at $10.' },
    { text: 'Airport cots and blankets.' });
  const order = searchWorkspace('is:note airport cost', spaces, { recent: { study: ['n3', 'n1', 'n0'] } }).results;
  assert.equal(order[0]?.tabId, 'n2');
  assert.ok(order.findIndex(item => item.tabId === 'n1') < order.findIndex(item => item.tabId === 'n3'));
  assert.ok(order.find(item => item.tabId === 'n0')?.semantic);
});

test('opposites and tangential science words cannot stand alone as synonyms', t => {
  storage(t);
  const spaces = space({ text: 'A slow response.' }, { text: 'Leaf and stem in autumn.' }, { text: 'The road collision was reported.' });
  for (const query of ['quickly', 'photosynthesis', 'activation']) {
    assert.deepEqual(searchWorkspace('is:note ' + query, spaces).results, [], query);
  }
});

test('semantic fallback respects kinds, selected folder, and saved chats in place of unrelated tabs', async t => {
  const store = storage(t);
  const { relatedTabs } = await import('../src/intent.js');
  const spaces = space({ text: 'We keep our plans here.', folder: 'April' }, { text: 'This plan is old.', folder: 'June' });
  store.set('orbit.agent-workspace.v1', JSON.stringify({ turns: [{ id: 't', question: 'How are leaves green?',
    result: { kind: 'local', text: 'The pigment is chlorophyll.' } }] }));
  for (const [prompt, wanted] of [['folder:June is:note itinerary', ['n1']], ['is:chat plants leaves', ['turn-t']], ['is:highlight itinerary', []]]) {
    const request = suggestions(prompt, spaces, []).request;
    assert.ok(request, prompt);
    const candidates = [];
    const controller = new AbortController();
    await relatedTabs(request, spaces, async docs => {
      candidates.push(...docs.map(doc => doc.choice.exchangeId || doc.choice.tabId));
      return [];
    }, controller.signal);
    assert.deepEqual(candidates, wanted);
  }
});
