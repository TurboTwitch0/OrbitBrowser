// One list of what Orbit keeps in this browser.
// Settings shows it, so the app can say plainly what is stored and how much space it takes.
const KINDS = [
  ['orbit.settings', 'Settings'],
  ['orbit.tabs', 'Spaces and tabs'],
  ['orbit.navigation', 'Last open tab'],
  ['orbit.resume.v1', 'Where you left off'],
  ['orbit.recent-tabs.v1', 'Recent tabs'],
  ['orbit.recent-searches.v1', 'Recent searches'],
  ['orbit.pages', 'Notes, highlights and study plans'],
  ['orbit.answer-notes.v1', 'Notes and saved answers'],
  ['orbit.links', 'Saved links'],
  ['orbit.saved-readings.v1', 'Reading list'],
  ['orbit.reader-highlights.v1', 'Page highlights'],
  ['orbit.study-progress.v1', 'Study progress'],
  ['orbit.learning-goals.v1', 'Study goals'],
  ['orbit.learning-exams.v1', 'Exam dates'],
  ['orbit.learning-achievements.v1', 'Achievements'],
  ['orbit.teach-session.v1', 'Teach Me session'],
  ['orbit.research.v1', 'Research projects'],
  ['orbit.research.style', 'Citation style'],
  ['orbit.boards.v1', 'Canvas boards'],
  ['orbit.board-history.v1', 'Board undo history'],
  ['orbit.board-view.v1', 'Board view'],
  ['orbit.tab-manager.v1', 'Tab manager sessions'],
  ['orbit.note-history.v1', 'Note revision history'],
  ['orbit.draft.note.v1', 'Note draft'],
  ['orbit.draft.link.v1', 'Saved-link draft'],
  ['orbit.saved-searches.v1', 'Saved searches'],
  ['orbit.search-frequency.v1', 'Search frequency'],
  ['orbit.canvas-mode.v1', 'Canvas mode'],
  ['orbit.privacy.v1', 'Privacy settings'],
  ['orbit.privacy-trash.v1', 'Recently cleared (undo list)'],
  ['orbit.backup-journal.v1', 'Backup recovery record'],
  ['orbit.agent-workspace.v1', 'Ask Turbo AI page'],
  ['orbit.agent-position.v1', 'Ask Turbo AI scroll position'],
  ['orbit.turbo.conversations.v1', 'Turbo chats'],
  ['orbit.turbo.model.v1', 'On-device model record'],
  ['orbit.local-ai.settings.v1', 'On-device reply settings'],
  ['orbit.local-ai.stats.v1', 'On-device speed records'],
  ['orbit.memory.v1', 'Memory items'],
  ['orbit.memory-enabled.v1', 'Memory on or off'],
  ['orbit.search-by-meaning.v1', 'Search by meaning setting'],
  ['orbit.audio', 'Focus audio'],
  ['orbit.ecb.v1', 'Currency rates cache'],
  ['orbit.source-browser.v1', 'Source pane state'],
  ['orbit.workspace-positions.v1', 'Panel positions'],
  ['orbit-canvas-positions-v1', 'Canvas card positions'],
  ['orbit-canvas-view-v1', 'Canvas view'],
];

export function deviceSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return Math.round(bytes) + ' B';
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function readableKey(key) {
  const words = key.replace(/^orbit[.-]/, '').replace(/\.[a-z0-9]+$/i, '')
    .replace(/[._-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

// Read the size of each Orbit key. Largest first, so the big data shows on top.
export function deviceData() {
  const known = new Map(KINDS);
  const keys = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) keys.push(localStorage.key(index));
  } catch { keys.length = 0; }
  const rows = [];
  let total = 0;
  for (const key of keys) {
    if (!key || (!known.has(key) && !/^orbit[.-]/.test(key))) continue;
    let size = 0;
    try {
      const value = localStorage.getItem(key);
      if (value) size = new TextEncoder().encode(value).length;
    } catch { size = 0; }
    if (!size) continue;
    total += size;
    rows.push({ key, label: known.get(key) || readableKey(key), size, text: deviceSize(size) });
  }
  rows.sort((first, second) => second.size - first.size);
  return { rows, total, text: deviceSize(total) };
}

export function deviceSummary({ rows, total, text } = deviceData()) {
  if (!rows.length) return 'Nothing is saved yet. Everything you open or write is kept in this browser.';
  return 'Orbit keeps ' + text + ' of saved items in this browser, in ' + rows.length + (rows.length === 1 ? ' place:' : ' places:');
}

// Cache Storage holds app files and downloaded models. The browser reports the
// total size for this site, so the panel can show the big downloads too.
export async function deviceCacheSummary() {
  try {
    if (!globalThis.caches || !navigator.storage?.estimate) return '';
    const names = await caches.keys();
    if (!names.some(name => name.startsWith('orbit-') || name.startsWith('webllm/'))) return '';
    const estimate = await navigator.storage.estimate();
    if (!Number.isFinite(estimate?.usage) || estimate.usage <= 0) return '';
    return 'This site uses about ' + deviceSize(estimate.usage) +
      ' of browser storage in total, including cached app files and any downloaded AI models.';
  } catch { return ''; }
}
