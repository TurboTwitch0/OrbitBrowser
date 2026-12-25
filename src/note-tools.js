import { fold } from './match.js';
import { sourceEntry } from './browser-tabs.js';

// Portable note templates, Markdown export and validated JSON import.
const clean = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
const spaces = new Set(['home', 'study', 'workshop', 'research']);
const categories = new Set(['answer-note', 'answer-tab', 'canvas-card']);
export const MAX_IMPORT_NOTE_CHARS = 200000;
export const MAX_IMPORT_TOTAL_CHARS = 5000000;

export const NOTE_TEMPLATES = Object.freeze([
  { id: 'blank', label: 'Blank note', title: '', body: '' },
  { id: 'cornell', label: 'Cornell notes', title: 'Cornell notes', body: '## Cues\n- \n\n## Notes\n- \n\n## Summary\n' },
  { id: 'study', label: 'Study guide', title: 'Study guide', body: '## Big idea\n\n\n## Key terms\n- **Term** — meaning\n\n## Practice questions\n1. \n' },
  { id: 'project', label: 'Project plan', title: 'Project plan', body: '## Goal\n\n\n## Steps\n- [ ] \n- [ ] \n\n## Deadline\n' },
  { id: 'meeting', label: 'Meeting notes', title: 'Meeting notes', body: '## Attendees\n\n## Decisions\n- \n\n## Next steps\n- [ ] \n' },
]);

export const templateById = id => NOTE_TEMPLATES.find(template => template.id === id) || NOTE_TEMPLATES[0];

export function parseTags(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[,;]+/);
  const seen = new Set();
  const tags = [];
  for (const item of raw) {
    const tag = clean(item, 24).replace(/^#+/, '').trim();
    if (!tag || !/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(tag)) continue;
    const key = fold(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 8) break;
  }
  return tags;
}

export const formatTags = tags => parseTags(tags).join(', ');

export function normalizeFolder(value) {
  return clean(value, 40);
}

export function noteToMarkdown(note) {
  const lines = ['# ' + (clean(note?.title, 120) || 'Untitled note'), ''];
  const tags = parseTags(note?.tags);
  const folder = normalizeFolder(note?.folder);
  const meta = [];
  if (folder) meta.push('Folder: ' + folder);
  if (tags.length) meta.push('Tags: ' + tags.join(', '));
  if (meta.length) lines.push(...meta.flatMap(line => ['_' + line + '_']), '');
  const sources = noteSources(note?.sources);
  if (sources.length) {
    lines.push('## Sources', '');
    for (const source of sources.slice(0, 12)) {
      const label = clean(source.title, 160) || new URL(source.url).hostname;
      lines.push('- [' + label.replace(/[[\]]/g, '\\$&') + '](' + source.url.replace(/[()\s]/g, encodeURIComponent) + ')');
    }
    lines.push('');
  }
  const body = String(note?.text ?? '');
  return lines.join('\n') + '\n' + body + (body.endsWith('\n') ? '' : '\n');
}

export function canvasToMarkdown(spaceList) {
  const lines = ['# Orbit Canvas', ''];
  for (const space of Array.isArray(spaceList) ? spaceList : []) {
    if (!space || !Array.isArray(space.tabs)) continue;
    lines.push('## ' + (clean(space.label, 60) || 'Space'), '');
    for (const tab of space.tabs) {
      if (!tab || typeof tab.title !== 'string') continue;
      const kind = tab.category === 'canvas-card' ? 'canvas card' : tab.category || 'tab';
      lines.push('- **' + clean(tab.title, 120) + '** — ' + kind);
      if (Array.isArray(tab.tasks) && tab.tasks.length) {
        for (const task of tab.tasks.slice(0, 30)) lines.push('  - [' + (task.done ? 'x' : ' ') + '] ' + clean(task.title, 160));
      }
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

const noteId = /^note-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const targetId = /^[a-z0-9][\w:-]{0,99}$/i;
export const MAX_BACKUP_BYTES = 16 * 1024 * 1024;

function noteSources(sources) {
  return Array.isArray(sources) ? sources.slice(0, 12).map(sourceEntry).filter(Boolean).slice(0, 8) : [];
}

function backupTasks(tasks, spaceId) {
  if (!Array.isArray(tasks)) return [];
  return tasks.slice(0, 40).flatMap(task => {
    if (typeof task?.title !== 'string' || !task.title.trim()) return [];
    const source = sourceEntry(task.source);
    const link = sourceEntry(task.url);
    const tabId = typeof task.tabId === 'string' && targetId.test(task.tabId) ? task.tabId : '';
    return [{
      title: clean(task.title, 260), detail: clean(task.detail, 220), done: task.done === true,
      tabId, spaceId: spaces.has(task.spaceId) ? task.spaceId : spaceId,
      ...(source ? { source } : {}),
      ...(link && typeof task.sourceId === 'string' && targetId.test(task.sourceId) ? { url: link.url, sourceId: task.sourceId } : {}),
      ...(typeof task.quote === 'string' && task.quote ? { quote: task.quote.slice(0, 420) } : {}),
      ...(Number.isSafeInteger(task.minutes) && task.minutes > 0 && task.minutes <= 1440 ? { minutes: task.minutes } : {}),
    }];
  });
}

// Compare the actual content, including its Space, metadata and plan progress.
// Folding whitespace or case here can silently discard distinct notes or code.
function portableFields(note, fallback = 'home') {
  const spaceId = spaces.has(note.spaceId) ? note.spaceId : fallback;
  const text = note.text.replace(/\u0000/g, '');
  const title = clean(note.title, 72) || clean(text.split(/\r?\n/, 1)[0], 72) || 'Imported note';
  return {
    title, spaceId, category: categories.has(note.category) ? note.category : 'answer-note', text,
    tags: parseTags(note.tags), folder: normalizeFolder(note.folder),
    sources: noteSources(note.sources), tasks: backupTasks(note.tasks, spaceId),
    origin: note.origin === 'assistant' ? 'assistant' : 'user',
  };
}

export function exportNotesJson(notes) {
  const safe = (Array.isArray(notes) ? notes : []).filter(note => typeof note?.text === 'string' && typeof note?.title === 'string').map(note => ({
    ...(noteId.test(note.id) ? { id: note.id } : {}),
    ...portableFields(note),
    ...(Number.isFinite(note.createdAt) ? { createdAt: note.createdAt } : {}),
    ...(Number.isFinite(note.updatedAt) ? { updatedAt: note.updatedAt } : {}),
  }));
  return JSON.stringify({ app: 'Orbit Browser', kind: 'orbit-notes', version: 1, exportedAt: new Date().toISOString(), notes: safe }, null, 2);
}

export function importNotesJson(payload, { targetSpaceId = 'home', existing = [], newId = () => 'note-' + crypto.randomUUID(), now = Date.now() } = {}) {
  let data;
  try { data = typeof payload === 'string' ? JSON.parse(payload) : payload; }
  catch { return { ok: false, error: 'That file is not valid JSON.' }; }
  const rows = Array.isArray(data) ? data : data?.kind === 'orbit-notes' ? data.notes : null;
  if (!Array.isArray(rows)) return { ok: false, error: 'This file does not contain Orbit notes.' };
  if (rows.length > 500) return { ok: false, error: 'Import up to 500 notes at a time.' };
  const own = data.kind === 'orbit-notes' && data.version === 1;
  const current = Array.isArray(existing) ? existing : [];
  const ids = new Set(current.map(note => note.id));
  const seen = new Map(current.map(note => [JSON.stringify(portableFields(note)), note.id]));
  const targets = new Map();
  const added = [];
  let skipped = 0;
  let totalChars = 0;
  for (const row of rows) {
    if (typeof row?.text !== 'string' || (!row.text.trim() && !(own && typeof row.title === 'string' && row.title.trim()))) {
      skipped++;
      continue;
    }
    if (row.text.length > MAX_IMPORT_NOTE_CHARS) {
      return { ok: false, error: 'One note is larger than 200,000 characters. Split it before importing.' };
    }
    totalChars += row.text.length;
    if (totalChars > MAX_IMPORT_TOTAL_CHARS) {
      return { ok: false, error: 'The notes file is larger than 5 million characters. Import it in smaller parts.' };
    }
    const fields = portableFields(row, spaces.has(targetSpaceId) ? targetSpaceId : 'home');
    const key = JSON.stringify(fields);
    const original = own && typeof row.id === 'string' && noteId.test(row.id) ? row.id : null;
    if (seen.has(key)) {
      if (original) targets.set(original, seen.get(key));
      skipped++;
      continue;
    }
    const id = original && !ids.has(original) ? original : newId();
    ids.add(id);
    if (original) targets.set(original, id);
    seen.set(key, id);
    const { title, spaceId, text, tags, folder } = fields;
    added.push({
      id, ...fields, url: 'orbit://' + spaceId + '/' + id,
      createdAt: Number.isFinite(row.createdAt) && row.createdAt >= 0 ? row.createdAt : now,
      updatedAt: Number.isFinite(row.updatedAt) && row.updatedAt >= 0 ? row.updatedAt : now,
      searchText: [title, text, tags.join(' '), folder].filter(Boolean).join('\n'),
    });
  }
  // A plan may precede its target in the file or point to a duplicate already here.
  for (const note of added) {
    for (const task of note.tasks) if (targets.has(task.tabId)) task.tabId = targets.get(task.tabId);
  }
  return { ok: true, added, skipped, total: added.length };
}
