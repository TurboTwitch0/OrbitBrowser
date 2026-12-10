import React, { useState } from 'react';
import { icon } from './icons.js';
import { parseWebAddress } from './state.js';
import { REFERENCE_ATTRIBUTION } from './turbo-search.js';
import './orbit-remote.css';

const MAX_ADDRESS = 2048;
const external = { target: '_blank', rel: 'noopener noreferrer' };

function secureAddress(value) {
  if (typeof value !== 'string' || value.length > MAX_ADDRESS) return null;
  const url = parseWebAddress(value);
  return url?.protocol === 'https:' ? url : null;
}

function Icon({ name, size = 16 }) {
  return <span className="orbit-remote-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon(name, size) }} />;
}

function Control({ label, iconName, disabled, onClick, children }) {
  return (
    <button type="button" className="orbit-remote-control" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children || <Icon name={iconName} />}
    </button>
  );
}

function AddressBar({ source, onNavigate, onBack, onForward, canBack, canForward }) {
  const [draft, setDraft] = useState(source?.href ?? '');
  const [invalid, setInvalid] = useState(false);
  const hint = invalid ? 'orbit-remote-address-error' : undefined;

  function navigate(event) {
    event.preventDefault();
    const next = secureAddress(draft);
    if (!next || next.href !== source?.href && onNavigate(next.href) === false) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(next.href);
  }

  return (
    <>
      <form className="orbit-remote-address-bar" onSubmit={navigate} noValidate>
        <div className="orbit-remote-prev-next" role="group" aria-label="Browser history">
          <Control label="Back in browser" iconName="left" disabled={!canBack} onClick={onBack} />
          <Control label="Forward in browser" iconName="right" disabled={!canForward} onClick={onForward} />
        </div>
        <label className="orbit-remote-address">
          <Icon name="link" size={15} />
          <span className="orbit-remote-sr-only">Source address</span>
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_ADDRESS}
            value={draft}
            placeholder="Enter an HTTPS address"
            aria-invalid={invalid || undefined}
            aria-describedby={hint}
            onChange={event => {
              setDraft(event.target.value);
              setInvalid(false);
            }}
          />
        </label>
        <button type="submit" className="orbit-remote-control orbit-remote-go" aria-label="Go to source address" title="Go to source address">
          <Icon name="right" />
        </button>
      </form>
      {invalid && <p id="orbit-remote-address-error" className="orbit-remote-address-error" role="alert">Enter a valid HTTPS website address.</p>}
    </>
  );
}

function Reader({ source, title, excerpt, hidden }) {
  const wikipedia = source.hostname === 'wikipedia.org' || source.hostname.endsWith('.wikipedia.org');
  return (
    <article className="orbit-remote-reader" hidden={hidden} aria-labelledby="orbit-remote-reader-title">
      <div className="orbit-remote-reader-inner">
        <span className="orbit-remote-reader-label"><Icon name="note" size={14} /> Source excerpt</span>
        <h2 id="orbit-remote-reader-title">{title}</h2>
        <p className="orbit-remote-excerpt">{excerpt}</p>
        {wikipedia && (
          <p className="orbit-remote-credit">
            {REFERENCE_ATTRIBUTION.notice}{' '}
            <a href={REFERENCE_ATTRIBUTION.licenseUrl} {...external}>{REFERENCE_ATTRIBUTION.license}</a>
          </p>
        )}
      </div>
    </article>
  );
}

function RemoteDocument({ source, title, excerpt }) {
  const [mode, setMode] = useState(excerpt ? 'reader' : 'web');
  const [frameRequested, setFrameRequested] = useState(!excerpt);
  const showReader = Boolean(excerpt) && mode === 'reader';

  function showWebPage() {
    setFrameRequested(true);
    setMode('web');
  }

  return (
    <>
      {excerpt && (
        <div className="orbit-remote-mode-row" role="group" aria-label="Source view">
          <button type="button" aria-pressed={showReader} onClick={() => setMode('reader')}>
            <Icon name="note" size={14} /> Reader
          </button>
          <button type="button" aria-pressed={!showReader} onClick={showWebPage}>
            <Icon name="globe" size={14} /> Web page
          </button>
        </div>
      )}
      <div className="orbit-remote-document">
        {excerpt && <Reader source={source} title={title} excerpt={excerpt} hidden={!showReader} />}
        {(frameRequested || !showReader) && (
          <iframe
            key={source.href}
            className="orbit-remote-frame"
            title={`Source page: ${title}`}
            src={source.href}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            allow="camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'"
            hidden={showReader}
          />
        )}
      </div>
      <footer className="orbit-remote-footer">
        <p>{showReader ? source.hostname : 'If this site blocks embedding, open the original.'}</p>
        <a href={source.href} className="orbit-remote-original" {...external}>
          Open original <Icon name="diagonal" size={14} />
        </a>
      </footer>
    </>
  );
}

export function RemoteView({
  entry, onNavigate, onBack, onForward, canBack, canForward, onSwap, onExpand, onClose, expanded
}) {
  const source = secureAddress(entry?.url);
  const title = typeof entry?.title === 'string' ? entry.title.trim().slice(0, 300) || source?.hostname : source?.hostname;
  const excerpt = typeof entry?.excerpt === 'string' ? entry.excerpt.trim() : '';
  const key = source?.href ?? '';

  return (
    <aside id="orbit-remote-view" className="orbit-remote" aria-label="Source browser">
      <header className="orbit-remote-header">
        <span className="orbit-remote-name"><Icon name="globe" /> Source browser</span>
        <div className="orbit-remote-layout" role="group" aria-label="Browser pane layout">
          <Control label="Swap panes" onClick={onSwap}>
            <span className="orbit-remote-swap" aria-hidden="true">⇆</span>
          </Control>
          <Control label={expanded ? 'Restore split view' : 'Expand browser'} iconName={expanded ? 'canvas' : 'diagonal'} onClick={onExpand} />
          <Control label="Close browser" iconName="close" onClick={onClose} />
        </div>
      </header>
      <AddressBar
        key={`address:${key}`}
        source={source}
        onNavigate={onNavigate}
        onBack={onBack}
        onForward={onForward}
        canBack={canBack}
        canForward={canForward}
      />
      {source ? (
        <RemoteDocument key={`document:${key}`} source={source} title={title} excerpt={excerpt} />
      ) : (
        <div className="orbit-remote-empty">
          <Icon name="globe" size={22} />
          <h2>Open a source</h2>
          <p>Choose a citation in TurboAgents or enter an HTTPS address.</p>
        </div>
      )}
    </aside>
  );
}

export default RemoteView;
