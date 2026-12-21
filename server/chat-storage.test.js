import test from 'node:test';
import assert from 'node:assert/strict';
import { chatStorage, chatVersions, reconcileChats } from '../src/chat-storage.js';

test('merge retains new local and remote chats and never revives a previously saved deletion', () => {
  const a = { id: 'a', updated: 10 };
  const b = { id: 'b', updated: 20 };
  const versions = chatVersions([a, b]);
  const local = [a, b, { id: 'private' }];
  const latest = [{ id: 'a', updated: 18 }, { id: 'remote', updated: 22 }];
  assert.deepEqual(reconcileChats(local, versions, latest), [latest[0], local[2], latest[1]]);
  assert.equal(reconcileChats(local, versions, [a, b]), local);
  assert.deepEqual(reconcileChats(local, versions, []), [local[2]]);
  assert.deepEqual(reconcileChats([a], versions, [a, b]), [a]);
});

test('fresh reads cover the gap before storage events, including a denied write and retry', t => {
  let state = null;
  let blocked = false;
  globalThis.localStorage = {
    getItem: () => state,
    setItem(key, value) {
      if (blocked) throw new Error('Full');
      state = value;
    },
  };
  t.after(() => { delete globalThis.localStorage; });
  const a = chatStorage('chats', value => value ?? []);
  const b = chatStorage('chats', value => value ?? []);
  assert.deepEqual(a.initial, []);
  assert.equal(a.write(['new']), true);
  assert.deepEqual(b.changes(), ['new']);
  assert.equal(b.changes(), null);
  blocked = true;
  assert.equal(b.write([]), false);
  assert.equal(a.changes(), null);
  blocked = false;
  assert.equal(b.write([]), true);
  assert.deepEqual(a.changes(), []);
});
