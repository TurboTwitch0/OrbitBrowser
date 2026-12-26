import React, { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { editNote, forgetNoteDraft, keepNoteDraft, loadAnswerNotes, noteDraft, notesForBackup, sameNoteVersion, saveAnswerNotes } from './notes.js';
import { MAX_IMPORT_NOTE_CHARS, NOTE_TEMPLATES, templateById, normalizeFolder, parseTags, formatTags, noteToMarkdown, exportNotesJson, importNotesJson } from './note-tools.js';
import { renderMarkdown } from './turbo-chat-tools.js';
import {
  folderTree, noteFolderPath, parseWikiLinks, resolveWikiLink, backlinks, relatedNotes, graphData,
  tableOfContents, duplicateGroups, bulkPlan, bulkUndoPlan, applyBulkPlan, addCitation, formatCitation,
  revisionList, diffLines, diffSummary, saveNoteWithHistory, answerFromNotes,
  summarizeNotes, extractTasksFromNotes, studyGuideFromNotes, combineNotes, searchableNotes,
} from './note-system.js';
import './note-studio.css';

// Local-first note studio. It never sends note text to a model, and AI text is
// only shown in a preview until the user inserts, appends or replaces it.

const formatTime = value => value ? new Date(value).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Unknown time';
const words = text => String(text || '').split(/\s+/).filter(Boolean).length;
const emptyDraft = note => ({ title: note.title, text: note.text, folder: noteFolderPath(note), tags: formatTags(note.tags), sources: [...(note.sources || [])] });

function previewHtml(text) {
  const source = String(text || '').replace(/\[\[([^\]|]{1,120})(?:\|([^\]]{1,120}))?\]\]/g,
    (_, target, label) => '**' + (label || target) + '**');
  return renderMarkdown(source, { limit: source.length });
}

const blank = { title: '', text: '', folder: '', tags: [], sources: [] };
function draftRecord(note, values) {
  return editNote(note, {
    title: values.title.trim().slice(0, 72) || 'Untitled note',
    text: values.text, folder: normalizeFolder(values.folder), tags: parseTags(values.tags),
    sources: [...values.sources], updatedAt: Date.now(),
  });
}

export function NoteStudio({ noteId, spaceId, onLibrary, onOpenSource, notify }) {
  const [all, setAll] = useState(() => loadAnswerNotes());
  const [currentId, setCurrentId] = useState(noteId);
  const recovered = noteDraft(currentId);
  const note = all.find(item => item.id === currentId) ?? recovered?.note;
  const [draft, setDraft] = useState(() => emptyDraft(recovered?.note || note || blank));
  const baseline = useRef(recovered?.note || note);
  const [saveState, setSaveState] = useState(recovered ? 'conflict' : note ? 'saved' : 'missing');
  const [message, setMessage] = useState(recovered?.error || '');
  const [mode, setMode] = useState(() => window.innerWidth < 880 ? 'edit' : 'split');
  const [panel, setPanel] = useState('write');
  const [showList, setShowList] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(() => new Set([noteId]));
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [undoPlan, setUndoPlan] = useState(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiOutput, setAiOutput] = useState(null);
  const [replaceConfirm, setReplaceConfirm] = useState(false);
  const [revisionPick, setRevisionPick] = useState(null);
  const [comparePair, setComparePair] = useState(null);
  const editor = useRef(null);
  const preview = useRef(null);
  const cursor = useRef(0);
  const latest = useRef({ draft, currentId, note });
  const saveTimer = useRef(0);
  const dirty = useRef(Boolean(recovered));
  const deferred = useDeferredValue(draft.text);
  const notes = useMemo(() => searchableNotes(all, query), [all, query]);
  const tree = useMemo(() => folderTree(all), [all]);
  const toc = useMemo(() => panel === 'info' || mode !== 'edit' ? tableOfContents(deferred) : [], [deferred, panel, mode]);
  const revisions = useMemo(() => note && ['compare', 'history'].includes(panel) ? revisionList(note.id) : [], [note, panel]);
  const wiki = useMemo(() => panel === 'info' ? parseWikiLinks(deferred) : [], [deferred, panel]);
  const related = useMemo(() => note && panel === 'info' ? relatedNotes(note, all) : [], [note, all, panel]);
  const back = useMemo(() => note && panel === 'info' ? backlinks(note, all) : [], [note, all, panel]);
  const graph = useMemo(() => panel === 'graph' ? graphData(all) : null, [all, panel]);
  const duplicates = useMemo(() => panel === 'duplicates' ? duplicateGroups(all) : [], [all, panel]);
  const previewMarkup = useMemo(() => panel === 'write' && mode !== 'edit'
    ? { __html: previewHtml(deferred || 'Nothing to preview yet.') } : null, [deferred, mode, panel]);
  const count = useMemo(() => words(deferred), [deferred]);
  const wordCounts = useMemo(() => new Map(all.map(item => [item.id, words(item.text)])), [all]);

  function currentNote() {
    return latest.current.note;
  }

  function rememberFailure(next, result) {
    const error = result.error || 'Changes could not be saved. Export this note or free storage.';
    keepNoteDraft(next, error);
    setSaveState(result.conflict ? 'conflict' : 'error');
    setMessage(error);
    return result;
  }

  function persist({ force = false, reason = 'autosave', requireHistory = false } = {}) {
    clearTimeout(saveTimer.current);
    const active = currentNote();
    if (!active) return { ok: false };
    if (!dirty.current && !force) return { ok: true };
    const values = latest.current.draft;
    const next = draftRecord(active, values);
    if (values.text.length > Math.max(MAX_IMPORT_NOTE_CHARS, baseline.current?.text.length || 0)) {
      return rememberFailure(next, { ok: false, error: 'This note exceeds 200,000 characters. Export the full text as Markdown, then split it into shorter notes.' });
    }
    const result = saveNoteWithHistory(next, {
      baseline: baseline.current, reason: force ? 'before overwrite' : reason, force, requireHistory,
    });
    if (!result.ok) return rememberFailure(next, result);
    const fresh = loadAnswerNotes();
    const saved = fresh.find(item => item.id === next.id);
    if (!saved || !sameNoteVersion({ ...next }, saved)) {
      return rememberFailure(next, { ok: false, conflict: true, error: 'Another tab changed this note during the save. Your edits are still here.' });
    }
    dirty.current = false;
    forgetNoteDraft(next.id);
    baseline.current = saved;
    latest.current = { ...latest.current, note: saved };
    setSaveState('saved');
    setMessage(result.historyFailed ? 'Saved the note. Storage could not fit a history copy. Export a backup before your next edit.' : '');
    setAll(fresh);
    onLibrary?.(fresh, saved);
    return result;
  }

  function flush() {
    return dirty.current ? persist() : { ok: true };
  }
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useLayoutEffect(() => {
    const save = () => flushRef.current();
    const hidden = () => { if (document.hidden) save(); };
    const events = new AbortController();
    window.addEventListener('pagehide', save, { signal: events.signal });
    document.addEventListener('visibilitychange', hidden, { signal: events.signal });
    return () => {
      events.abort();
      clearTimeout(saveTimer.current);
      save();
    };
  }, []);

  function showNote(fresh, active, { message = '', resetPanel = true, exit = false } = {}) {
    clearTimeout(saveTimer.current);
    const pending = active && noteDraft(active.id);
    const values = emptyDraft(pending?.note || active || blank);
    latest.current = { note: active, draft: values, currentId: active?.id };
    baseline.current = pending?.note || active;
    dirty.current = Boolean(pending);
    setAll(fresh);
    setCurrentId(active?.id);
    setDraft(values);
    setSaveState(pending ? 'conflict' : active ? 'saved' : 'missing');
    setMessage(pending?.error || message);
    setRevisionPick(null);
    setComparePair(null);
    setConfirmRemove(false);
    setAiOutput(null);
    setReplaceConfirm(false);
    if (resetPanel) {
      setShowList(false);
      setPanel('write');
      setSelected(new Set(active ? [active.id] : []));
      cursor.current = 0;
    }
    onLibrary?.(fresh, active, { exit });
  }

  useEffect(() => {
    function sync(event) {
      if (event.key !== 'orbit.answer-notes.v1' && event.key !== null) return;
      const fresh = loadAnswerNotes();
      const active = fresh.find(item => item.id === latest.current.currentId);
      if (sameNoteVersion(baseline.current, active)) {
        setAll(fresh);
        onLibrary?.(fresh, active);
        return;
      }
      if (dirty.current && latest.current.note) {
        clearTimeout(saveTimer.current);
        const error = active ? 'Another tab changed this note. Your edits have not been saved.'
          : 'Another tab removed this note. Export your edits or save them as a new note.';
        rememberFailure(draftRecord(latest.current.note, latest.current.draft), { ok: false, conflict: true, error });
        return;
      }
      showNote(fresh, active, { resetPanel: false, message: active ? 'Updated from another window.' : 'This note was removed in another window.' });
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  function openNote(id) {
    if (!flush().ok) return;
    const fresh = loadAnswerNotes();
    const active = fresh.find(item => item.id === id);
    if (!active) { setMessage('This note is no longer available.'); return; }
    showNote(fresh, active);
  }

  function reloadNote() {
    forgetNoteDraft(currentId);
    const fresh = loadAnswerNotes();
    const active = fresh.find(item => item.id === currentId);
    showNote(fresh, active, { message: active ? 'Reloaded the saved note.' : 'The note was removed in another window.' });
  }

  function createNote(templateId, copy = false) {
    if (!copy && !flush().ok) return;
    const template = templateById(templateId);
    const time = Date.now();
    const id = 'note-' + crypto.randomUUID();
    const space = currentNote()?.spaceId || spaceId || 'home';
    const content = copy ? draftRecord(currentNote(), latest.current.draft)
      : { title: template.title || 'Untitled note', text: template.body, folder: '', tags: [], sources: [], tasks: [] };
    if (content.text.length > MAX_IMPORT_NOTE_CHARS) { setMessage('Export as Markdown and split the note before saving a copy.'); return; }
    const created = { ...content, id, spaceId: space, category: 'answer-note', origin: 'user',
      createdAt: time, updatedAt: time, url: 'orbit://' + space + '/' + id };
    if (!saveAnswerNotes([created]).ok) { setMessage('This note could not be saved. Check browser storage.'); return; }
    if (copy) forgetNoteDraft(currentId);
    const fresh = loadAnswerNotes();
    showNote(fresh, fresh.find(item => item.id === id));
    notify?.(copy ? 'Saved a separate copy.' : 'New note from ' + template.label + '.');
  }

  function removeNote() {
    if (!flush().ok) return;
    const active = currentNote();
    if (!active) return;
    const saved = saveAnswerNotes([], [active]);
    if (!saved.ok) { setMessage(saved.error); return; }
    forgetNoteDraft(active.id);
    const fresh = loadAnswerNotes();
    showNote(fresh, fresh.find(item => item.spaceId === active.spaceId && item.category === 'answer-note'), { message: 'Note removed.', exit: true });
  }

  function update(patch, { delay = true } = {}) {
    const values = { ...latest.current.draft, ...patch };
    latest.current = { ...latest.current, draft: values };
    setDraft(values);
    setAiOutput(null);
    dirty.current = true;
    setSaveState('dirty');
    clearTimeout(saveTimer.current);
    if (delay) saveTimer.current = setTimeout(() => flushRef.current(), 600);
  }

  function replaceWithHistory(values, reason) {
    if (!flush().ok) return false;
    const previous = latest.current.draft;
    update(values, { delay: false });
    const result = persist({ reason, requireHistory: true });
    if (result.ok) return true;
    // A failed replace must never be retried as a normal, unguarded edit.
    const active = currentNote();
    if (active) forgetNoteDraft(active.id);
    dirty.current = false;
    latest.current = { ...latest.current, draft: previous };
    setDraft(previous);
    setSaveState('saved');
    setMessage((result.error || 'Could not save a recovery version.') + ' The original text is unchanged.');
    return false;
  }

  function restore(rev) {
    if (!rev || !currentNote()) return;
    if (replaceWithHistory(emptyDraft({ ...rev, sources: rev.sources ?? draft.sources }), 'before restore')) {
      setRevisionPick(null);
      setMessage('Restored the version from ' + formatTime(rev.at) + '. The previous text is saved in history.');
    }
  }

  function download(name, text, type) {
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

  function exportMarkdown() {
    const active = currentNote();
    if (!active) return;
    flush();
    try { download((draft.title || 'orbit-note').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) + '.md', noteToMarkdown({ ...active, ...draft, tags: parseTags(draft.tags) }), 'text/markdown'); notify?.('Note exported as Markdown.'); }
    catch { setMessage('Could not export this note in this browser.'); }
  }

  function exportAll() {
    flush();
    try { download('orbit-notes.json', exportNotesJson(notesForBackup(all)), 'application/json'); notify?.('Notes exported as JSON.'); }
    catch { setMessage('Could not export notes in this browser.'); }
  }

  async function importFile(file) {
    if (!file || !flush().ok) return;
    if (file.size > 16 * 1024 * 1024) { setMessage('Keep the notes file under 16 MB.'); return; }
    let result;
    try { result = importNotesJson(await file.text(), { targetSpaceId: spaceId || 'home', existing: loadAnswerNotes() }); }
    catch { result = { ok: false, error: 'That notes file could not be read.' }; }
    if (!result.ok) { setMessage(result.error); return; }
    if (!result.added.length) { setMessage('No new notes were found. ' + result.skipped + ' skipped.'); return; }
    if (!saveAnswerNotes(result.added).ok) { setMessage('The imported notes could not be saved. Check storage.'); return; }
    const fresh = loadAnswerNotes();
    setAll(fresh);
    onLibrary?.(fresh, currentNote());
    setMessage('Imported ' + result.added.length + ' notes' + (result.skipped ? ' · skipped ' + result.skipped : '') + '.');
  }

  function addSource(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const result = addCitation({ sources: draft.sources }, { title: data.get('title'), url: data.get('url') });
    if (!result.ok) { setMessage(result.error); return; }
    update({ sources: result.sources });
    form.reset();
  }

  function applyAi(result) {
    setAiOutput(result);
    setReplaceConfirm(false);
  }

  function insertAi(text, where) {
    const current = latest.current.draft.text;
    const at = Math.min(cursor.current, current.length);
    const value = where === 'replace' ? text : where === 'append'
      ? current.trimEnd() + '\n\n' + text : current.slice(0, at) + text + current.slice(at);
    if (!replaceWithHistory({ text: value }, 'before note tool')) return;
    setPanel('write');
    setMode(mode === 'preview' ? 'edit' : mode);
    setReplaceConfirm(false);
    notify?.('Saved the change and kept the previous text in history.');
  }

  function aiText(result) {
    if (!result?.ok) return result?.error || 'Nothing to show.';
    if (result.hits) return result.hits.map(hit => '“' + hit.text + '”\n— ' + hit.note.title).join('\n\n');
    if (result.sections && result.count) return result.sections.map(section => '## ' + section.note.title + '\n' + section.points.map(point => '- ' + point).join('\n')).join('\n\n');
    if (result.tasks) return result.tasks.map(task => '- [ ] ' + task.text + '  (' + task.note.title + ')').join('\n');
    if (result.groups) return result.groups.map(group => '## ' + group.label + '\n' + group.notes.map(item => '- ' + item.title).join('\n')).join('\n\n');
    return 'No text.';
  }

  function activeSelection() {
    return all.filter(item => selected.has(item.id));
  }

  function toggleSelected(id) {
    setAiOutput(null);
    setReplaceConfirm(false);
    setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function applyBulk(plan) {
    if (!plan || !flush().ok) return;
    const before = loadAnswerNotes();
    if (plan.changes.some(change => noteDraft(change.id))) {
      setMessage('Resolve the unsaved edits in your selected notes first.');
      return;
    }
    const applied = applyBulkPlan(before, plan);
    if (!applied.ok) { setMessage(applied.error); return; }
    const saved = saveAnswerNotes(applied.updated, applied.removed);
    if (!saved.ok) { setMessage(saved.error); return; }
    setUndoPlan(plan.undo ? null : bulkUndoPlan(before, plan));
    const fresh = loadAnswerNotes();
    const active = fresh.find(item => item.id === currentId)
      || fresh.find(item => item.spaceId === spaceId && item.category === 'answer-note');
    showNote(fresh, active, {
      resetPanel: false, message: plan.undo ? 'Undo complete.' : 'Changed ' + plan.count + ' notes. You can undo this change here.',
    });
    setSelected(new Set(fresh.filter(item => selected.has(item.id)).map(item => item.id)));
  }

  function undoBulk() { applyBulk(undoPlan); }

  // Preview headings need the ids the table of contents links to.
  useLayoutEffect(() => {
    if (!preview.current) return;
    const headings = [...preview.current.querySelectorAll('h2, h3, h4, h5')];
    headings.forEach((heading, index) => { if (toc[index]) heading.id = toc[index].id; });
  }, [deferred, mode, panel, toc]);

  function replaceText(area, start, end, value, selectionStart, selectionEnd = selectionStart) {
    if (!area) return;
    update({ text: area.value.slice(0, start) + value + area.value.slice(end) });
    cursor.current = selectionStart;
    requestAnimationFrame(() => {
      if (editor.current !== area) return;
      area.focus();
      area.setSelectionRange(selectionStart, selectionEnd);
    });
  }

  function wrapSelection(area, before, after = before) {
    if (!area) return;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const value = before + area.value.slice(start, end) + after;
    replaceText(area, start, end, value, start + before.length, end + before.length);
  }

  function linkNote() {
    const area = editor.current;
    const target = window.prompt('Note title to link')?.trim();
    if (!area || !target || /[\[\]\n|]/.test(target)) return;
    const selection = area.value.slice(area.selectionStart, area.selectionEnd);
    const value = '[[' + target + (selection && selection !== target ? '|' + selection : '') + ']]';
    replaceText(area, area.selectionStart, area.selectionEnd, value, area.selectionStart + value.length);
  }

  function prefixLines(area, prefix) {
    if (!area) return;
    const start = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
    const end = area.value.indexOf('\n', area.selectionEnd);
    const stop = end === -1 ? area.value.length : end;
    const block = area.value.slice(start, stop).split('\n').map(line => prefix + line.replace(/^(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|#{1,6}\s+|\d+[.)]\s+)/, '')).join('\n');
    replaceText(area, start, stop, block, start, start + block.length);
  }

  function onKeyDown(event) {
    if (event.nativeEvent.isComposing) return;
    const meta = event.metaKey || event.ctrlKey;
    const area = event.target;
    const key = event.key.toLowerCase();
    if (meta && ['b', 's', 'i', 'e', 'k'].includes(key)) {
      event.preventDefault();
      event.stopPropagation();
      if (key === 's') flush();
      else if (key === 'k') {
        const url = window.prompt('Link address (https://…)');
        if (url && /^https?:\/\/[^\s)]+$/.test(url)) wrapSelection(area, '[', '](' + url + ')');
      } else wrapSelection(area, { b: '**', i: '*', e: '`' }[key]);
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || meta || area.selectionStart !== area.selectionEnd) return;
    const lineStart = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
    const line = area.value.slice(lineStart, area.selectionStart);
    const match = /^(\s*)([-*+]|\d{1,7}[.)])\s+(?:\[([ xX])\] )?(.*)$/.exec(line);
    if (!match) return;
    event.preventDefault();
    if (!match[4].trim()) {
      replaceText(area, lineStart, area.selectionStart, '', lineStart);
      return;
    }
    const bullet = /^\d/.test(match[2]) ? (parseInt(match[2], 10) + 1) + match[2].at(-1) : match[2];
    const insert = '\n' + match[1] + bullet + ' ' + (match[3] !== undefined ? '[ ] ' : '');
    replaceText(area, area.selectionStart, area.selectionEnd, insert, area.selectionStart + insert.length);
  }

  function switchPanel(key) {
    setPanel(key);
    setShowList(false);
    if (key === 'compare') setComparePair({ left: 'current', right: '0' });
    if (key === 'history') setRevisionPick(null);
  }

  function navigateTabs(event) {
    const tabs = [...event.currentTarget.querySelectorAll('[role=tab]')];
    const at = tabs.indexOf(event.target);
    const move = { ArrowRight: 1, ArrowLeft: -1, Home: -at, End: tabs.length - 1 - at }[event.key];
    if (at === -1 || move === undefined) return;
    event.preventDefault();
    const target = tabs[(at + move + tabs.length) % tabs.length];
    target.focus();
    target.click();
  }

  const saveLabel = saveState === 'missing' ? 'Select a note' : saveState === 'saved' ? 'Saved on this device' : saveState === 'saving' ? 'Saving…' : saveState === 'dirty' ? 'Unsaved changes' : saveState === 'conflict' ? 'Changed in another window' : 'Not saved';

  return <div className="note-studio" data-list={showList}>
    <header className="ns-head">
      <div className="ns-heading"><small>Notes studio · {note?.spaceId || spaceId || 'home'}</small>
        <strong>{note ? draft.title || 'Untitled note' : 'Choose a note'}</strong></div>
      <div className="ns-head-actions" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setShowFiles(false);
      }} onKeyDown={event => {
        if (event.key === 'Escape' && showFiles) {
          setShowFiles(false);
          event.currentTarget.querySelector('.ns-file-toggle')?.focus();
        }
      }}>
        <button type="button" aria-expanded={showList} aria-controls="ns-library" className="ns-btn ns-browse" onClick={() => setShowList(!showList)}>{showList ? 'Back to editor' : 'All notes'}</button>
        <span className="ns-save" data-state={saveState} role="status">{saveLabel}</span>
        <button type="button" aria-expanded={showFiles} aria-controls="ns-files" className="ns-btn ns-file-toggle" onClick={() => setShowFiles(!showFiles)}>Files</button>
        <div id="ns-files" data-open={showFiles}>
          <button type="button" disabled={!note} className="ns-btn" onClick={() => { exportMarkdown(); setShowFiles(false); }}>Export .md</button>
          <button type="button" className="ns-btn" onClick={() => { exportAll(); setShowFiles(false); }}>Export all</button>
          <label className="ns-btn ns-file">Import<input type="file" accept=".json,application/json" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            setShowFiles(false);
            importFile(file);
          }} /></label>
        </div>
      </div>
    </header>
    {message && <p className="ns-message" role="status">{message}
      {['conflict', 'error'].includes(saveState) && <>
        <button type="button" className="ns-link" onClick={reloadNote}>Discard edits and reload</button>
        <button type="button" className="ns-link" onClick={() => createNote('blank', true)}>Save as a copy</button>
        {saveState === 'conflict'
          ? <button type="button" className="ns-link" onClick={() => persist({ force: true })}>Keep my version</button>
          : <button type="button" className="ns-link" onClick={flush}>Retry save</button>}
      </>}
    </p>}
    <div className="ns-body">
      <aside id="ns-library" className="ns-side" aria-label="Notes and folders">
        <input className="ns-search" value={query} placeholder="Search notes" aria-label="Search notes" onChange={event => setQuery(event.target.value)} />
        <div className="ns-folders">
          {tree.length ? tree.map(node => <FolderNode key={node.path} node={node} onPick={folder => setQuery(folder.path)} />) : <small>No folders yet.</small>}
        </div>
        <ul className="ns-list">
          {notes.map(item => <li key={item.id} data-active={item.id === currentId ? 'true' : undefined}>
            <input type="checkbox" checked={selected.has(item.id)} aria-label={'Select ' + item.title} onChange={() => toggleSelected(item.id)} />
            <button type="button" onClick={() => openNote(item.id)}>
              <strong>{item.title}</strong>
              <small>{noteFolderPath(item) || 'No folder'} · {wordCounts.get(item.id)} words</small>
            </button>
          </li>)}
          {!notes.length && <li className="ns-empty">No notes match “{query}”.</li>}
        </ul>
        <div className="ns-new">
          <select aria-label="Template for a new note" defaultValue="blank" id="ns-template">
            {NOTE_TEMPLATES.map(template => <option key={template.id} value={template.id}>{template.label}</option>)}
          </select>
          <button type="button" className="ns-btn" onClick={() => createNote(document.getElementById('ns-template')?.value || 'blank')}>Create from template</button>
        </div>
      </aside>
      {!note && <section className="ns-main ns-empty"><h2>Choose a note</h2>
        <p>Open another note or create one from the library.</p>
        <button type="button" className="ns-btn" onClick={() => createNote('blank')}>Create blank note</button>
        {undoPlan && <button type="button" className="ns-btn" onClick={undoBulk}>Undo last bulk change</button>}
      </section>}
      {note && <section className="ns-main" aria-label="Note editor">
        <div className="ns-title-row">
          <span className="ns-origin">{note.origin === 'user' ? 'Note' : 'Turbo AI note'}</span>
          <input className="ns-title" value={draft.title} maxLength={72} aria-label="Note title" onChange={event => update({ title: event.target.value })} onBlur={() => flush()} />
          <div className="ns-modes" role="group" aria-label="Editor mode">
            {['edit', 'split', 'preview'].map(value => <button type="button" key={value} aria-pressed={mode === value} onClick={() => { switchPanel("write"); setMode(value); }}>{value === 'edit' ? 'Edit' : value === 'split' ? 'Split' : 'Preview'}</button>)}
          </div>
        </div>
        <div className="ns-meta">
          <label>Folder<input data-note-folder="" value={draft.folder} maxLength={40} placeholder="Biology / Cells" onChange={event => update({ folder: event.target.value })} onBlur={() => flush()} /></label>
          <label>Tags<input data-note-tags="" value={draft.tags} maxLength={160} placeholder="revision, exam" onChange={event => update({ tags: event.target.value })} onBlur={() => flush()} /></label>
          <span>{count} words · {draft.text.length} characters</span>
        </div>
        <div className="ns-tabs" role="tablist" aria-label="Note tools" onKeyDown={navigateTabs}>
          {[['write', 'Editor'], ['info', 'Links'], ['history', 'History'], ['compare', 'Compare'], ['graph', 'Graph'], ['duplicates', 'Duplicates'], ['bulk', 'Bulk'], ['ai', 'Turbo AI']].map(([key, label]) =>
            <button type="button" key={key} role="tab" aria-selected={panel === key} tabIndex={panel === key ? 0 : -1} onClick={() => switchPanel(key)}>{label}</button>)}
        </div>
        {panel === 'info' && <section className="ns-panel">
          <div className="ns-toc"><strong>Contents</strong>{toc.length ? <ol>{toc.map(row => <li key={row.id} style={{ paddingLeft: (row.level - 1) * 12 }}><a href={'#' + row.id} onClick={event => {
            event.preventDefault();
            switchPanel('write');
            if (mode === 'edit') setMode('preview');
            requestAnimationFrame(() => document.getElementById(row.id)?.scrollIntoView({ block: 'center' }));
          }}>{row.text}</a></li>)}</ol> : <small>Add # headings to build a table of contents.</small>}</div>
          <div className="ns-links">
            <strong>Wiki links</strong>
            {wiki.length ? <ul>{wiki.map((link, index) => {
              const target = resolveWikiLink(link.target, all);
              return <li key={index}>{target ? <button type="button" className="ns-link" onClick={() => openNote(target.id)}>{link.label} → {target.title}</button> : <span className="ns-broken">[[{link.target}]] · no matching note</span>}</li>;
            })}</ul> : <small>Type [[Note title]] in the text to link notes.</small>}
            <strong>Backlinks</strong>
            {back.length ? <ul>{back.map(row => <li key={row.note.id}><button type="button" className="ns-link" onClick={() => openNote(row.note.id)}>{row.note.title}</button> <small>{row.count} link{row.count === 1 ? '' : 's'}</small></li>)}</ul> : <small>No other note links here yet.</small>}
            <strong>Related notes</strong>
            {related.length ? <ul>{related.map(row => <li key={row.note.id}><button type="button" className="ns-link" onClick={() => openNote(row.note.id)}>{row.note.title}</button><small>{row.reasons.join(' · ')}</small></li>)}</ul> : <small>Suggestions appear when notes share tags, folders or words.</small>}
          </div>
          <div className="ns-sources">
            <strong>Sources and citations</strong>
            {draft.sources.length ? <ul>{draft.sources.map(source => <li key={source.url}>
              <button type="button" className="ns-link" onClick={() => onOpenSource?.(source)}>{source.title}</button>
              <small>{source.url}</small>
              <button type="button" className="ns-link" onClick={() => { navigator.clipboard?.writeText(formatCitation(source)).then(() => notify?.('Citation copied.')).catch(() => setMessage('Could not copy the citation.')); }}>Copy citation</button>
              <button type="button" className="ns-link" onClick={() => update({ sources: draft.sources.filter(item => item.url !== source.url) })}>Remove</button>
            </li>)}</ul> : <small>No sources saved. Add the page a fact came from.</small>}
            <form className="ns-inline-form" onSubmit={addSource}>
              <input name="title" maxLength={120} placeholder="Source title" aria-label="Source title" />
              <input name="url" maxLength={2048} placeholder="https://…" aria-label="Source address" />
              <button type="submit" className="ns-btn">Add source</button>
            </form>
            <small>You can attach up to eight links and citations.</small>
          </div>
        </section>}
        {panel === 'history' && <section className="ns-panel">
          <h3>Version history</h3>
          {revisions.length ? <ul className="ns-history">{revisions.map(rev => <li key={rev.at}>
            <div><strong>{formatTime(rev.at)}</strong><small>{rev.reason} · {words(rev.text)} words</small></div>
            <button type="button" className="ns-btn" onClick={() => setRevisionPick(rev)}>Preview</button>
            <button type="button" className="ns-btn" onClick={() => restore(rev)}>Restore</button>
          </li>)}</ul> : <p className="ns-muted">No earlier versions yet. Each saved edit keeps a copy, up to 20 per note.</p>}
          {revisionPick && <div className="ns-revision">
            <div><strong>Version from {formatTime(revisionPick.at)}</strong>
              <button type="button" className="ns-link" onClick={() => restore(revisionPick)}>Restore this version</button>
              <button type="button" className="ns-link" onClick={() => setRevisionPick(null)}>Close</button></div>
            <pre>{revisionPick.text || '(empty)'}</pre>
          </div>}
        </section>}
        {panel === 'compare' && <section className="ns-panel">
          <h3>Side-by-side comparison</h3>
          {revisions.length ? <>
            <div className="ns-compare-picks">
              <label>Left<select value={comparePair?.left ?? 'current'} onChange={event => setComparePair(pair => ({ right: '0', ...pair, left: event.target.value }))}>
                <option value="current">Current note</option>
                {revisions.map((rev, index) => <option key={rev.at} value={index}>{formatTime(rev.at)}</option>)}
              </select></label>
              <label>Right<select value={comparePair?.right ?? '0'} onChange={event => setComparePair(pair => ({ left: 'current', ...pair, right: event.target.value }))}>
                {revisions.map((rev, index) => <option key={rev.at} value={index}>{formatTime(rev.at)}</option>)}
              </select></label>
            </div>
            {comparePair && <ComparePanes left={comparePair.left === 'current' ? draft.text : revisions[Number(comparePair.left)]?.text} right={revisions[Number(comparePair.right)]?.text || draft.text} />}
          </> : <p className="ns-muted">Compare becomes available after the first saved revision.</p>}
        </section>}
        {panel === 'graph' && <section className="ns-panel">
          <h3>Knowledge graph</h3>
          <p className="ns-muted">{graph.nodes.length} notes · {graph.links.length} wiki links · {graph.orphaned.length} unlinked. Only real wiki links draw an edge.</p>
          <Graph data={graph} activeId={currentId} onPick={openNote} />
        </section>}
        {panel === 'duplicates' && <section className="ns-panel">
          <h3>Duplicate notes</h3>
          {duplicates.length ? <ul className="ns-duplicates">{duplicates.map((group, index) => <li key={index}>
            <strong>{group.notes.length} similar notes · {group.words} words</strong>
            {group.notes.map(item => <button key={item.id} type="button" className="ns-link" onClick={() => openNote(item.id)}>{item.title}</button>)}
            <small>Select the copies in the sidebar, then use Bulk to delete them. Undo is available.</small>
          </li>)}</ul> : <p className="ns-muted">No duplicates found.</p>}
        </section>}
        {panel === 'bulk' && <BulkPanel all={all} selected={selected} undoPlan={undoPlan} onApply={applyBulk} onUndo={undoBulk} />}
        {panel === 'ai' && <section className="ns-panel">
          <h3>Turbo AI · local notes</h3>
          <p className="ns-muted">Uses {selected.size} selected note{selected.size === 1 ? '' : 's'}. Also select notes in the sidebar to change this set. Nothing leaves this browser.</p>
          <div className="ns-ai-actions">
            <button type="button" className="ns-btn" onClick={() => applyAi(summarizeNotes(activeSelection()))}>Summarize</button>
            <button type="button" className="ns-btn" onClick={() => applyAi(extractTasksFromNotes(activeSelection()))}>Extract tasks</button>
            <button type="button" className="ns-btn" onClick={() => applyAi(studyGuideFromNotes(activeSelection()))}>Study guide</button>
            <button type="button" className="ns-btn" onClick={() => applyAi(combineNotes(activeSelection()))}>Combine notes</button>
          </div>
          <form className="ns-inline-form" onSubmit={event => { event.preventDefault(); applyAi(answerFromNotes(aiPrompt, activeSelection())); }}>
            <input value={aiPrompt} maxLength={200} placeholder="Ask the selected notes a question" aria-label="Ask the selected notes" onChange={event => setAiPrompt(event.target.value)} />
            <button type="submit" className="ns-btn" disabled={!aiPrompt.trim()}>Answer</button>
          </form>
          {aiOutput && <div className="ns-ai-output">
            <pre>{aiText(aiOutput)}</pre>
            {aiOutput.ok && <>
              <div className="ns-ai-apply">
                <button type="button" className="ns-btn" onClick={() => insertAi(aiText(aiOutput), 'cursor')}>Insert at cursor</button>
                <button type="button" className="ns-btn" onClick={() => insertAi(aiText(aiOutput), 'append')}>Append to note</button>
                {replaceConfirm
                  ? <span className="ns-ai-confirm"><small>Replace all note text? The current text is saved in history first.</small>
                    <button type="button" className="ns-btn" onClick={() => insertAi(aiText(aiOutput), 'replace')}>Yes, replace</button>
                    <button type="button" className="ns-link" onClick={() => setReplaceConfirm(false)}>Cancel</button></span>
                  : <button type="button" className="ns-btn" onClick={() => setReplaceConfirm(true)}>Replace note…</button>}
              </div>
              <small>Nothing changes until you choose an action.</small>
            </>}
            {!aiOutput.ok && <small>{aiOutput.error}</small>}
          </div>}
        </section>}
        {panel === 'write' && <div className={'ns-editor ns-mode-' + mode}>
          {mode !== 'preview' && <textarea ref={editor} value={draft.text} aria-label="Note text" placeholder="Write a note. Markdown and [[wiki links]] work here."
            onChange={event => update({ text: event.target.value })} onBlur={event => { cursor.current = event.target.selectionStart; flush(); }} onKeyDown={onKeyDown} spellCheck="true" />}
          {mode !== 'edit' && <div className="ns-preview" ref={preview} dangerouslySetInnerHTML={previewMarkup} />}
        </div>}
        {panel === 'write' && mode !== 'preview' && <div className="ns-toolbar" role="toolbar" aria-label="Formatting">
          <button type="button" onClick={() => prefixLines(editor.current, '# ')}>H1</button>
          <button type="button" onClick={() => prefixLines(editor.current, '## ')}>H2</button>
          <button type="button" aria-label="Bold" onClick={() => wrapSelection(editor.current, '**')}><b>B</b></button>
          <button type="button" aria-label="Italic" onClick={() => wrapSelection(editor.current, '*')}><i>I</i></button>
          <button type="button" onClick={() => wrapSelection(editor.current, '`')}>Code</button>
          <button type="button" onClick={() => prefixLines(editor.current, '- ')}>List</button>
          <button type="button" onClick={() => prefixLines(editor.current, '- [ ] ')}>Task</button>
          <button type="button" onClick={() => wrapSelection(editor.current, '[[', ']]')}>Wiki link</button>
          <button type="button" onClick={linkNote}>Link note…</button>
          <button type="button" className="ns-save-now" onClick={flush}>Save now</button>
        </div>}
        <footer className="ns-foot">
          <button type="button" className="ns-link" onClick={() => setConfirmRemove(true)}>Remove note</button>
          <small>Ctrl/⌘ S save · B bold · I italic · K link · E code</small>
          {undoPlan?.changes && panel !== 'bulk' && <button type="button" className="ns-btn" onClick={undoBulk}>Undo last bulk change</button>}
        </footer>
        {confirmRemove && <div className="ns-confirm" role="alertdialog" aria-label="Remove note">
          <p>Remove “{draft.title || 'Untitled note'}”? This deletes the note and cannot restore it without a backup.</p>
          <button type="button" className="ns-btn" onClick={removeNote}>Remove note</button>
          <button type="button" className="ns-link" onClick={() => setConfirmRemove(false)}>Cancel</button>
        </div>}
      </section>}
    </div>
  </div>;
}

function FolderNode({ node, onPick }) {
  return <div className="ns-folder" style={{ paddingLeft: node.depth * 10 }}>
    <button type="button" onClick={() => onPick(node)}>{node.name} <span>{node.count}</span></button>
    {node.children.map(child => <FolderNode key={child.path} node={child} onPick={onPick} />)}
  </div>;
}

function ComparePanes({ left = '', right = '' }) {
  const rows = diffLines(left, right);
  const summary = diffSummary(rows);
  const leftRows = rows.filter(row => row.type !== 'add');
  const rightRows = rows.filter(row => row.type !== 'remove');
  return <div className="ns-compare">
    <p className="ns-muted">{summary.added} added · {summary.removed} removed</p>
    <div className="ns-compare-grid">
      <div><strong>Left</strong><ol>{leftRows.map((row, index) => <li key={index} data-type={row.type}><span>{row.text || ' '}</span></li>)}</ol></div>
      <div><strong>Right</strong><ol>{rightRows.map((row, index) => <li key={index} data-type={row.type}><span>{row.text || ' '}</span></li>)}</ol></div>
    </div>
  </div>;
}

function Graph({ data, activeId, onPick }) {
  const width = 620;
  const height = 360;
  const centerX = width / 2;
  const centerY = height / 2;
  const radius = Math.min(width, height) / 2 - 52;
  const positions = new Map(data.nodes.map((node, index) => {
    const angle = (index / Math.max(1, data.nodes.length)) * Math.PI * 2 - Math.PI / 2;
    return [node.id, { x: centerX + Math.cos(angle) * radius, y: centerY + Math.sin(angle) * radius }];
  }));
  if (!data.nodes.length) return <p className="ns-muted">No notes to draw.</p>;
  return <div className="ns-graph">
    <svg viewBox={'0 0 ' + width + ' ' + height} role="img" aria-label={'Graph of ' + data.nodes.length + ' notes and ' + data.links.length + ' links'}>
      {data.links.map((link, index) => {
        const a = positions.get(link.source);
        const b = positions.get(link.target);
        return a && b ? <line key={index} x1={a.x} y1={a.y} x2={b.x} y2={b.y} /> : null;
      })}
      {data.nodes.map(node => {
        const point = positions.get(node.id);
        return <g key={node.id} role="button" tabIndex={0} aria-label={node.label + ' (' + node.degree + ' links)'}
          className={node.id === activeId ? 'is-active' : ''} onClick={() => onPick(node.id)}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPick(node.id); } }}>
          <circle cx={point.x} cy={point.y} r={7 + Math.min(9, node.degree * 2)} />
          <text x={point.x} y={point.y - 14} textAnchor="middle">{node.label.slice(0, 22)}</text>
        </g>;
      })}
    </svg>
    <ul className="ns-graph-legend">{data.nodes.slice(0, 12).map(node => <li key={node.id}>{node.label} <small>{node.degree} links</small></li>)}</ul>
  </div>;
}

function BulkPanel({ all, selected, undoPlan, onApply, onUndo }) {
  const [action, setAction] = useState('move');
  const [folder, setFolder] = useState('');
  const [tags, setTags] = useState('');
  const [plan, setPlan] = useState(null);
  useEffect(() => { setPlan(null); }, [selected, folder, tags, all]);
  function preview() {
    setPlan(bulkPlan(all, { ids: [...selected], action, folder, tags }));
  }
  return <section className="ns-panel">
    <h3>Bulk organization</h3>
    <p className="ns-muted">{selected.size} notes selected. Preview the exact changes before you apply them.</p>
    <div className="ns-inline-form">
      <select value={action} aria-label="Bulk action" onChange={event => { setAction(event.target.value); setPlan(null); }}>
        <option value="move">Move to folder</option>
        <option value="tag">Add tags</option>
        <option value="delete">Delete notes</option>
      </select>
      {action === 'move' && <input value={folder} placeholder="Biology / Cells" aria-label="Target folder" onChange={event => setFolder(event.target.value)} />}
      {action === 'tag' && <input value={tags} placeholder="exam, revision" aria-label="Tags to add" onChange={event => setTags(event.target.value)} />}
      <button type="button" className="ns-btn" onClick={preview} disabled={!selected.size}>Preview</button>
    </div>
    {plan && !plan.ok && <p className="ns-muted">{plan.error}</p>}
    {plan?.ok && <div className="ns-bulk-preview">
      <strong>{plan.count} notes · {plan.action}</strong>
      <ul>{plan.changes.map(change => <li key={change.id}><span>{change.title}</span>
        <small>{change.after.removed ? 'Will be deleted' : plan.action === 'move' ? (change.before.folder || 'No folder') + ' → ' + change.after.folder : 'Tags → ' + change.after.tags.join(', ')}</small></li>)}</ul>
      <button type="button" className="ns-btn ns-danger" onClick={() => { onApply(plan); setPlan(null); }}>Apply {plan.count} changes</button>
    </div>}
    {undoPlan?.changes && <button type="button" className="ns-btn" onClick={onUndo}>Undo last bulk change</button>}
  </section>;
}

export function openNoteStudio(workspace, options) {
  const root = createRoot(workspace);
  root.render(<NoteStudio {...options} />);
  return () => root.unmount();
}
