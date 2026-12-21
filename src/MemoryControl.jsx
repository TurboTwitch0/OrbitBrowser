import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addMemory, clearMemories, deleteMemory, exportMemories, importMemories, listMemories, memoryEnabled, memoryStats, searchMemories, setMemoryEnabled, toggleMemoryPin, updateMemory } from './memory.js';

// Memory settings: inspect, search, add, edit, pin, disable and delete memories.
// Everything stays in this browser and only explicit user requests are stored.
export function MemoryControl({ notify }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(() => listMemories());
  const [enabled, setEnabled] = useState(() => memoryEnabled());
  const [draft, setDraft] = useState('');
  const [expiry, setExpiry] = useState('');
  const [editing, setEditing] = useState(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const dialog = useRef(null);
  const opener = useRef(null);
  const importer = useRef(null);

  function refresh() {
    const saved = listMemories();
    setItems(saved);
    setTypeFilter(type => saved.some(item => item.type === type) ? type : 'all');
    setEnabled(memoryEnabled());
  }

  // Closing must give the keyboard back to the button that opened the dialog.
  function close() {
    dialog.current?.close();
    setOpen(false);
    setNote('');
    setEditing(null);
    setDraft('');
    setExpiry('');
    setQuery('');
    setTypeFilter('all');
    setConfirming(false);
    requestAnimationFrame(() => opener.current?.focus());
  }

  useEffect(() => {
    const onChange = event => {
      if (!event.key || event.key.startsWith('orbit.memory')) refresh();
    };
    window.addEventListener('orbit-memory-change', onChange);
    window.addEventListener('storage', onChange);
    return () => {
      window.removeEventListener('orbit-memory-change', onChange);
      window.removeEventListener('storage', onChange);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    refresh();
    dialog.current.showModal();
    // A modal dialog keeps the keyboard inside it, and Escape closes it.
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab') return;
      const box = dialog.current;
      if (!box) return;
      const stops = Array.from(box.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'))
        .filter(node => !node.disabled && node.offsetParent !== null);
      if (!stops.length) return;
      const outside = !box.contains(document.activeElement);
      if (event.shiftKey && (outside || document.activeElement === stops[0])) {
        event.preventDefault();
        stops[stops.length - 1].focus();
      } else if (!event.shiftKey && (outside || document.activeElement === stops[stops.length - 1])) {
        event.preventDefault();
        stops[0].focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);

  function changed() {
    window.dispatchEvent(new Event('orbit-memory-change'));
  }

  function add(event) {
    event.preventDefault();
    const result = addMemory(draft, expiry ? { expiresInDays: Number(expiry) } : {});
    if (!result.ok) { setNote(result.error); return; }
    setDraft('');
    setExpiry('');
    setNote(result.duplicate ? 'That memory already exists.' : 'Memory saved on this device.');
    changed();
  }

  function download() {
    try {
      const blob = new Blob([exportMemories()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'orbit-memories.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote('Exported ' + items.length + (items.length === 1 ? ' memory.' : ' memories.'));
    } catch { setNote('Could not export memories in this browser.'); }
  }

  async function loadFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 200000) { setNote('Keep the import file under 200 KB.'); return; }
    let payload;
    try { payload = await file.text(); }
    catch { setNote('This file could not be read. Choose a readable JSON file.'); return; }
    const result = importMemories(payload);
    if (!result.ok) { setNote(result.error); return; }
    setNote('Imported ' + result.added + ' ' + (result.added === 1 ? 'memory' : 'memories') + (result.skipped ? ' · skipped ' + result.skipped : '') + '.');
    changed();
  }

  function saveEdit(id) {
    const result = updateMemory(id, editing.text);
    if (!result.ok) { setNote(result.error); return; }
    setEditing(null);
    setNote('Memory updated.');
    changed();
  }

  function pin(item) {
    const result = toggleMemoryPin(item.id);
    if (!result.ok) { setNote(result.error); return; }
    setNote(item.pinned ? 'Memory unpinned.' : 'Memory pinned. Pinned items get extra priority when relevant.');
    changed();
  }

  function remove(id) {
    if (!deleteMemory(id)) {
      setNote(listMemories().some(item => item.id === id) ? 'Could not delete this memory. Check site storage.' : 'That memory was already removed.');
      refresh();
      return;
    }
    setNote('Memory deleted.');
    changed();
  }

  // Ask inside the dialog. A browser confirm can be blocked and cannot be
  // styled or reached by a screen reader in the same way.
  function clearAll() {
    if (!items.length) return;
    setNote('');
    setConfirming(true);
  }

  function deleteAll() {
    setConfirming(false);
    if (!clearMemories()) { setNote('Could not delete all memories. Check site storage.'); return; }
    setEditing(null);
    setQuery('');
    setNote('All memories deleted.');
    changed();
  }

  const stats = useMemo(() => memoryStats(Date.now(), items), [items]);
  const visible = useMemo(() => open ? searchMemories({ query, type: typeFilter, items }) : [], [open, items, query, typeFilter]);
  const types = ['all', ...Object.keys(stats.types).sort((a, b) => stats.types[b] - stats.types[a])];
  const filtering = Boolean(query.trim()) || typeFilter !== 'all';

  return <>
    <button type="button" className="orbit-memory-open" onClick={() => setOpen(true)} aria-haspopup="dialog" ref={opener}>
      Memory{items.length ? ' · ' + items.length : ''}
    </button>
    {open && <dialog className="orbit-memory" aria-label="Memory settings" ref={dialog} onCancel={close}
      onMouseDown={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
      }}>
        <header>
          <div><strong>Memory</strong><small>Stored only in this browser · {stats.total} saved{stats.pinned ? ' · ' + stats.pinned + ' pinned' : ''}</small></div>
          <button type="button" onClick={close} aria-label="Close memory settings">×</button>
        </header>
        <div className="orbit-memory-body">
          <label className="orbit-memory-toggle">
            <input type="checkbox" checked={enabled} onChange={event => {
              if (!setMemoryEnabled(event.target.checked)) {
                setNote('Could not change this setting. Check site storage.');
                return;
              }
              setNote(event.target.checked ? 'Memory is on. Orbit uses saved items only when relevant.' : 'Memory is off. Saved items are kept but not used.');
              changed();
            }} />
            <span>Use saved memories when relevant</span>
          </label>
          <p className="orbit-memory-hint">Say “Remember that …” or add an item here. Only on-device AI uses these memories. Keep credentials and payment details out.</p>
          {enabled && <form className="orbit-memory-add" onSubmit={add}>
            <input value={draft} onChange={event => setDraft(event.target.value)} maxLength={260}
              placeholder="e.g. I prefer concise answers with examples" aria-label="New memory" />
            <select value={expiry} onChange={event => setExpiry(event.target.value)} aria-label="Memory expiry">
              <option value="">Keep</option><option value="7">7 days</option><option value="30">30 days</option><option value="365">1 year</option>
            </select>
            <button type="submit" disabled={!draft.trim()}>Add</button>
          </form>}
          {items.length > 0 && <div className="orbit-memory-controls">
            <input className="orbit-memory-search" value={query} onChange={event => setQuery(event.target.value)} type="search"
              placeholder="Search memories" aria-label="Search memories" maxLength={80} />
            <div className="orbit-memory-filters" role="group" aria-label="Filter memories by type">
              {types.map(type => <button key={type} type="button" className={typeFilter === type ? 'active' : ''}
                aria-pressed={typeFilter === type} onClick={() => setTypeFilter(type)}>
                {type === 'all' ? 'All' : type} {type === 'all' ? stats.total : stats.types[type]}
              </button>)}
            </div>
          </div>}
          <div className="orbit-memory-list">
            {!items.length && <p className="orbit-memory-empty">No memories yet.</p>}
            {items.length > 0 && !visible.length && <p className="orbit-memory-empty">No memories match this search.</p>}
            {visible.map(item => <article key={item.id} className={'orbit-memory-item' + (item.pinned ? ' orbit-memory-pinned' : '')}>
              {editing?.id === item.id ? <>
                <input value={editing.text} maxLength={260} aria-label="Edit memory"
                  onChange={event => setEditing({ id: item.id, text: event.target.value })} />
                <div>
                  <button type="button" onClick={() => saveEdit(item.id)} disabled={!editing.text.trim()}>Save</button>
                  <button type="button" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </> : <>
                <p><span className="orbit-memory-type">{item.type}</span>{item.pinned && <span className="orbit-memory-pin-mark">Pinned</span>}{item.text}
                  {item.expiresAt && <small className="orbit-memory-expiry">Until {new Date(item.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</small>}
                </p>
                <div>
                  <button type="button" aria-pressed={item.pinned} onClick={() => pin(item)}>{item.pinned ? 'Unpin' : 'Pin'}</button>
                  <button type="button" onClick={() => { setEditing({ id: item.id, text: item.text }); setNote(''); }}>Edit</button>
                  <button type="button" onClick={() => remove(item.id)}>Delete</button>
                </div>
              </>}
            </article>)}
          </div>
        </div>
        {note && <p className="orbit-memory-note" role="status">{note}</p>}
        {confirming && <div className="orbit-memory-confirm" role="group" aria-label="Confirm delete all">
          <p>Delete all saved memories on this device?</p>
          <div>
            <button type="button" onClick={deleteAll}>Delete all memories</button>
            <button autoFocus type="button" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>}
        <footer>
          <span>{filtering ? visible.length + ' of ' + items.length : items.length} saved {items.length === 1 ? 'memory' : 'memories'}</span>
          <div className="orbit-memory-tools">
            <button type="button" onClick={download} disabled={!items.length}>Export</button>
            <button type="button" onClick={() => importer.current?.click()}>Import</button>
            <input ref={importer} type="file" accept=".json,application/json" onChange={loadFile} hidden aria-label="Import memories from a JSON file" />
            <button type="button" onClick={clearAll} disabled={!items.length}>Delete all</button>
          </div>
        </footer>
    </dialog>}
  </>;
}
