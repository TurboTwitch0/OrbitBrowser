// Central privacy policy for Orbit. One registry answers four questions:
// what is stored, which feature owns it, may it be written now, and may it
// leave in a backup. Existing local data is never deleted by a migration.

export const PRIVACY_KEY = 'orbit.privacy.v1';
export const PRIVATE_KEY = 'orbit.private-session.v1';
export const TRASH_KEY = 'orbit.privacy-trash.v1';
export const JOURNAL_KEY = 'orbit.backup-journal.v1';
export const BACKUP_FORMAT = 'orbit-workspace-backup';
export const BACKUP_VERSION = 1;
const TRASH_TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_TRASH_ENTRIES = 8;
const MAX_BACKUP_CHARS = 8 * 1024 * 1024;
const MAX_KEY_CHARS = 2 * 1024 * 1024;
const EXCLUDED_BACKUP = new Set([TRASH_KEY, JOURNAL_KEY, PRIVACY_KEY, PRIVATE_KEY]);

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
  ['orbit.tab-manager.v1', 'Tab manager sessions', 'boards', 'history'],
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
const AI_PATHS = new Set(['/api/turbo-chat', '/api/orbit-sources', '/api/orbit-web', '/api/orbit-instant', '/api/orbit-market']);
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

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

function rawSet(storage, key, value) {
  if (!storage) return false;
  try {
    const set = originalSet.get(storage);
    if (set) set.call(storage, key, value);
    else storage.setItem(key, value);
    return true;
  } catch { return false; }
}

function rawRemove(storage, key) {
  if (!storage) return false;
  try {
    const remove = originalRemove.get(storage);
    if (remove) remove.call(storage, key);
    else storage.removeItem(key);
    return true;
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

// A disabled feature can retain activity in memory. Do not replay those
// changes if this or another window subsequently turns saving back on.
export function canPersist(key) {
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
    globalThis.addEventListener('storage', event => {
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
      directSearch = url.hostname === 'en.wikipedia.org' && url.pathname === '/w/api.php';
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
      if ([TRASH_KEY, JOURNAL_KEY].includes(key)) continue;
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

function readTrash() {
  const value = parse(readRaw(LOCAL(), TRASH_KEY), null);
  if (!value || !Array.isArray(value.entries)) return { version: 1, entries: [] };
  return { version: 1, entries: value.entries.filter(entry => entry && typeof entry.id === 'string' && entry.keys && typeof entry.keys === 'object') };
}

function writeTrash(trash) {
  return rawSet(LOCAL(), TRASH_KEY, JSON.stringify(trash));
}

export function purgeExpiredTrash(now = Date.now()) {
  const trash = readTrash();
  const kept = trash.entries.filter(entry => !entry.expires || entry.expires > now).slice(0, MAX_TRASH_ENTRIES);
  if (kept.length !== trash.entries.length) writeTrash({ version: 1, entries: kept });
  return trash.entries.length - kept.length;
}

// Clear selected keys and keep one reversible copy. Never overwrite a newer
// value when the user restores an older clear.
export function clearStorage(keys, label = 'Cleared data', now = Date.now()) {
  const local = LOCAL();
  const wanted = [...new Set((Array.isArray(keys) ? keys : []).filter(key => BY_KEY.has(key) || isOrbitKey(key)))]
    .filter(key => ![PRIVACY_KEY, TRASH_KEY, JOURNAL_KEY].includes(key));
  const saved = {};
  let removed = 0;
  for (const key of wanted) {
    const entry = BY_KEY.get(key);
    const storage = entry?.storage === 'session' ? SESSION() : local;
    const value = readRaw(storage, key);
    if (value == null) continue;
    saved[key] = { value, storage: entry?.storage === 'session' ? 'session' : 'local' };
    if (rawRemove(storage, key)) removed++;
  }
  if (!removed) return { ok: false, error: 'There is no saved data in this group.' };
  const trash = readTrash();
  const entry = { id: 'trash-' + (globalThis.crypto?.randomUUID?.() ?? now + '-' + Math.random().toString(36).slice(2)),
    label: String(label).slice(0, 140), at: now, expires: now + TRASH_TTL, keys: saved };
  // An undo copy must not fill the quota it is meant to protect. Large clears
  // stay permanent, and the caller says so.
  if (storageBytes(JSON.stringify(entry)) > 1_500_000) {
    dispatch('orbit:privacy-change', { cleared: null });
    return { ok: true, entry: null, removed, reversible: false, error: '' };
  }
  writeTrash({ version: 1, entries: [entry, ...trash.entries].slice(0, MAX_TRASH_ENTRIES) });
  dispatch('orbit:privacy-change', { cleared: entry.id });
  return { ok: true, entry, removed, reversible: true };
}

export function trashEntries(now = Date.now()) {
  return readTrash().entries.filter(entry => !entry.expires || entry.expires > now).map(entry => ({
    ...entry,
    count: Object.keys(entry.keys).length,
    text: 'Removed ' + new Date(entry.at).toLocaleString(),
  }));
}

export function restoreClear(id) {
  const trash = readTrash();
  const entry = trash.entries.find(item => item.id === id);
  if (!entry) return { ok: false, error: 'That undo copy has expired.' };
  let restored = 0;
  let skipped = 0;
  for (const [key, saved] of Object.entries(entry.keys)) {
    const storage = saved.storage === 'session' ? SESSION() : LOCAL();
    if (readRaw(storage, key) != null) { skipped++; continue; }
    if (rawSet(storage, key, saved.value)) restored++;
  }
  // Keep the undo copy while any newer value blocked a restore. A later clear
  // can still use it, and the user does not lose data by pressing Restore once.
  if (!skipped) writeTrash({ version: 1, entries: trash.entries.filter(item => item.id !== id) });
  dispatch('orbit:privacy-change', { restored: id });
  return { ok: restored > 0, restored, skipped, kept: skipped > 0,
    error: restored ? '' : 'Newer data was not overwritten. The undo copy is still here.' };
}

export function deleteTrashEntry(id) {
  const trash = readTrash();
  return writeTrash({ version: 1, entries: trash.entries.filter(item => item.id !== id) });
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

function backupKeys() {
  const local = LOCAL();
  const keys = [];
  try {
    for (let index = 0; index < (local?.length || 0); index++) {
      const key = local.key(index);
      if (key && isOrbitKey(key) && !EXCLUDED_BACKUP.has(key)) keys.push(key);
    }
  } catch { /* storage can be unavailable */ }
  return keys.sort();
}

export function createBackup(now = new Date()) {
  const keys = {};
  for (const key of backupKeys()) {
    const value = readRaw(LOCAL(), key);
    if (value == null) continue;
    keys[key] = value;
  }
  const backup = {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, app: 'Orbit Browser',
    createdAt: now.toISOString(), checksum: checksum(keys), keys,
  };
  const json = JSON.stringify(backup);
  return { ...backup, json, count: Object.keys(keys).length, bytes: storageBytes(json), text: formatBytes(storageBytes(json)) };
}

function valueSize(value) { return storageBytes(value); }

export function validateBackup(input) {
  let data = input;
  if (typeof input === 'string') {
    if (storageBytes(input) > MAX_BACKUP_CHARS) return { ok: false, error: 'This backup is larger than 8 MB.' };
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
  for (const key of keys) {
    if (!isOrbitKey(key) || EXCLUDED_BACKUP.has(key)) { warnings.push('Skipped an unknown item: ' + key.slice(0, 80)); continue; }
    const value = data.keys[key];
    if (typeof value !== 'string') return { ok: false, error: 'The backup contains a value that is not text.' };
    const size = valueSize(value);
    if (size > MAX_KEY_CHARS) return { ok: false, error: 'One backup item is larger than 2 MB: ' + key.slice(0, 80) };
    total += size;
    if (total > MAX_BACKUP_CHARS) return { ok: false, error: 'The backup is larger than 8 MB.' };
    if (value.length <= 512 && !['orbit.research.style'].includes(key)) {
      try { JSON.parse(value); } catch { warnings.push('Text item kept as plain text: ' + key.slice(0, 80)); }
    }
    safe[key] = value;
  }
  if (!Object.keys(safe).length) return { ok: false, error: 'The backup has no usable Orbit data.' };
  return { ok: true, backup: { ...data, keys: safe }, warnings, count: Object.keys(safe).length, total, text: formatBytes(total) };
}

function restorePrevious(previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) rawRemove(LOCAL(), key);
    else rawSet(LOCAL(), key, value);
  }
}

export function restoreBackup(input, now = new Date()) {
  const checked = validateBackup(input);
  if (!checked.ok) return checked;
  const backup = checked.backup;
  const currentKeys = backupKeys();
  const previous = {};
  for (const key of currentKeys) previous[key] = readRaw(LOCAL(), key);
  for (const key of Object.keys(backup.keys)) if (!(key in previous)) previous[key] = null;
  const journal = { version: 1, stage: 'restoring', at: now.toISOString(), checksum: backup.checksum, previous };
  if (!rawSet(LOCAL(), JOURNAL_KEY, JSON.stringify(journal))) return { ok: false, error: 'Orbit could not write its recovery record. Storage may be full.' };
  try {
    for (const key of currentKeys) if (!(key in backup.keys)) rawRemove(LOCAL(), key);
    for (const [key, value] of Object.entries(backup.keys)) {
      if (!rawSet(LOCAL(), key, value)) throw new Error('write-failed');
    }
    rawSet(LOCAL(), JOURNAL_KEY, JSON.stringify({ ...journal, stage: 'done', restoredAt: now.toISOString() }));
    dispatch('orbit:privacy-change', { restoredBackup: true });
    return { ok: true, count: checked.count, warnings: checked.warnings, text: checked.text };
  } catch {
    restorePrevious(previous);
    rawRemove(LOCAL(), JOURNAL_KEY);
    return { ok: false, error: 'The restore did not finish. Orbit put back the earlier data. Free some space and try again.' };
  }
}

export function recoverInterruptedWrites() {
  const journal = parse(readRaw(LOCAL(), JOURNAL_KEY), null);
  if (!journal || !journal.stage) return null;
  if (journal.stage === 'restoring') {
    restorePrevious(journal.previous || {});
    rawRemove(LOCAL(), JOURNAL_KEY);
    return { recovered: true, count: Object.keys(journal.previous || {}).length, at: journal.at };
  }
  return { undoAvailable: true, at: journal.restoredAt || journal.at, count: Object.keys(journal.previous || {}).length };
}

export function undoLastRestore() {
  const journal = parse(readRaw(LOCAL(), JOURNAL_KEY), null);
  if (!journal || journal.stage !== 'done') return { ok: false, error: 'There is no restore to undo.' };
  restorePrevious(journal.previous || {});
  rawRemove(LOCAL(), JOURNAL_KEY);
  dispatch('orbit:privacy-change', { undoneRestore: true });
  return { ok: true, count: Object.keys(journal.previous || {}).length };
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
