import React, { useEffect, useRef, useState } from 'react';
import { addMemory, clearMemories, deleteMemory, listMemories, memoryEnabled, setMemoryEnabled, updateMemory } from './memory.js';

// Memory settings: inspect, add, edit, disable and delete memories. Everything
// stays in this browser and only explicit user requests are stored.
export function MemoryControl({ notify }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(() => listMemories());
  const [enabled, setEnabled] = useState(() => memoryEnabled());
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState('');
  const dialog = useRef(null);

  function refresh() {
    setItems(listMemories());
    setEnabled(memoryEnabled());
  }

  useEffect(() => {
    if (!open) return undefined;
    refresh();
    const onChange = () => refresh();
    window.addEventListener('orbit-memory-change', onChange);
    window.addEventListener('storage', onChange);
    dialog.current?.focus();
    const onKey = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('orbit-memory-change', onChange);
      window.removeEventListener('storage', onChange);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function changed() {
    refresh();
    window.dispatchEvent(new Event('orbit-memory-change'));
  }

  function add(event) {
    event.preventDefault();
    const result = addMemory(draft);
    if (!result.ok) { setNote(result.error); return; }
    setDraft('');
    setNote(result.duplicate ? 'That memory already exists.' : 'Memory saved on this device.');
    changed();
  }

  function saveEdit(id) {
    const result = updateMemory(id, editing.text);
    if (!result.ok) { setNote(result.error); return; }
    setEditing(null);
    setNote('Memory updated.');
    changed();
  }

  function remove(id) {
    if (!deleteMemory(id)) { setNote('That memory was already removed.'); return; }
    setNote('Memory deleted.');
    changed();
  }

  function clearAll() {
    if (!items.length) return;
    if (typeof window.confirm === 'function' && !window.confirm('Delete all saved memories on this device?')) return;
    clearMemories();
    setNote('All memories deleted.');
    changed();
  }

  return <>
    <button type="button" className="orbit-memory-open" onClick={() => setOpen(true)} aria-haspopup="dialog">
      Memory{items.length ? ' · ' + items.length : ''}
    </button>
    {open && <div className="orbit-memory-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="orbit-memory" role="dialog" aria-modal="true" aria-label="Memory settings" tabIndex={-1} ref={dialog}>
        <header>
          <div><strong>Memory</strong><small>Stored only in this browser</small></div>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close memory settings">×</button>
        </header>
        <label className="orbit-memory-toggle">
          <input type="checkbox" checked={enabled} onChange={event => {
            setEnabled(setMemoryEnabled(event.target.checked));
            setNote(event.target.checked ? 'Memory is on. Orbit uses saved items only when relevant.' : 'Memory is off. Saved items are kept but not used.');
            changed();
          }} />
          <span>Use saved memories when relevant</span>
        </label>
        <p className="orbit-memory-hint">Say “Remember that …” in chat, or add an item here. Passwords, tokens, card numbers and other credentials are never stored and memories are never sent to external AI providers.</p>
        {enabled && <form className="orbit-memory-add" onSubmit={add}>
          <input value={draft} onChange={event => setDraft(event.target.value)} maxLength={260}
            placeholder="e.g. I prefer concise answers with examples" aria-label="New memory" />
          <button type="submit" disabled={!draft.trim()}>Add</button>
        </form>}
        {note && <p className="orbit-memory-note" role="status">{note}</p>}
        <div className="orbit-memory-list">
          {!items.length && <p className="orbit-memory-empty">No memories yet.</p>}
          {items.map(item => <article key={item.id} className="orbit-memory-item">
            {editing?.id === item.id ? <>
              <input value={editing.text} maxLength={260} aria-label="Edit memory"
                onChange={event => setEditing({ id: item.id, text: event.target.value })} />
              <div>
                <button type="button" onClick={() => saveEdit(item.id)} disabled={!editing.text.trim()}>Save</button>
                <button type="button" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </> : <>
              <p><span className="orbit-memory-type">{item.type}</span>{item.text}</p>
              <div>
                <button type="button" onClick={() => { setEditing({ id: item.id, text: item.text }); setNote(''); }}>Edit</button>
                <button type="button" onClick={() => remove(item.id)}>Delete</button>
              </div>
            </>}
          </article>)}
        </div>
        <footer>
          <span>{items.length} saved {items.length === 1 ? 'memory' : 'memories'}</span>
          <button type="button" onClick={clearAll} disabled={!items.length}>Delete all</button>
        </footer>
      </section>
    </div>}
  </>;
}
