import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  PRIVACY_KEY, PRIVATE_KEY, TRASH_KEY, JOURNAL_KEY, BACKUP_FORMAT, BACKUP_VERSION,
  writeAllowed, featureEnabled, setFeature, isPrivateSession, setPrivateSession, installPrivacyGuard,
  reloadPrivacy, storageReport, clearStorage, trashEntries, restoreClear, createBackup, validateBackup,
  planRestore, restoreBackup, recoverInterruptedWrites, undoLastRestore, quotaStatus, storageBytes,
} from '../src/privacy.js';
import { parseWebAddress, publicAddress } from '../src/state.js';
import { renderMarkdown } from '../src/turbo-chat-tools.js';
import { importNotesJson, MAX_IMPORT_NOTE_CHARS } from '../src/note-tools.js';

const fixture = async name => JSON.parse(await readFile(new URL('../test/fixtures/privacy/' + name, import.meta.url), 'utf8'));

// A storage object with the same method shape as the browser Storage object.
// The guard patches the prototype once, as it does in a browser.
class MemoryStorage {
  constructor() { this.data = new Map(); }
  get length() { return this.data.size; }
  key(index) { return [...this.data.keys()][index] ?? null; }
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
  setItem(key, value) { this.data.set(String(key), String(value)); }
  removeItem(key) { this.data.delete(key); }
  clear() { this.data.clear(); }
}

function useStorage() {
  // Keep the same instances: the guard patches the shared prototype once, as
  // the browser does. A new instance would capture the patched method.
  if (!(globalThis.localStorage instanceof MemoryStorage)) globalThis.localStorage = new MemoryStorage();
  if (!(globalThis.sessionStorage instanceof MemoryStorage)) globalThis.sessionStorage = new MemoryStorage();
  localStorage.data.clear();
  sessionStorage.data.clear();
  installPrivacyGuard();
  reloadPrivacy();
  setPrivateSession(false);
  reloadPrivacy();
}

function seed(values) {
  for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
}

function removeOrbitKeys() {
  for (let index = localStorage.length - 1; index >= 0; index--) {
    const key = localStorage.key(index);
    if (key?.startsWith('orbit')) localStorage.removeItem(key);
  }
}

test('private session blocks activity and content keys but keeps preferences', async () => {
  useStorage();
  const matrix = await fixture('private-session-matrix.json');
  for (const key of matrix.blocked) {
    assert.equal(writeAllowed(key, { privateSession: true, featureMap: {} }), false, key);
  }
  for (const key of matrix.allowed) {
    assert.equal(writeAllowed(key, { privateSession: true, featureMap: {} }), true, key);
  }
  assert.equal(writeAllowed('another-app-key', { privateSession: true, featureMap: {} }), true);
});

test('the storage guard blocks writes and deletes in a private session and keeps old data', () => {
  useStorage();
  seed({ 'orbit.navigation': '{"index":1}', 'orbit.settings': '{"name":"Ada"}' });
  setPrivateSession(true);
  assert.equal(isPrivateSession(), true);
  assert.equal(sessionStorage.getItem(PRIVATE_KEY), '1');

  localStorage.setItem('orbit.navigation', '{"index":2}');
  sessionStorage.setItem('orbit.turbo.drafts.v1', 'a private prompt');
  localStorage.removeItem('orbit.navigation');
  localStorage.setItem('orbit.settings', '{"name":"Grace"}');

  assert.equal(localStorage.getItem('orbit.navigation'), '{"index":1}');
  assert.equal(sessionStorage.getItem('orbit.turbo.drafts.v1'), null);
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"Grace"}');

  setPrivateSession(false);
  assert.equal(localStorage.getItem('orbit.navigation'), '{"index":1}', 'ending the session must not delete old data');
  localStorage.setItem('orbit.navigation', '{"index":3}');
  assert.equal(localStorage.getItem('orbit.navigation'), '{"index":3}');
});

test('a feature switch blocks new saves for its keys only', () => {
  useStorage();
  seed({ 'orbit.navigation': 'old' });
  assert.equal(setFeature('history', false), true);
  assert.equal(featureEnabled('history'), false);
  assert.equal(writeAllowed('orbit.navigation'), false);
  assert.equal(writeAllowed('orbit.settings'), true);
  localStorage.setItem('orbit.navigation', 'new');
  assert.equal(localStorage.getItem('orbit.navigation'), 'old');
  localStorage.setItem('orbit.settings', '{"name":"Ada"}');
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"Ada"}');
  setFeature('history', true);
  localStorage.setItem('orbit.navigation', 'new');
  assert.equal(localStorage.getItem('orbit.navigation'), 'new');
});

test('a corrupt or old privacy record keeps every existing key and only fills defaults', () => {
  useStorage();
  seed({ 'orbit.navigation': '{"index":1}', [PRIVACY_KEY]: '{"features":{"history":false},"future":true}' });
  reloadPrivacy();
  assert.equal(featureEnabled('history'), false);
  assert.equal(featureEnabled('chats'), true);
  assert.equal(localStorage.getItem('orbit.navigation'), '{"index":1}');
  const saved = JSON.parse(localStorage.getItem(PRIVACY_KEY));
  assert.equal(saved.features.history, false);
  assert.equal(saved.future, true);
});

test('selective clear keeps a reversible copy and restores it', async () => {
  useStorage();
  const values = await fixture('workspace-seed.json');
  seed(values);
  const before = localStorage.getItem('orbit.navigation');
  const result = clearStorage(['orbit.navigation'], 'Browsing history');
  assert.equal(result.ok, true);
  assert.equal(result.reversible, true);
  assert.equal(localStorage.getItem('orbit.navigation'), null);
  assert.equal(localStorage.getItem('orbit.answer-notes.v1'), values['orbit.answer-notes.v1']);
  assert.equal(trashEntries().length, 1);
  const restored = restoreClear(result.entry.id);
  assert.equal(restored.ok, true);
  assert.equal(localStorage.getItem('orbit.navigation'), before);
  assert.equal(trashEntries().length, 0);
});

test('restoring an older clear never overwrites newer data', async () => {
  useStorage();
  seed(await fixture('workspace-seed.json'));
  const result = clearStorage(['orbit.navigation'], 'Browsing history');
  localStorage.setItem('orbit.navigation', '{"index":9}');
  const restored = restoreClear(result.entry.id);
  assert.equal(restored.ok, false);
  assert.equal(restored.skipped, 1);
  assert.equal(restored.kept, true);
  assert.equal(localStorage.getItem('orbit.navigation'), '{"index":9}');
  assert.equal(trashEntries().length, 1, 'the undo copy stays when a newer value blocked it');
});

test('complete backup round-trip keeps unknown app keys and leaves out trash and journal', async () => {
  useStorage();
  const values = await fixture('workspace-seed.json');
  seed(values);
  const backup = createBackup(new Date('2026-01-02T03:04:05.000Z'));
  assert.equal(backup.format, BACKUP_FORMAT);
  assert.equal(backup.version, BACKUP_VERSION);
  assert.ok(backup.keys['orbit.settings']);
  assert.ok(backup.keys['orbit.answer-notes.v1']);
  assert.ok(backup.keys['orbit.research.v1']);
  assert.equal(backup.keys[TRASH_KEY], undefined);
  assert.equal(backup.keys[JOURNAL_KEY], undefined);
  assert.equal(backup.keys[PRIVACY_KEY], undefined);
  assert.equal(backup.keys['another-app-key'], undefined);

  removeOrbitKeys();
  const restored = restoreBackup(backup);
  assert.equal(restored.ok, true);
  assert.equal(localStorage.getItem('orbit.settings'), values['orbit.settings']);
  assert.equal(localStorage.getItem('orbit.research.v1'), values['orbit.research.v1']);
  assert.equal(localStorage.getItem('another-app-key'), 'keep this');
  assert.ok(JSON.parse(localStorage.getItem(JOURNAL_KEY)).stage === 'done');
});

test('backup checks the actual Canvas records, identities and undo snapshots before any replacement', () => {
  useStorage();
  const node = { id: 'node-keep', kind: 'task', tasks: [{ text: 'Legacy task' }] };
  const board = { id: 'board-safe', title: 'Workshop', nodes: [node], edges: [] };
  const before = JSON.stringify({ boards: [board] });
  seed({ 'orbit.boards.v1': before });
  assert.equal(validateBackup(createBackup()).ok, true);
  for (const boards of [[board, board], [{ ...board, nodes: [null] }], [{ ...board, nodes: [node, node] }],
    [{ ...board, nodes: [{ ...node, kind: 'unknown' }] }],
    [{ ...board, nodes: [{ ...node, tasks: Array(25).fill({ title: 'Task' }) }] }],
    [{ ...board, edges: [{ from: node.id, to: 'node-gone' }] }]]) {
    seed({ 'orbit.boards.v1': JSON.stringify({ boards }) });
    const file = createBackup();
    seed({ 'orbit.boards.v1': before });
    assert.match(validateBackup(file).error, /Canvas boards/);
    assert.equal(restoreBackup(file).ok, false);
    assert.equal(localStorage.getItem('orbit.boards.v1'), before);
    assert.equal(localStorage.getItem(JOURNAL_KEY), null);
  }
  const history = id => JSON.stringify({ [id]: { past: [{ board }], future: [] } });
  seed({ 'orbit.board-history.v1': history(board.id) });
  assert.equal(validateBackup(createBackup()).ok, true);
  seed({ 'orbit.board-history.v1': history('board-other') });
  assert.match(validateBackup(createBackup()).error, /undo history/);
});

test('restore validation rejects bad format, version, checksum and size', async () => {
  useStorage();
  seed(await fixture('workspace-seed.json'));
  const backup = JSON.parse(createBackup().json);
  assert.equal(validateBackup(backup).ok, true);

  assert.equal(validateBackup('not json').ok, false);
  assert.equal(validateBackup({ ...backup, format: 'other' }).ok, false);
  assert.equal(validateBackup({ ...backup, version: 99 }).ok, false);
  assert.equal(validateBackup({ ...backup, checksum: 'fnv1a-00000000' }).ok, false);
  assert.equal(validateBackup({ ...backup, checksum: '' }).ok, false);
  const damaged = { ...backup, keys: { ...backup.keys } };
  damaged.keys['orbit.settings'] = '{"name":"Mallory"}';
  assert.equal(validateBackup(damaged).ok, false);
  assert.equal(validateBackup({ ...backup, keys: {} }).ok, false);
  assert.equal(validateBackup({ ...backup, keys: { 'orbit.settings': 'x'.repeat(2 * 1024 * 1024 + 1) } }).ok, false);

});

test('an interrupted restore is rolled back on the next load', () => {
  useStorage();
  seed({ 'orbit.settings': '{"name":"New"}' });
  localStorage.setItem(JOURNAL_KEY, JSON.stringify({
    version: 1, stage: 'restoring', at: '2026-01-01T00:00:00.000Z',
    previous: { 'orbit.settings': '{"name":"Old"}', 'orbit.navigation': null },
  }));
  const recovery = recoverInterruptedWrites();
  assert.equal(recovery.recovered, true);
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"Old"}');
  assert.equal(localStorage.getItem('orbit.navigation'), null);
  assert.equal(localStorage.getItem(JOURNAL_KEY), null);
});

test('the last restore can be undone', async () => {
  useStorage();
  const values = await fixture('workspace-seed.json');
  seed(values);
  const backup = createBackup();
  localStorage.setItem('orbit.settings', '{"name":"After backup"}');
  const restored = restoreBackup(backup);
  assert.equal(restored.ok, true);
  assert.equal(localStorage.getItem('orbit.settings'), values['orbit.settings']);
  const undone = undoLastRestore();
  assert.equal(undone.ok, true);
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"After backup"}');
  assert.equal(localStorage.getItem(JOURNAL_KEY), null);
});

test('quota status warns before the browser runs out of space', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  const set = estimate => Object.defineProperty(globalThis, 'navigator', { value: { storage: { estimate } }, configurable: true });
  set(async () => ({ usage: 50, quota: 100 }));
  assert.equal((await quotaStatus()).level, 'ok');
  set(async () => ({ usage: 82, quota: 100 }));
  assert.equal((await quotaStatus()).level, 'warn');
  set(async () => ({ usage: 97, quota: 100 }));
  assert.equal((await quotaStatus()).level, 'critical');
  set(async () => { throw new Error('blocked'); });
  assert.equal((await quotaStatus()).available, false);
});

test('public URL handling rejects credentials, private hosts and unsafe schemes', async () => {
  const cases = await fixture('url-bypass.json');
  for (const value of cases.valid) assert.ok(publicAddress(value), value);
  for (const value of cases.invalid) {
    assert.equal(publicAddress(value), null, value);
    const parsed = parseWebAddress(value);
    if (parsed) assert.equal(publicAddress(value), null, value);
  }
  assert.equal(parseWebAddress('example.org/article').href, 'https://example.org/article');
});

test('Markdown escapes raw HTML and never emits script or event handlers', async () => {
  const { payloads } = await fixture('markdown-xss.json');
  for (const payload of payloads) {
    const html = renderMarkdown(payload);
    assert.doesNotMatch(html, /<(?:script|iframe|img|svg|a\s)/i, payload);
    if (payload.includes('<')) assert.match(html, /&lt;/, payload);
  }
});

test('note import caps text and drops unsafe source links', async () => {
  useStorage();
  const sample = await fixture('notes-import.json');
  const result = importNotesJson(sample, { targetSpaceId: 'home' });
  assert.equal(result.ok, true);
  assert.equal(result.added.length, 1, 'the duplicate note is skipped');
  assert.equal(result.added[0].sources.length, 1);
  assert.equal(result.added[0].sources[0].url, 'https://example.org/safe');

  const oversized = { kind: 'orbit-notes', version: 1, notes: [{ text: 'x'.repeat(MAX_IMPORT_NOTE_CHARS + 1) }] };
  assert.equal(importNotesJson(oversized).ok, false);
  assert.match(importNotesJson(oversized).error, /200,000/);
});

test('storage report counts saved Orbit data and leaves out the undo list', async () => {
  useStorage();
  seed(await fixture('workspace-seed.json'));
  const report = storageReport();
  assert.ok(report.total > 0);
  assert.ok(report.keys.includes('orbit.settings'));
  assert.equal(report.keys.includes(TRASH_KEY), false);
  assert.equal(report.keys.includes(JOURNAL_KEY), false);
  assert.ok(storageBytes('abc') === 3);
});

test('private mode blocks a session draft and a local history write at the same time', () => {
  useStorage();
  setPrivateSession(true);
  sessionStorage.setItem('orbit.turbo.drafts.v1', '{"prompt":"secret"}');
  localStorage.setItem('orbit.recent-searches.v1', '["private query"]');
  assert.equal(sessionStorage.getItem('orbit.turbo.drafts.v1'), null);
  assert.equal(localStorage.getItem('orbit.recent-searches.v1'), null);
});

test('a blocked private write never reports storage success or advances a chat revision', async () => {
  useStorage();
  const { save } = await import('../src/state.js');
  const { writeJson } = await import('../src/board-system.js');
  const { chatStorage } = await import('../src/chat-storage.js');
  const key = 'orbit.agent-workspace.v1';
  const old = { turns: [], draft: 'existing' };
  assert.equal(save(key, old), true);
  const chat = chatStorage(key, value => value);
  setPrivateSession(true);
  assert.equal(save('orbit.recent-searches.v1', [{ query: 'personal' }]), false);
  assert.equal(writeJson(localStorage, 'orbit.boards.v1', { private: true }), false);
  assert.equal(chat.write({ ...old, draft: 'private' }), false);
  assert.equal(chat.changes(), null);
  assert.deepEqual(JSON.parse(localStorage.getItem(key)), old);
  assert.equal(save('orbit.settings', { accent: 'ember' }), true);
  setPrivateSession(false);
  assert.equal(setFeature('chats', false), true);
  assert.equal(chat.write({ ...old, draft: 'hidden' }), false);
  assert.equal(sessionStorage.setItem('orbit.turbo.drafts.v1', '{"new":"hidden"}'), false);
  assert.equal(sessionStorage.getItem('orbit.turbo.drafts.v1'), null);
});

test('updating one preference merges newer choices from another tab and keeps unknown fields', () => {
  useStorage();
  localStorage.setItem(PRIVACY_KEY, JSON.stringify({ version: 1, future: 'kept', features: { ai: false, future: false } }));
  assert.equal(setFeature('reader', false), true);
  const stored = JSON.parse(localStorage.getItem(PRIVACY_KEY));
  assert.equal(stored.features.ai, false);
  assert.equal(stored.features.reader, false);
  assert.equal(stored.features.future, false);
  assert.equal(stored.future, 'kept');
});

function failWrites(t, shouldFail) {
  const target = localStorage.data;
  const original = target.set;
  target.set = function(key, value) {
    if (shouldFail(key, value)) throw new DOMException('Full', 'QuotaExceededError');
    return original.call(this, key, value);
  };
  const reset = () => { delete target.set; };
  t.after(reset);
  return reset;
}

test('a clear never discards data if the recovery copy cannot be written', t => {
  useStorage();
  localStorage.setItem('orbit.pages', '{"journalBody":"My only journal"}');
  failWrites(t, key => key === TRASH_KEY);
  const result = clearStorage(['orbit.pages'], 'Notes');
  assert.equal(result.ok, false);
  assert.equal(result.reversible, false);
  assert.match(result.error, /undo|recovery|space/i);
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"My only journal"}');
  assert.deepEqual(trashEntries(), []);
});

test('a failed undo keeps the only copy and can resume after freeing space', t => {
  useStorage();
  localStorage.setItem('orbit.pages', '{"journalBody":"Keep this"}');
  const entry = clearStorage(['orbit.pages']).entry;
  const reset = failWrites(t, key => key === 'orbit.pages');
  const first = restoreClear(entry.id);
  assert.equal(first.ok, false);
  assert.equal(first.kept, true);
  assert.match(first.error, /space|storage/i);
  assert.equal(trashEntries().length, 1);
  reset();
  assert.equal(restoreClear(entry.id).ok, true);
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"Keep this"}');
});

test('session-only drafts never enter a durable trash entry or workspace backup', () => {
  useStorage();
  sessionStorage.setItem('orbit.turbo.drafts.v1', '{"thread":"unsent private message"}');
  localStorage.setItem('orbit.agent-workspace.v1', '{"turns":[]}');
  const result = clearStorage(['orbit.agent-workspace.v1', 'orbit.turbo.drafts.v1']);
  assert.ok(result.ok && result.reversible);
  assert.equal(sessionStorage.getItem('orbit.turbo.drafts.v1'), null);
  assert.doesNotMatch(localStorage.getItem(TRASH_KEY) || '', /unsent private message/);
  assert.doesNotMatch(createBackup().json, /unsent private message/);
  assert.equal(restoreClear(result.entry.id).restored, 2);
  assert.equal(sessionStorage.getItem('orbit.turbo.drafts.v1'), '{"thread":"unsent private message"}');
});

test('private mode cannot use the recovery APIs to bypass blocked deletes or writes', () => {
  useStorage();
  localStorage.setItem('orbit.settings', '{"name":"old"}');
  const backup = createBackup();
  localStorage.setItem('orbit.settings', '{"name":"new"}');
  localStorage.setItem('orbit.pages', '{}');
  const undo = clearStorage(['orbit.pages']).entry;
  setPrivateSession(true);
  assert.equal(clearStorage(['orbit.settings']).ok, false);
  assert.equal(restoreClear(undo.id).ok, false);
  assert.equal(restoreBackup(backup).ok, false);
  assert.equal(undoLastRestore().ok, false);
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"new"}');
  assert.equal(localStorage.getItem('orbit.pages'), null);
});

test('validated imports reject dangerous structure, unreadable notes, unsafe links and bogus chats before writing', () => {
  useStorage();
  for (const [key, raw] of [
    ['orbit.answer-notes.v1', 'not json'], ['orbit.answer-notes.v1', '{}'],
    ['orbit.answer-notes.v1', '[{"id":"bad","text":5}]'],
    ['orbit.links', '[{"id":"link-1","spaceId":"home","title":"Unsafe","url":"javascript:alert(1)"}]'],
    ['orbit.pages', '{"__proto__":{"x":1}}'],
    ['orbit.agent-workspace.v1', '{"turns":{"oops":1}}'],
    ['orbit.turbo.conversations.v1', '{"threads":[{"messages":43}]}'],
    ['orbit.navigation', '{"visits":123}'],
    ['orbit.study-progress.v1', JSON.stringify({ subjects: Array(80).fill('[').reduce(inner => [inner], 1) })],
  ]) {
    localStorage.setItem(key, raw);
    const backup = createBackup().json;
    localStorage.removeItem(key);
    assert.equal(validateBackup(backup).ok, false, key + ' ' + raw.slice(0, 80));
    assert.equal(restoreBackup(backup).ok, false);
    assert.equal(localStorage.getItem(key), null);
  }
});

test('restore replaces matching records only and undo cannot overwrite edits made afterward', () => {
  useStorage();
  localStorage.setItem('orbit.pages', '{"journalBody":"imported"}');
  const backup = createBackup();
  localStorage.setItem('orbit.pages', '{"journalBody":"previous"}');
  localStorage.setItem('orbit.settings', '{"name":"unrelated"}');
  const result = restoreBackup(backup);
  assert.equal(result.ok, true);
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"unrelated"}');
  localStorage.setItem('orbit.pages', '{"journalBody":"a new edit"}');
  assert.equal(undoLastRestore().ok, false);
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"a new edit"}');
  assert.ok(localStorage.getItem(JOURNAL_KEY));
});

test('a failed final journal write rolls back instead of reporting success for a temporary change', t => {
  useStorage();
  localStorage.setItem('orbit.pages', '{"journalBody":"imported"}');
  const backup = createBackup();
  localStorage.setItem('orbit.pages', '{"journalBody":"before"}');
  failWrites(t, (key, raw) => key === JOURNAL_KEY && JSON.parse(raw).stage === 'done');
  assert.equal(restoreBackup(backup).ok, false);
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"before"}');
  assert.equal(localStorage.getItem(JOURNAL_KEY), null);
});

test('a failed rollback keeps the recovery record and resumes on the next load', t => {
  useStorage();
  localStorage.setItem('orbit.pages', '{"journalBody":"imported"}');
  localStorage.setItem('orbit.settings', '{"name":"new"}');
  const backup = createBackup();
  localStorage.setItem('orbit.pages', '{"journalBody":"previous"}');
  localStorage.setItem('orbit.settings', '{"name":"old"}');
  const reset = failWrites(t, (key, raw) => key === 'orbit.settings' || key === 'orbit.pages' && raw.includes('previous'));
  const result = restoreBackup(backup);
  assert.equal(result.ok, false);
  assert.match(result.error, /recover|retry/i);
  assert.equal(JSON.parse(localStorage.getItem(JOURNAL_KEY)).stage, 'restoring');
  assert.equal(recoverInterruptedWrites().recovered, false);
  assert.ok(localStorage.getItem(JOURNAL_KEY));
  reset();
  assert.equal(recoverInterruptedWrites().recovered, true);
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"previous"}');
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"old"}');
});

test('a recovery record cannot write unrelated application keys or disable privacy', () => {
  useStorage();
  const prefs = localStorage.getItem(PRIVACY_KEY);
  localStorage.setItem(JOURNAL_KEY, JSON.stringify({ version: 1, stage: 'restoring',
    previous: { external: 'bad', [PRIVACY_KEY]: 'changed', 'orbit.settings': '{"name":"Ada"}' } }));
  recoverInterruptedWrites();
  assert.equal(localStorage.getItem('external'), null);
  assert.equal(localStorage.getItem(PRIVACY_KEY), prefs);
});

test('a stale backup preview cannot overwrite an edit made in another window', () => {
  useStorage();
  localStorage.setItem('orbit.pages', '{"journalBody":"imported"}');
  const backup = createBackup();
  localStorage.setItem('orbit.pages', '{"journalBody":"before the preview"}');
  const preview = validateBackup(backup.json);
  assert.equal(preview.replaced, 1);
  localStorage.setItem('orbit.pages', '{"journalBody":"after the preview"}');
  assert.equal(restoreBackup(preview.backup, new Date(), preview.revision).ok, false);
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"after the preview"}');
  assert.equal(localStorage.getItem(JOURNAL_KEY), null);
});

test('a large note collection round trips without an arbitrary 2 MiB limit or permanent deletion', () => {
  useStorage();
  const notes = Array.from({ length: 25 }, (_, i) => ({ id: 'note-' + i.toString(16).padStart(36, '0'),
    title: 'Chapter ' + i, text: 'Saved ideas and details. '.repeat(3800), spaceId: 'home' }));
  const raw = JSON.stringify(notes);
  localStorage.setItem('orbit.answer-notes.v1', raw);
  const backup = createBackup();
  assert.ok(backup.bytes > 2 * 1024 * 1024);
  assert.equal(validateBackup(backup.json).ok, true);
  const cleared = clearStorage(['orbit.answer-notes.v1']);
  assert.ok(cleared.ok && cleared.reversible);
  assert.equal(restoreClear(cleared.entry.id).restored, 1);
  assert.equal(localStorage.getItem('orbit.answer-notes.v1'), raw);
});

test('an unreadable workspace record cannot produce a seemingly complete export', () => {
  useStorage();
  seed({ 'orbit.settings': '{"name":"Saved"}', 'orbit.extra': 'notes' });
  const original = localStorage.getItem;
  localStorage.getItem = key => {
    if (key === 'orbit.extra') throw new Error('Storage blocked');
    return original.call(localStorage, key);
  };
  try {
    assert.throws(() => createBackup(), /Storage blocked/);
  } finally {
    delete localStorage.getItem;
  }
  assert.equal(createBackup().keys['orbit.extra'], 'notes');
});

test('a selective restore and its undo leave skipped records alone even when another tab edits them', () => {
  useStorage();
  seed({ 'orbit.settings': '{"name":"Old"}', 'orbit.pages': '{"journalBody":"Local"}',
    'orbit.saved-readings.v1': '[]', 'orbit.memory.v1': '[]' });
  const file = createBackup().json;
  localStorage.removeItem('orbit.saved-readings.v1');
  seed({ 'orbit.settings': '{"name":"Current"}', 'orbit.pages': '{"journalBody":"Now"}' });
  const preview = validateBackup(file);
  assert.equal(preview.changed, 3);
  assert.equal(preview.replaced, 2);
  assert.deepEqual(preview.items.map(item => item.change), ['same', 'replace', 'add', 'replace']);
  assert.equal(JSON.stringify(preview.items).includes('Current'), false);
  const plan = planRestore(preview, ['orbit.saved-readings.v1', 'orbit.pages']);
  assert.equal(plan.added, 1);
  assert.equal(plan.replaced, 1);
  seed({ 'orbit.settings': '{"name":"Later"}' });
  const result = restoreBackup(preview.backup, new Date(), plan.revision, plan.keys);
  assert.ok(result.ok);
  assert.equal(result.count, 2);
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"Later"}');
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"Local"}');
  assert.equal(localStorage.getItem('orbit.saved-readings.v1'), '[]');
  const journal = JSON.parse(localStorage.getItem(JOURNAL_KEY));
  assert.deepEqual(Object.keys(journal.previous).sort(), plan.keys.sort());
  assert.equal(undoLastRestore().ok, true);
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"Later"}');
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"Now"}');
  assert.equal(localStorage.getItem('orbit.saved-readings.v1'), null);
});

test('selection rejects unknown keys, empty choices, file substitution, corruption and later edits', () => {
  useStorage();
  seed({ 'orbit.settings': '{"name":"First"}', 'orbit.pages': '{"journalBody":"Old"}' });
  const file = createBackup();
  seed({ 'orbit.settings': '{"name":"Second"}' });
  const different = createBackup();
  localStorage.removeItem('orbit.pages');
  const checked = validateBackup(file.json);
  for (const keys of [[], [PRIVACY_KEY], ['orbit.pages', 'orbit.pages'], ['orbit.unknown'], null, 'orbit.pages']) {
    assert.equal(planRestore(checked, keys).ok, false);
    assert.equal(restoreBackup(file, new Date(), checked.revision, keys).ok, false);
  }
  const plan = planRestore(checked, ['orbit.pages']);
  const confirm = input => restoreBackup(input, new Date(), plan.revision, plan.keys);
  assert.equal(restoreBackup(file, new Date(), undefined, plan.keys).ok, false);
  assert.equal(confirm(different).ok, false);
  assert.match(confirm({ ...file, keys: { ...file.keys, 'orbit.settings': '{}' } }).error, /checksum/);
  seed({ 'orbit.pages': '{"journalBody":"New work"}' });
  assert.match(confirm(file).error, /changed after/);
  assert.equal(localStorage.getItem('orbit.pages'), '{"journalBody":"New work"}');
  assert.equal(localStorage.getItem(JOURNAL_KEY), null);
});

test('a failed read never treats saved work as missing at preview, restore or undo', () => {
  useStorage();
  seed({ 'orbit.settings': '{"name":"First"}' });
  const file = createBackup();
  seed({ 'orbit.settings': '{"name":"Second"}' });
  const original = localStorage.getItem;
  let blocked = 'orbit.settings';
  localStorage.getItem = key => {
    if (key === blocked) throw new Error('Blocked');
    return original.call(localStorage, key);
  };
  try {
    assert.equal(validateBackup(file).ok, false);
    assert.equal(restoreBackup(file).ok, false);
    blocked = JOURNAL_KEY;
    assert.equal(restoreBackup(file).ok, false);
    assert.equal(localStorage.getItem('orbit.settings'), '{"name":"Second"}');
    blocked = '';
    assert.equal(restoreBackup(file).ok, true);
    blocked = 'orbit.settings';
    assert.equal(undoLastRestore().ok, false);
    assert.ok(localStorage.getItem(JOURNAL_KEY));
  } finally { delete localStorage.getItem; }
  assert.equal(undoLastRestore().ok, true);
  assert.equal(localStorage.getItem('orbit.settings'), '{"name":"Second"}');
});
