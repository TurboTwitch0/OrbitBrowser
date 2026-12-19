import test from 'node:test';
import assert from 'node:assert/strict';
import { highlightRecallAnswer, highlightRecallRequest } from '../src/highlight-recall.js';
import { addHighlight, clearHighlights } from '../src/highlights.js';
import { followUps } from '../src/follow-ups.js';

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

test('highlight recall request detects saved-highlight questions only', () => {
  for (const text of ['Show my highlights', 'List my saved highlights', 'What have I highlighted?',
    'Find my highlights about the atmosphere', 'What do my highlights say about photosynthesis?',
    'Show highlights about cell energy']) assert.ok(highlightRecallRequest(text), text);
  for (const text of ['Highlight selected text', 'Show my notes', 'Summarize my highlights', 'What is photosynthesis?', 'x'.repeat(200)])
    assert.equal(highlightRecallRequest(text), null, text);
});

test('highlight recall answers from saved quotes and notes for the requested topic', t => {
  useStorage(t);
  clearHighlights();
  addHighlight({ url: 'https://example.com/weather', title: 'Weather guide', quote: 'The atmosphere traps heat near the surface.', note: 'Review for quiz' }, 10);
  addHighlight({ url: 'https://example.org/cells', title: 'Cell guide', quote: 'Cells need energy to grow and divide.', note: 'Ask about mitochondria' }, 20);
  const all = highlightRecallAnswer('Show my highlights');
  assert.equal(all.kind, 'local');
  assert.equal(all.private, true);
  assert.equal(all.heading, 'Your highlights');
  assert.equal(all.highlights.count, 2);
  assert.match(all.text, /2 highlights saved on this device/);
  assert.match(all.text, /atmosphere traps heat/);
  assert.match(all.text, /Review for quiz/);
  assert.match(all.text, /Cells need energy/);
  assert.match(all.text, /example\.org/);
  assert.deepEqual(followUps(all), []);

  const topic = highlightRecallAnswer('What do my highlights say about atmosphere?');
  assert.equal(topic.heading, 'Highlights about “atmosphere”');
  assert.equal(topic.highlights.count, 1);
  assert.match(topic.text, /1 highlight about “atmosphere”/);
  assert.match(topic.text, /Review for quiz/);
  assert.doesNotMatch(topic.text, /Cells need energy/);

  const noteMatch = highlightRecallAnswer('Find my highlights mentioning mitochondria');
  assert.equal(noteMatch.highlights.count, 1);
  assert.match(noteMatch.text, /Cell guide/);
  assert.doesNotMatch(noteMatch.text, /Weather guide/);

  const plural = highlightRecallAnswer('Show highlights about cells');
  assert.equal(plural.highlights.count, 1);
  assert.match(plural.text, /Cells need energy/);

  const missing = highlightRecallAnswer('Find my highlights about volcanoes');
  assert.match(missing.heading, /No highlights about “volcanoes”/);
  assert.match(missing.text, /No saved highlight mentions “volcanoes”/);
  assert.equal(missing.highlights.count, 0);
});

test('highlight recall explains the empty state without fabricating quotes', t => {
  useStorage(t);
  clearHighlights();
  const empty = highlightRecallAnswer('Show my highlights');
  assert.equal(empty.heading, 'No highlights yet');
  assert.match(empty.text, /No Reader highlights are saved/);
  assert.equal(empty.highlights.total, 0);
});
