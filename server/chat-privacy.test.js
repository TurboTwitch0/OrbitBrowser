import test from 'node:test';
import assert from 'node:assert/strict';
import { addMemory, updateMemory, importMemories, memoryCommandAnswer, listMemories, searchMemories } from '../src/memory.js';
import { threadTranscript, chatTranscript } from '../src/chat-export.js';
import { pastExchanges } from '../src/recall.js';
import { rememberSearch, recentSearches, suggestions } from '../src/intent.js';
import { publicAddress } from '../src/state.js';

function useStorage(t) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  };
  t.after(() => { delete globalThis.localStorage; });
  return store;
}

test('public document IDs work in the address bar without exposing grouped numbers or payment fields', t => {
  useStorage(t);
  for (const url of [
    'https://openlibrary.org/isbn/9780140328721', 'https://example.org/news/status/1782891234567891234',
    'https://example.org/library?document=1234567890123456#examples',
  ]) {
    for (const command of [url, 'open ' + url, url.slice(8)]) {
      const result = suggestions(command, [], []);
      assert.equal(result.groups[0]?.items[0]?.url, url, command);
    }
  }
  for (const value of [
    '4111-1111-1111-1111', '4111111111111111', 'my card is 4111 1111 1111 1111',
    'https://example.org/pay?card=4111111111111111', 'https://example.org/#cc_number=4111+1111+1111+1111',
    'https://example.org/pay?number=4111%201111%201111%201111',
    'https://example.org/status/1782891234567891234?access_token=ExampleDummy',
    'https://example.org/isbn/9780140328721?card=4111-1111-1111-1111',
  ]) {
    assert.match(suggestions(value, [], []).error, /privacy/i, value);
    assert.equal(publicAddress(value), null);
  }
});

test('memory protects grouped payment data on add, edit, import and restore', t => {
  const store = useStorage(t);
  const example = 'Example 4111 1111 1111 1111';
  store.set('orbit.memory.v1', JSON.stringify([{ id: 'old', type: 'note', text: example }]));
  assert.equal(listMemories().length, 0);
  assert.equal(addMemory(example).ok, false);
  const saved = addMemory('I prefer short examples.');
  assert.equal(updateMemory(saved.item.id, example.replaceAll(' ', '-')).ok, false);
  assert.equal(importMemories([example, { type: 'constructor', text: 'The oboe is my instrument.' }]).added, 1);
  assert.equal(searchMemories({ query: 'oboe' })[0].type, 'note');
  assert.equal(addMemory('first part '.repeat(26) + 'my password is dummy').ok, false);
  assert.equal(listMemories().length, 2);
});

test('forget uses a single write, fails honestly, and cannot match an empty query', t => {
  useStorage(t);
  addMemory('The oboe is my instrument.');
  addMemory('I practice the oboe in the morning.');
  addMemory('My cat likes window seats.');
  memoryCommandAnswer('Forget about ...');
  assert.equal(listMemories().length, 3);
  const put = localStorage.setItem;
  let writes = 0;
  localStorage.setItem = () => { writes++; throw new Error('Disk full'); };
  const failed = memoryCommandAnswer('Forget about oboe');
  assert.equal(failed.kind, 'unavailable');
  assert.match(failed.text, /could not delete/);
  assert.equal(writes, 1);
  assert.equal(listMemories().length, 3);
  localStorage.setItem = put;
  assert.match(memoryCommandAnswer('Forget about oboe').text, /Removed 2 memories/);
  assert.equal(listMemories().length, 1);
});

test('legacy memory and recall exchanges stay out of history, Markdown and search', t => {
  const store = useStorage(t);
  const messages = [
    { role: 'user', text: 'Tell me about rain' }, { role: 'assistant', text: 'Water droplets' },
    { role: 'user', text: 'Remember that I study oboe' }, { role: 'assistant', text: 'Saved oboe.' },
    { role: 'user', text: 'What do you remember?' }, { role: 'assistant', text: 'I study oboe' },
    { role: 'user', text: 'What were we talking about?' }, { role: 'assistant', text: 'You study oboe' },
    { role: 'user', text: 'Forget about the oboe' }, { role: 'assistant', text: 'Removed oboe.' },
    { role: 'user', text: 'My study progress', local: true }, { role: 'assistant', text: 'Oboe', local: true },
  ];
  const thread = { id: 'one', messages };
  const turns = [{ question: 'A question', result: { text: 'Oboe', private: true } }];
  store.set('orbit.turbo.conversations.v1', JSON.stringify({ threads: [thread] }));
  assert.deepEqual(pastExchanges().map(item => item.question), ['Tell me about rain']);
  assert.doesNotMatch(threadTranscript(thread), /oboe/i);
  assert.match(threadTranscript(thread), /droplets/);
  assert.equal(threadTranscript({ ...thread, private: true }), '');
  assert.equal(chatTranscript(turns), '');
  for (const text of ['remember that I study oboe', 'my password is DemoText443', 'token=DummySecret42', 'card 4111-1111-1111-1111']) rememberSearch(text);
  rememberSearch('What are password managers?');
  assert.deepEqual(recentSearches().map(item => item.query), ['What are password managers?']);
});

test('recall orders individual questions across both chats, newest first', t => {
  const store = useStorage(t);
  store.set('orbit.agent-workspace.v1', JSON.stringify({ turns: [
    { id: 'mid', question: 'Second?', when: 20, result: { text: 'two' } },
  ] }));
  store.set('orbit.turbo.conversations.v1', JSON.stringify({ threads: [
    { id: 'one', updated: 50, messages: [
      { role: 'user', text: 'First?', when: 10 }, { role: 'assistant', text: 'one', when: 11 },
      { role: 'user', text: 'Third?', when: 30 }, { role: 'assistant', text: 'three', when: 31 },
    ] },
  ] }));
  assert.deepEqual(pastExchanges().map(item => item.question), ['Third?', 'Second?', 'First?']);
});
