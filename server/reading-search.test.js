import test from 'node:test';
import assert from 'node:assert/strict';
import { READINGS_KEY, loadReadings, saveReading } from '../src/readings.js';
import { suggestions } from '../src/intent.js';

function storage(t) {
  const records = new Map();
  globalThis.localStorage = { getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, value) };
  t.after(() => { delete globalThis.localStorage; });
  return records;
}

test('search addresses long saved readings through the last paragraph and follows storage changes', t => {
  const store = storage(t);
  const url = 'https://example.org/chapter';
  const paragraphs = Array.from({ length: 89 }, (_, i) => 'Section ' + i + ' · ' + 'Supporting text. '.repeat(56));
  paragraphs.push('Beyond paragraph thirty, a café in Reykjavík.');
  const result = saveReading({ url, paragraphs, title: 'My reading' });
  assert.ok(result.ok);
  const search = term => suggestions(term, [], []).groups.flatMap(group => group.items).find(row => row.type === 'reading');
  const cached = loadReadings();
  assert.ok(Object.isFrozen(cached[0].paragraphs));
  assert.strictEqual(loadReadings(), cached);
  const hit = search('cafe in reykjavik');
  assert.equal(hit.quote, 'café in Reykjavík');
  assert.equal(hit.url, url);
  assert.equal(search('beyond cafe').quote, 'Beyond');
  store.set(READINGS_KEY, JSON.stringify([{ url, title: 'Updated', paragraphs: ['Latest revision.'] }]));
  assert.equal(search('cafe in reykjavik'), undefined);
  assert.equal(search('latest revision').title, 'Updated');
  store.delete(READINGS_KEY);
  assert.deepEqual(loadReadings(), []);
});

test('long paragraphs keep their endings and a bounded offline copy discloses lost content', t => {
  storage(t);
  const url = 'https://example.com/book';
  const long = 'a'.repeat(7999) + '🌙' + 'End of the article';
  const full = saveReading({ url, paragraphs: [long] }).reading;
  assert.equal(full.truncated, false);
  assert.equal(full.paragraphs.join(''), long);
  assert.ok(full.paragraphs.every(part => part.length <= 8000 && part.isWellFormed()));
  const short = saveReading({ url, paragraphs: Array.from({ length: 100 }, (_, i) => 'Section ' + i) }).reading;
  assert.equal(short.truncated, true);
  assert.equal(loadReadings()[0].truncated, true);
  assert.equal(short.paragraphs.length, 90);
  assert.equal(saveReading({ url, paragraphs: ['a'.repeat(125000)] }).reading.truncated, true);
});
