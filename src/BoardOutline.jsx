import React, { useId, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { CARD_LABELS, findBoardItems } from './board-navigation.js';

export const BoardOutline = React.memo(function BoardOutline({ nodes, onChoose, onDismiss, searchRef, autoFocus, onSearchBoards }) {
  const [query, setQuery] = useState('');
  const [tasksOnly, setTasksOnly] = useState(false);
  const [cursor, setCursor] = useState(0);
  const id = useId();
  const list = useRef(null);
  const items = useMemo(() => findBoardItems(nodes, query, tasksOnly), [nodes, query, tasksOnly]);
  const active = Math.min(cursor, items.length - 1);
  const openTasks = nodes.reduce((sum, node) => sum + node.tasks.filter(task => !task.done).length, 0);

  useLayoutEffect(() => {
    if (autoFocus) searchRef.current?.focus({ preventScroll: true });
  }, [autoFocus, searchRef]);
  useLayoutEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, query, tasksOnly]);

  function keys(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (query) { setQuery(''); setCursor(0); }
      else onDismiss();
    } else if (items.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      setCursor((active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      onChoose(items[active].node);
    }
  }
  return <div className="cb-outline">
    <div className="cb-find-field">
      <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8" cy="8" r="5.5" /><path d="m12 12 5 5" /></svg>
      <input type="text" ref={searchRef} role="combobox" placeholder="Find a card or task" aria-label="Find a card or task"
        value={query} autoComplete="off" maxLength={100} aria-expanded="true" aria-autocomplete="list"
        aria-controls={id} aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
        onKeyDown={keys} onChange={event => { setQuery(event.target.value); setCursor(0); }} />
      {query && <button type="button" aria-label="Clear card search" onClick={() => {
        setQuery(''); setCursor(0); searchRef.current?.focus();
      }}>×</button>}
    </div>
    <div className="cb-find-count">
      <span role="status">{items.length} {query || tasksOnly ? items.length === 1 ? 'match' : 'matches' : items.length === 1 ? 'item' : 'items'}</span>
      {(openTasks > 0 || tasksOnly) && <button type="button" aria-pressed={tasksOnly} onClick={() => {
        setTasksOnly(value => !value); setCursor(0); searchRef.current?.focus();
      }}>Open tasks · {openTasks}</button>}
    </div>
    <div ref={list} id={id} role="listbox" aria-label="Board items" className="cb-find-list">
      {items.map(({ node, detail }, i) => <div key={node.id} role="option" id={id + '-' + i} aria-selected={active === i}
        className={'cb-find-row cb-color-' + node.color}
        onMouseDown={event => event.preventDefault()} onClick={() => onChoose(node)}>
        <span aria-hidden="true" /><div><strong>{node.title}</strong><small>{detail}</small></div>
        <em>{CARD_LABELS[node.kind]}</em>
      </div>)}
    </div>
    {!items.length && <p className="cb-muted">{nodes.length ? 'No matches. Try a title, task or word from a card.' : 'Add a card to see it here.'}</p>}
    {onSearchBoards && <button type="button" className="cb-all-boards" onClick={() =>
      onSearchBoards((tasksOnly ? 'is:task ' : 'is:card ') + query.trim())}>
      {tasksOnly ? 'Find open tasks across boards' : 'Search cards across boards'} <span aria-hidden="true">↗</span>
    </button>}
    <details className="cb-help">
      <summary>Keyboard shortcuts</summary>
      <p><b>Find</b> / · <b>Open</b> Enter · <b>Fit</b> 0</p>
      <p><b>Pan</b> hold Space and drag · <b>Zoom</b> + / −</p>
      <p><b>Connect</b> C, then choose two cards</p>
      <p><b>Move</b> arrow keys · Shift for 32 px</p>
      <p><b>Undo</b> Ctrl Z · <b>Redo</b> Ctrl Shift Z</p>
    </details>
  </div>;
});
