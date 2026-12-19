import test from 'node:test';
import assert from 'node:assert/strict';
import { chatDate, chatFileName, chatTranscript, threadFileName, threadTranscript } from '../src/chat-export.js';

test('chat export builds Markdown with safe unique source links', () => {
  const now = new Date('2026-12-19T01:50:00Z');
  assert.equal(chatDate(now), '2026-12-19');
  assert.equal(chatFileName(now), 'orbit-chat-2026-12-19.md');
  assert.equal(chatTranscript([]), '');
  assert.equal(chatTranscript(null), '');
  assert.equal(chatTranscript([{ question: 'Broken', result: {} }]), '');

  const turns = [
    { question: 'Explain\nphotosynthesis', result: { text: 'Plants convert light into sugar.', sources: [
      { title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=1' },
      { title: 'Duplicate', url: 'https://en.wikipedia.org/?curid=1' },
      { title: 'Unsafe', url: 'javascript:alert(1)' },
      { title: 'Local', url: 'https://localhost/secret' },
    ] } },
    { question: 'What is 2 + 2?', result: { text: '4', sources: [] } },
  ];
  const text = chatTranscript(turns, { now });
  assert.match(text, /^# Orbit chat\n\n_Exported 2026-12-19 · 2 questions_\n/);
  assert.match(text, /## 1\. Explain photosynthesis/);
  assert.match(text, /Plants convert light into sugar\./);
  assert.match(text, /- \[Photosynthesis\]\(https:\/\/en\.wikipedia\.org\/\?curid=1\)/);
  assert.equal((text.match(/en\.wikipedia\.org/g) || []).length, 1);
  assert.doesNotMatch(text, /javascript:|localhost|Duplicate|Unsafe|Local/);
  assert.match(text, /## 2\. What is 2 \+ 2\?/);
  assert.equal(chatTranscript([turns[1]], { now }).includes('questions'), false);
  assert.match(chatTranscript([turns[1]], { now }), /1 question_/);
});

test('standalone thread export builds Markdown and includes safe references', () => {
  const now = new Date('2026-12-19T02:30:00Z');
  assert.equal(threadFileName(now), 'turbo-chat-2026-12-19.md');
  assert.equal(threadTranscript(null), '');
  assert.equal(threadTranscript({ messages: [] }), '');
  assert.equal(threadTranscript({ messages: [{ role: 'system', text: 'hidden' }] }), '');
  const thread = {
    agent: 'search',
    messages: [
      { role: 'user', text: 'Photosynthesis\nplants' },
      { role: 'assistant', text: 'Plants convert light into sugar.', references: [
        { title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=1' },
        { title: 'Unsafe', url: 'http://insecure.example.com/' },
        { title: 'Bad scheme', url: 'javascript:alert(1)' },
      ] },
      { role: 'assistant', text: '' },
      { role: 'user', text: 'Thanks' },
    ],
  };
  const text = threadTranscript(thread, { now });
  assert.match(text, /^# Photosynthesis plants\n\n_Exported 2026-12-19 · 3 messages_\n/);
  assert.match(text, /## You\n\nPhotosynthesis\nplants/);
  assert.match(text, /## Orbit\n\nPlants convert light into sugar\./);
  assert.match(text, /\*\*Sources\*\*\n\n- \[Photosynthesis\]\(https:\/\/en\.wikipedia\.org\/\?curid=1\)/);
  assert.doesNotMatch(text, /insecure|javascript|Unsafe|Bad scheme/);
  assert.match(text, /## You\n\nThanks/);
});
