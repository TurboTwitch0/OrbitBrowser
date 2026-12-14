import React, { useEffect, useRef, useState } from 'react';
import { createMatcher, meaningCached, meaningKey } from './meaning.js';
import { read, save } from './state.js';

export function useMeaning() {
  const [enabled, setEnabled] = useState(() => read(meaningKey, false) === true);
  const [loading, setLoading] = useState(false);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState('');
  const pending = useRef(null);
  const disabled = useRef(!enabled);
  const engine = useRef(null);
  if (!engine.current) engine.current = createMatcher(progress => setPercent(Math.round(progress * 100)));
  useEffect(() => () => {
    pending.current?.abort();
    engine.current.stop();
  }, []);
  async function enable() {
    const controller = new AbortController();
    pending.current = controller;
    disabled.current = false;
    setError('');
    setLoading(true);
    setPercent(0);
    try {
      await engine.current.enable(controller.signal);
      if (!controller.signal.aborted) {
        const cached = await meaningCached();
        if (controller.signal.aborted) return;
        setEnabled(true);
        save(meaningKey, cached);
        if (!cached) setError('Your browser could not save the model. Matching is available until this session ends or the model unloads.');
      }
    } catch {
      if (!controller.signal.aborted) setError('The model couldn’t load. Check your connection and available storage, then try again.');
    } finally {
      pending.current = null;
      setLoading(false);
    }
  }
  async function disable() {
    disabled.current = true;
    setEnabled(false);
    setError('');
    save(meaningKey, false);
    try { await engine.current.remove(); }
    catch { setError('Matching is off. Clear site data to remove any remaining model files.'); }
  }
  function ranker(signal, onStep) {
    if (!enabled) return;
    return async (docs, query, rows) => {
      onStep('Comparing meanings on this device');
      try { return await engine.current.rank(docs, query, rows, signal); }
      catch {
        signal.throwIfAborted();
        onStep('Using keyword matches');
        if (disabled.current) return rows;
        if (!await meaningCached()) {
          setEnabled(false);
          save(meaningKey, false);
        }
        setError('Using keywords for this answer. Re-enable the model if the browser cleared its cache.');
        return rows;
      }
    };
  }
  return { enabled, loading, error, percent, enable, disable, cancel: () => pending.current?.abort(), ranker };
}

export function MeaningControl({ state, browse, active }) {
  const [open, setOpen] = useState(false);
  const element = useRef(null);
  const toggle = useRef(null);
  useEffect(() => {
    if (!active) setOpen(false);
    if (!open) return;
    const outside = event => { if (!element.current?.contains(event.target)) setOpen(false); };
    const key = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        toggle.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key, true);
    };
  }, [active, open]);
  const { enabled, loading, error, percent, enable, disable, cancel } = state;
  return <div ref={element} className="or-meaning">
    <button ref={toggle} type="button" data-enabled={enabled} aria-label="Semantic search" title="Semantic search"
      aria-expanded={open} aria-controls="or-meaning-settings" onClick={() => setOpen(value => !value)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" width="16" height="16" aria-hidden="true">
        <circle cx="6" cy="7" r="3"/><circle cx="17" cy="5" r="2"/><circle cx="16" cy="17" r="4"/>
        <path d="M9 6.5 15 5.5M8 9l5 5m4-7-.7 6"/>
      </svg><span>{loading ? percent + '%' : 'Semantic search'}</span>
    </button>
    {open && <section id="or-meaning-settings" aria-label="Semantic search settings">
      <h2>Search by meaning</h2>
      <p>Find related passages even when the words differ. For example, ask about “travel costs” to find a note about train fares.</p>
      <p>MiniLM runs on this device. Your questions and notes stay here.</p>
      {loading ? <><progress aria-label="Downloading search model" value={percent} max="100" />
        <button type="button" onClick={cancel}>Cancel download</button></>
        : enabled ? <><p className="or-local-state">Enabled for questions about notes and pages</p>
          <button type="button" onClick={disable}>Turn off and remove model</button></>
        : browse === 'off' ? <p>Choose Auto to download the model. Once saved, it also works with browsing off.</p>
        : <button type="button" className="or-get-model" onClick={enable}>Enable · up to 46 MB</button>}
      {error && <p role="alert">{error}</p>}
    </section>}
  </div>;
}
