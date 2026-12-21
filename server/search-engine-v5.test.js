import test from 'node:test';
import assert from 'node:assert/strict';
import { matchScore, near } from '../src/match.js';
import { instantPreview } from '../src/instant.js';
import { timeAnswer } from '../src/time-answers.js';
import { suggestions, rememberSearch, recentSearches, deleteSearch, clearOldSearches } from '../src/intent.js';
import {
  parseSearchQuery, searchWorkspace, findPassage, saveSearch, loadSavedSearches,
  removeSavedSearch, clearSavedSearches, autocomplete, searchConversations,
  recordSearchHit, loadSearchFrequency, clearSearchFrequency,
} from '../src/search-engine.js';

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

function sampleSpaces() {
  return [
    { id: 'study', label: 'Study', tabs: [
      { id: 'chem', title: 'Reaction rates', category: 'notes', folder: 'Chemistry', tags: ['chem', 'revision'],
        updatedAt: Date.UTC(2026, 8, 10),
        searchText: 'Collision theory explains how reaction rates increase with activation energy. A catalyst lowers the activation energy.' },
      { id: 'book', title: 'Chemistry reference', category: 'bookmark', url: 'https://example.com/chem', tags: ['reference', 'chem'],
        updatedAt: Date.UTC(2026, 5, 2) },
      { id: 'old', title: 'Old geometry notes', category: 'notes', tags: ['revision'], updatedAt: Date.UTC(2025, 1, 1),
        searchText: 'Triangles and circles are useful shapes in geometry.' },
      { id: 'web', title: 'Biology article', category: 'web', sourceId: 'biology', url: 'https://news.example.org/biology',
        tags: ['reference'], updatedAt: Date.UTC(2026, 10, 2),
        paragraphs: ['Photosynthesis captures light energy in chloroplasts and stores it as chemical energy.'] },
    ] },
    { id: 'home', label: 'Home', tabs: [
      { id: 'home-note', title: 'Shopping list', category: 'notes', tags: ['personal'], updatedAt: Date.UTC(2026, 10, 1),
        searchText: 'Buy bread, milk and apples for the week.' },
    ] },
  ];
}

test('advanced fuzzy matching handles typos, acronyms and roots with cached distances', () => {
  assert.equal(near('reactoin', 'reaction'), true);
  assert.equal(near('reactoin', 'reaction'), true, 'second call uses the cache');
  assert.equal(near('reaction', 'reaction'), true);
  assert.equal(matchScore('Reaction rates', 'reaction ratse') >= 60, true);
  assert.equal(matchScore('Reaction rates', 'rr') >= 60, true, 'initials match an acronym');
  assert.equal(matchScore('Reaction rates', 'rates reaction') >= 56, true, 'word order does not matter');
  assert.equal(matchScore('Little observations', 'tiny islands'), 0);
});

test('parser supports Space, type, tag and date filters plus natural commands', () => {
  const spaces = sampleSpaces();
  const parsed = parseSearchQuery('in:study is:note tag:chem energy after:2026-01-01', { spaces });
  assert.equal(parsed.filters.space, 'study');
  assert.equal(parsed.filters.kind, 'note');
  assert.deepEqual(parsed.filters.tags, ['chem']);
  assert.equal(parsed.filters.after, Date.UTC(2026, 0, 1));
  assert.equal(parsed.terms, 'energy');

  const natural = parseSearchQuery('search my notes for activation energy from 2026', { spaces, nl: true });
  assert.equal(natural.filters.kind, 'note');
  assert.equal(natural.terms, 'activation energy');
  assert.equal(natural.filters.after, Date.UTC(2026, 0, 1));

  const tagged = parseSearchQuery('search my bookmarks tagged reference', { spaces, nl: true });
  assert.equal(tagged.filters.kind, 'bookmark');
  assert.deepEqual(tagged.filters.tags, ['reference']);

  const relative = parseSearchQuery('search notes about probability last year', { spaces, nl: true, now: Date.UTC(2026, 11, 21) });
  assert.equal(relative.filters.kind, 'note');
  assert.equal(relative.filters.after, Date.UTC(2025, 11, 21));
  assert.equal(relative.terms, 'probability');
});

test('workspace search covers tabs, notes, bookmarks, readings, highlights and saved chats', t => {
  const store = useStorage(t);
  store.set('orbit.saved-readings.v1', JSON.stringify([
    { url: 'https://example.org/leaf', title: 'Leaf energy', paragraphs: ['Photosynthesis converts light energy into chemical energy inside chloroplasts.'], savedAt: 5 },
  ]));
  store.set('orbit.agent-workspace.v1', JSON.stringify({
    turns: [{ id: 't1', question: 'How does a catalyst work?', when: Date.UTC(2026, 10, 1),
      result: { kind: 'local', text: 'A catalyst lowers activation energy without being consumed.', private: false, sources: [] } }],
  }));
  const spaces = sampleSpaces();

  const body = searchWorkspace('activation energy', spaces);
  const noteHit = body.results.find(item => item.tabId === 'chem');
  assert.ok(noteHit);
  assert.equal(noteHit.quote, 'activation energy');
  assert.ok(noteHit.description.includes(noteHit.quote), 'the highlight quote exists in the preview');

  const typo = searchWorkspace('photosynthsis cholorplasts', spaces);
  assert.ok(typo.results.some(item => item.title === 'Biology article'));

  const tag = searchWorkspace('tag:reference in:home', spaces);
  assert.equal(tag.results.length, 0);
  const bookmark = searchWorkspace('tag:reference chemistry', spaces);
  assert.equal(bookmark.results[0].tabId, 'book');
  assert.equal(bookmark.results[0].saved, true);

  const dated = searchWorkspace('is:note after:2026-01-01 revision', spaces);
  assert.deepEqual(dated.results.map(item => item.tabId), ['chem']);
  const old = searchWorkspace('is:note before:2026-01-01', spaces);
  assert.ok(old.results.some(item => item.tabId === 'old'));

  const reading = searchWorkspace('search saved articles about photosynthesis', spaces, { parsed: parseSearchQuery('search saved articles about photosynthesis', { spaces, nl: true }) });
  assert.equal(reading.results[0].type, 'reading');
  assert.equal(reading.results[0].url, 'https://example.org/leaf');

  store.set('orbit.reader-highlights.v1', JSON.stringify([
    { id: 'hl-abc123', url: 'https://example.org/leaf', title: 'Leaf energy', note: 'exam revision',
      quote: 'A catalyst lowers activation energy during a reaction.', createdAt: Date.UTC(2026, 10, 2) },
  ]));
  const highlight = searchWorkspace('is:highlight catalyst', spaces);
  assert.equal(highlight.results[0].type, 'highlight');
  assert.equal(highlight.results[0].url, 'https://example.org/leaf');
  assert.match(highlight.results[0].description, /catalyst/i);
  const naturalHighlight = parseSearchQuery('search my highlights for catalyst', { spaces, nl: true });
  assert.equal(naturalHighlight.filters.kind, 'highlight');
  assert.equal(naturalHighlight.terms, 'catalyst');
  const typedHighlight = suggestions('is:highlight catalyst', spaces, []);
  assert.equal(typedHighlight.groups[0].items[0].type, 'highlight');

  const chats = searchConversations('catalyst');
  assert.equal(chats[0].type, 'conversation');
  assert.equal(chats[0].question, 'How does a catalyst work?');
  assert.match(chats[0].description, /activation energy/);

  const passage = findPassage('First line here. The catalyst lowers the activation energy. Last line.', 'activation energy');
  assert.equal(passage.quote, 'activation energy');
  assert.match(passage.snippet, /catalyst lowers/);
});

test('local meaning matching finds close synonyms and ranks exact words higher', t => {
  useStorage(t);
  const spaces = sampleSpaces();
  const semantic = searchWorkspace('reaction speed', spaces);
  const hit = semantic.results.find(item => item.tabId === 'chem');
  assert.ok(hit, 'reaction speed finds reaction rates');
  assert.equal(hit.semantic, true);
  const exact = searchWorkspace('reaction rates', spaces);
  assert.equal(exact.results[0].tabId, 'chem');
  assert.equal(searchWorkspace('quantum unicorn banana', spaces).results.length, 0, 'unrelated words do not become semantic matches');
});

test('repeated opens improve ranking, and saved filters are reusable', t => {
  useStorage(t);
  const spaces = sampleSpaces();
  assert.equal(recordSearchHit({ type: 'tab', tabId: 'chem', spaceId: 'study' }), true);
  assert.equal(recordSearchHit({ type: 'tab', tabId: 'chem', spaceId: 'study' }), true);
  assert.equal(loadSearchFrequency().get('study:chem').count, 2);
  const ranked = searchWorkspace('reaction activation', spaces);
  assert.equal(ranked.results[0].tabId, 'chem');
  assert.equal(clearSearchFrequency(), true);

  assert.equal(saveSearch('in:study is:note tag:chem energy').ok, true);
  const listed = suggestions('saved filters', spaces, []);
  assert.equal(listed.groups[0].title, 'Saved filters');
  assert.equal(listed.groups[0].items[0].subtitle, 'Saved filter');
  const save = suggestions('save filter in:study is:note geometry', spaces, []);
  assert.equal(save.groups[0].title, 'Save filter');
  assert.equal(save.groups[0].items[0].type, 'save-search');
});

test('inline suggestions add saved searches, natural filters, chats and activity autocomplete', t => {
  useStorage(t);
  const spaces = sampleSpaces();
  const scoped = suggestions('in:study is:note tag:chem energy after:2026-01-01', spaces, []);
  assert.equal(scoped.groups.length, 1);
  assert.equal(scoped.groups[0].title, 'In your workspace');
  assert.equal(scoped.groups[0].items[0].tabId, 'chem');
  assert.equal(scoped.groups[0].items[0].quote, 'energy');

  const natural = suggestions('search my bookmarks tagged reference', spaces, []);
  assert.equal(natural.groups[0].items[0].tabId, 'book');

  const saved = suggestions('save search Reaction rates', spaces, []);
  assert.equal(saved.groups[0].items[0].type, 'save-search');
  assert.equal(saveSearch('Reaction rates').ok, true);
  assert.equal(loadSavedSearches().length, 1);
  const list = suggestions('saved searches', spaces, []);
  assert.equal(list.groups[0].title, 'Saved searches');
  assert.equal(list.groups[0].items[0].type, 'saved');
  assert.equal(removeSavedSearch('Reaction rates'), true);
  assert.equal(loadSavedSearches().length, 0);
  assert.equal(saveSearch('remember my password is hunter2').ok, false, 'private text is never saved');
  assert.equal(clearSavedSearches(), true);

  const completed = autocomplete('reac', spaces, [], [], { study: ['chem'] });
  assert.equal(completed[0].type, 'complete');
  assert.ok(completed.some(item => item.title === 'Reaction rates'));
  const typing = suggestions('reac', spaces, [], undefined);
  const auto = typing.groups.find(group => group.title === 'Autocomplete');
  assert.ok(auto && auto.items.some(item => item.type === 'complete'));

  // Normal question routing still prefers Ask Turbo AI and keeps the unscoped menu clean.
  const question = suggestions('What is photosynthesis?', [], []);
  assert.equal(question.groups[0].title, 'Search & AI');
  assert.equal(question.groups[0].items[0].workflow, 'ask');
  assert.equal(question.groups.some(group => group.title === 'Instant answer'), false);
  const empty = suggestions('in:home is:note catalyst', spaces, []);
  assert.equal(empty.groups.length, 0);
});

test('history controls remove old entries and keep recent ones', t => {
  const store = useStorage(t);
  store.set('orbit.recent-searches.v1', JSON.stringify([
    { query: 'Old search', workflow: 'auto', at: Date.now() - 30 * 86400000 },
    { query: 'Recent search', workflow: 'auto', at: Date.now() - 3600000 },
    { query: 'Undated search', workflow: 'auto' },
  ]));
  rememberSearch('New search', 'auto');
  assert.equal(recentSearches()[0].query, 'New search');
  assert.ok(recentSearches()[0].at > 0);
  assert.equal(clearOldSearches(7), true);
  const left = recentSearches().map(item => item.query).sort();
  assert.deepEqual(left, ['New search', 'Recent search', 'Undated search'].sort());
  assert.equal(deleteSearch('Undated search'), true);
  assert.equal(recentSearches().some(item => item.query === 'Undated search'), false);
});

test('scientific calculations, conversions, time zones and programming definitions answer offline', () => {
  assert.equal(instantPreview('sqrt(144) + 2^3').answer.value, '20');
  assert.equal(instantPreview('sin(30 deg)').answer.value, '0.5');
  assert.equal(instantPreview('5!').answer.value, '120');
  assert.equal(instantPreview('log(1000)').answer.value, '3');
  assert.deepEqual(instantPreview('sqrt(-1)'), {}, 'invalid scientific results are not shown');
  assert.equal(instantPreview('2 + 2').answer.value, '4', 'simple arithmetic still works');

  const conversion = instantPreview('convert 12 km to miles').answer;
  assert.equal(conversion.kind, 'unit');
  assert.match(conversion.value, /7\.456/);

  const diff = timeAnswer('time difference between tokyo and london');
  assert.equal(diff.label, 'Time zones');
  assert.match(diff.value, /Tokyo is 9 hours ahead of London|Tokyo is 8 hours ahead|Tokyo is 10 hours/);
  const both = timeAnswer('what time is it in tokyo and london');
  assert.match(both.value, /·/);

  const closure = instantPreview('what is a closure').answer;
  assert.equal(closure.kind, 'definition');
  assert.match(closure.detail, /function/i);
  const recursion = instantPreview('explain recursion').answer;
  assert.match(recursion.detail, /base case/i);
  const variable = instantPreview('define variable').answer;
  assert.match(variable.detail, /stores a value/i);
  assert.deepEqual(instantPreview('What is photosynthesis?'), {}, 'ordinary topic questions keep the search/Ask route');
});

test('workspace search stays responsive with hundreds of tabs and notes', () => {
  const spaces = [{ id: 'study', label: 'Study', tabs: Array.from({ length: 320 }, (_, i) => ({
    id: 't' + i, title: 'Topic ' + (i % 40) + ' note ' + i, category: i % 4 === 0 ? 'bookmark' : 'notes',
    tags: [i % 3 === 0 ? 'revision' : 'chemistry'], updatedAt: Date.UTC(2026, i % 12, 1 + i % 27),
    searchText: 'This note explains topic ' + (i % 40) + ' with details about activation energy and reaction rates in chemistry.',
  })) }];
  const start = performance.now();
  const result = searchWorkspace('in:study is:note activation energy', spaces);
  const elapsed = performance.now() - start;
  assert.ok(result.results.length > 0, 'a matched result returns');
  const typo = searchWorkspace('activatlon energy', spaces);
  assert.ok(typo.results.length > 0, 'a typo in the query still matches');
  const exact = searchWorkspace('in:study tag:chemistry activation energy', spaces);
  assert.ok(exact.results.length > 0);
  assert.ok(elapsed < 1500, 'first large search should stay well below 1.5 seconds, took ' + elapsed.toFixed(1) + 'ms');
});
