import test from 'node:test';
import assert from 'node:assert/strict';
import { fixSpelling, relatedSearches, workspaceCorrection } from '../src/query-fix.js';
import { instantPreview } from '../src/instant.js';
import { suggestions } from '../src/intent.js';

function useStorage(t) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  t.after(() => { delete globalThis.localStorage; });
  return store;
}

test('spelling fix repairs common mistakes and leaves correct text alone', () => {
  assert.equal(fixSpelling('How to transalte text'), 'How to translate text');
  assert.equal(fixSpelling('recieve teh message'), 'receive the message');
  assert.equal(fixSpelling('definately tomorow'), 'definitely tomorrow');
  assert.equal(fixSpelling('calcluate 3 * 7'), 'calculate 3 * 7');
  assert.equal(fixSpelling('What is photosynthesis?'), '');
  assert.equal(fixSpelling('12345'), '');
  assert.equal(fixSpelling('x'.repeat(400)), '');
});

test('local instant answers still work after a common spelling mistake', () => {
  assert.equal(instantPreview('calcluate 3 * 7').answer.value, '21');
  const definition = instantPreview('define recieve');
  assert.equal(definition.request.kind, 'definition');
  assert.equal(definition.request.word, 'receive');
});

test('misspelled workspace queries suggest corrected tabs and search', () => {
  const spaces = [
    { id: 'study', label: 'Study', tabs: [
      { id: 'chem', title: 'Reaction rates', category: 'notes', folder: 'Chemistry' },
      { id: 'bio', title: 'Biology revision', category: 'notes' },
    ] },
    { id: 'home', label: 'Home', tabs: [] },
  ];
  // A folder name with a typo is corrected and then matches the real tab.
  const corrected = suggestions('chemsitry', spaces, []);
  assert.equal(corrected.groups[0].title, 'Did you mean');
  assert.equal(corrected.groups[0].items[0].type, 'correction');
  assert.equal(corrected.groups[0].items[0].title, 'chemistry');
  assert.equal(corrected.groups[0].items.some(item => item.tabId === 'chem'), true);
  assert.equal(workspaceCorrection('biology revision', spaces), '');
  assert.equal(workspaceCorrection('x', spaces), '');

  const web = suggestions('How to transalte text', [], []);
  assert.equal(web.groups[0].title, 'Did you mean');
  assert.equal(web.groups[0].items[0].title, 'How to translate text');
  assert.equal(web.groups[0].items[0].workflow, 'ask');

  const plain = suggestions('quantum gravity', [], []);
  assert.equal(plain.groups.some(group => group.title === 'Did you mean'), false);
});

test('related searches use real history that shares a meaningful word', () => {
  const history = [
    { query: 'solar panels cost', workflow: 'auto' },
    { query: 'cheap solar panels', workflow: 'auto' },
    { query: 'solar system facts', workflow: 'web' },
    { query: 'banana bread recipe', workflow: 'auto' },
  ];
  const rows = relatedSearches('solar panels cost', history);
  assert.deepEqual(rows.map(row => row.query).sort(), ['cheap solar panels', 'solar system facts'].sort());
  assert.deepEqual(relatedSearches('solar panels cost', history, 1).length, 1);
  assert.deepEqual(relatedSearches('a of to', history), []);
  assert.deepEqual(relatedSearches('banana bread recipe', history), []);

  const result = suggestions('solar panels cost', [], history);
  const group = result.groups.find(item => item.title === 'Related searches');
  assert.ok(group);
  assert.deepEqual(group.items.map(item => item.title).sort(), ['cheap solar panels', 'solar system facts'].sort());
  assert.ok(group.items.every(item => item.type === 'recent' && /Related search/.test(item.subtitle)));
});

test('search finds text inside saved offline readings', t => {
  const store = useStorage(t);
  store.set('orbit.saved-readings.v1', JSON.stringify([
    { url: 'https://example.com/leaf', title: 'Leaf energy', paragraphs: ['Photosynthesis converts light energy into chemical energy.'], savedAt: 5 },
    { url: 'javascript:alert(1)', title: 'Bad reading', paragraphs: ['Photosynthesis'], savedAt: 6 },
  ]));
  const result = suggestions('photosynthesis', [], []);
  const group = result.groups.find(item => item.title === 'Saved readings');
  assert.ok(group);
  assert.equal(group.items.length, 1);
  assert.equal(group.items[0].type, 'reading');
  assert.equal(group.items[0].url, 'https://example.com/leaf');
  assert.match(group.items[0].subtitle, /Saved reading · example\.com/);
  assert.match(group.items[0].description, /Photosynthesis/);
  assert.equal(suggestions('photosynthesis', [], []).groups.some(item => item.title === 'Did you mean'), false);
});
