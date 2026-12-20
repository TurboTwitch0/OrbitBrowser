import { fold } from './match.js';

// Portable note templates, Markdown export and validated JSON import.
const clean = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
const spaces = new Set(['home', 'study', 'workshop']);
const categories = new Set(['answer-note', 'answer-tab', 'canvas-card']);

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
  const sources = Array.isArray(note?.sources) ? note.sources.filter(source => typeof source?.url === 'string' && /^https?:\/\//.test(source.url)) : [];
  if (sources.length) {
    lines.push('## Sources', '');
    for (const source of sources.slice(0, 12)) {
      const label = clean(source.title, 160) || new URL(source.url).hostname;
      lines.push('- [' + label.replace(/[[\]]/g, '\\$&') + '](' + source.url.replace(/[()\s]/g, encodeURIComponent) + ')');
    }
    lines.push('');
  }
  lines.push(String(note?.text ?? '').trim());
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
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

export function exportNotesJson(notes) {
  const safe = (Array.isArray(notes) ? notes : []).filter(note => typeof note?.text === 'string' && typeof note?.title === 'string').map(note => ({
    title: clean(note.title, 72) || 'Untitled note',
    spaceId: spaces.has(note.spaceId) ? note.spaceId : 'home',
    category: categories.has(note.category) ? note.category : 'answer-note',
    text: note.text.slice(0, 20000),
    tags: parseTags(note.tags),
    folder: normalizeFolder(note.folder),
    sources: (Array.isArray(note.sources) ? note.sources : []).filter(source => typeof source?.url === 'string' && /^https?:\/\//.test(source.url))
      .slice(0, 12).map(source => ({ title: clean(source.title, 160), url: source.url.slice(0, 2048) })),
    tasks: (Array.isArray(note.tasks) ? note.tasks : []).filter(task => task && typeof task.title === 'string').slice(0, 60).map(task => ({
      title: clean(task.title, 260), detail: clean(task.detail, 220), done: task.done === true,
      ...(Number.isSafeInteger(task.minutes) && task.minutes > 0 && task.minutes <= 1440 ? { minutes: task.minutes } : {}),
    })),
    ...(note.origin === 'user' || note.origin === 'assistant' ? { origin: note.origin } : {}),
    ...(Number.isFinite(note.createdAt) ? { createdAt: note.createdAt } : {}),
    ...(Number.isFinite(note.updatedAt) ? { updatedAt: note.updatedAt } : {}),
  }));
  return JSON.stringify({ app: 'Orbit Browser', kind: 'orbit-notes', version: 1, exportedAt: new Date().toISOString(), notes: safe }, null, 2);
}

export function importNotesJson(payload, { targetSpaceId = 'home', existing = [], newId = () => 'note-' + (globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2)), now = Date.now() } = {}) {
  let data;
  try { data = typeof payload === 'string' ? JSON.parse(payload) : payload; } catch { return { ok: false, error: 'That file is not valid JSON.' }; }
  const rows = Array.isArray(data) ? data : data?.kind === 'orbit-notes' ? data.notes : null;
  if (!Array.isArray(rows)) return { ok: false, error: 'This file does not contain Orbit notes.' };
  if (rows.length > 500) return { ok: false, error: 'Import up to 500 notes at a time.' };
  const current = Array.isArray(existing) ? existing : [];
  const room = Math.max(0, 300 - current.length);
  const seen = new Set(current.map(note => fold(note.title) + '|' + fold(note.text)));
  const added = [];
  let skipped = 0;
  for (const row of rows) {
    if (!row || typeof row !== 'object') { skipped += 1; continue; }
    const body = typeof row.text === 'string' ? row.text.replace(/\u0000/g, '').slice(0, 20000) : '';
    const title = clean(row.title, 72) || clean(body.split(/\r?\n/)[0], 72) || 'Imported note';
    if (!body.trim()) { skipped += 1; continue; }
    const key = fold(title) + '|' + fold(body);
    if (seen.has(key) || added.length >= room) { skipped += 1; continue; }
    seen.add(key);
    const spaceId = spaces.has(row.spaceId) ? row.spaceId : (spaces.has(targetSpaceId) ? targetSpaceId : 'home');
    const category = categories.has(row.category) ? row.category : 'answer-note';
    const id = newId();
    const tags = parseTags(row.tags);
    const folder = normalizeFolder(row.folder);
    const sources = (Array.isArray(row.sources) ? row.sources : []).filter(source => typeof source?.url === 'string' && /^https?:\/\//.test(source.url))
      .slice(0, 8).map(source => ({ title: clean(source.title, 160) || 'Source', url: source.url.slice(0, 2048) }));
    const tasks = (Array.isArray(row.tasks) ? row.tasks : []).filter(task => task && typeof task.title === 'string').slice(0, 60).map(task => ({
      title: clean(task.title, 260), detail: clean(task.detail, 220), tabId: 'imported', spaceId, done: task.done === true,
      ...(Number.isSafeInteger(task.minutes) && task.minutes > 0 && task.minutes <= 1440 ? { minutes: task.minutes } : {}),
    }));
    const created = Number.isFinite(row.createdAt) && row.createdAt > 0 ? row.createdAt : now;
    added.push({
      id, spaceId, category, ...(row.origin === 'user' || row.origin === 'assistant' ? { origin: row.origin } : {}),
      url: 'orbit://' + spaceId + '/' + id, title, text: body, tags, folder, sources, tasks,
      createdAt: created, updatedAt: Number.isFinite(row.updatedAt) && row.updatedAt > 0 ? row.updatedAt : now,
      searchText: [title, body, tags.join(' '), folder].join('\n'),
    });
  }
  return { ok: true, added, skipped, total: added.length };
}
