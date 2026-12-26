import { read, save } from './state.js';
import { sourceEntry } from './browser-tabs.js';
import { icon } from './icons.js';
import { formatTags, normalizeFolder, noteToMarkdown, parseTags } from './note-tools.js';
import { renderMarkdown } from './turbo-chat-tools.js';

const NOTES = 'orbit.answer-notes.v1';
const originals = new WeakMap();
const unsaved = new WeakSet();
// A failed studio save stays in this window so navigating away does not drop
// the draft. Backups include a separate copy and never mask the stored item.
const recovery = new Map();
export const noteDraft = id => recovery.get(id);
function warnUnsaved(event) {
  if (!recovery.size) return;
  event.preventDefault();
  event.returnValue = true;
}
export function forgetNoteDraft(id) {
  recovery.delete(id);
  if (!recovery.size) globalThis.removeEventListener?.('beforeunload', warnUnsaved);
}
export function keepNoteDraft(note, error) {
  if (!recovery.size) globalThis.addEventListener?.('beforeunload', warnUnsaved);
  recovery.set(note.id, { note, error });
}

export function editNote(note, fields) {
  const copy = { ...note, ...fields };
  if (originals.has(note)) originals.set(copy, originals.get(note));
  copy.searchText = [copy.title, copy.text, ...(copy.tags || []), copy.folder].filter(Boolean).join('\n');
  return copy;
}

export function sameNoteVersion(a, b) {
  if (!a || !b) return a === b;
  if (originals.has(a) && originals.has(b)) return JSON.stringify(originals.get(a)) === JSON.stringify(originals.get(b));
  return ['id', 'title', 'text', 'folder', 'tags', 'sources', 'tasks', 'updatedAt'].every(key =>
    !(key in a) || JSON.stringify(a[key]) === JSON.stringify(b[key]));
}
const categories = ['answer-note', 'answer-tab', 'canvas-card'];
export const isAnswer = tab => categories.includes(tab?.category);

export function planTasks(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 40).flatMap(item => {
    const title = item?.task || item?.title;
    if (typeof title !== 'string' || typeof item.tabId !== 'string' || typeof item.spaceId !== 'string') return [];
    return [{ title: title.slice(0, 260), detail: String(item.detail || '').slice(0, 220), tabId: item.tabId,
      ...(typeof item.url === 'string' && item.sourceId ? { url: sourceEntry(item.url)?.url } : {}),
      ...(typeof item.quote === 'string' && item.quote ? { quote: item.quote.slice(0, 420) } : {}),
      ...(item.source ? { source: sourceEntry(item.source) } : {}),
      ...(Number.isSafeInteger(item.minutes) && item.minutes > 0 && item.minutes <= 1440 ? { minutes: item.minutes } : {}),
      spaceId: item.spaceId, sourceId: typeof item.sourceId === 'string' ? item.sourceId : undefined, done: item.done === true }];
  });
}

export function loadAnswerNotes(stored = read(NOTES, [])) {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap(note => {
    if (!/^note-[a-f0-9-]{36}$/.test(note?.id) || !['home', 'study', 'workshop', 'research'].includes(note.spaceId) ||
        typeof note.text !== 'string' || typeof note.title !== 'string') return [];
    const tags = parseTags(note.tags);
    const folder = normalizeFolder(note.folder);
    const title = note.title.slice(0, 72);
    const createdAt = Number.isFinite(note.createdAt) ? note.createdAt : 0;
    const updatedAt = Number.isFinite(note.updatedAt) ? note.updatedAt : createdAt;
    // A written note has no origin in older data, but it always carries a real
    // creation time. Saved AI answers have neither an origin nor a start time.
    const origin = note.origin === 'user' || note.origin === 'assistant' ? note.origin
      : createdAt > 0 ? 'user' : 'assistant';
    const loaded = {
      id: note.id, spaceId: note.spaceId, title, category: isAnswer(note) ? note.category : 'answer-note', origin,
      tasks: planTasks(note.tasks), tags, folder, createdAt, updatedAt,
      url: 'orbit://' + note.spaceId + '/' + note.id, text: note.text,
      searchText: [title, note.text, tags.join(' '), folder].filter(Boolean).join('\n'),
      sources: Array.isArray(note.sources) ? note.sources.slice(0, 8).map(sourceEntry).filter(Boolean) : [],
    };
    originals.set(loaded, note);
    return [loaded];
  });
}

// Only write the entries this tab changed. Saving a stale copy of the whole
// notebook loses other tabs' edits and can even restore deleted notes.
export function saveAnswerNotes(changed, removed = [], { force = false } = {}) {
  const failure = { ok: false, error: 'Could not save changes. Check site storage.' };
  const stored = read(NOTES, null);
  if (!Array.isArray(stored)) {
    try { if (localStorage.getItem(NOTES) !== null) return failure; }
    catch { return failure; }
  }
  const byId = new Map((stored || []).map(entry => [entry?.id, entry]));
  if (stored && stored.length !== byId.size) {
    return { ok: false, error: 'Duplicate note IDs in storage. Export the notebook before making changes.' };
  }
  // `force` is used only after the user chooses to keep their version.
  if (!force) for (const note of [...changed, ...removed]) {
    const previous = originals.get(note);
    const current = byId.get(note.id);
    if (JSON.stringify(previous) !== JSON.stringify(current)) {
      return { ok: false, conflict: true, error: 'Another tab changed this note. Export your edits before reloading.' };
    }
  }
  for (const note of removed) byId.delete(note.id);
  for (const note of changed) {
    // Both fields are rebuilt on load. Storing searchText duplicates the entire body.
    const { searchText, url, ...record } = note;
    byId.set(note.id, record);
  }
  if (!save(NOTES, [...byId.values()])) return failure;
  for (const note of changed) {
    // Task checkboxes mutate a nested array after saving.
    originals.set(note, JSON.parse(JSON.stringify(byId.get(note.id))));
    unsaved.delete(note);
  }
  return { ok: true };
}

export function notesForBackup(notes) {
  const stored = read(NOTES, null);
  const current = Array.isArray(stored) ? loadAnswerNotes(stored) : notes;
  const localCopies = [...notes.filter(note => unsaved.has(note)), ...[...recovery.values()].map(item => item.note)];
  return [...current, ...localCopies.map(note => ({ ...note, id: 'note-' + crypto.randomUUID() }))];
}

function downloadText(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function noteEditor(workspace, note, { onChange, onRemove, onOpen, onJump, notify }) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const canvas = note.category === 'canvas-card';
  const tab = note.category === 'answer-tab';
  const kind = tab ? 'tab' : canvas ? 'card' : 'note';
  const title = tab ? 'Turbo AI answer' : canvas ? 'Canvas card' : note.origin === 'assistant' ? 'Turbo AI note' : 'Note';
  const editable = kind === 'note';
  workspace.innerHTML = '<article class="orbit-answer-note"><header><span>' + icon(tab ? 'tabs' : canvas ? 'canvas' : 'note') +
    ' ' + title + '</span><div class="orbit-note-head-actions">' +
    (editable ? '<button type="button" class="utility-button" data-preview-note aria-pressed="false">Preview</button>' +
      '<button type="button" class="utility-button" data-export-note>Export .md</button>' : '') +
    '<button type="button" class="utility-button" data-remove-note>Remove ' + kind + '</button></div></header>' +
    '<h1></h1>' +
    (editable ? '<div class="orbit-note-meta"><label>Folder<input data-note-folder maxlength="40" placeholder="e.g. Biology"></label>' +
      '<label>Tags<input data-note-tags maxlength="160" placeholder="e.g. revision, exam"></label></div>' : '') +
    '<div class="orbit-answer-body"></div>' +
    (editable ? '<div class="orbit-note-preview" hidden></div><p class="orbit-note-count"></p>' : '') +
    '<section aria-label="Saved sources"></section><p role="status"></p>' +
    '<dialog class="settings-dialog" aria-label="Remove ' + kind + '"><form method="dialog"><h2>Remove this ' + kind + '?</h2>' +
    '<div class="dialog-actions"><button value="cancel" class="utility-button" autofocus>Cancel</button>' +
    '<button value="remove" class="primary-button">Remove</button></div></form></dialog></article>';
  const panel = workspace.querySelector('article');
  const body = panel.querySelector('.orbit-answer-body');
  const status = panel.querySelector('[role="status"]');
  panel.querySelector('h1').textContent = note.title;
  function touch() {
    note.updatedAt = Date.now();
    if (typeof note.searchText === 'string') note.searchText = [note.title, note.text, ...(note.tags || []), note.folder || ''].filter(Boolean).join('\n');
  }
  let saveTimer = 0;
  function flush() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    const result = onChange();
    if (!result.ok) unsaved.add(note);
    status.textContent = result.ok ? 'Saved on this device' : result.conflict ? result.error : 'Changes are only available for this session.';
  }
  function saveChanges(immediate = false) {
    touch();
    clearTimeout(saveTimer);
    // Typing rewrites the whole notebook, so wait for a pause before saving.
    saveTimer = setTimeout(flush, 350);
    if (immediate) flush();
  }
  if (canvas && note.tasks?.length) {
    const summary = document.createElement('p');
    function updateCount() {
      const minutes = note.tasks.reduce((total, item) => total + (item.done ? 0 : item.minutes || 0), 0);
      summary.textContent = note.tasks.filter(task => task.done).length + ' of ' + note.tasks.length + ' steps complete'
        + (minutes ? ' · ' + minutes + ' min left' : '');
    }
    updateCount();
    body.append(summary);
    for (const task of note.tasks) {
      const row = document.createElement('div');
      row.className = 'orbit-plan-task';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = task.done;
      checkbox.setAttribute('aria-label', 'Complete ' + task.title);
      checkbox.addEventListener('change', () => {
        task.done = checkbox.checked;
        updateCount();
        saveChanges(true);
      }, options);
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.innerHTML = '<strong></strong><span></span>' + icon('diagonal', 15);
      jump.querySelector('strong').textContent = task.title;
      jump.querySelector('span').textContent = task.detail;
      if (task.source || task.tabId && task.tabId !== 'imported' || task.url) {
        jump.addEventListener('click', () => task.source ? onOpen(task.source) : onJump(task), options);
      } else {
        jump.disabled = true;
        jump.querySelector('svg')?.remove();
      }
      row.append(checkbox, jump);
      body.append(row);
    }
  } else if (tab || canvas) {
    const text = document.createElement('div');
    text.className = 'orbit-answer-text orbit-answer-rendered';
    text.innerHTML = renderMarkdown(note.text);
    body.append(text);
  } else {
    const editor = document.createElement('textarea');
    editor.setAttribute('aria-label', 'Note text');
    editor.placeholder = 'Write a note. Markdown works here too.';
    editor.value = note.text;
    const preview = panel.querySelector('.orbit-note-preview');
    const count = panel.querySelector('.orbit-note-count');
    const previewButton = panel.querySelector('[data-preview-note]');
    const folder = panel.querySelector('[data-note-folder]');
    const tags = panel.querySelector('[data-note-tags]');
    folder.value = normalizeFolder(note.folder);
    tags.value = formatTags(note.tags);
    note.tags = parseTags(note.tags);
    note.folder = normalizeFolder(note.folder);
    function updateCount() {
      const trimmed = note.text.trim();
      const words = trimmed ? trimmed.split(/\s+/).length : 0;
      count.textContent = words + (words === 1 ? ' word' : ' words') + ' · ' + note.text.length + (note.text.length === 1 ? ' character' : ' characters');
    }
    function renderPreview() {
      preview.innerHTML = renderMarkdown(note.text || 'Nothing to preview yet.');
    }
    function updateMeta() {
      note.folder = normalizeFolder(folder.value);
      note.tags = parseTags(tags.value);
    }
    updateCount();
    editor.addEventListener('input', () => {
      note.text = editor.value;
      updateCount();
      if (!preview.hidden) renderPreview();
      saveChanges();
    }, options);
    editor.addEventListener('blur', flush, options);
    folder.addEventListener('input', () => { updateMeta(); saveChanges(); }, options);
    folder.addEventListener('blur', flush, options);
    tags.addEventListener('input', () => { updateMeta(); saveChanges(); }, options);
    tags.addEventListener('blur', () => { tags.value = formatTags(note.tags); flush(); }, options);
    previewButton.addEventListener('click', () => {
      const show = preview.hidden;
      preview.hidden = !show;
      editor.hidden = show;
      previewButton.setAttribute('aria-pressed', String(show));
      previewButton.textContent = show ? 'Edit' : 'Preview';
      if (show) renderPreview();
    }, options);
    panel.querySelector('[data-export-note]').addEventListener('click', () => {
      try {
        const name = (note.title || 'orbit-note').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'orbit-note';
        downloadText(name + '.md', noteToMarkdown(note), 'text/markdown');
        status.textContent = 'Note exported as Markdown.';
        notify?.('Note exported as Markdown.');
      } catch {
        status.textContent = 'Could not export this note in this browser.';
      }
    }, options);
    body.append(editor);
  }
  for (const source of note.sources) {
    const button = document.createElement('button');
    button.className = 'utility-button';
    button.textContent = source.title;
    button.addEventListener('click', () => {
      if (!onOpen(source)) notify('This source is unavailable.', 'error');
    }, options);
    panel.querySelector('section').append(button);
  }
  const dialog = panel.querySelector('dialog');
  panel.querySelector('[data-remove-note]').addEventListener('click', () => dialog.showModal(), options);
  dialog.addEventListener('close', () => { if (dialog.returnValue === 'remove') onRemove(); }, options);
  window.addEventListener('pagehide', flush, options);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); }, options);
  return () => { flush(); listeners.abort(); };
}
