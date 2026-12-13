import { read, save } from './state.js';
import { sourceEntry } from './browser-tabs.js';
import { icon } from './icons.js';

const NOTES = 'orbit.answer-notes.v1';

export function loadAnswerNotes() {
  const stored = read(NOTES, []);
  if (!Array.isArray(stored)) return [];
  return stored.flatMap(note => {
    if (!/^note-[a-f0-9-]{36}$/.test(note?.id) || !['home', 'study', 'workshop'].includes(note.spaceId) ||
        typeof note.text !== 'string' || typeof note.title !== 'string') return [];
    return [{
      id: note.id, spaceId: note.spaceId, title: note.title.slice(0, 72), category: 'answer-note',
      url: 'orbit://' + note.spaceId + '/' + note.id, text: note.text,
      sources: Array.isArray(note.sources) ? note.sources.slice(0, 8).map(sourceEntry).filter(Boolean) : [],
    }];
  });
}

export const saveAnswerNotes = notes => save(NOTES, notes);

export function noteEditor(workspace, note, { onChange, onRemove, onOpen, notify }) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  workspace.innerHTML = '<article class="orbit-answer-note"><header><span>' + icon('note') +
    ' Turbo AI note</span><button type="button" class="utility-button" data-remove-note>Remove note</button></header>' +
    '<h1></h1><textarea aria-label="Note text" placeholder="Write a note"></textarea>' +
    '<section aria-label="Saved sources"></section><p role="status"></p>' +
    '<dialog class="settings-dialog" aria-label="Remove note"><form method="dialog"><h2>Remove this note?</h2>' +
    '<div class="dialog-actions"><button value="cancel" class="utility-button" autofocus>Cancel</button>' +
    '<button value="remove" class="primary-button">Remove</button></div></form></dialog></article>';
  const panel = workspace.querySelector('article');
  const editor = panel.querySelector('textarea');
  const status = panel.querySelector('[role="status"]');
  panel.querySelector('h1').textContent = note.title;
  editor.value = note.text;
  editor.addEventListener('input', () => {
    note.text = editor.value;
    const saved = onChange();
    status.textContent = saved ? 'Saved on this device' : 'Changes are only available for this session.';
  }, options);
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
  return () => listeners.abort();
}
