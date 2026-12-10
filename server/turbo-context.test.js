import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLocalContext, searchFollowupQuery } from '../src/turbo-context.js';

test('local context keeps the most recent complete exchanges and the exact current prompt', () => {
  const history = [
    { role: 'assistant', text: 'Unpaired' },
    { role: 'user', text: 'One' }, { role: 'assistant', text: 'First answer' },
    { role: 'user', text: 'Two' }, { role: 'assistant', text: 'Second answer' },
  ];
  assert.deepEqual(buildLocalContext(history, 'Three', { maxMessages: 3 }), [
    { role: 'user', content: 'Two' }, { role: 'assistant', content: 'Second answer' }, { role: 'user', content: 'Three' },
  ]);
  assert.deepEqual(buildLocalContext(history, 'Current prompt', { maxBytes: 3 }), [{ role: 'user', content: 'Current prompt' }]);
  assert.equal(buildLocalContext(history, 'Three').length, 5);
  assert.equal(buildLocalContext([...history.slice(0, 3), { role: 'system', text: 'Boundary' }, ...history.slice(3)], 'Three').length, 3);
});

test('search expands only explicit references to a subject from the same thread', () => {
  const history = [
    { role: 'user', text: 'What is a lunar eclipse?' },
    { role: 'assistant', text: 'Found a source', references: [{ title: 'Lunar eclipse' }] },
  ];
  assert.equal(searchFollowupQuery('Why does that happen?', history), 'Lunar eclipse Why does that happen');
  assert.equal(searchFollowupQuery('Tell me more', history), 'Lunar eclipse');
  assert.equal(searchFollowupQuery('And when was it discovered?', history), 'Lunar eclipse when was it discovered');
  assert.equal(searchFollowupQuery('What is its period?', history), 'Lunar eclipse What is its period');
  for (const question of ['Why does it rain?', 'How long does it take to boil an egg?', 'How does this laptop connect via HDMI?', 'What is photosynthesis?']) {
    assert.equal(searchFollowupQuery(question, history), question);
  }
  assert.equal(searchFollowupQuery('Tell me more', []), 'Tell me more');
});
