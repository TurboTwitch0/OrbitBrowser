import { save } from './state.js';
import { fold } from './match.js';
import { editNote, loadAnswerNotes, sameNoteVersion, saveAnswerNotes } from './notes.js';
import { sourceEntry } from './browser-tabs.js';
import { normalizeFolder, parseTags } from './note-tools.js';

// Local knowledge-system engine for Notes. Every function takes the notes that
// exist and returns data from those notes only.

export const HISTORY_KEY = 'orbit.note-history.v1';
export const MAX_REVISIONS = 20;
const clean = (value, limit = 20000) => String(value ?? '').replace(/\u0000/g, '').slice(0, limit);

// --------------------------------------------------------------- folders

/** Split a folder into nested parts. "Biology / Cells" -> ["Biology","Cells"]. */
export function folderParts(value) {
  return normalizeFolder(value).split('/').map(part => part.trim()).filter(Boolean).slice(0, 5);
}

export function noteFolderPath(note) {
  return folderParts(note?.folder).join(' / ');
}

/** A nested folder tree with real note counts. */
export function folderTree(notes) {
  const root = { path: '', name: '', depth: 0, count: 0, children: [] };
  const byPath = new Map([['', root]]);
  for (const note of Array.isArray(notes) ? notes : []) {
    const parts = folderParts(note?.folder);
    let parent = root;
    const pathParts = [];
    parent.count += 1;
    for (const part of parts) {
      pathParts.push(part);
      const path = pathParts.join(' / ');
      let node = byPath.get(path);
      if (!node) {
        node = { path, name: part, depth: pathParts.length - 1, count: 0, children: [] };
        byPath.set(path, node);
        parent.children.push(node);
      }
      node.count += 1;
      parent = node;
    }
  }
  const sort = node => {
    node.children.sort((a, b) => a.name.localeCompare(b.name));
    node.children.forEach(sort);
    return node;
  };
  return sort(root).children;
}

// ----------------------------------------------------------- wiki links

const wikiPattern = /\[\[([^\]|]{1,120})(?:\|([^\]]{1,120}))?\]\]/g;

export function parseWikiLinks(text) {
  const rows = [];
  const value = String(text ?? '');
  for (const match of value.matchAll(wikiPattern)) {
    const target = match[1].replace(/\s+/g, ' ').trim();
    if (!target) continue;
    rows.push({ target, label: (match[2] || target).trim(), raw: match[0], index: match.index });
  }
  return rows;
}

export function resolveWikiLink(target, notes) {
  const wanted = fold(String(target || '').trim());
  if (!wanted) return null;
  const list = Array.isArray(notes) ? notes : [];
  return list.find(note => fold(note.title) === wanted)
    || list.find(note => note.id === target)
    || null;
}

/** Notes that link to this note by title or id. */
export function backlinks(note, notes) {
  if (!note?.id) return [];
  const list = (Array.isArray(notes) ? notes : []).filter(item => item.id !== note.id);
  return list.flatMap(item => {
    const hits = parseWikiLinks(item.text).filter(link =>
      fold(link.target) === fold(note.title) || link.target === note.id);
    if (!hits.length) return [];
    return [{ note: item, label: hits[0].label, count: hits.length }];
  });
}

// --------------------------------------------------------- related notes

function terms(text, limit = 40) {
  return new Set((fold(String(text ?? '')).match(/[\p{L}\p{N}]{4,}/gu) || []).slice(0, 4000).slice(0, limit));
}

export function relatedNotes(note, notes, limit = 5) {
  if (!note?.id) return [];
  const ownTerms = terms(note.title + ' ' + note.text, 80);
  const ownTags = new Set((note.tags || []).map(fold));
  const ownFolder = noteFolderPath(note);
  return (Array.isArray(notes) ? notes : []).filter(item => item.id !== note.id && typeof item.text === 'string').map(item => {
    const sharedTags = (item.tags || []).filter(tag => ownTags.has(fold(tag)));
    const linked = parseWikiLinks(note.text).some(link => fold(link.target) === fold(item.title))
      || parseWikiLinks(item.text).some(link => fold(link.target) === fold(note.title));
    const sameFolder = ownFolder && noteFolderPath(item) === ownFolder;
    const other = terms(item.title + ' ' + item.text, 80);
    let shared = 0;
    for (const word of other) if (ownTerms.has(word)) shared += 1;
    const score = sharedTags.length * 3 + (linked ? 3 : 0) + (sameFolder ? 2 : 0) + Math.min(4, Math.round(shared / 3));
    const reasons = [
      sharedTags.length ? 'tags: ' + sharedTags.join(', ') : '',
      linked ? 'wiki link' : '',
      sameFolder ? 'same folder' : '',
      shared ? shared + ' shared words' : '',
    ].filter(Boolean);
    return { note: item, score, reasons };
  }).filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || (b.note.updatedAt || 0) - (a.note.updatedAt || 0))
    .slice(0, limit);
}

// ---------------------------------------------------------------- graph

/** Nodes and explicit wiki links. No edge exists without a real link or title match. */
export function graphData(notes) {
  const list = Array.isArray(notes) ? notes : [];
  const nodes = list.map(note => ({ id: note.id, label: note.title, folder: noteFolderPath(note),
    words: String(note.text || '').split(/\s+/).filter(Boolean).length, degree: 0 }));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const links = [];
  const seen = new Set();
  for (const note of list) {
    for (const link of parseWikiLinks(note.text)) {
      const target = resolveWikiLink(link.target, list);
      if (!target || target.id === note.id) continue;
      const key = [note.id, target.id].sort().join('->');
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ source: note.id, target: target.id, kind: 'link' });
      byId.get(note.id).degree += 1;
      byId.get(target.id).degree += 1;
    }
  }
  return { nodes, links, orphaned: nodes.filter(node => node.degree === 0).map(node => node.id) };
}

// ------------------------------------------------------------------ toc

export function tableOfContents(text) {
  const rows = [];
  let fence = false;
  String(text ?? '').split('\n').forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
    if (fence) return;
    const match = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) return;
    const title = match[2].trim();
    const id = 'h-' + fold(title).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) + '-' + index;
    rows.push({ level: match[1].length, text: title, id, line: index });
  });
  return rows;
}

// ------------------------------------------------------------ duplicates

function shingles(text, size = 3) {
  const words = fold(text).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const set = new Set();
  for (let index = 0; index + size <= words.length; index += 1) set.add(words.slice(index, index + size).join(' '));
  return set;
}

function similarity(a, b) {
  const words = text => new Set(fold(text).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean));
  const wordOne = words(a);
  const wordTwo = words(b);
  if (!wordOne.size || !wordTwo.size) return fold(a) === fold(b) ? 1 : 0;
  // Short notes need a word comparison; a three-word shingle is too coarse.
  if (wordOne.size < 60 || wordTwo.size < 60) {
    let shared = 0;
    for (const word of wordOne) if (wordTwo.has(word)) shared += 1;
    return shared / (wordOne.size + wordTwo.size - shared);
  }
  const one = shingles(a);
  const two = shingles(b);
  let shared = 0;
  for (const item of one) if (two.has(item)) shared += 1;
  return shared / (one.size + two.size - shared);
}

/** Groups notes with the same or near-same text. Exact copies always group. */
export function duplicateGroups(notes, { threshold = 0.75 } = {}) {
  const list = (Array.isArray(notes) ? notes : []).filter(note => String(note?.text || '').trim());
  const parent = list.map((_, index) => index);
  const find = index => parent[index] === index ? index : (parent[index] = find(parent[index]));
  const join = (a, b) => { const x = find(a), y = find(b); if (x !== y) parent[y] = x; };
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      if (fold(list[i].text) === fold(list[j].text) || similarity(list[i].text, list[j].text) >= threshold) join(i, j);
    }
  }
  const groups = new Map();
  list.forEach((note, index) => {
    const key = find(index);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(note);
  });
  return [...groups.values()].filter(group => group.length > 1)
    .map(group => ({ notes: group, words: String(group[0].text).split(/\s+/).filter(Boolean).length }))
    .sort((a, b) => b.notes.length - a.notes.length);
}

// -------------------------------------------------------- bulk organize

export const BULK_ACTIONS = ['move', 'tag', 'delete'];
const planVersions = new WeakMap();

/** Preview the exact before and after values before anything is written. */
export function bulkPlan(notes, { ids = [], action, folder = '', tags = [] } = {}) {
  const wanted = new Set(ids);
  const chosen = (Array.isArray(notes) ? notes : []).filter(note => wanted.has(note.id));
  if (!chosen.length) return { ok: false, error: 'Select at least one note.' };
  if (!BULK_ACTIONS.includes(action)) return { ok: false, error: 'Choose move, tag or delete.' };
  const normalizedFolder = normalizeFolder(folder);
  const normalizedTags = parseTags(tags);
  if (action === 'move' && !normalizedFolder) return { ok: false, error: 'Type a folder name, for example “Biology / Cells”.' };
  if (action === 'tag' && !normalizedTags.length) return { ok: false, error: 'Type at least one tag.' };
  const changes = chosen.map(note => {
    if (action === 'delete') return { id: note.id, title: note.title, before: { folder: noteFolderPath(note), tags: note.tags || [], removed: false }, after: { removed: true } };
    if (action === 'move') return { id: note.id, title: note.title, before: { folder: noteFolderPath(note) }, after: { folder: normalizedFolder } };
    return { id: note.id, title: note.title, before: { tags: [...(note.tags || [])] },
      after: { tags: parseTags([...(note.tags || []), ...normalizedTags]) } };
  });
  const plan = { ok: true, action, folder: normalizedFolder, tags: normalizedTags, changes, count: changes.length };
  planVersions.set(plan, new Map(chosen.map(note => [note.id, note])));
  return plan;
}

/** The reverse plan restores every changed field, including deleted notes. */
export function bulkUndoPlan(notes, plan) {
  if (!plan?.ok) return null;
  const byId = new Map((Array.isArray(notes) ? notes : []).map(note => [note.id, note]));
  const changes = plan.changes.map(change => ({
    id: change.id, title: change.title,
    before: change.after, after: change.before,
    restore: plan.action === 'delete' ? byId.get(change.id) || null : null,
  }));
  return { ok: true, action: plan.action, undo: true, changes };
}

export function applyBulkPlan(notes, plan) {
  if (!plan?.ok) return { ok: false, error: plan?.error || 'Nothing to apply.' };
  const byId = new Map((Array.isArray(notes) ? notes : []).map(note => [note.id, note]));
  const updated = [];
  const stale = { ok: false, conflict: true, error: 'The selection changed. Review the notes and preview the changes again.' };
  for (const change of plan.changes) {
    const current = byId.get(change.id);
    if (plan.undo && change.restore) {
      if (current) return stale;
      // A new object expects no stored record. A simultaneous re-creation
      // with this id will fail the write check rather than being replaced.
      updated.push({ ...change.restore });
      continue;
    }
    if (!current) return stale;
    const expected = planVersions.get(plan)?.get(change.id);
    if (expected && !sameNoteVersion(expected, current)) return stale;
    if (change.before.folder !== undefined && change.before.folder !== noteFolderPath(current)) return stale;
    if (change.before.tags !== undefined && JSON.stringify(change.before.tags) !== JSON.stringify(current.tags || [])) return stale;
    if (change.after.removed) continue;
    updated.push(editNote(current, {
      ...(change.after.folder !== undefined ? { folder: normalizeFolder(change.after.folder) } : {}),
      ...(change.after.tags !== undefined ? { tags: parseTags(change.after.tags) } : {}),
      updatedAt: Date.now(),
    }));
  }
  const removed = plan.changes.filter(change => change.after.removed).map(change => byId.get(change.id)).filter(Boolean);
  return { ok: true, updated, removed };
}

// ----------------------------------------------------------- citations

export function addCitation(note, { title, url } = {}) {
  const address = String(url || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(address) || address.length > 2048) return { ok: false, error: 'Add a full http or https address.' };
  let host = '';
  try { host = new URL(address).hostname.replace(/^www\./, ''); } catch { return { ok: false, error: 'That address is not valid.' }; }
  const sources = Array.isArray(note.sources) ? note.sources : [];
  if (sources.length >= 8) return { ok: false, error: 'Each note can have eight sources. Remove a source before adding another.' };
  const valid = sourceEntry({ url: address, title });
  if (!valid) return { ok: false, error: 'Use a public web page without credentials or private network addresses.' };
  if (sources.some(source => source.url === address)) return { ok: false, error: 'This source is already on the note.' };
  if (sources.some(source => source.url === valid.url)) return { ok: false, error: 'This source is already on the note.' };
  const source = { ...valid, title: clean(title, 160).trim() || host };
  return { ok: true, source, sources: [...sources, source] };
}

export function formatCitation(source) {
  if (!source?.url) return '';
  const date = new Date();
  return source.title + '. ' + source.url + ' (opened ' + date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) + ')';
}

// --------------------------------------------------- version history

function sanitizeRevision(item) {
  if (!item || typeof item !== 'object') return null;
  if (typeof item.text !== 'string' || typeof item.title !== 'string') return null;
  return {
    at: Number.isFinite(item.at) ? item.at : 0,
    title: clean(item.title, 72), text: item.text, folder: normalizeFolder(item.folder),
    ...(Array.isArray(item.sources) ? { sources: item.sources.slice(0, 8).map(sourceEntry).filter(Boolean) } : {}),
    tags: parseTags(item.tags), reason: clean(item.reason, 40) || 'edit',
  };
}

function revisionStore() {
  try {
    const stored = localStorage.getItem(HISTORY_KEY);
    const rows = stored === null ? {} : JSON.parse(stored);
    return rows && typeof rows === 'object' && !Array.isArray(rows) ? rows : null;
  } catch { return null; }
}

function cleanRevisions(list) {
  return Array.isArray(list) ? list.map(sanitizeRevision).filter(Boolean).sort((a, b) => b.at - a.at).slice(0, MAX_REVISIONS) : [];
}

export function loadHistory() {
  const raw = revisionStore();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, list] of Object.entries(raw)) {
    if (!/^note-[a-f0-9-]{36}$/.test(id) || !Array.isArray(list)) continue;
    const rows = cleanRevisions(list);
    if (rows.length) out[id] = rows;
  }
  return out;
}

/**
 * Save one revision. Repeats of the last saved version are ignored, and edits
 * inside the same minute merge, so history stays readable.
 */
export function recordRevision(note, { now = Date.now(), reason = 'autosave', history = revisionStore() } = {}) {
  if (!/^note-[a-f0-9-]{36}$/.test(note?.id) || typeof note.text !== 'string' || typeof note.title !== 'string') return { ok: false, recorded: false };
  // Preserve unrelated entries and never replace an unreadable history.
  if (!history || history[note.id] !== undefined && !Array.isArray(history[note.id])) return { ok: false, recorded: false };
  const entry = sanitizeRevision({ ...note, at: now, reason });
  const list = cleanRevisions(history[note.id]);
  const last = list[0];
  if (last && last.text === entry.text && last.title === entry.title && last.folder === entry.folder
    && JSON.stringify(last.tags) === JSON.stringify(entry.tags)
    && JSON.stringify(last.sources || []) === JSON.stringify(entry.sources || [])) return { ok: true, recorded: false, history };
  const merge = last && now >= last.at && now - last.at < 60000 && last.reason === reason && reason === 'autosave';
  const next = merge ? [entry, ...list.slice(1)] : [entry, ...list];
  const changed = { ...history, [note.id]: next.slice(0, MAX_REVISIONS) };
  const ok = save(HISTORY_KEY, changed);
  return { ok, recorded: ok, history: ok ? changed : history };
}

export function revisionList(id, history = revisionStore()) {
  return /^note-[a-f0-9-]{36}$/.test(id) ? cleanRevisions(history?.[id]) : [];
}

/** Restore a revision. The current text is recorded first, so restore is undoable. */
export function restoreRevision(note, revision, { now = Date.now() } = {}) {
  if (!note?.id || !revision) return { ok: false, error: 'That revision is not available.' };
  const recorded = recordRevision(note, { now, reason: 'before restore' });
  return { ok: recorded.ok, note: editNote(note, { title: revision.title, text: revision.text,
    folder: revision.folder, tags: [...revision.tags], sources: revision.sources ?? note.sources, updatedAt: now }) };
}

// ------------------------------------------------------------ note diff

/** Line diff for the side-by-side comparison. */
export function diffLines(before, after) {
  const one = String(before ?? '').split('\n');
  const two = String(after ?? '').split('\n');
  const rows = [];
  let start = 0;
  while (start < one.length && start < two.length && one[start] === two[start]) start += 1;
  let endOne = one.length - 1;
  let endTwo = two.length - 1;
  while (endOne >= start && endTwo >= start && one[endOne] === two[endTwo]) { endOne -= 1; endTwo -= 1; }
  for (let index = 0; index < start; index += 1) rows.push({ type: 'same', text: one[index] });
  // Simple longest common subsequence on the changed middle part.
  const a = one.slice(start, endOne + 1);
  const b = two.slice(start, endTwo + 1);
  // Large unrelated imports must not allocate a quadratic table. Preserve
  // both changed blocks and their common prefix and suffix verbatim.
  if ((a.length + 1) * (b.length + 1) > 250000 || !a.length || !b.length) {
    for (const text of a) rows.push({ type: 'remove', text });
    for (const text of b) rows.push({ type: 'add', text });
    for (let k = endOne + 1; k < one.length; k++) rows.push({ type: 'same', text: one[k] });
    return rows;
  }
  const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { rows.push({ type: 'same', text: a[i] }); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) { rows.push({ type: 'remove', text: a[i] }); i += 1; }
    else { rows.push({ type: 'add', text: b[j] }); j += 1; }
  }
  while (i < a.length) { rows.push({ type: 'remove', text: a[i] }); i += 1; }
  while (j < b.length) { rows.push({ type: 'add', text: b[j] }); j += 1; }
  for (let index = endOne + 1; index < one.length; index += 1) rows.push({ type: 'same', text: one[index] });
  return rows;
}

export function diffSummary(rows) {
  const added = rows.filter(row => row.type === 'add').length;
  const removed = rows.filter(row => row.type === 'remove').length;
  return { added, removed, changed: added + removed };
}

// ------------------------------------------------------------- autosave

/**
 * Save one note with a real history snapshot and conflict detection.
 * `baseline` is the version this editor loaded. It returns a conflict instead
 * of overwriting when another window changed the saved note first.
 */
export function saveNoteWithHistory(note, { baseline, reason = 'autosave', now = Date.now(), force = false, requireHistory = false } = {}) {
  if (!note?.id) return { ok: false, error: 'This note has no id.' };
  const stored = loadAnswerNotes().find(item => item.id === note.id) || null;
  // `baseline` is a copy of the values this editor loaded, not the live note.
  if ((!force && baseline && !sameNoteVersion(baseline, stored)) || (force && !stored)) {
    return { ok: false, conflict: true, stored, error: stored ? 'Another tab changed this note. Compare the versions before keeping your edits.'
      : 'Another tab removed this note. Save your edits as a new note or export them.' };
  }
  const prior = stored;
  let history = { ok: true, recorded: false };
  const changed = prior && (prior.text !== note.text || prior.title !== note.title || prior.folder !== note.folder
    || JSON.stringify(prior.tags || []) !== JSON.stringify(note.tags || [])
    || JSON.stringify(prior.sources || []) !== JSON.stringify(note.sources || []));
  if (changed && (force || requireHistory)) {
    history = recordRevision(prior, { now, reason });
    if (!history.ok) return { ok: false, conflict: force, error: 'Could not save a recovery version. Export your changes or free some storage first.' };
  }
  // Even an explicit overwrite must target the version just backed up.
  const saved = saveAnswerNotes([force ? editNote(stored, note) : note]);
  if (!saved.ok) return { ...saved, revisionRecorded: false };
  if (changed && !force && !requireHistory) history = recordRevision(prior, { now, reason });
  return { ok: true, revisionRecorded: history.recorded === true, historyFailed: !history.ok, savedAt: now };
}

// ------------------------------------------------------------- AI tools

const STOP = new Set('the and for with that this from have has had are was were will would could should about into your our their them they there here what when where which who how why than then also just very really some any can does did not but you my me we us it its a an of to in on at by or is be as if do so more most other over same such only used using make makes made onto been being these those'.split(' '));
const sentences = text => String(text ?? '').replace(/```[\s\S]*?```/g, ' ').split(/(?<=[.!?])\s+|\n+/)
  .map(row => row.replace(/^\s*(?:#{1,6}|[-*+>]|\d+[.)])\s*/, '').replace(/\*\*|__|`/g, '').trim())
  .filter(row => row.length >= 30 && row.length <= 400);

function questionTerms(question) {
  return [...new Set((fold(question).match(/[\p{L}\p{N}]{3,}/gu) || []).filter(word => !STOP.has(word)))];
}

function quoteSentences(text, wanted, limit = 6) {
  const scored = sentences(text).map(sentence => {
    const hay = fold(sentence);
    const score = wanted.reduce((sum, word) => sum + (hay.includes(word) ? 1 : 0), 0);
    return { text: sentence, score };
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export function answerFromNotes(question, notes, { limit = 5 } = {}) {
  const wanted = questionTerms(question);
  const list = (Array.isArray(notes) ? notes : []).filter(note => typeof note?.text === 'string' && note.text.trim());
  if (!list.length) return { ok: false, error: 'Select at least one note first.' };
  if (!wanted.length) return { ok: false, error: 'Add a few words to the question.' };
  const hits = [];
  for (const note of list) {
    for (const row of quoteSentences(note.text, wanted, 3)) {
      hits.push({ note, text: row.text, score: row.score });
    }
  }
  if (!hits.length) return { ok: false, error: 'No selected note mentions “' + question.trim().slice(0, 80) + '”. Nothing is invented here.' };
  return { ok: true, question: question.trim(), hits: hits.sort((a, b) => b.score - a.score).slice(0, limit),
    notes: [...new Set(hits.map(hit => hit.note.id))] };
}

export function summarizeNotes(notes, { limit = 3 } = {}) {
  const list = (Array.isArray(notes) ? notes : []).filter(note => typeof note?.text === 'string' && note.text.trim());
  if (!list.length) return { ok: false, error: 'Select at least one note first.' };
  const sections = list.map(note => {
    const rows = sentences(note.text);
    const headings = tableOfContents(note.text).map(row => row.text);
    return { note, headings, points: [...new Set([...headings.slice(0, 2), ...rows.slice(0, limit)])].slice(0, limit + 2) };
  });
  return { ok: true, sections, count: sections.length };
}

export function extractTasksFromNotes(notes) {
  const list = (Array.isArray(notes) ? notes : []).filter(note => typeof note?.text === 'string');
  if (!list.length) return { ok: false, error: 'Select at least one note first.' };
  const tasks = [];
  for (const note of list) {
    let inTasks = false;
    for (const line of note.text.split('\n')) {
      const trimmed = line.trim();
      const checkbox = /^[-*+]\s+\[( |x|X)\]\s+(.{3,220})$/.exec(trimmed);
      if (checkbox) { tasks.push({ note, text: checkbox[2].trim(), done: checkbox[1].toLowerCase() === 'x' }); continue; }
      if (/^#{1,6}\s+(tasks?|to ?do|next steps?|checklist|action items?)\s*$/i.test(trimmed)) { inTasks = true; continue; }
      if (/^#{1,6}\s+/.test(trimmed)) { inTasks = false; continue; }
      if (inTasks) {
        const item = /^(?:[-*+]|\d+[.)])\s+(.{3,220})$/.exec(trimmed) || /^(?:TODO|TASK|ACTION)[: ]\s*(.{3,220})$/i.exec(trimmed);
        if (item) tasks.push({ note, text: item[1].trim(), done: false });
      }
    }
  }
  const seen = new Set();
  const unique = tasks.filter(task => { const key = fold(task.text); if (seen.has(key)) return false; seen.add(key); return true; });
  if (!unique.length) return { ok: false, error: 'No task lines were found. Use “- [ ]” lines or a “## Tasks” heading.' };
  return { ok: true, tasks: unique.slice(0, 30) };
}

export function studyGuideFromNotes(notes) {
  const list = (Array.isArray(notes) ? notes : []).filter(note => typeof note?.text === 'string' && note.text.trim());
  if (!list.length) return { ok: false, error: 'Select at least one note first.' };
  const sections = list.map(note => {
    const rows = sentences(note.text);
    const bold = [...note.text.matchAll(/\*\*([^*\n]{2,80})\*\*/g)].map(match => match[1].trim());
    return { note, headings: tableOfContents(note.text).map(row => row.text), terms: [...new Set(bold)].slice(0, 8),
      points: rows.slice(0, 3), questions: rows.slice(0, 2).map((row, index) => ({
        question: 'Explain this point in your own words: “' + row.slice(0, 90) + (row.length > 90 ? '…' : '') + '”',
        answer: row, noteId: note.id,
      })) };
  });
  return { ok: true, sections, count: sections.length };
}

export function combineNotes(notes, { topic = '' } = {}) {
  const list = (Array.isArray(notes) ? notes : []).filter(note => typeof note?.text === 'string' && note.text.trim());
  if (list.length < 2) return { ok: false, error: 'Select at least two notes to combine.' };
  const wanted = questionTerms(topic);
  const groups = new Map();
  for (const note of list) {
    const key = noteFolderPath(note) || (note.tags?.[0] || 'No folder');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(note);
  }
  const shared = list.flatMap(note => quoteSentences(note.text, wanted.length ? wanted : questionTerms(note.title), 2).map(hit => ({ note, ...hit })));
  const linkable = graphData(list).links.length;
  return { ok: true, groups: [...groups.entries()].map(([label, items]) => ({ label, notes: items })),
    shared, topic: topic.trim(), links: linkable, count: list.length };
}

// ------------------------------------------------------- saved note list

export function searchableNotes(notes, query) {
  const wanted = fold(query);
  const list = (Array.isArray(notes) ? notes : []).filter(note => typeof note?.text === 'string');
  if (!wanted) return list;
  const words = wanted.split(/\s+/).filter(Boolean);
  return list.filter(note => {
    const hay = fold([note.title, note.text, note.folder, (note.tags || []).join(' ')].join(' '));
    return words.every(word => hay.includes(word));
  });
}

export function notesWithAttachments(notes) {
  // Notes keep links and citations, not binary files. Report this honestly.
  return (Array.isArray(notes) ? notes : []).filter(note => Array.isArray(note.sources) && note.sources.length);
}
