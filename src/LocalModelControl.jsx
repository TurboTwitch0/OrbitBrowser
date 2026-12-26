import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { localModel, modelLabels, modelPresentation } from './local-model.js';
import { LOCAL_MODELS, lengthOptions, creativityOptions } from './local-ai.js';
import './local-model.css';

export function LocalModelControl({ busy, cancel }) {
  const state = useSyncExternalStore(localModel.subscribe, localModel.snapshot);
  const ui = modelPresentation(state);
  const dialog = useRef(null);
  useEffect(() => { void localModel.refresh(); }, []);
  const select = kind => {
    if (busy) cancel();
    void localModel.select(kind);
  };
  const toggle = () => {
    if (busy && (ui.loading || ui.ready)) cancel();
    void localModel.toggle();
  };
  const canChoose = !state.removing && !busy && !ui.loading && !ui.ready;
  const action = ui.action === 'Download model' ? 'Load local model' : ui.action;
  const progress = ui.loading && <progress aria-label="Local model load progress" value={state.progress} max="1" />;
  const change = <button type="button" className="orbit-model-action" onClick={toggle}
    disabled={ui.disabled || (busy && !ui.loading && !ui.ready)}>{action}</button>;

  return <div className="orbit-agent-model" data-status={state.status}>
    <div className="orbit-model-info">
      <button type="button" className="orbit-model-open" aria-label="Model settings" aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>{ui.name} <span aria-hidden="true">⌄</span></button>
      <span role="status" className={state.error || state.armed || state.message && !ui.loading ? 'orbit-agent-notice' : undefined}>
        {ui.title === 'Set up local AI' ? LOCAL_MODELS[state.kind].downloadMB + ' MB on first use' : ui.title}
      </span>
    </div>
    {progress}
    {change}
    {ui.canUseLite && <button type="button" onClick={() => select('lite')}>Use Lite</button>}
    {ui.canRemove && <button type="button" disabled={busy} onClick={() => void localModel.remove()}>
      {state.armed ? 'Confirm remove' : 'Remove download'}
    </button>}
    <dialog ref={dialog} className="orbit-model-dialog" aria-labelledby="orbit-model-title"
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
      <header><h2 id="orbit-model-title">On-device AI</h2>
        <button type="button" aria-label="Close model settings" onClick={() => dialog.current?.close()}>×</button>
      </header>
      <p>Both chats share this model and its reply settings. Use <code>/model</code> before a prompt to ask the model directly without a public search or quick answer.</p>
      <label>Model<select id="orbit-model-select" value={state.kind} disabled={state.removing}
        onChange={event => select(event.target.value)}>
        {Object.entries(modelLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label>
      <section>
        <strong role="status">{ui.title}</strong>
        {progress}
        <p>{ui.details}</p>
        {ui.speed && <p className="orbit-model-speed">{ui.speed}</p>}
        <div>{change}
          {canChoose && ui.canUseCpu && <button type="button" onClick={() => select('cpu')}>Use Standard on CPU</button>}
          {canChoose && (ui.canUseLite
            ? <button type="button" onClick={() => select('lite')}>Use Lite</button>
            : <button type="button" onClick={() => void localModel.choose()}>Choose for me</button>)}
        </div>
      </section>
      <label>Reply length<select id="orbit-model-length" value={state.settings.length}
        onChange={event => localModel.configure({ length: event.target.value })}>
        {lengthOptions.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      <label>Creativity<select id="orbit-model-creativity" value={state.settings.creativity}
        onChange={event => localModel.configure({ creativity: event.target.value })}>
        {creativityOptions.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
    </dialog>
  </div>;
}
