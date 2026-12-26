import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createMatcher, meaningStatus, meaningKey } from './meaning.js';
import { meaningModel, storageMessage } from './local-ai.js';
import { read, save } from './state.js';

export function useMeaning() {
  const [enabled, setEnabled] = useState(() => read(meaningKey, false) === true);
  const [loading, setLoading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [status, setStatus] = useState(null);
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const revision = useRef(0);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState('');
  const pending = useRef(null);
  const disabled = useRef(!enabled);
  const engine = useRef(null);
  if (!engine.current) engine.current = createMatcher(progress => setPercent(Math.round(progress * 100)));
  const refresh = useCallback(async () => {
    const check = ++revision.current;
    const next = await meaningStatus();
    if (check !== revision.current || pending.current) return;
    setStatus(next);
    if (!disabled.current && !next.complete) {
      engine.current.stop();
      disabled.current = true;
      setEnabled(false);
      save(meaningKey, false);
      setError(next.damaged ? 'A saved MiniLM file is damaged. Repair it to resume semantic search.'
        : next.blocked ? 'Allow site storage to resume semantic search.' : 'The complete search model is no longer saved. Keywords still work.');
    }
  }, []);
  useEffect(() => {
    function sync(event) {
      if (event.key !== meaningKey && event.key !== null) return;
      const next = read(meaningKey, false) === true;
      if (!next) {
        pending.current?.abort();
        engine.current.stop();
      }
      disabled.current = !next;
      setEnabled(next);
      setError('');
      void refresh();
    }
    const connection = () => setOnline(navigator.onLine !== false);
    if (!disabled.current) void refresh();
    window.addEventListener('storage', sync);
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    return () => {
      revision.current++;
      window.removeEventListener('storage', sync);
      window.removeEventListener('online', connection);
      window.removeEventListener('offline', connection);
      pending.current?.abort();
      engine.current.stop();
    };
  }, [refresh]);
  async function enable(cachedOnly) {
    if (pending.current || removing) return;
    const controller = new AbortController();
    pending.current = controller;
    revision.current++;
    setError('');
    setLoading(true);
    setPercent(0);
    try {
      await engine.current.enable(controller.signal, { cachedOnly });
      controller.signal.throwIfAborted();
      disabled.current = false;
      setEnabled(true);
      if (!save(meaningKey, true)) setError('Matching is enabled here. The browser could not save the preference.');
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.name === 'Error' ? failure.message : 'Check the connection and storage, then try again.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
        void refresh();
      }
    }
  }
  function cancel() {
    if (!pending.current) return;
    pending.current.abort();
    pending.current = null;
    engine.current.stop();
    setLoading(false);
    setError('Setup stopped. Completed files can be reused or removed.');
    void refresh();
  }
  async function disable() {
    if (removing || pending.current) return;
    disabled.current = true;
    setEnabled(false);
    setRemoving(true);
    setError('');
    revision.current++;
    const saved = save(meaningKey, false);
    try {
      await engine.current.remove();
      if (!saved) setError('Files removed. The browser could not save the preference.');
    } catch { setError('Matching is off. Some files remain. Check browser storage and retry removal.'); }
    finally { setRemoving(false); void refresh(); }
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
        setError('Using keywords for this answer. Check the saved search model and try again.');
        await refresh();
        return rows;
      }
    };
  }
  return { enabled, loading, removing, online, error, percent, status, enable, disable, refresh, cancel, ranker };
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
  const { enabled, loading, removing, online, error, percent, enable, disable, refresh, cancel, status } = state;
  const cachedOnly = browse === 'off' || !online;
  const canSetUp = status && !status.blocked && (!cachedOnly || status.complete);
  const label = status?.damaged ? 'Repair search model' : status?.partial ? 'Resume search download'
    : status?.complete ? 'Enable saved search model' : 'Enable · up to ' + meaningModel.downloadMB + ' MB';
  return <div ref={element} className="or-meaning">
    <button ref={toggle} type="button" data-enabled={enabled} aria-label="Semantic search" title="Semantic search"
      aria-expanded={open} aria-controls="or-meaning-settings" onClick={() => { if (!open && !loading && !removing) void refresh(); setOpen(value => !value); }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" width="16" height="16" aria-hidden="true">
        <circle cx="6" cy="7" r="3"/><circle cx="17" cy="5" r="2"/><circle cx="16" cy="17" r="4"/>
        <path d="M9 6.5 15 5.5M8 9l5 5m4-7-.7 6"/>
      </svg><span>{loading ? percent + '%' : 'Semantic search'}</span>
    </button>
    {open && <section id="or-meaning-settings" aria-label="Semantic search settings">
      <h2>Search by meaning</h2>
      <p>MiniLM matches saved notes and pages on this device. Try “travel costs” to find a note about train fares.</p>
      {loading ? <><progress aria-label="Downloading search model" value={percent} max="100" />
        <button type="button" onClick={cancel}>Cancel download</button></>
        : removing ? <p role="status">Removing saved files…</p>
        : !status ? <p role="status">Checking saved files…</p>
        : enabled && status.complete ? <><p className="or-local-state">Enabled for questions about notes and pages</p>
          <button type="button" onClick={disable}>Turn off and remove model</button></>
        : <>
          {status.partial && <p>{status.present} of {status.expected} files verified. Completed files will be reused.</p>}
          {canSetUp ? <>
            <p>{storageMessage(meaningModel, status.plan, { cached: status.complete, showEstimate: !error })}</p>
            <button type="button" disabled={!status.plan.ok} className="or-get-model" onClick={() => enable(cachedOnly)}>{label}</button>
          </> : <p>{status.blocked ? 'Allow site storage to save MiniLM.' : !online ? 'Connect to finish setting up MiniLM.' : 'Choose Auto to finish setup. Once saved, it works with browsing off.'}</p>}
          {status.hasFiles && <button type="button" onClick={disable}>Remove search files</button>}
        </>}
      {error && <p role="alert">{error}</p>}
    </section>}
  </div>;
}
