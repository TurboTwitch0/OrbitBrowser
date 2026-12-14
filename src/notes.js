import { read, save } from './state.js';
import { sourceEntry } from './browser-tabs.js';
import { icon } from './icons.js';

const NOTES = 'orbit.answer-notes.v1';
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

export function loadAnswerNotes() {
  const stored = read(NOTES, []);
  if (!Array.isArray(stored)) return [];
  return stored.flatMap(note => {
    if (!/^note-[a-f0-9-]{36}$/.test(note?.id) || !['home', 'study', 'workshop'].includes(note.spaceId) ||
        typeof note.text !== 'string' || typeof note.title !== 'string') return [];
    return [{
      id: note.id, spaceId: note.spaceId, title: note.title.slice(0, 72), category: isAnswer(note) ? note.category : 'answer-note',
      tasks: planTasks(note.tasks),
      url: 'orbit://' + note.spaceId + '/' + note.id, text: note.text,
      sources: Array.isArray(note.sources) ? note.sources.slice(0, 8).map(sourceEntry).filter(Boolean) : [],
    }];
  });
}

export const saveAnswerNotes = notes => save(NOTES, notes);

export function noteEditor(workspace, note, { onChange, onRemove, onOpen, onJump, notify }) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const canvas = note.category === 'canvas-card';
  const tab = note.category === 'answer-tab';
  const kind = tab ? 'tab' : canvas ? 'card' : 'note';
  const title = tab ? 'Turbo AI answer' : canvas ? 'Canvas card' : 'Turbo AI note';
  workspace.innerHTML = '<article class="orbit-answer-note"><header><span>' + icon(tab ? 'tabs' : canvas ? 'canvas' : 'note') +
    ' ' + title + '</span><button type="button" class="utility-button" data-remove-note>Remove ' + kind + '</button></header>' +
    '<h1></h1><div class="orbit-answer-body"></div><section aria-label="Saved sources"></section><p role="status"></p>' +
    '<dialog class="settings-dialog" aria-label="Remove ' + kind + '"><form method="dialog"><h2>Remove this ' + kind + '?</h2>' +
    '<div class="dialog-actions"><button value="cancel" class="utility-button" autofocus>Cancel</button>' +
    '<button value="remove" class="primary-button">Remove</button></div></form></dialog></article>';
  const panel = workspace.querySelector('article');
  const body = panel.querySelector('.orbit-answer-body');
  const status = panel.querySelector('[role="status"]');
  panel.querySelector('h1').textContent = note.title;
  function saveChanges() {
    status.textContent = onChange() ? 'Saved on this device' : 'Changes are only available for this session.';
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
        saveChanges();
      }, options);
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.innerHTML = '<strong></strong><span></span>' + icon('diagonal', 15);
      jump.querySelector('strong').textContent = task.title;
      jump.querySelector('span').textContent = task.detail;
      jump.addEventListener('click', () => task.source ? onOpen(task.source) : onJump(task), options);
      row.append(checkbox, jump);
      body.append(row);
    }
  } else if (tab || canvas) {
    const text = document.createElement('div');
    text.className = 'orbit-answer-text';
    text.textContent = note.text;
    body.append(text);
  } else {
    const editor = document.createElement('textarea');
    editor.setAttribute('aria-label', 'Note text');
    editor.placeholder = 'Write a note';
    editor.value = note.text;
    editor.addEventListener('input', () => { note.text = editor.value; saveChanges(); }, options);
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
  return () => listeners.abort();
}
