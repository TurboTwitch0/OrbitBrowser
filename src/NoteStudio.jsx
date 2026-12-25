import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadAnswerNotes, saveAnswerNotes } from './notes.js';
import { NOTE_TEMPLATES, templateById, normalizeFolder, parseTags, formatTags, noteToMarkdown, exportNotesJson, importNotesJson } from './note-tools.js';
import { renderMarkdown } from './turbo-chat-tools.js';
import {
  folderTree, noteFolderPath, parseWikiLinks, resolveWikiLink, backlinks, relatedNotes, graphData,
  tableOfContents, duplicateGroups, bulkPlan, bulkUndoPlan, applyBulkPlan, addCitation, formatCitation,
  revisionList, restoreRevision, diffLines, diffSummary, saveNoteWithHistory, answerFromNotes,
  summarizeNotes, extractTasksFromNotes, studyGuideFromNotes, combineNotes, searchableNotes,
} from './note-system.js';
import './note-studio.css';

// Local-first note studio. It never sends note text to a model, and AI text is
// only shown in a preview until the user inserts, appends or replaces it.

const formatTime = value => value ? new Date(value).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Unknown time';
const words = text => String(text || '').split(/\s+/).filter(Boolean).length;
const emptyDraft = note => ({ title: note.title, text: note.text, folder: noteFolderPath(note), tags: formatTags(note.tags), sources: [...(note.sources || [])] });

function previewHtml(text) {
  return renderMarkdown(String(text || '').replace(/\[\[([^\]|]{1,120})(?:\|([^\]]{1,120}))?\]\]/g,
    (_, target, label) => '**' + (label || target) + '**'));
}

function wrapSelection(area, before, after = before) {
  const start = area.selectionStart;
  const end = area.selectionEnd;
  const selected = area.value.slice(start, end);
  area.value = area.value.slice(0, start) + before + selected + after + area.value.slice(end);
  area.selectionStart = start + before.length;
  area.selectionEnd = end + before.length;
  area.dispatchEvent(new Event('input', { bubbles: true }));
  area.focus();
}

function prefixLines(area, prefix) {
  const start = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
  const end = area.value.indexOf('\n', area.selectionEnd);
  const stop = end === -1 ? area.value.length : end;
  const block = area.value.slice(start, stop).split('\n').map(line => prefix + line.replace(/^(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|#{1,6}\s+|\d+[.)]\s+)/, '')).join('\n');
  area.value = area.value.slice(0, start) + block + area.value.slice(stop);
  area.setSelectionRange(start, start + block.length);
  area.dispatchEvent(new Event('input', { bubbles: true }));
  area.focus();
}

export function NoteStudio({ noteId, spaceId, onUpdated, onRemoved, onOpenSource, notify }) {
  const [all, setAll] = useState(() => loadAnswerNotes());
  const [currentId, setCurrentId] = useState(noteId);
  const [draft, setDraft] = useState(() => {
    const note = loadAnswerNotes().find(item => item.id === noteId);
    return note ? emptyDraft(note) : { title: '', text: '', folder: '', tags: '', sources: [] };
  });
  const baseline = useRef(null);
  const [saveState, setSaveState] = useState('saved');
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState('split');
  const [panel, setPanel] = useState('info');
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
  const latest = useRef({});
  const saveTimer = useRef(0);
  const dirty = useRef(false);
  const lastSaveAt = useRef(0);
  // The baseline is the saved version this editor loaded, used for conflicts.
  useEffect(() => {
    const initial = loadAnswerNotes().find(item => item.id === noteId);
    if (initial) baseline.current = { text: initial.text, title: initial.title };
  }, []);

  const note = all.find(item => item.id === currentId) || null;
  const notes = useMemo(() => searchableNotes(all, query), [all, query]);
  const tree = useMemo(() => folderTree(all), [all]);
  const toc = useMemo(() => tableOfContents(draft.text), [draft.text]);
  const revisions = useMemo(() => note ? revisionList(note.id) : [], [note, all, panel]);
  const wiki = useMemo(() => parseWikiLinks(draft.text), [draft.text]);
  const related = useMemo(() => note ? relatedNotes(note, all) : [], [note, all]);
  const back = useMemo(() => note ? backlinks(note, all) : [], [note, all]);
  const graph = useMemo(() => graphData(all), [all]);
  const duplicates = useMemo(() => duplicateGroups(all), [all]);
  latest.current = { draft, currentId, note };

  function markDirty() {
    dirty.current = true;
    setSaveState('dirty');
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => persist(), 600);
  }

  function currentNote() {
    return all.find(item => item.id === latest.current.currentId) || null;
  }

  function persist({ force = false, reason = 'autosave' } = {}) {
    clearTimeout(saveTimer.current);
    const active = currentNote();
    const values = latest.current.draft;
    if (!active) return { ok: false };
    // Update the loaded object in place so the save check can compare it with
    // the stored copy and spot a real edit from another window.
    const next = active;
    next.title = values.title.trim().slice(0, 72) || 'Untitled note';
    next.text = values.text.slice(0, 20000);
    next.folder = normalizeFolder(values.folder);
    next.tags = parseTags(values.tags);
    next.sources = values.sources.slice(0, 8);
    next.searchText = [next.title, next.text, ...next.tags, next.folder].filter(Boolean).join('\n');
    let result;
    // Keep the same object that loadAnswerNotes made: saveAnswerNotes uses it
    // to detect edits from another window.
    next.updatedAt = Date.now();
    if (force) {
      // The user chose to keep theirs. The external version is saved first.
      result = saveNoteWithHistory(next, { baseline: null, force: true, reason: 'before overwrite' });
    } else {
      result = saveNoteWithHistory(next, { baseline: baseline.current, reason });
    }
    if (!result.ok) {
      setSaveState(result.conflict ? 'conflict' : 'error');
      setMessage(result.conflict ? result.error : result.error || 'Changes could not be saved. Keep the text and try Export.');
      return result;
    }
    dirty.current = false;
    lastSaveAt.current = Date.now();
    setSaveState('saved');
    setMessage('');
    baseline.current = { text: next.text, title: next.title };
    setAll(items => items.map(item => item.id === next.id ? next : item));
    onUpdated?.(next);
    return result;
  }

  function flush() {
    if (dirty.current) persist();
  }
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    window.addEventListener('pagehide', () => flushRef.current());
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushRef.current(); });
    return () => clearTimeout(saveTimer.current);
  }, []);

  // Another window changed storage: reload clean notes, or warn if this tab is dirty.
  useEffect(() => {
    const sync = event => {
      if (event.key !== 'orbit.answer-notes.v1' && event.key !== null) return;
      const fresh = loadAnswerNotes();
      const active = fresh.find(item => item.id === latest.current.currentId);
      // Ignore this tab's own write: the values still match what we saved.
      if (!active || (baseline.current && active.text === baseline.current.text && active.title === baseline.current.title)) {
        setAll(fresh);
        return;
      }
      if (dirty.current) {
        setSaveState('conflict');
        setMessage('Another window changed your notes. Reload or keep your version.');
        return;
      }
      setAll(fresh);
      setDraft(emptyDraft(active));
      baseline.current = { text: active.text, title: active.title };
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  function openNote(id) {
    if (id === currentId) return;
    if (dirty.current) {
      const saved = persist({ reason: 'note switch' });
      if (!saved.ok) { setMessage('Save or export this note before you open another one.'); return; }
    }
    const target = loadAnswerNotes().find(item => item.id === id) || all.find(item => item.id === id);
    if (!target) return;
    const fresh = loadAnswerNotes();
    setAll(fresh);
    const loaded = fresh.find(item => item.id === id) || target;
    setCurrentId(id);
    setDraft(emptyDraft(loaded));
    baseline.current = { text: loaded.text, title: loaded.title };
    setSelected(current => { const next = new Set(current); next.add(id); return next; });
    setSaveState('saved');
    setMessage('');
    setPanel('info');
    setAiOutput(null);
  }

  function createNote(templateId) {
    flush();
    const template = templateById(templateId);
    const time = Date.now();
    const id = 'note-' + crypto.randomUUID();
    const created = { id, spaceId: spaceId || currentNote()?.spaceId || 'home', category: 'answer-note', origin: 'user',
      title: template.title || 'Untitled note', text: template.body, folder: '', tags: [], sources: [], tasks: [],
      createdAt: time, updatedAt: time, url: 'orbit://' + (spaceId || 'home') + '/' + id };
    if (!saveAnswerNotes([created]).ok) { setMessage('This note could not be saved. Check browser storage.'); return; }
    const fresh = loadAnswerNotes();
    setAll(fresh);
    setCurrentId(id);
    setDraft(emptyDraft(created));
    baseline.current = { text: created.text, title: created.title };
    setMode('split');
    setSaveState('saved');
    onUpdated?.(created);
    notify?.('New note from ' + template.label + '.');
  }

  function removeNote() {
    const active = currentNote();
    if (!active) return;
    const saved = saveAnswerNotes([], [active]);
    if (!saved.ok) { setMessage(saved.error); return; }
    const fresh = loadAnswerNotes();
    setAll(fresh);
    setConfirmRemove(false);
    setMessage('Note removed.');
    onRemoved?.(active.id);
    if (fresh[0]) openNote(fresh[0].id);
  }

  function update(patch) {
    setDraft(current => ({ ...current, ...patch }));
    setAiOutput(null);
    markDirty();
  }

  function restore(rev) {
    const active = currentNote();
    if (!active || !rev) return;
    const restored = restoreRevision(active, rev);
    if (!restored.ok) { setMessage('That revision could not be restored.'); return; }
    setDraft(emptyDraft(restored.note));
    setRevisionPick(null);
    setMessage('Restored the version from ' + formatTime(rev.at) + '. The previous text is saved in history.');
    markDirty();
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
    try { download('orbit-notes.json', exportNotesJson(loadAnswerNotes()), 'application/json'); notify?.('Notes exported as JSON.'); }
    catch { setMessage('Could not export notes in this browser.'); }
  }

  async function importFile(file) {
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) { setMessage('Keep the notes file under 16 MB.'); return; }
    let result;
    try { result = importNotesJson(await file.text(), { targetSpaceId: spaceId || 'home', existing: loadAnswerNotes() }); }
    catch { result = { ok: false, error: 'That notes file could not be read.' }; }
    if (!result.ok) { setMessage(result.error); return; }
    if (!result.added.length) { setMessage('No new notes were found. ' + result.skipped + ' skipped.'); return; }
    if (!saveAnswerNotes(result.added).ok) { setMessage('The imported notes could not be saved. Check storage.'); return; }
    setAll(loadAnswerNotes());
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
  }

  function insertAi(text, where) {
    const current = draft.text;
    if (where === 'replace') {
      update({ text });
      setReplaceConfirm(false);
    } else if (where === 'append') {
      update({ text: current.trimEnd() + '\n\n' + text });
    } else {
      const area = editor.current;
      const at = area ? area.selectionStart : current.length;
      update({ text: current.slice(0, at) + text + current.slice(at) });
    }
    setAiOutput(null);
    notify?.('AI text added. Your original text is kept in history.');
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
    setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function applyBulk(plan) {
    const applied = applyBulkPlan(all, plan);
    if (!applied.ok) { setMessage(applied.error); return; }
    const saved = saveAnswerNotes(applied.updated, applied.removed);
    if (!saved.ok) { setMessage(saved.error); return; }
    const undo = bulkUndoPlan(all, plan);
    const fresh = loadAnswerNotes();
    setAll(fresh);
    setUndoPlan(undo);
    setMessage('Changed ' + plan.count + ' notes. Undo is available until you close this note.');
    const active = fresh.find(item => item.id === currentId);
    if (active) { setDraft(emptyDraft(active)); baseline.current = { text: active.text, title: active.title }; }
    else if (fresh[0]) openNote(fresh[0].id);
  }

  function undoBulk() {
    if (!undoPlan) return;
    const restored = undoPlan.changes.map(change => change.restore || all.find(item => item.id === change.id)).filter(Boolean);
    const applied = applyBulkPlan(all, undoPlan);
    if (!applied.ok) { setMessage(applied.error); return; }
    // Restored notes are copies so the saved-record check accepts them.
    const copies = [
      ...applied.updated.map(item => ({ ...item })),
      ...restored.filter(item => !all.some(current => current.id === item.id)).map(item => ({ ...item })),
    ];
    const saved = saveAnswerNotes(copies, applied.removed.filter(item => !restored.some(row => row.id === item.id)));
    if (!saved.ok) { setMessage(saved.error); return; }
    setAll(loadAnswerNotes());
    setUndoPlan(null);
    setMessage('Undo complete. Every changed field is back.');
  }

  // Preview headings need the ids the table of contents links to.
  useEffect(() => {
    if (!preview.current) return;
    const headings = [...preview.current.querySelectorAll('h1, h2, h3, h4')];
    headings.forEach((heading, index) => { if (toc[index]) heading.id = toc[index].id; });
  }, [draft.text, mode, panel, toc]);

  function onKeyDown(event) {
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === 's') { event.preventDefault(); persist(); return; }
    if (meta && event.key.toLowerCase() === 'b') { event.preventDefault(); wrapSelection(event.target, '**'); return; }
    if (meta && event.key.toLowerCase() === 'i') { event.preventDefault(); wrapSelection(event.target, '*'); return; }
    if (meta && event.key.toLowerCase() === 'k') { event.preventDefault(); const url = window.prompt('Link address (https://…)'); if (url) wrapSelection(event.target, '[', '](' + url + ')'); return; }
    if (meta && event.key.toLowerCase() === 'e') { event.preventDefault(); wrapSelection(event.target, '`'); return; }
    if (event.key === 'Tab') {
      event.preventDefault();
      const area = event.target;
      const start = area.selectionStart;
      area.value = area.value.slice(0, start) + '  ' + area.value.slice(area.selectionEnd);
      area.selectionStart = area.selectionEnd = start + 2;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    // Keep lists going on Enter.
    if (event.key === 'Enter' && !event.shiftKey) {
      const area = event.target;
      const lineStart = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
      const line = area.value.slice(lineStart, area.selectionStart);
      const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
      if (match) {
        event.preventDefault();
        const bullet = /^\d/.test(match[2]) ? (Number(match[2]) + 1) + '. ' : match[2] + ' ';
        const insert = '\n' + (match[3].trim() ? match[1] + bullet : '');
        area.setRangeText(insert, area.selectionStart, area.selectionEnd, 'end');
        area.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }

  const saveLabel = saveState === 'saved' ? 'Saved on this device' : saveState === 'saving' ? 'Saving…' : saveState === 'dirty' ? 'Unsaved changes' : saveState === 'conflict' ? 'Changed in another window' : 'Not saved';

  return <div className="note-studio">
    <header className="ns-head">
      <div><small>Notes studio · {spaceId || note?.spaceId || 'home'}</small><strong>{draft.title || 'Untitled note'}</strong></div>
      <div className="ns-head-actions">
        <span className="ns-save" data-state={saveState} role="status">{saveLabel}</span>
        <button type="button" className="ns-btn" onClick={() => exportMarkdown()}>Export .md</button>
        <button type="button" className="ns-btn" onClick={exportAll}>Export all</button>
        <label className="ns-btn ns-file">Import<input type="file" accept=".json,application/json" onChange={event => importFile(event.target.files?.[0])} /></label>
      </div>
    </header>
    {message && <p className="ns-message" role="status">{message}
      {saveState === 'conflict' && <>
        <button type="button" className="ns-link" onClick={() => { const fresh = loadAnswerNotes().find(item => item.id === currentId); if (fresh) { setAll(loadAnswerNotes()); setDraft(emptyDraft(fresh)); baseline.current = { text: fresh.text, title: fresh.title }; dirty.current = false; setSaveState('saved'); setMessage('Reloaded the saved note.'); } }}>Reload saved note</button>
        <button type="button" className="ns-link" onClick={() => persist({ force: true })}>Keep my version</button>
      </>}
    </p>}
    <div className="ns-body">
      <aside className="ns-side" aria-label="Notes and folders">
        <input className="ns-search" value={query} placeholder="Search notes" aria-label="Search notes" onChange={event => setQuery(event.target.value)} />
        <div className="ns-folders">
          {tree.length ? tree.map(node => <FolderNode key={node.path} node={node} onPick={folder => { setPanel('bulk'); setMessage('Bulk move target: ' + folder.path); }} />) : <small>No folders yet.</small>}
        </div>
        <ul className="ns-list">
          {notes.map(item => <li key={item.id} data-active={item.id === currentId ? 'true' : undefined}>
            <input type="checkbox" checked={selected.has(item.id)} aria-label={'Select ' + item.title} onChange={() => toggleSelected(item.id)} />
            <button type="button" onClick={() => openNote(item.id)}>
              <strong>{item.title}</strong>
              <small>{noteFolderPath(item) || 'No folder'} · {words(item.text)} words</small>
            </button>
          </li>)}
          {!notes.length && <li className="ns-empty">No notes match “{query}”.</li>}
        </ul>
        <div className="ns-new">
          <select aria-label="Template for a new note" defaultValue="blank" id="ns-template">
            {NOTE_TEMPLATES.map(template => <option key={template.id} value={template.id}>{template.label}</option>)}
          </select>
          <button type="button" className="ns-btn" onClick={() => createNote(document.getElementById('ns-template')?.value || 'blank')}>New note</button>
        </div>
      </aside>
      <main className="ns-main">
        <div className="ns-title-row">
          <input className="ns-title" value={draft.title} maxLength={72} aria-label="Note title" onChange={event => update({ title: event.target.value })} onBlur={() => flush()} />
          <div className="ns-modes" role="group" aria-label="Editor mode">
            {['edit', 'split', 'preview'].map(value => <button type="button" key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{value === 'edit' ? 'Edit' : value === 'split' ? 'Split' : 'Preview'}</button>)}
          </div>
        </div>
        <div className="ns-meta">
          <label>Folder<input value={draft.folder} maxLength={80} placeholder="Biology / Cells" onChange={event => update({ folder: event.target.value })} onBlur={() => flush()} /></label>
          <label>Tags<input value={draft.tags} maxLength={160} placeholder="revision, exam" onChange={event => update({ tags: event.target.value })} onBlur={() => flush()} /></label>
          <span>{words(draft.text)} words · {draft.text.length} characters</span>
        </div>
        <div className="ns-tabs" role="tablist" aria-label="Note tools">
          {[['info', 'Links'], ['history', 'History'], ['compare', 'Compare'], ['graph', 'Graph'], ['duplicates', 'Duplicates'], ['bulk', 'Bulk'], ['ai', 'Turbo AI']].map(([key, label]) =>
            <button type="button" key={key} role="tab" aria-selected={panel === key} onClick={() => setPanel(key)}>{label}</button>)}
        </div>
        {panel === 'info' && <section className="ns-panel">
          <div className="ns-toc"><strong>Contents</strong>{toc.length ? <ol>{toc.map(row => <li key={row.id} style={{ paddingLeft: (row.level - 1) * 12 }}><a href={'#' + row.id} onClick={event => { event.preventDefault(); const target = preview.current?.querySelector('#' + row.id); target?.scrollIntoView({ block: 'center' }); }}>{row.text}</a></li>)}</ol> : <small>Add # headings to build a table of contents.</small>}</div>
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
            <small>Attachments: this version keeps links and citations only. Binary files are not stored.</small>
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
              <label>Left<select defaultValue="current" onChange={event => setComparePair(pair => ({ ...(pair || {}), left: event.target.value }))}>
                <option value="current">Current note</option>
                {revisions.map((rev, index) => <option key={rev.at} value={index}>{formatTime(rev.at)}</option>)}
              </select></label>
              <label>Right<select defaultValue="0" onChange={event => setComparePair(pair => ({ ...(pair || { left: 'current' }), right: event.target.value }))}>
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
        {panel === 'info' && <div className={'ns-editor ns-mode-' + mode}>
          {mode !== 'preview' && <textarea ref={editor} value={draft.text} aria-label="Note text" placeholder="Write a note. Markdown and [[wiki links]] work here."
            onChange={event => update({ text: event.target.value })} onBlur={() => flush()} onKeyDown={onKeyDown} spellCheck="true" />}
          {mode !== 'edit' && <div className="ns-preview" ref={preview} dangerouslySetInnerHTML={{ __html: previewHtml(draft.text || 'Nothing to preview yet.') }} />}
        </div>}
        {panel === 'info' && <div className="ns-toolbar" role="toolbar" aria-label="Formatting">
          <button type="button" onClick={() => prefixLines(editor.current, '# ')}>H1</button>
          <button type="button" onClick={() => prefixLines(editor.current, '## ')}>H2</button>
          <button type="button" aria-label="Bold" onClick={() => wrapSelection(editor.current, '**')}><b>B</b></button>
          <button type="button" aria-label="Italic" onClick={() => wrapSelection(editor.current, '*')}><i>I</i></button>
          <button type="button" onClick={() => wrapSelection(editor.current, '`')}>Code</button>
          <button type="button" onClick={() => prefixLines(editor.current, '- ')}>List</button>
          <button type="button" onClick={() => prefixLines(editor.current, '- [ ] ')}>Task</button>
          <button type="button" onClick={() => wrapSelection(editor.current, '[[', ']]')}>Wiki link</button>
          <button type="button" onClick={() => { const target = window.prompt('Note title to link'); if (target) wrapSelection(editor.current, '[[', ']]'); }}>Link note…</button>
          <button type="button" className="ns-save-now" onClick={() => persist()}>Save now</button>
        </div>}
        <footer className="ns-foot">
          <button type="button" className="ns-link" onClick={() => setConfirmRemove(true)}>Remove note</button>
          <small>Shortcuts: Ctrl/⌘ S save · B bold · I italic · K link · E code</small>
          {undoPlan?.changes && <button type="button" className="ns-btn" onClick={undoBulk}>Undo last bulk change</button>}
        </footer>
        {confirmRemove && <div className="ns-confirm" role="alertdialog" aria-label="Remove note">
          <p>Remove “{draft.title || 'Untitled note'}”? This deletes the note and cannot restore it without a backup.</p>
          <button type="button" className="ns-btn" onClick={removeNote}>Remove note</button>
          <button type="button" className="ns-link" onClick={() => setConfirmRemove(false)}>Cancel</button>
        </div>}
      </main>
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
      <button type="button" className="ns-btn ns-danger" onClick={() => onApply(plan)}>Apply {plan.count} changes</button>
    </div>}
    {undoPlan?.changes && <button type="button" className="ns-btn" onClick={onUndo}>Undo last bulk change</button>}
  </section>;
}

export function openNoteStudio(workspace, options) {
  const root = createRoot(workspace);
  root.render(<NoteStudio {...options} />);
  return () => root.unmount();
}
