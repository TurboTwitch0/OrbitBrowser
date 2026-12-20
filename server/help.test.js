import test from 'node:test';
import assert from 'node:assert/strict';
import { helpAnswer, helpRequest } from '../src/help.js';
import { followUps } from '../src/follow-ups.js';

test('help answers explain real Orbit features on this device without a model', () => {
  for (const prompt of ['What can you do?', 'help', 'Show help', 'What can Orbit Browser do?', 'How do I get started?',
    'What are your features?', 'What should I try?', 'Give me examples', 'What commands are there?']) {
    assert.deepEqual(helpRequest(prompt), { mode: 'help' }, prompt);
  }
  for (const prompt of ['help me plan my study day', 'Can you help me with my essay?', 'What can you do with my notes?',
    'What can I do in Study?', 'What should I do here in Workshop?', '']) {
    assert.equal(helpRequest(prompt), null, prompt);
  }
  const answer = helpAnswer('what can you do?');
  assert.equal(answer.kind, 'local');
  assert.equal(answer.label, 'Help');
  assert.equal(answer.private, true);
  assert.equal(answer.heading, 'What Orbit can do');
  assert.doesNotMatch(answer.text, /^\s*#/, 'the body must not repeat the shown heading');
  assert.match(answer.text, /Quiz me on photosynthesis/);
  assert.match(answer.text, /Review my due questions/);
  assert.match(answer.text, /255 to hex/);
  assert.match(answer.text, /Export chat/);
  assert.match(answer.text, /Clear chat\*\* removes the conversation after you confirm/);
  assert.match(answer.text, /New chat\*\* starts a fresh thread/);
  assert.match(answer.text, /stay in this browser/);
  assert.deepEqual(followUps(answer), []);
  assert.equal(helpAnswer('Tell me about Mars'), null);
});

test('standalone chat help points model-only tasks to Ask Turbo AI', () => {
  const answer = helpAnswer('Show help', { standalone: true });
  assert.match(answer.text, /Quizzes and exams from a topic work in Ask Turbo AI/);
  assert.match(answer.text, /Save to Notes\*\* or \*\*Send to Canvas\*\* under an answer/);
  assert.doesNotMatch(answer.text, /Saving an answer to Notes or Canvas works in Ask Turbo AI/);
  assert.doesNotMatch(answer.text, /Quiz me on photosynthesis/);
  assert.doesNotMatch(answer.text, /Save that plan to Canvas/);
  assert.match(answer.text, /255 to hex/);
});

test('help answers are not sent to a model through instant preview', async () => {
  const { instantPreview } = await import('../src/instant.js');
  assert.equal(instantPreview('What can you do?').answer, undefined);
});
