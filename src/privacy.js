// Central privacy policy for Orbit. One registry answers four questions:
// what is stored, which feature owns it, may it be written now, and may it
// leave in a backup. Existing local data is never deleted by a migration.
import { validBackupValue } from './backup-validation.js';

export const PRIVACY_KEY = 'orbit.privacy.v1';
export const PRIVATE_KEY = 'orbit.private-session.v1';
export const TRASH_KEY = 'orbit.privacy-trash.v1';
export const JOURNAL_KEY = 'orbit.backup-journal.v1';
export const BACKUP_FORMAT = 'orbit-workspace-backup';
export const BACKUP_VERSION = 1;
const TRASH_TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_TRASH_ENTRIES = 8;
// A JSON-escaped backup can be larger than the browser's stored strings.
export const MAX_WORKSPACE_BYTES = 32 * 1024 * 1024;
const MAX_ITEM_BYTES = 16 * 1024 * 1024;
const REVISION_KEY = 'orbit.workspace-changes.v1';
const EXCLUDED_BACKUP = new Set([TRASH_KEY, JOURNAL_KEY, PRIVACY_KEY, PRIVATE_KEY, REVISION_KEY, 'orbit.privacy.notice']);

export const FEATURES = Object.freeze([
  { id: 'history', label: 'Browsing history', detail: 'Tabs, page history, the last open tab and where you left off.' },
  { id: 'recent', label: 'Recent activity', detail: 'Recent tabs, recent searches and panel positions.' },
  { id: 'drafts', label: 'Saved drafts', detail: 'Text kept in chat, note and saved-link forms before you submit.' },
  { id: 'chats', label: 'Chats and prompts', detail: 'Turbo AI and TurboAgents conversations on this device.' },
  { id: 'memory', label: 'Memory items', detail: 'Facts you asked Orbit to remember. Existing items stay until you clear them.' },
  { id: 'ai', label: 'Online search and hosted AI', detail: 'Sends search topics to reference services, or your chat to the hosted AI. Off keeps these requests on your device.' },
  { id: 'reader', label: 'Reader page fetch', detail: 'Sends a public page address to the Reader service so Orbit can show its text.' },
]);

export const DATA_GROUPS = Object.freeze([
  { id: 'history', label: 'Browsing history', detail: 'Closed and open source tabs, recent tabs and searches, last page.' },
  { id: 'chats', label: 'Chats and prompts', detail: 'Conversation text and saved drafts.' },
  { id: 'notes', label: 'Notes and writing', detail: 'Notes, journal entries, plans and idea boards.' },
  { id: 'research', label: 'Research projects', detail: 'Sources, quotes, evidence and outlines.' },
  { id: 'reader', label: 'Reader saves', detail: 'Offline readings and page highlights.' },
  { id: 'study', label: 'Study progress', detail: 'Quiz results, goals, exams and review history.' },
  { id: 'memory', label: 'Memory', detail: 'Saved facts and the memory switch.' },
  { id: 'boards', label: 'Canvas and tab manager', detail: 'Boards, card positions and saved tab sessions.' },
  { id: 'settings', label: 'Settings and interface state', detail: 'Theme, audio, citation style and view choices.' },
]);

const CATALOG = [
  ['orbit.settings', 'Workspace settings', 'settings', 'settings'],
  ['orbit.tabs', 'Spaces and tabs', 'history', 'history'],
  ['orbit.navigation', 'Last open tab and page history', 'history', 'history'],
  ['orbit.resume.v1', 'Where you left off', 'history', 'history'],
  ['orbit.recent-tabs.v1', 'Recent tabs', 'history', 'recent'],
  ['orbit.recent-searches.v1', 'Recent searches', 'history', 'recent'],
  ['orbit.search-frequency.v1', 'Search and question frequency', 'history', 'recent'],
  ['orbit.saved-searches.v1', 'Saved searches', 'history', 'recent'],
  ['orbit.source-browser.v1', 'Source pane tabs and page history', 'history', 'history'],
  ['orbit.tab-manager.v1', 'Tab manager sessions', 'history', 'history'],
  ['orbit.workspace-positions.v1', 'Panel scroll positions', 'settings', 'recent'],
  ['orbit.agent-position.v1', 'Ask Turbo AI scroll position', 'settings', 'recent'],
  ['orbit.draft.note.v1', 'Note draft', 'chats', 'drafts'],
  ['orbit.draft.link.v1', 'Saved-link draft', 'chats', 'drafts'],
  ['orbit.turbo.drafts.v1', 'Chat draft', 'chats', 'drafts', 'session'],
  ['orbit.agent-workspace.v1', 'TurboAgents page chat', 'chats', 'chats'],
  ['orbit.turbo.conversations.v1', 'Turbo AI chats', 'chats', 'chats'],
  ['orbit.answer-notes.v1', 'Notes and saved answers', 'notes', null],
  ['orbit.note-history.v1', 'Note revision history', 'notes', null],
  ['orbit.pages', 'Journal, plans and studio notes', 'notes', null],
  ['orbit.links', 'Saved links', 'notes', null],
  ['orbit.research.v1', 'Research projects', 'research', null],
  ['orbit.saved-readings.v1', 'Offline readings', 'reader', null],
  ['orbit.reader-highlights.v1', 'Page highlights', 'reader', null],
  ['orbit.study-progress.v1', 'Study progress', 'study', null],
  ['orbit.learning-goals.v1', 'Study goals', 'study', null],
  ['orbit.learning-exams.v1', 'Exam dates', 'study', null],
  ['orbit.learning-achievements.v1', 'Achievements', 'study', null],
  ['orbit.teach-session.v1', 'Teach Me session', 'study', null],
  ['orbit.memory.v1', 'Memory items', 'memory', 'memory'],
  ['orbit.memory-enabled.v1', 'Memory on or off', 'memory', 'memory'],
  ['orbit.boards.v1', 'Canvas boards', 'boards', null],
  ['orbit.board-history.v1', 'Board undo history', 'boards', null],
  ['orbit.board-view.v1', 'Board view', 'boards', null],
  ['orbit-canvas-positions-v1', 'Canvas card positions', 'boards', null],
  ['orbit-canvas-view-v1', 'Canvas view', 'boards', null],
  ['orbit.canvas-mode.v1', 'Canvas mode', 'settings', null],
  ['orbit.audio', 'Focus audio', 'settings', null],
  ['orbit.ecb.v1', 'Currency rate cache', 'settings', null],
  ['orbit.search-by-meaning.v1', 'Search by meaning setting', 'settings', null],
  ['orbit.turbo.model.v1', 'On-device model record', 'settings', null],
  ['orbit.local-ai.settings.v1', 'On-device reply settings', 'settings', null],
  ['orbit.local-ai.stats.v1', 'On-device speed records', 'settings', null],
  ['orbit.research.style', 'Citation style', 'settings', null],
];

const REGISTRY = CATALOG.map(([key, label, group, feature, storage]) => ({
  key, label, group, feature: feature || null, storage: storage || 'local',
}));
const BY_KEY = new Map(REGISTRY.map(entry => [entry.key, entry]));
const AI_PATHS = new Set(['/api/turbo-chat', '/api/orbit-sources', '/api/orbit-web', '/api/orbit-search', '/api/orbit-instant', '/api/orbit-market']);
const READER_PATH = '/api/orbit-reader';
const LOCAL = () => { try { return globalThis.localStorage; } catch { return null; } };
const SESSION = () => { try { return globalThis.sessionStorage; } catch { return null; } };
const originalSet = new WeakMap();
const originalRemove = new WeakMap();
const originalClear = new WeakMap();
let notifySink = null;
let blockedAt = 0;
let features = {};
let privateMode = false;
let featureRecord;
let listening = false;
const paused = new Set();
const staleKeys = new Set();
const recoveryBlocks = new Set();
let revisions;
let revisionRaw;

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

function rawSet(storage, key, value) {
  if (!storage) return false;
  try {
    const set = originalSet.get(storage);
    if (set) set.call(storage, key, value);
    else storage.setItem(key, value);
    return storage.getItem(key) === String(value);
  } catch { return false; }
}

function rawRemove(storage, key) {
  if (!storage) return false;
  try {
    const remove = originalRemove.get(storage);
    if (remove) remove.call(storage, key);
    else storage.removeItem(key);
    return storage.getItem(key) == null;
  } catch { return false; }
}

function readRaw(storage, key) {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}

function parse(value, fallback) {
  try { return JSON.parse(value) ?? fallback; } catch { return fallback; }
}

export function isOrbitKey(key) {
  return typeof key === 'string' && /^orbit[-.]/.test(key);
}

function dataKey(key) {
  return isOrbitKey(key) && !EXCLUDED_BACKUP.has(key) && /^orbit[-.][\w.-]{1,160}$/.test(key);
}

function backupKey(key) {
  return dataKey(key) && BY_KEY.get(key)?.storage !== 'session';
}

export function featureFor(key) {
  return BY_KEY.get(key)?.feature || null;
}

function readFeatures(raw) {
  const stored = parse(raw, {});
  featureRecord = raw;
  features = Object.fromEntries(FEATURES.map(item => [item.id, stored?.features?.[item.id] !== false]));
  return stored;
}

function syncFeatures() {
  if (!listening) return;
  const raw = readRaw(LOCAL(), PRIVACY_KEY);
  if (raw !== featureRecord) readFeatures(raw);
}

export function reloadPrivacy() {
  const stored = readFeatures(readRaw(LOCAL(), PRIVACY_KEY));
  privateMode = readRaw(SESSION(), PRIVATE_KEY) === '1';
  if (!stored?.features && !featureRecord) {
    const raw = JSON.stringify({ version: 1, features });
    if (rawSet(LOCAL(), PRIVACY_KEY, raw)) featureRecord = raw;
  }
  return features;
}

export function featureEnabled(id) {
  syncFeatures();
  return features[id] !== false;
}

export function privacyFeatures() {
  return FEATURES.map(item => ({ ...item, enabled: featureEnabled(item.id) }));
}

export function setFeature(id, enabled) {
  if (!FEATURES.some(item => item.id === id)) return false;
  const stored = readFeatures(readRaw(LOCAL(), PRIVACY_KEY));
  const next = { ...stored?.features, ...features, [id]: enabled === true };
  const raw = JSON.stringify({ version: 1, ...stored, features: next });
  if (!rawSet(LOCAL(), PRIVACY_KEY, raw)) return false;
  readFeatures(raw);
  dispatch('orbit:privacy-change', { feature: id, enabled: features[id] });
  return true;
}

export function isPrivateSession() {
  return privateMode;
}

export function setPrivateSession(enabled) {
  const ok = enabled === true ? rawSet(SESSION(), PRIVATE_KEY, '1') : rawRemove(SESSION(), PRIVATE_KEY);
  if (!ok) return privateMode;
  privateMode = enabled === true;
  dispatch('orbit:privacy-change', { private: privateMode });
  return privateMode;
}

// Keep this document's guard active through blur, pagehide and React teardown.
// Only the new document can resume normal saves. Turning the guard off in
// place would flush queued private prompts and navigation to ordinary storage.
export function endPrivateSession() {
  if (!privateMode || !globalThis.confirm('End the private session and reload Orbit? Unsaved activity in this tab will be discarded.')) return;
  if (!rawRemove(SESSION(), PRIVATE_KEY)) {
    notifySink?.('Could not end this private session. Close the tab to discard it.', 'error');
    return;
  }
  globalThis.location.reload();
}

export const needsPrivacyReload = feature => paused.has(feature);

// A tab can flush an old snapshot on blur before receiving a storage event.
// Invalidate only the keys actually replaced or cleared, and check the
// durable revision again just before a write. No workspace text goes here.
function syncRevisions() {
  if (!listening) return;
  const raw = readRaw(LOCAL(), REVISION_KEY);
  if (raw === revisionRaw) return;
  const current = parse(raw, {});
  const next = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  const previous = revisions;
  revisionRaw = raw;
  revisions = next;
  if (!previous) return;
  const changed = Object.keys(next).filter(key => dataKey(key) && previous[key] !== next[key]);
  if (!changed.length) return;
  for (const key of changed) staleKeys.add(key);
  dispatch('orbit:workspace-changed', { keys: changed });
}

function invalidate(keys) {
  if (!listening || !keys.length) return true;
  syncRevisions();
  const next = { ...revisions };
  const revision = globalThis.crypto?.randomUUID?.() || String(Date.now());
  for (const key of keys) if (backupKey(key)) next[key] = revision;
  if (!rawSet(LOCAL(), REVISION_KEY, JSON.stringify(next))) return false;
  syncRevisions();
  return true;
}

export const workspaceNeedsReload = () => staleKeys.size > 0 || recoveryBlocks.size > 0;

// A disabled feature can retain activity in memory. Do not replay those
// changes if this or another window subsequently turns saving back on.
export function canPersist(key) {
  syncRevisions();
  if (staleKeys.has(key) || recoveryBlocks.has(key)) return false;
  syncFeatures();
  const owner = featureFor(key);
  if (key === 'orbit.turbo.drafts.v1' && (features.chats === false || paused.has('chats'))) {
    if (!privateMode && listening) paused.add('chats');
    return false;
  }
  if (owner && !privateMode && features[owner] === false && listening) paused.add(owner);
  if (paused.has(owner)) return false;
  return writeAllowed(key);
}

// Pure decision function, used by the storage hook and the regression tests.
export function writeAllowed(key, { privateSession = privateMode, featureMap = features } = {}) {
  if (!isOrbitKey(key)) return true;
  if (key === PRIVACY_KEY || key === PRIVATE_KEY) return true;
  if (privateSession) {
    // Preferences are safe to keep. Everything that records activity or user
    // content stays in this tab only.
    return ['orbit.settings', 'orbit.audio', 'orbit.research.style', 'orbit.memory-enabled.v1',
      'orbit.search-by-meaning.v1', 'orbit.local-ai.settings.v1', 'orbit.local-ai.stats.v1', 'orbit.turbo.model.v1'].includes(key);
  }
  if (key === 'orbit.turbo.drafts.v1' && featureMap.chats === false) return false;
  const owner = featureFor(key);
  return !owner || featureMap[owner] !== false;
}

export function removalAllowed(key, { privateSession = privateMode } = {}) {
  if (!isOrbitKey(key)) return true;
  if (key === PRIVACY_KEY || key === PRIVATE_KEY) return true;
  return !privateSession;
}

function announceBlocked(key, action) {
  // Automatic position and history writes happen on almost every interaction.
  // The private badge and chat status already describe that behavior.
  if (['chats', 'history', 'recent', 'drafts'].includes(featureFor(key))) return;
  const now = Date.now();
  if (now - blockedAt < 1500) return;
  blockedAt = now;
  dispatch('orbit:privacy-block', { key, action });
  notifySink?.(privateMode ? 'Private session is on. This change was not saved.' : 'Saving is off for this feature in Privacy Center.', 'error');
}

export function setPrivacyNotifier(notify) {
  notifySink = notify;
}

function dispatch(name, detail) {
  try { globalThis.dispatchEvent?.(new CustomEvent(name, { detail })); } catch { /* no DOM */ }
}

// Patch the shared Storage prototype once. The active object tells us whether
// this is localStorage or sessionStorage, so one hook covers both stores.
export function installPrivacyGuard() {
  const local = LOCAL();
  const session = SESSION();
  if (!local && !session) return false;
  for (const storage of [local, session]) {
    if (!storage || originalSet.has(storage)) continue;
    originalSet.set(storage, storage.setItem.bind(storage));
    originalRemove.set(storage, storage.removeItem.bind(storage));
    originalClear.set(storage, storage.clear.bind(storage));
  }
  const proto = Object.getPrototypeOf(local || session);
  if (!proto || proto === Object.prototype || proto.__orbitPrivacyGuard) return false;
  Object.defineProperty(proto, '__orbitPrivacyGuard', { value: true });
  proto.setItem = function setItem(key, value) {
    key = String(key);
    if (!canPersist(key) || (this === SESSION() && privateMode && isOrbitKey(key) && key !== PRIVATE_KEY)) {
      announceBlocked(key, 'save');
      return false;
    }
    return originalSet.get(this)?.call(this, key, value);
  };
  proto.removeItem = function removeItem(key) {
    key = String(key);
    if (!removalAllowed(key) || (this === SESSION() && !canPersist(key))) {
      announceBlocked(key, 'delete');
      return false;
    }
    return originalRemove.get(this)?.call(this, key);
  };
  proto.clear = function clear() {
    if (privateMode) { announceBlocked('*', 'clear'); return false; }
    return originalClear.get(this)?.call(this);
  };
  return true;
}

export function initPrivacy({ notify } = {}) {
  if (notify) setPrivacyNotifier(notify);
  installPrivacyGuard();
  reloadPrivacy();
  if (!listening && globalThis.addEventListener) {
    listening = true;
    syncRevisions();
    globalThis.addEventListener('storage', event => {
      if (event.key === REVISION_KEY || event.key === null) syncRevisions();
      if (event.key !== PRIVACY_KEY && event.key !== null) return;
      syncFeatures();
      dispatch('orbit:privacy-change', { external: true });
    });
    // A document restored from the back-forward cache still has its old
    // in-memory chats and settings. Never resume it in a different mode.
    globalThis.addEventListener('pageshow', event => {
      if (event.persisted && privateMode !== (readRaw(SESSION(), PRIVATE_KEY) === '1')) globalThis.location.reload();
    });
  }
  purgeExpiredTrash();
  const recovery = recoverInterruptedWrites();
  applyPrivacyIndicator();
  installRequestGuard();
  return recovery;
}

// ------------------------------------------------------------------- network

export function installRequestGuard() {
  if (!globalThis.fetch || globalThis.fetch.__orbitPrivacy) return false;
  const base = globalThis.fetch;
  const page = globalThis.location;
  const guarded = async function privacyFetch(input, init) {
    let path = '';
    let directSearch = false;
    try {
      const raw = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
      const url = new URL(raw, page?.href);
      if (url.origin === page?.origin) path = url.pathname.replace(/\/+$/, '');
      directSearch = (url.hostname === 'en.wikipedia.org' || url.hostname === 'commons.wikimedia.org') && url.pathname === '/w/api.php';
    } catch { path = ''; }
    if (path === READER_PATH && !featureEnabled('reader')) throw privacyError('Reader page fetch is off in Privacy settings.');
    if ((AI_PATHS.has(path) || directSearch) && !featureEnabled('ai')) throw privacyError('Online search and hosted AI are off in Privacy settings.');
    return base.call(this, input, init);
  };
  guarded.__orbitPrivacy = true;
  try { globalThis.fetch = guarded; return true; } catch { return false; }
}

function privacyError(message) {
  return Object.assign(new Error(message), { reason: 'privacy-disabled', name: 'PrivacyError' });
}

// -------------------------------------------------------------------- report

export function storageBytes(value) {
  try { return new TextEncoder().encode(value ?? '').length; } catch { return String(value ?? '').length; }
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return Math.round(bytes) + ' B';
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

export function storageReport() {
  const local = LOCAL();
  const rows = [];
  let total = 0;
  const seen = new Set();
  for (const entry of REGISTRY) {
    const storage = entry.storage === 'session' ? SESSION() : local;
    const value = readRaw(storage, entry.key);
    if (value == null) continue;
    const size = storageBytes(value);
    total += size;
    seen.add(entry.key);
    rows.push({ ...entry, size, text: formatBytes(size) });
  }
  try {
    for (let index = 0; index < (local?.length || 0); index++) {
      const key = local.key(index);
      if (!key || seen.has(key) || !isOrbitKey(key)) continue;
      if (!backupKey(key)) continue;
      const value = readRaw(local, key);
      const size = storageBytes(value);
      total += size;
      rows.push({ key, label: 'Other Orbit data (' + key.replace(/^orbit[-.]/, '') + ')', group: 'settings', feature: null, storage: 'local', size, text: formatBytes(size) });
    }
  } catch { /* storage can be unavailable */ }
  rows.sort((a, b) => b.size - a.size);
  const groups = DATA_GROUPS.map(group => {
    const items = rows.filter(row => row.group === group.id);
    return { ...group, keys: items.map(item => item.key), size: items.reduce((sum, item) => sum + item.size, 0),
      count: items.length, text: formatBytes(items.reduce((sum, item) => sum + item.size, 0)) };
  }).filter(group => group.count > 0);
  return { rows, groups, total, text: formatBytes(total), keys: rows.map(row => row.key) };
}

export async function quotaStatus() {
  try {
    const estimate = await navigator.storage?.estimate?.();
    const usage = Number(estimate?.usage) || 0;
    const quota = Number(estimate?.quota) || 0;
    if (!quota) return { available: false, usage, quota: 0, percent: 0, level: 'ok' };
    const percent = Math.min(100, Math.round(usage / quota * 1000) / 10);
    return { available: true, usage, quota, percent, level: percent >= 95 ? 'critical' : percent >= 80 ? 'warn' : 'ok',
      text: formatBytes(usage) + ' of about ' + formatBytes(quota) };
  } catch { return { available: false, usage: 0, quota: 0, percent: 0, level: 'ok' }; }
}

// --------------------------------------------------------------------- trash

function readTrash(storage = LOCAL()) {
  const value = parse(readRaw(storage, TRASH_KEY), null);
  if (!value || !Array.isArray(value.entries)) return [];
  return value.entries.filter(entry => typeof entry?.id === 'string' && typeof entry.label === 'string' &&
    entry.keys && typeof entry.keys === 'object' && !Array.isArray(entry.keys));
}

function writeTrash(storage, entries) {
  return entries.length ? rawSet(storage, TRASH_KEY, JSON.stringify({ version: 1, entries })) : rawRemove(storage, TRASH_KEY);
}

const trashStores = () => [LOCAL(), SESSION()].filter(Boolean);
const currentEntry = (entry, now) => Number.isFinite(entry.expires) && entry.expires > now;

export function purgeExpiredTrash(now = Date.now()) {
  let purged = 0;
  for (const store of trashStores()) {
    const entries = readTrash(store);
    const kept = entries.filter(entry => currentEntry(entry, now));
    if (kept.length !== entries.length && writeTrash(store, kept)) purged += entries.length - kept.length;
  }
  return purged;
}

const privateError = { ok: false, error: 'End the private session before changing saved data.' };
const noUndo = () => ({ ok: false, reversible: false, canDeletePermanently: true,
  error: 'Nothing was removed. Orbit needs space for the undo copy. Download a backup or remove old undo copies first.' });

// Write and verify the recovery copies before modifying any original. Drafts
// from sessionStorage must never be promoted to a durable localStorage copy.
export function clearStorage(keys, label = 'Cleared data', now = Date.now(), { permanent = false } = {}) {
  if (privateMode) return privateError;
  const wanted = [...new Set((Array.isArray(keys) ? keys : []).filter(dataKey))];
  const id = 'trash-' + (globalThis.crypto?.randomUUID?.() ?? now + '-' + Math.random().toString(36).slice(2));
  const meta = { id, label: String(label).slice(0, 140), at: now, expires: now + TRASH_TTL };
  const items = [];
  const groups = new Map();
  for (const key of wanted) {
    const session = BY_KEY.get(key)?.storage === 'session';
    const store = session ? SESSION() : LOCAL();
    const value = readRaw(store, key);
    if (value == null) continue;
    items.push({ store, key, value });
    if (!groups.has(store)) groups.set(store, { ...meta, keys: {} });
    groups.get(store).keys[key] = { value, storage: session ? 'session' : 'local' };
  }
  if (!items.length) return { ok: false, error: 'There is no saved data in this group.' };
  const prior = new Map();
  function undoStaging() {
    for (const [store, entries] of prior) writeTrash(store, entries);
  }
  if (!permanent) {
    for (const [store, entry] of groups) {
      const existing = readTrash(store).filter(item => currentEntry(item, now));
      if (existing.length >= MAX_TRASH_ENTRIES || !writeTrash(store, [entry, ...existing])) {
        undoStaging();
        return noUndo();
      }
      prior.set(store, existing);
    }
  }
  const changed = items.map(item => item.key);
  if (items.some(item => readRaw(item.store, item.key) !== item.value)) {
    undoStaging();
    return { ok: false, error: 'A different window changed these items. Review the latest data and try again.' };
  }
  const notified = invalidate(changed);
  if (!notified && !permanent) {
    undoStaging();
    return noUndo();
  }
  const removed = [];
  for (const { store, key, value } of items) {
    if (readRaw(store, key) !== value || !rawRemove(store, key)) {
      // Preserve the undo copy as a last resort if rolling back also fails.
      const ok = removed.map(item => rawSet(item.store, item.key, item.value)).every(Boolean);
      if (ok) undoStaging();
      return { ok: false, error: ok ? 'Could not clear these items. The originals were kept.' :
        'The clear did not finish. Check Recently cleared before making more changes.' };
    }
    removed.push({ store, key, value });
  }
  // Deleting permanently might have been necessary because even a small
  // revision could not fit until space was freed.
  if (!notified) invalidate(changed);
  const entry = permanent ? null : { ...meta, keys: Object.assign({}, ...[...groups.values()].map(group => group.keys)) };
  dispatch('orbit:privacy-change', { cleared: entry?.id || null });
  return { ok: true, entry, removed: removed.length, reversible: !permanent };
}

export function trashEntries(now = Date.now()) {
  const unique = new Map();
  for (const store of trashStores()) for (const entry of readTrash(store)) {
    if (!currentEntry(entry, now)) continue;
    const prior = unique.get(entry.id);
    unique.set(entry.id, { ...entry, keys: { ...prior?.keys, ...entry.keys } });
  }
  return [...unique.values()].sort((a, b) => b.at - a.at).map(entry => ({
    ...entry, count: Object.keys(entry.keys).length, text: 'Removed ' + new Date(entry.at).toLocaleString(),
  }));
}

export function restoreClear(id, now = Date.now()) {
  if (privateMode) return privateError;
  const entry = trashEntries(now).find(item => item.id === id);
  if (!entry) return { ok: false, error: 'That undo copy has expired.' };
  const candidates = Object.entries(entry.keys);
  if (!candidates.length || !candidates.every(([key, saved]) => dataKey(key) && typeof saved?.value === 'string' &&
    (BY_KEY.get(key)?.storage || 'local') === saved.storage)) {
    return { ok: false, error: 'The undo copy is incomplete. No data was changed.' };
  }
  let restored = 0;
  let failed = 0;
  let skipped = 0;
  const missing = candidates.filter(([key, saved]) => readRaw(saved.storage === 'session' ? SESSION() : LOCAL(), key) == null);
  if (missing.length && !invalidate(missing.map(([key]) => key))) {
    return { ok: false, kept: true, error: 'Free storage space before restoring. The undo copy is still here.' };
  }
  for (const [key, saved] of candidates) {
    const store = saved.storage === 'session' ? SESSION() : LOCAL();
    const current = readRaw(store, key);
    if (current === saved.value) continue;
    if (current != null) { skipped++; continue; }
    if (rawSet(store, key, saved.value)) restored++;
    else failed++;
  }
  const kept = Boolean(skipped || failed || !deleteTrashEntry(id));
  if (restored) dispatch('orbit:privacy-change', { restored: id });
  return { ok: restored > 0 || !failed && !skipped, restored, skipped, failed, kept,
    error: failed ? 'Free storage space to finish restoring. The undo copy is still here.'
      : skipped ? 'Newer data was not overwritten. The undo copy is still here.' : '' };
}

export function deleteTrashEntry(id) {
  if (privateMode) return false;
  let found = false;
  let ok = true;
  for (const store of trashStores()) {
    const entries = readTrash(store);
    const next = entries.filter(item => item.id !== id);
    if (entries.length === next.length) continue;
    found = true;
    if (!writeTrash(store, next)) ok = false;
  }
  return found && ok;
}

export async function clearCaches() {
  if (!globalThis.caches) return { ok: false, error: 'Cache storage is not available in this browser.' };
  try {
    const names = await caches.keys();
    const targets = names.filter(name => name.startsWith('orbit-') || name.startsWith('webllm/'));
    await Promise.all(targets.map(name => caches.delete(name)));
    return { ok: true, removed: targets.length };
  } catch { return { ok: false, error: 'Orbit could not clear the caches.' }; }
}

// -------------------------------------------------------------------- backup

function checksum(keys) {
  const text = JSON.stringify(Object.keys(keys).sort().map(key => [key, keys[key]]));
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return 'fnv1a-' + hash.toString(16).padStart(8, '0');
}

// A skipped read would produce a valid checksum for an incomplete backup.
// Fail the export instead of presenting the remaining items as a full copy.
export function createBackup(now = new Date()) {
  const local = LOCAL();
  if (!local) throw new Error('Browser storage is unavailable.');
  const names = [];
  const length = local.length;
  for (let index = 0; index < length; index++) {
    const key = local.key(index);
    if (key == null) throw new Error('Storage changed while collecting records.');
    if (backupKey(key)) names.push(key);
  }
  const keys = {};
  for (const key of names.sort()) {
    const value = local.getItem(key);
    if (value == null) throw new Error('Storage changed while reading records.');
    keys[key] = value;
  }
  const backup = {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, app: 'Orbit Browser',
    createdAt: now.toISOString(), checksum: checksum(keys), keys,
  };
  const json = JSON.stringify(backup);
  return { ...backup, json, count: Object.keys(keys).length, bytes: storageBytes(json), text: formatBytes(storageBytes(json)) };
}

const unreadable = { ok: false, error: 'Orbit could not read your saved data. Check site storage and try again. Nothing was restored.' };
const stalePreview = { ok: false, error: 'Saved data changed after the preview. Select the backup again to review what will be replaced.' };

export function validateBackup(input) {
  let data = input;
  if (typeof input === 'string') {
    if (storageBytes(input) > MAX_WORKSPACE_BYTES) return { ok: false, error: 'This backup is larger than 32 MiB.' };
    try { data = JSON.parse(input); } catch { return { ok: false, error: 'This file is not valid JSON.' }; }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: 'This is not an Orbit backup file.' };
  if (data.format !== BACKUP_FORMAT) return { ok: false, error: 'This file is not an Orbit workspace backup.' };
  if (data.version !== BACKUP_VERSION) return { ok: false, error: data.version > BACKUP_VERSION
    ? 'This backup comes from a newer Orbit version. Update Orbit first.' : 'This backup version is not supported.' };
  if (!data.keys || typeof data.keys !== 'object' || Array.isArray(data.keys)) return { ok: false, error: 'The backup has no saved data.' };
  const keys = Object.keys(data.keys);
  if (!keys.length) return { ok: false, error: 'The backup has no saved data.' };
  if (keys.length > 300) return { ok: false, error: 'The backup has too many entries.' };
  if (typeof data.checksum !== 'string' || !data.checksum) {
    return { ok: false, error: 'The backup has no checksum, so Orbit cannot check that it is complete.' };
  }
  const all = {};
  for (const key of keys) if (typeof data.keys[key] === 'string') all[key] = data.keys[key];
  if (checksum(all) !== data.checksum) return { ok: false, error: 'The backup is damaged or was changed after it was made. The checksum does not match.' };
  let total = 0;
  const warnings = [];
  const safe = {};
  const items = [];
  for (const key of keys) {
    if (!backupKey(key)) { warnings.push('Skipped a protected or unrelated item named ' + key.slice(0, 80)); continue; }
    const value = data.keys[key];
    if (typeof value !== 'string') return { ok: false, error: 'The backup contains a value that is not text.' };
    const size = storageBytes(value);
    if (size > MAX_ITEM_BYTES) return { ok: false, error: 'One backup item exceeds 16 MiB (' + key.slice(0, 80) + ').' };
    total += size;
    if (total > MAX_WORKSPACE_BYTES) return { ok: false, error: 'This backup is larger than 32 MiB.' };
    const entry = BY_KEY.get(key);
    if (entry && !validBackupValue(key, value)) return { ok: false, error: 'The backup contains invalid data for “' + entry.label + '”. No changes were made.' };
    if (!entry) warnings.push('Includes an unrecognized Orbit record named ' + key);
    safe[key] = value;
    items.push({ key, label: entry?.label || key, group: entry?.group || 'other', bytes: size });
  }
  if (!items.length) return { ok: false, error: 'The backup has no usable Orbit data.' };
  // Do not treat failed reads as absent records. The preview retains only
  // labels, sizes and version fingerprints of the existing local data.
  try {
    const local = LOCAL();
    for (const item of items) {
      const current = local.getItem(item.key);
      item.change = current === safe[item.key] ? 'same' : current === null ? 'add' : 'replace';
      item.before = recordDigest(item.key, current);
    }
  } catch { return unreadable; }
  const checked = { ok: true, backup: { ...data, keys: safe, checksum: checksum(safe) }, warnings,
    items, count: items.length, total, text: formatBytes(total) };
  const { revision, changed, replaced } = planRestore(checked);
  return { ...checked, revision, changed, replaced };
}

// Bind confirmation to both the checked file and the selected records. A
// change to a skipped record (e.g. a scroll position) cannot block a restore.
export function planRestore(checked, selectedKeys) {
  const invalid = { ok: false, error: 'Choose at least one item from this backup.' };
  if (!checked?.ok) return invalid;
  const keys = selectedKeys === undefined ? checked.items.map(item => item.key) : selectedKeys;
  if (!Array.isArray(keys) || !keys.length || keys.length > checked.items.length) return invalid;
  const selected = new Set(keys);
  const items = checked.items.filter(item => selected.has(item.key));
  if (items.length !== keys.length) return invalid;
  const changes = items.filter(item => item.change !== 'same');
  const replaced = changes.filter(item => item.change === 'replace').length;
  const versions = Object.fromEntries(items.map(item => [item.key, item.before]));
  const revision = checksum({ ...versions, file: checked.backup.checksum });
  const bytes = changes.reduce((sum, item) => sum + item.bytes, 0);
  return { ok: true, keys: items.map(item => item.key), revision, changed: changes.length,
    replaced, added: changes.length - replaced, text: formatBytes(bytes) };
}

function recoveryRecord() {
  const value = parse(readRaw(LOCAL(), JOURNAL_KEY), null);
  if (value?.version !== 1 || !['restoring', 'done'].includes(value.stage) || !value.previous ||
    typeof value.previous !== 'object' || Array.isArray(value.previous)) return null;
  const items = Object.entries(value.previous);
  if (items.length > 300 || items.some(([key, raw]) => !backupKey(key) || raw !== null && typeof raw !== 'string')) return null;
  return value;
}

export function restoreStatus() {
  const journal = recoveryRecord();
  if (!journal) return null;
  return { undoAvailable: journal.stage === 'done', incomplete: journal.stage === 'restoring',
    at: journal.restoredAt || journal.at, count: Object.keys(journal.previous).length };
}

function restorePrevious(previous) {
  const local = LOCAL();
  // Release space taken by newly added keys first. Continue after a failed
  // write so that a retry only needs the remaining records.
  try {
    const changes = Object.entries(previous).map(([key, value]) => ({ key, value, current: local.getItem(key) }))
      .filter(entry => entry.current !== entry.value)
      .sort((a, b) => (a.value?.length || 0) - (a.current?.length || 0) - (b.value?.length || 0) + (b.current?.length || 0));
    let complete = true;
    for (const { key, current, value } of changes) {
      if (local.getItem(key) !== current || !(value === null ? rawRemove(local, key) : rawSet(local, key, value))) complete = false;
    }
    return complete;
  } catch { return false; }
}

function recordDigest(key, raw) {
  return checksum({ [key]: raw });
}

function canRollBack(journal) {
  if (!journal.installed) return true; // Earlier versions only recorded the previous values.
  try {
    return Object.entries(journal.previous).every(([key, value]) => {
      const current = LOCAL().getItem(key);
      return current === value || recordDigest(key, current) === journal.installed[key];
    });
  } catch { return false; }
}

export function restoreBackup(input, now = new Date(), expectedRevision, selectedKeys) {
  if (privateMode) return privateError;
  // Always check the whole file before narrowing the write set.
  const checked = validateBackup(input);
  if (!checked.ok) return checked;
  const plan = planRestore(checked, selectedKeys);
  if (!plan.ok) return plan;
  if ((expectedRevision || selectedKeys !== undefined) && expectedRevision !== plan.revision) return stalePreview;
  if (restoreStatus()?.incomplete) return { ok: false, error: 'Finish recovering the interrupted restore before starting another one.' };
  const backup = checked.backup;
  const previous = {};
  const installed = {};
  const local = LOCAL();
  let priorJournal;
  try {
    priorJournal = local.getItem(JOURNAL_KEY);
    const selected = new Set(plan.keys);
    for (const { key, before } of checked.items) {
      if (!selected.has(key)) continue;
      const value = backup.keys[key];
      const current = local.getItem(key);
      if (recordDigest(key, current) !== before) return stalePreview;
      if (value === current) continue;
      previous[key] = current;
      installed[key] = recordDigest(key, value);
    }
  } catch { return unreadable; }
  const keys = Object.keys(previous);
  if (!keys.length) return { ok: true, unchanged: true, count: 0, warnings: checked.warnings, text: checked.text };
  const journal = { version: 1, stage: 'restoring', at: now.toISOString(), checksum: backup.checksum, previous, installed };
  if (!rawSet(local, JOURNAL_KEY, JSON.stringify(journal))) return { ok: false, error: 'Orbit could not write its recovery record. Storage may be full.' };
  try {
    if (!invalidate(keys)) throw new Error('revision-failed');
    for (const key of keys) {
      if (local.getItem(key) !== previous[key] || !rawSet(local, key, backup.keys[key])) throw new Error('write-failed');
    }
    if (!rawSet(local, JOURNAL_KEY, JSON.stringify({ ...journal, stage: 'done', restoredAt: now.toISOString() }))) throw new Error('journal-failed');
    dispatch('orbit:privacy-change', { restoredBackup: true });
    return { ok: true, count: keys.length, warnings: checked.warnings, text: plan.text };
  } catch {
    const restored = canRollBack(journal) && restorePrevious(previous);
    if (restored) {
      if (priorJournal === null) rawRemove(local, JOURNAL_KEY);
      else rawSet(local, JOURNAL_KEY, priorJournal);
    }
    return { ok: false, error: restored
      ? 'The restore did not finish. Orbit put back the earlier data. Free some space and try again.'
      : 'The restore did not finish. Orbit kept the recovery record. Free some storage and reload to retry recovery.' };
  }
}

export function recoverInterruptedWrites() {
  const journal = recoveryRecord();
  if (!journal || journal.stage !== 'restoring') return restoreStatus();
  const recovered = canRollBack(journal) && restorePrevious(journal.previous) && rawRemove(LOCAL(), JOURNAL_KEY);
  for (const key of Object.keys(journal.previous)) {
    if (recovered) recoveryBlocks.delete(key);
    else recoveryBlocks.add(key);
  }
  return { recovered, count: Object.keys(journal.previous).length, at: journal.at };
}

export function undoLastRestore() {
  if (privateMode) return privateError;
  const journal = recoveryRecord();
  if (journal?.stage !== 'done') return { ok: false, error: 'There is no restore to undo.' };
  if (!canRollBack(journal)) return { ok: false, error: 'Some restored data has changed. Undo would replace newer work, so no changes were made.' };
  const keys = Object.keys(journal.previous);
  if (!invalidate(keys) || !restorePrevious(journal.previous) || !rawRemove(LOCAL(), JOURNAL_KEY)) {
    return { ok: false, error: 'The undo did not finish. Free some storage and try again. The recovery record was kept.' };
  }
  dispatch('orbit:privacy-change', { undoneRestore: true });
  return { ok: true, count: keys.length };
}

// ----------------------------------------------------------------- indicator

export function applyPrivacyIndicator() {
  if (!globalThis.document?.body) return;
  let badge = document.getElementById('orbit-private-badge');
  if (!privateMode) { badge?.remove(); delete document.documentElement.dataset.privateSession; return; }
  if (!badge) {
    badge = document.createElement('div');
    badge.id = 'orbit-private-badge';
    badge.setAttribute('role', 'status');
    badge.innerHTML = '<span>Private session<span> · New activity won’t be saved</span></span>' +
      '<button type="button" id="orbit-private-end">End private session</button>';
    document.body.appendChild(badge);
    badge.querySelector('button').addEventListener('click', endPrivateSession);
  }
  document.documentElement.dataset.privateSession = 'on';
}

export function privacyOverview() {
  const report = storageReport();
  return {
    private: privateMode,
    features: privacyFeatures(),
    report,
    quota: null,
    lastRestore: parse(readRaw(LOCAL(), JOURNAL_KEY), null)?.stage === 'done',
  };
}

// Escape helper for the Privacy Center.
export { escape as escapePrivacy };
