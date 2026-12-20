import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRecallCommand, pastExchanges, recallAnswer, recallTokens } from '../src/recall.js';
import { addMemory, assistantMemoryPrompt, clearMemories, memoryPrompt, setMemoryEnabled, standingMemories } from '../src/memory.js';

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

test('recall commands detect questions about saved chats and ignore new topics', () => {
  assert.deepEqual(parseRecallCommand('What did I ask about photosynthesis?'), { action: 'search', query: 'photosynthesis' });
  assert.deepEqual(parseRecallCommand('Search my chats for train fares'), { action: 'search', query: 'train fares' });
  assert.deepEqual(parseRecallCommand('Remind me what you said about the water cycle.'), { action: 'search', query: 'water cycle' });
  assert.deepEqual(parseRecallCommand('What did I ask about light?'), { action: 'search', query: 'light' });
  assert.equal(parseRecallCommand('What were we talking about?').action, 'last');
  assert.equal(parseRecallCommand('Where did we leave off?').action, 'last');
  assert.equal(parseRecallCommand('What did the Romans build?'), null);
  assert.equal(parseRecallCommand('Show me my Study notes'), null);
  assert.equal(parseRecallCommand('Where did I write about volcanic eruptions?'), null);
  assert.equal(parseRecallCommand('What did I write about oxygen?'), null);
  assert.equal(parseRecallCommand('What is photosynthesis?'), null);
  assert.equal(parseRecallCommand('x'.repeat(300)), null);
  assert.deepEqual(recallTokens('The photosynthesis light reaction'), ['photosynthesis', 'light', 'reaction']);
});

test('recall answers from saved dashboard turns and Turbo chat threads only', t => {
  const store = useStorage(t);
  store.set('orbit.agent-workspace.v1', JSON.stringify({ turns: [
    { id: 'old', question: 'How tall is the Eiffel Tower?', workflow: 'auto', result: { kind: 'digest', text: 'The Eiffel Tower is 330 metres tall.', sources: [] } },
    { id: 'private', question: 'What did I put in my private note?', result: { kind: 'local', text: 'Very private text', private: true } },
    { id: 'broken', question: 'Old failed question', result: { kind: 'unavailable', text: 'It failed' } },
    { id: 'new', question: 'Explain photosynthesis in plants', workflow: 'auto', result: { kind: 'digest', text: 'Photosynthesis converts light energy into chemical energy.', sources: [] } },
  ] }));
  store.set('orbit.turbo.conversations.v1', JSON.stringify({ threads: [
    { id: 'old-thread', agent: 'general', updated: 1, messages: [
      { role: 'user', text: 'Plan a train trip to Paris' }, { role: 'assistant', text: 'Book train fares early for cheaper seats.' },
    ] },
    { id: 'new-thread', agent: 'general', updated: 9, messages: [
      { role: 'user', text: 'What are train fares like in Spain?' }, { role: 'assistant', text: 'Spanish train fares are lower on slow trains.' },
    ] },
  ] }));
  const exchanges = pastExchanges();
  assert.equal(exchanges.length, 4);
  assert.equal(exchanges[0].question, 'Explain photosynthesis in plants');
  assert.equal(exchanges[1].question, 'How tall is the Eiffel Tower?');
  assert.equal(exchanges[2].source, 'Turbo AI chat');
  assert.equal(exchanges[2].question, 'What are train fares like in Spain?');
  assert.equal(JSON.stringify(exchanges).includes('Very private'), false);
  assert.equal(JSON.stringify(exchanges).includes('Old failed question'), false);

  const match = recallAnswer('What did I ask about photosynthesis?');
  assert.equal(match.kind, 'local');
  assert.equal(match.private, true);
  assert.equal(match.recall.count, 1);
  assert.match(match.text, /Explain photosynthesis in plants/);
  assert.match(match.text, /light energy/);
  assert.doesNotMatch(match.text, /Eiffel/);

  const cross = recallAnswer('Search my chats for train fares');
  assert.equal(cross.recall.count, 2);
  assert.match(cross.text, /Book train fares early/);
  assert.match(cross.text, /Spanish train fares/);

  const none = recallAnswer('What did I ask about volcanoes?');
  assert.match(none.heading, /No saved match/);
  assert.match(none.text, /volcanoes/);

  const last = recallAnswer('What were we talking about?');
  assert.match(last.heading, /Where you left off/);
  assert.match(last.text, /Explain photosynthesis in plants/);
  assert.match(last.text, /Ask Turbo AI/);
  assert.equal(recallAnswer('What is photosynthesis?'), null);
});

test('recall explains when no chats are saved yet and ignores broken storage', t => {
  const store = useStorage(t);
  store.set('orbit.agent-workspace.v1', 'not json');
  const empty = recallAnswer('What were we talking about?');
  assert.match(empty.heading, /Saved chats/);
  assert.match(empty.text, /no saved chats/i);
  assert.equal(recallAnswer('What did I ask about anything?').recall.action, 'search');
  assert.match(recallAnswer('What did I ask about the?').text, /Add a topic/);
});

test('saved preferences and workflow habits reach every local prompt while matching rules stay intact', t => {
  useStorage(t);
  setMemoryEnabled(true);
  clearMemories();
  addMemory('Remember that I prefer short answers with examples.');
  addMemory('I am learning Spanish vocabulary.');
  addMemory('My workflow is to plan every morning.');
  assert.deepEqual(standingMemories().map(item => item.type).sort(), ['preference', 'workflow']);
  assert.equal(memoryPrompt('What is the capital of France?'), '');
  const generic = assistantMemoryPrompt('What is the capital of France?');
  assert.match(generic, /short answers with examples/);
  assert.match(generic, /plan every morning/);
  assert.doesNotMatch(generic, /Spanish/);
  const spanish = assistantMemoryPrompt('Explain Spanish verb endings');
  assert.match(spanish, /short answers with examples/);
  assert.match(spanish, /Spanish vocabulary/);
  setMemoryEnabled(false);
  assert.equal(assistantMemoryPrompt('What is the capital of France?'), '');
  assert.deepEqual(standingMemories(), []);
  setMemoryEnabled(true);
  clearMemories();
});
