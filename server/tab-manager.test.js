import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addSourceTabs, closeSourceTab, currentSource, navigateSource, reopenClosedSourceTab, restoreDock,
} from '../src/browser-tabs.js';
import {
  cleanupPlan, createSession, findDuplicates, groupOfTab, normalizeManager, normalizeUrl,
  parseTabCommand, previewTabCommand, resolveSession, restoreSessionTabs, takeSnapshot, topicFor,
} from '../src/tab-manager.js';
import { validBackupValue } from '../src/backup-validation.js';

const address = name => 'https://example.com/' + name;
const tab = (name, options = {}) => ({
  id: crypto.randomUUID(), spaceId: 'home', entries: [{ url: address(name), title: name }], index: 0, ...options,
});
const preview = (command, tabs, extra) => previewTabCommand(parseTabCommand(command), { tabs, ...extra });

test('reopening a closed source after reload recovers both directions, per-visit view, pin and group', () => {
  let dock = addSourceTabs(restoreDock(null), [{ url: address('first'), view: { mode: 'reader', scrollTop: 234 } }], 'study').state;
  dock = navigateSource(dock, { url: address('second'), view: { mode: 'reader', scrollTop: 813 } });
  dock = navigateSource(dock, address('third'));
  Object.assign(dock.tabs[0], { index: 1, pinned: true, group: 'class' });
  const closed = closeSourceTab(dock, dock.activeId);
  const opened = reopenClosedSourceTab(restoreDock(JSON.parse(JSON.stringify(closed))));
  const item = opened.tabs[0];
  assert.deepEqual(item.entries, dock.tabs[0].entries);
  assert.equal(item.index, 1);
  assert.equal(item.pinned, true);
  assert.equal(item.group, 'class');
  assert.equal(item.spaceId, 'study');
  assert.ok(item.usedAt > 0);
  assert.notEqual(item.id, dock.activeId);
});

test('recently closed has one consistent cap in memory and on disk, and no stale action reopens another tab', () => {
  let dock = restoreDock({ tabs: Array.from({ length: 14 }, (_, index) => tab(String(index))) });
  for (const item of dock.tabs) dock = closeSourceTab(dock, item.id);
  assert.equal(dock.closed.length, 10);
  assert.deepEqual(dock, restoreDock(dock));
  assert.equal(reopenClosedSourceTab(dock, 10), dock);
  assert.equal(reopenClosedSourceTab(dock, -1), dock);
  const legacy = restoreDock({ closed: [{ entry: { url: address('legacy') } }] });
  assert.equal(currentSource(reopenClosedSourceTab(legacy).tabs[0]).url, address('legacy'));
});

test('history trimming and invalid entries preserve the selected visit in the dock, sessions and snapshots', () => {
  const entries = Array.from({ length: 40 }, (_, index) => ({ url: address(index), title: String(index) }));
  entries[1].url = 'javascript:1';
  const original = tab('early', { entries, index: 3 });
  const tabs = [tab('first'), original];
  const session = createSession({ tabs, activeId: original.id });
  const snap = takeSnapshot({ tabs, activeId: original.id });
  const manager = normalizeManager({ sessions: [session], snapshots: [snap] });
  for (const saved of [manager.sessions[0], manager.snapshots[0]]) {
    const restored = restoreSessionTabs(saved);
    assert.equal(restored.skipped, 0);
    assert.equal(restored.activeId, restored.tabs[1].id);
    assert.equal(currentSource(restored.tabs[1]).url, address(3));
    assert.equal(restored.tabs[1].entries.length, 24);
  }
  assert.equal(currentSource(restoreDock({ tabs }).tabs[1]).url, address(3));
});

test('duplicates exclude other spaces, different routes, parameter order, referral codes, paths and www', () => {
  for (const pair of [
    ['/app#inbox', '/app#sent'], ['/p?ref=34', '/p?ref=3'], ['/folder', '/folder/'], ['/?z=3&a=5', '/?a=5&z=3'],
    ['/a+b', '/a%20b'], ['/p?q=+', '/p?q=%20'],
  ]) assert.notEqual(normalizeUrl(address(pair[0])), normalizeUrl(address(pair[1])));
  assert.notEqual(normalizeUrl(address('a')), normalizeUrl('https://www.example.com/a'));
  const tabs = [tab('shared'), tab('shared', { spaceId: 'study' })];
  assert.equal(preview('Close duplicate tabs', tabs).ok, false);
  const tracking = tab('shared?utm_source=demo');
  assert.equal(normalizeUrl(address('shared')), normalizeUrl(currentSource(tracking).url));
  assert.equal(findDuplicates([tabs[0], tracking])[0].kind, 'likely');
  assert.equal(preview('Close duplicate tabs', [...tabs, tracking]).ok, false);
});

test('bulk duplicate and stale cleanup keep active and pinned tabs and only offer exact matches', () => {
  const tabs = [tab('docs'), tab('docs', { pinned: true }), tab('docs', { usedAt: 1 }), tab('notes', { usedAt: 1 })];
  const activeId = tabs[2].id;
  const proposed = preview('Close all duplicate tabs', tabs, { activeId });
  assert.deepEqual(proposed.tabIds, [tabs[0].id]);
  const cleanup = cleanupPlan(tabs, { activeId });
  assert.deepEqual(cleanup.find(item => item.kind === 'duplicates').tabIds, proposed.tabIds);
  assert.deepEqual(cleanup.find(item => item.kind === 'stale').tabIds, [tabs[3].id]);
  assert.equal(preview('Close duplicate tabs', tabs.slice(1), { activeId }).ok, false);
});

test('commands apply the requested topic to moves, suspensions, organization and discovery', () => {
  const tabs = [tab('Biology'), tab('CSS'), tab('DNA'), tab('Home')];
  const activeId = tabs[3].id;
  for (const command of ['Move my biology tabs to Study', 'Move tabs about biology to Study', 'Suspend biology tabs',
    'Suspend tabs about biology', 'Organize my biology tabs', 'Find tabs related to biology']) {
    const result = preview(command, tabs, { activeId });
    assert.deepEqual(result.tabIds, [tabs[0].id, tabs[2].id], command);
  }
  assert.equal(preview('Move ocean tabs to Workshop', tabs).ok, false);
  assert.equal(preview('Suspend tabs about ocean', tabs).ok, false);
  assert.equal(preview('Show recently closed tabs', tabs).action, 'closed');
  assert.equal(preview('Save tab session called Work', tabs).name, 'Work');
  assert.equal(preview('Save snapshot', []).ok, false);
  assert.equal(preview('Close all tabs about biology', tabs).ok, false);
  assert.equal(preview('Close all tabs except the pinned ones', tabs).ok, false);
});

test('named and dated session recovery respects each constraint, including two-word labels', () => {
  const now = new Date(2026, 4, 2, 10).getTime();
  const lab = createSession({ name: 'Field Lab', tabs: [tab('biology')], now: now - 86400000 });
  const today = createSession({ name: 'Physics', tabs: [tab('agenda')], now });
  const sessions = [today, lab];
  assert.equal(preview('Restore my Field Lab session', [], { sessions, now }).sessionId, lab.id);
  assert.equal(preview('Restore session named Field Lab', [], { sessions, now }).sessionId, lab.id);
  assert.equal(preview('Restore yesterday’s Physics session', [], { sessions, now }).ok, false);
  assert.equal(resolveSession(sessions, { topic: 'Field Trip', now }), null);
  assert.equal(resolveSession(sessions, { day: 'today', topic: 'Field Lab', now }), null);
});

test('groups from imported sessions sanitize nested definitions and ignore prototype keys', () => {
  const raw = JSON.parse('{"__proto__":{"name":"Bad"},"constructor":{"name":"Oops"},"class":{"name":{"obj":17},"color":"red"}}');
  const item = { id: 'old', tabs: [tab('Cell', { group: 'class' })], groups: raw };
  const manager = normalizeManager({ groups: raw, sessions: [item], snapshots: [item], restorePoints: [item] });
  for (const data of [manager, manager.sessions[0], manager.snapshots[0], manager.restorePoints[0]]) {
    assert.equal(Object.hasOwn(data.groups, '__proto__'), false);
    assert.equal(Object.hasOwn(data.groups, 'constructor'), false);
    assert.equal(data.groups.class.name, 'Group');
    assert.match(data.groups.class.color, /^#[0-9a-f]{6}$/);
  }
  assert.equal(groupOfTab(tab('CSS', { group: 'constructor' }), {}).name, 'Programming');
  assert.notEqual(topicFor(tab('Cancellation')).name, 'Biology');
});

test('backups reject invalid source history nested in closed, session, snapshot and restore point records', () => {
  const item = tab('biology');
  const bad = { ...item, entries: [{ url: 'javascript:alert(1)' }] };
  const valid = (key, value) => validBackupValue(key, JSON.stringify(value));
  assert.ok(valid('orbit.source-browser.v1', { tabs: [item] }));
  assert.equal(valid('orbit.source-browser.v1', { tabs: [], closed: [{ entry: currentSource(item), ...bad }] }), false);
  for (const key of ['sessions', 'snapshots', 'restorePoints']) {
    assert.equal(valid('orbit.tab-manager.v1', { [key]: [{ tabs: [bad] }] }), false);
    assert.ok(valid('orbit.tab-manager.v1', { [key]: [createSession({ tabs: [item] })] }));
  }
});

test('source records reject stale changes and roll back a recovery write only when still current', async t => {
  const { sourceRecord } = await import('../src/source-storage.js');
  const values = new Map();
  const memory = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const previous = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memory });
  t.after(() => { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: previous }); });
  const a = sourceRecord('dock', value => value || {});
  const b = sourceRecord('dock', value => value || {});
  a.load();
  b.load();
  const change = a.save({ revision: 1 });
  assert.equal(b.save({ revision: 2 }).error, 'stale');
  assert.deepEqual(b.load(), { revision: 1 });
  const latest = b.save({ revision: 3 });
  assert.equal(change.rollback().error, 'stale');
  assert.equal(latest.rollback().ok, true);
  assert.deepEqual(a.load(), { revision: 1 });
  memory.setItem = () => false;
  assert.equal(a.save({ revision: 4 }).error, 'disabled');
  memory.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  assert.equal(a.save({ revision: 4 }).error, 'quota');
  assert.deepEqual(b.load(), { revision: 1 });
});

test('tab previews only report applicable changes, include saved group names and expose no imaginary memory savings', () => {
  const tabs = [tab('Lab', { group: 'g' }), tab('Lab study'), tab('CSS'), tab('Notes')];
  const groups = { g: { name: 'North campus', color: '#abcdef' } };
  assert.deepEqual(preview('Group my tabs', tabs, { groups }).tabIds, tabs.slice(1).map(item => item.id));
  assert.deepEqual(preview('Move North campus tabs to Study', tabs, { groups }).tabIds, [tabs[0].id]);
  assert.deepEqual(preview('Move Lab study tabs to Workshop', tabs).tabIds, [tabs[1].id]);
  assert.equal(preview('Move CSS grid tabs to Study', tabs).ok, false);
  assert.equal(preview('Suspend inactive tabs', tabs, { pageBytesById: {} }).ok, false);
  const loaded = { [tabs[2].id]: 1536 };
  assert.deepEqual(preview('Suspend inactive tabs', tabs, { pageBytesById: loaded }).tabIds, [tabs[2].id]);
  assert.equal(preview('Suspend inactive tabs', tabs, { pageBytesById: loaded, activeId: tabs[2].id }).ok, false);
  const protectedCopies = [tab('same', { pinned: true }), tab('same', { pinned: true })];
  assert.match(preview('Show duplicate tabs', protectedCopies).summary, /pinned or active/);
});
