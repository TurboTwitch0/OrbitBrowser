import React, { Component, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { icon } from './icons.js';
import { publicAddress } from './state.js';
import { currentSource } from './browser-tabs.js';
import { getReaderPage } from './online.js';
import { restorePosition } from './workspace-session.js';
import { findReaderText, highlightText, readingPercent } from './highlight.js';
import { REFERENCE_ATTRIBUTION } from './turbo-search.js';
import { getReading, READINGS_KEY, removeReading, saveReading } from './readings.js';
import { addHighlight, highlightsFor, removeHighlight, updateHighlightNote } from './highlights.js';
import './orbit-remote.css';

const MAX_ADDRESS = 2048;
const external = { target: '_blank', rel: 'noopener noreferrer' };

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
    const next = publicAddress(draft);
    if (!next || onNavigate(next.href) === false) {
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
      {invalid && <p id="orbit-remote-address-error" className="orbit-remote-address-error" role="alert">Enter a public HTTPS website address.</p>}
    </>
  );
}

function Reader({ source, title, paragraphs, excerpt, truncated, offset, onScroll, passage, onLocated }) {
  const wikipedia = source.hostname === 'wikipedia.org' || source.hostname.endsWith('.wikipedia.org');
  const reader = useRef(null);
  const initial = useRef(true);
  const [findText, setFindText] = useState('');
  const [found, setFound] = useState({ count: 0, index: -1 });
  const [progress, setProgress] = useState(0);
  function updateProgress(element) {
    if (!element) return;
    setProgress(readingPercent(element.scrollTop, element.scrollHeight, element.clientHeight));
  }
  useEffect(() => {
    updateProgress(reader.current);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => updateProgress(reader.current)) : null;
    if (observer) observer.observe(reader.current);
    return () => observer?.disconnect();
  }, [paragraphs, title]);
  useEffect(() => () => { globalThis.CSS?.highlights?.delete('orbit-reader-find'); }, []);
  function search(value, start = 0) {
    const result = findReaderText(reader.current, value, start);
    setFound(result);
    return result;
  }
  useLayoutEffect(() => {
    const restore = initial.current;
    initial.current = false;
    if (passage) {
      highlightText(reader.current, passage.quote);
      onLocated();
    } else if (restore) return restorePosition(reader.current, offset);
  }, [passage]);
  return (
    <article ref={reader} className="orbit-remote-reader" aria-labelledby="orbit-remote-reader-title"
      onScroll={event => { onScroll(event.currentTarget.scrollTop); updateProgress(event.currentTarget); }}>
      <div className="orbit-reader-progress" role="progressbar" aria-label="Reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <span style={{ width: progress + '%' }} />
      </div>
      <div className="orbit-remote-reader-inner">
        <div className="orbit-reader-topline">
          <span className="orbit-remote-reader-label"><Icon name="note" size={14} /> {excerpt ? 'Source excerpt' : 'Reader View'}</span>
          {!excerpt && <form className="orbit-reader-find" onSubmit={event => { event.preventDefault(); search(findText, found.count ? found.index + 1 : 0); }}>
            <input type="search" value={findText} maxLength={120} placeholder="Find in Reader" aria-label="Find in Reader"
              onChange={event => { setFindText(event.target.value); search(event.target.value); }} />
            <span className="orbit-reader-find-status" role="status">{findText.trim().length >= 2 ? (found.count ? (found.index + 1) + ' of ' + found.count : 'No matches') : ''}</span>
            <button type="submit" disabled={!found.count}>Next match</button>
          </form>}
        </div>
        <h2 id="orbit-remote-reader-title">{title}</h2>
        {paragraphs.map((paragraph, index) => <p key={index} className="orbit-remote-excerpt">{paragraph}</p>)}
        {truncated && <p className="orbit-remote-credit">This is a shortened view. Open the original for the full page.</p>}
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

function Recovery({ entry, message, onRetry, onReader, onEmbed, onSummarize, onClose }) {
  const url = publicAddress(entry?.url);
  return <section className="orbit-recovery" aria-label="Page recovery">
    <div>
      <span className="orbit-recovery-mark"><Icon name="globe" size={24} /></span>
      <h2>{url?.hostname || 'This page'} couldn’t open here</h2>
      <p role="alert">{message}</p>
      <div className="orbit-recovery-actions">
        <button type="button" onClick={onRetry}><Icon name="refresh" /> Retry</button>
        {url && <>
          <button type="button" onClick={onReader}><Icon name="note" /> Open in Reader View</button>
          {onEmbed && <button type="button" onClick={onEmbed}><Icon name="globe" /> Try embedded page</button>}
          <button type="button" onClick={() => onSummarize(entry)}><Icon name="sparkles" /> Summarize with Turbo AI</button>
          <a href={url.href} title="Open on my device" {...external}><Icon name="diagonal" /> Open Externally</a>
        </>}
        {onClose && <button type="button" onClick={onClose}>Close browser</button>}
      </div>
    </div>
  </section>;
}

// A rendering failure in one tab must leave the workspace and other tabs available.
export class BrowserBoundary extends Component {
  state = { failed: false, reader: false, attempt: 0 };
  static getDerivedStateFromError() { return { failed: true }; }
  recover(reader) {
    this.setState(state => ({ failed: false, reader, attempt: state.attempt + 1 }));
  }
  render() {
    const { entry, onSummarize, onClose, children } = this.props;
    if (this.state.failed) return <Recovery entry={entry} message="The page viewer stopped unexpectedly."
      onRetry={() => this.recover(false)} onReader={() => this.recover(true)} onSummarize={onSummarize} onClose={onClose} />;
    return children(this.state.reader, this.state.attempt);
  }
}

function RemoteDocument({ entry, source, onSummarize, onPage, onFollow, readerOnly, restore, passage, onLocated, onAskPage }) {
  const excerpt = entry.excerpt;
  const [previous] = useState(() => {
    const record = restore();
    return record?.url === source.href ? record : null;
  });
  const [target, setTarget] = useState(readerOnly ? 'reader' : previous?.mode || (excerpt ? 'excerpt' : 'web'));
  const [attempt, setAttempt] = useState(0);
  // Only reader text can resume from memory. Always check the site again before a new embed.
  const [page, setPage] = useState(() => target === 'reader' ? previous?.page ?? null : null);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  // An explicit request can try the embed after the text check failed.
  const [embedOnly, setEmbedOnly] = useState(false);
  const abortLoading = useRef(null);
  const freshLoad = useRef(false);
  const url = source.href;
  const title = page?.title || entry.title || source.hostname;
  const hasText = Boolean(page?.paragraphs.length);
  const reader = target !== 'web';
  const [offline, setOffline] = useState(() => Boolean(getReading(source.href)));
  useEffect(() => {
    const sync = event => {
      if (!event.key || event.key === READINGS_KEY) setOffline(Boolean(getReading(url)));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [url]);
  const [highlights, setHighlights] = useState(() => highlightsFor(url));
  const [highlightStatus, setHighlightStatus] = useState('');
  const [noteEdit, setNoteEdit] = useState(null);
  const blocked = !reader && !embedOnly && Boolean(page?.blockedBy);
  const emptyReader = target === 'reader' && page && !hasText;
  const message = error || (blocked ? 'This site blocks its pages from opening inside another site. Read the public text, open the original, or summarize what Orbit can reach.' :
    emptyReader ? (page.requiresJavaScript
      ? 'This page builds its text with JavaScript. Reader cannot run scripts, so it found no public text. Try the web page or open the original.'
      : 'This page has no readable public text. It may need sign-in, a subscription, or JavaScript.') : '');
  const frame = !reader && !message && (Boolean(page) || embedOnly);
  const summarySource = hasText ? { ...entry, title, paragraphs: page.paragraphs } : entry;
  const article = useRef(null);
  const selected = useRef('');
  const canAsk = reader && (target === 'excerpt' || hasText);
  function captureSelection() {
    const selection = window.getSelection();
    const inside = node => node && article.current?.contains(node) &&
      (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('.orbit-remote-excerpt');
    selected.current = inside(selection?.anchorNode) && inside(selection?.focusNode)
      ? selection.toString().trim().slice(0, 6000) : '';
  }

  useEffect(() => {
    if (!passage) return;
    if (target === 'excerpt' && !excerpt?.includes(passage.quote)) {
      changeView('reader');
      if (passage.page?.paragraphs?.length) {
        setPage(passage.page);
        onPage(passage.page, 'reader');
      }
      return;
    }
    if (reader) return;
    if (hasText) changeView('reader');
    else if (excerpt) changeView('excerpt');
  }, [passage, hasText, target]);

  useEffect(() => {
    if (target === 'excerpt' || page) return;
    if (target === 'reader') {
      const saved = getReading(url);
      if (saved) {
        const data = { url: saved.url, title: saved.title, paragraphs: saved.paragraphs, truncated: saved.truncated, offline: true };
        setPage(data);
        onPage(data, 'reader', 0);
        return;
      }
    }
    if (!reader && embedOnly) return;
    const controller = new AbortController();
    abortLoading.current = () => controller.abort();
    const fresh = freshLoad.current;
    freshLoad.current = false;
    getReaderPage(url, controller.signal, { citation: target === 'reader' && Boolean(passage), fresh }).then(data => {
      if (controller.signal.aborted) return;
      setPage(data);
      onPage(data, target, !attempt && previous?.mode === target ? previous.scrollTop : 0);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      setError(reason.name === 'TimeoutError' ? 'The site took too long to respond.' :
        reason.reason === 'offline' ? 'You are offline. Reconnect, or read a saved copy in Reader View.' :
        reason instanceof TypeError ? 'The site could not be reached. Check your connection and try again.' : reason.message);
    });
    return () => { abortLoading.current = null; controller.abort(); };
  }, [url, target, page, attempt, embedOnly]);

  useEffect(() => {
    if (!frame) return;
    const timer = !loaded && setTimeout(() => setError('This page took too long to open.'), 12000);
    function violation(event) {
      if (event.disposition === 'report' || !['frame-src', 'child-src', 'frame-ancestors'].includes(event.effectiveDirective)) return;
      if (!event.blockedURI || event.blockedURI.startsWith(source.origin)) setError('The site’s security policy prevents this page from opening here.');
    }
    document.addEventListener('securitypolicyviolation', violation);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('securitypolicyviolation', violation);
    };
  }, [frame, loaded, source.origin]);

  function changeView(next, refresh = false) {
    setError('');
    setLoaded(false);
    setEmbedOnly(false);
    freshLoad.current = refresh;
    const reset = refresh || (next === 'web' && page && (page.offline || page === previous?.page));
    if (reset) setPage(null);
    onPage(reset ? null : page, next);
    setTarget(next);
    setAttempt(count => count + 1);
  }

  function tryEmbed() {
    setError('');
    setLoaded(false);
    freshLoad.current = true;
    setPage(null);
    setTarget('web');
    setEmbedOnly(true);
    setAttempt(count => count + 1);
  }

  function stopLoading() {
    if (!abortLoading.current) return;
    abortLoading.current();
    setError('Opening stopped. Try again when you are ready.');
  }

  function read() {
    if (target !== 'excerpt' && !hasText && excerpt) changeView('excerpt');
    else changeView('reader', !hasText);
  }

  const waiting = !message && !embedOnly && target !== 'excerpt' && (!page || !reader && !loaded);
  function saveHighlight() {
    const quote = selected.current.trim();
    selected.current = '';
    const result = addHighlight({ url, quote, title });
    if (!result.ok) { setHighlightStatus(result.error); return; }
    setHighlights(highlightsFor(url));
    setHighlightStatus(result.duplicate ? 'That highlight already exists.' : 'Highlight saved on this device.');
  }

  function saveHighlightNote(event, id) {
    event.preventDefault();
    const result = updateHighlightNote(id, noteEdit?.text || '');
    if (!result.ok) { setHighlightStatus(result.error); return; }
    setHighlights(highlightsFor(url));
    setNoteEdit(null);
    setHighlightStatus(result.item.note ? 'Highlight note saved.' : 'Highlight note removed.');
  }

  function deleteHighlight(id) {
    const removed = removeHighlight(id);
    const remaining = highlightsFor(url);
    setHighlights(remaining);
    if (!removed && remaining.some(item => item.id === id)) {
      setHighlightStatus('Could not remove this highlight. Check site storage.');
      return;
    }
    if (noteEdit?.id === id) setNoteEdit(null);
    setHighlightStatus(removed ? 'Highlight removed.' : 'That highlight was already removed.');
  }

  function toggleOffline() {
    if (offline) {
      if (!removeReading(url)) {
        setHighlightStatus('This browser could not remove the saved offline copy. Storage may be full.');
        return;
      }
      setOffline(false);
      setHighlightStatus('Offline copy removed.');
      return;
    }
    const paragraphs = hasText ? page.paragraphs : excerpt ? [excerpt] : [];
    const result = saveReading({ url, title, paragraphs, truncated: page?.truncated === true || !hasText });
    if (!result.ok) {
      setHighlightStatus(result.error || 'This browser could not save the page offline.');
      return;
    }
    setOffline(true);
    setHighlightStatus(result.reading.truncated ? 'Saved a shortened copy offline on this device.' : 'Saved offline on this device.');
  }
  return <>
    <div className="orbit-remote-mode-row" role="group" aria-label="Source view">
      <button type="button" aria-pressed={reader} onClick={read}>
        <Icon name="note" size={14} /> Reader
      </button>
      <button type="button" aria-pressed={!reader} onClick={() => changeView('web', Boolean(message))}>
        <Icon name="globe" size={14} /> Web page
      </button>
      {!message && canAsk && <button type="button" className="orbit-ask-reader" aria-label="Ask about this page"
        title="Ask about this page or selected text" onPointerDown={captureSelection}
        onClick={event => {
          if (!event.detail) captureSelection();
          onAskPage(selected.current);
          selected.current = '';
        }}>
        <Icon name="sparkles" size={14} /> Ask
      </button>}
      {!message && canAsk && <button type="button" className="orbit-highlight-selection" aria-label="Highlight selected text"
        title="Save the selected text as a highlight" onPointerDown={captureSelection}
        onClick={event => {
          if (!event.detail) captureSelection();
          saveHighlight();
        }}>
        <Icon name="bookmark" size={14} /> Highlight
      </button>}
      {!message && reader && (hasText || excerpt) && <button type="button" className="orbit-save-offline" aria-pressed={offline}
        title={offline ? 'Remove saved offline copy' : 'Save this Reader page for offline reading'} onClick={toggleOffline}>
        <Icon name={offline ? 'check' : 'bookmark'} size={14} /> {offline ? 'Saved offline' : 'Save offline'}
      </button>}
      {!message && <button type="button" className="orbit-summarize" onClick={() => onSummarize(summarySource)}>
        <Icon name="sparkles" size={14} /> Summarize
      </button>}
    </div>
    {reader && !message && (highlights.length > 0 || highlightStatus) && <div className="orbit-reader-highlight-box">
      {highlightStatus && <p className="orbit-reader-highlight-status" role="status">{highlightStatus}</p>}
      {highlights.length > 0 && <details className="orbit-reader-highlights">
        <summary>Highlights <span>{highlights.length}</span></summary>
        <ul>{highlights.map(item => <li key={item.id}>
          <div className="orbit-highlight-main">
            <button type="button" className="orbit-highlight-quote" title="Find this highlight in the page"
              onClick={() => { highlightText(article.current?.querySelector('.orbit-remote-reader') || article.current, item.quote); setHighlightStatus(''); }}>{item.quote}</button>
            {item.note && noteEdit?.id !== item.id && <p className="orbit-highlight-note">{item.note}</p>}
            {noteEdit?.id === item.id
              ? <form className="orbit-highlight-note-form" onSubmit={event => saveHighlightNote(event, item.id)}>
                <input value={noteEdit.text} maxLength={500} aria-label="Highlight note" placeholder="Add a note for this highlight"
                  onChange={event => setNoteEdit({ id: item.id, text: event.target.value })} />
                <button type="submit">Save note</button>
                <button type="button" onClick={() => setNoteEdit(null)}>Cancel</button>
              </form>
              : <button type="button" className="orbit-highlight-note-edit" onClick={() => { setNoteEdit({ id: item.id, text: item.note || '' }); setHighlightStatus(''); }}>
                {item.note ? 'Edit note' : 'Add note'}</button>}
          </div>
          <button type="button" className="orbit-highlight-remove" aria-label={'Remove highlight: ' + item.quote.slice(0, 48)}
            onClick={() => deleteHighlight(item.id)}>
            <Icon name="close" size={13} /></button>
        </li>)}</ul>
      </details>}
    </div>}
    {!message && page?.redirected && page.url !== url && <p className="orbit-remote-redirect" role="status">
      This address redirected to {publicAddress(page.url)?.hostname || 'another page'}.
      {onFollow && <button type="button" onClick={() => onFollow(page.url)}>Open the final address</button>}
    </p>}
    <div ref={article} className="orbit-remote-document">
      {message && <Recovery entry={summarySource} message={message} onSummarize={onSummarize}
        onRetry={() => changeView('web', true)} onReader={read} onEmbed={blocked ? undefined : tryEmbed} />}
      {waiting && <div className="orbit-remote-loading" role="status" aria-busy="true"><Icon name="orbit" size={28} />
        {reader ? 'Preparing Reader View…' : 'Opening ' + source.hostname + '…'}
        <button type="button" className="orbit-remote-stop" onClick={stopLoading}>Stop loading</button></div>}
      {!message && reader && !waiting && <Reader source={source} title={title}
        passage={target === 'excerpt' && passage && !excerpt.includes(passage.quote) ? null : passage} onLocated={onLocated}
        excerpt={target === 'excerpt'} paragraphs={target === 'excerpt' ? [excerpt] : page.paragraphs}
        offset={!attempt && previous?.mode === target ? previous.scrollTop : 0}
        onScroll={top => onPage(page, target, top)}
        truncated={page?.truncated} />}
      {frame && <iframe key={attempt} data-loaded={loaded} className="orbit-remote-frame" title={'Source page: ' + title}
        src={url} sandbox="allow-scripts allow-forms allow-same-origin" referrerPolicy="no-referrer"
        allow="camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'"
        onLoad={() => setLoaded(true)} onError={() => setError('The browser could not load this page.')} />}
    </div>
    {!message && <footer className="orbit-remote-footer">
      <p>{source.hostname}</p>
      {target === 'excerpt' && <button type="button" className="orbit-remote-original" onClick={() => changeView('reader')}>Full Reader View</button>}
      <a href={url} className="orbit-remote-original" {...external}>
        Open Externally <Icon name="diagonal" size={14} />
      </a>
    </footer>}
  </>;
}

function SourceTabs({ tabs, activeId, onSelect, onRemove, onDuplicate, onPin, onManage }) {
  const current = useRef(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);
  return <nav className="orbit-source-tabs" aria-label="Open source tabs">
    <button type="button" className="orbit-source-manager" aria-label="Manage source tabs" aria-haspopup="dialog"
      title="Manage source tabs (Alt + Shift + M)" onClick={onManage}>
      <Icon name="tabs" size={15} /><span>{tabs.length}</span>
    </button>
    {tabs.map(tab => {
      const selected = tab.id === activeId;
      const title = currentSource(tab).title;
      return <div key={tab.id} className="orbit-source-tab" data-active={selected} data-pinned={tab.pinned === true} ref={selected ? current : null}>
        <button type="button" aria-current={selected ? 'page' : undefined} title={title} onClick={() => onSelect(tab.id)}>
          <Icon name={tab.pinned ? 'pin' : 'globe'} size={14} /><span>{title}</span>
        </button>
        <button type="button" className="orbit-source-pin" aria-label={(tab.pinned ? 'Unpin tab ' : 'Pin tab ') + title}
          aria-pressed={tab.pinned === true} title={tab.pinned ? 'Unpin tab' : 'Pin tab'} onClick={() => onPin(tab.id)}><Icon name="pin" size={13} /></button>
        <button type="button" className="orbit-source-pin" aria-label={'Duplicate tab ' + title} title="Duplicate tab" onClick={() => onDuplicate(tab.id)}><Icon name="copy" size={13} /></button>
        <button type="button" aria-label={'Close tab ' + title} onClick={() => onRemove(tab.id)}><Icon name="close" size={14} /></button>
      </div>;
    })}
  </nav>;
}

export function RemoteView({
  dock, onSelect, onRemove, onNavigate, onBack, onForward, onSwap, onExpand, onClose, onSummarize, onPage, restorePage,
  passage, onLocated, onAskPage, onDuplicate, onPin, readerRequest, singlePane, onManage
}) {
  const tab = dock.tabs.find(tab => tab.id === dock.activeId);
  const entry = currentSource(tab);
  const source = publicAddress(entry?.url);
  const [reload, setReload] = useState(0);
  const key = tab?.id + ':' + tab?.index + ':' + source?.href;
  function navigate(value) {
    if (value === source?.href) {
      onPage(tab.id, entry.url, null, 'web');
      setReload(count => count + 1);
    }
    else return onNavigate(value);
  }

  return <aside id="orbit-remote-view" className="orbit-remote" aria-label="Source browser">
    <header className="orbit-remote-header">
      {dock.tabs.length === 1 && <button type="button" className="orbit-compact-tabs" aria-label="Manage source tabs"
        title="Manage source tabs (Alt + Shift + M)" aria-haspopup="dialog" onClick={onManage}>
        <Icon name="tabs" size={17} />
      </button>}
      <span className="orbit-remote-name"><Icon name="globe" /> Source browser</span>
      {source && <a className="orbit-compact-external" href={source.href} {...external}>
        Open externally <Icon name="diagonal" size={14} />
      </a>}
      <div className="orbit-remote-layout" role="group" aria-label="Browser pane layout">
        {singlePane ? <button className="orbit-remote-return" type="button" onClick={onClose}>
          <Icon name="left" /> Back to workspace
        </button> : <>
          <Control label="Swap panes" onClick={onSwap}><span className="orbit-remote-swap" aria-hidden="true">⇆</span></Control>
          <Control label={dock.expanded ? 'Restore split view' : 'Expand browser'} iconName={dock.expanded ? 'canvas' : 'diagonal'} onClick={onExpand} />
          <Control label="Close browser" iconName="close" onClick={onClose} />
        </>}
      </div>
    </header>
    <SourceTabs tabs={dock.tabs} activeId={dock.activeId} onSelect={onSelect} onRemove={onRemove} onDuplicate={onDuplicate} onPin={onPin} onManage={onManage} />
    <AddressBar key={key} source={source} onNavigate={navigate} onBack={onBack} onForward={onForward}
      canBack={tab?.index > 0} canForward={tab?.index < tab?.entries.length - 1} />
    {source && <BrowserBoundary key={key + ':' + reload + ':' + readerRequest} entry={entry} onSummarize={onSummarize} onClose={onClose}>
      {(readerOnly, attempt) => <RemoteDocument key={attempt} entry={entry} source={source} readerOnly={readerOnly}
        passage={passage?.id === tab.id && passage.url === source.href ? passage : null} onLocated={onLocated} onAskPage={onAskPage}
        onSummarize={onSummarize} restore={() => attempt ? null : restorePage(tab.id, entry)}
        onFollow={value => onNavigate(value)}
        onPage={(page, mode, offset) => onPage(tab.id, entry.url, page, mode, offset)} />}
    </BrowserBoundary>}
  </aside>;
}
