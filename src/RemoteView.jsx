import React, { Component, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CopyLink, Icon } from './RemoteControls.jsx';
import { VideoView } from './VideoView.jsx';
import { videoPlayer } from './video.js';
import { addressIntent, publicAddress, read as readStorage } from './state.js';
import { publicSearchText, searchDetails, searchVisit } from './search-request.js';
import { browsingEnabled, homeSearchName, siteSearch } from './web-search.js';
import { selectedVideo, useSearchAllowed, WebResults } from './WebResults.jsx';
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

function Control({ label, iconName, disabled, onClick, children }) {
  return (
    <button type="button" className="orbit-remote-control" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children || <Icon name={iconName} />}
    </button>
  );
}

function AddressBar({ source, search, onNavigate, onBack, onForward, canBack, canForward }) {
  const [draft, setDraft] = useState(search?.query ?? source?.href ?? '');
  const [invalid, setInvalid] = useState(false);
  const hint = invalid ? 'orbit-remote-address-error' : undefined;

  function navigate(event) {
    event.preventDefault();
    const { url, invalid } = addressIntent(draft);
    const next = url ? { url: url.href, direct: true } : !invalid && searchVisit(draft, readStorage('orbit.settings', {})?.engine);
    if (!next || onNavigate(next) === false) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(url?.href || searchDetails(next)?.query || draft);
  }

  return (
    <>
      <form className="orbit-remote-address-bar" onSubmit={navigate} noValidate>
        <div className="orbit-remote-prev-next" role="group" aria-label="Browser history">
          <Control label="Back in browser" iconName="left" disabled={!canBack} onClick={onBack} />
          <Control label="Forward in browser" iconName="right" disabled={!canForward} onClick={onForward} />
        </div>
        <label className="orbit-remote-address">
          <Icon name={search ? 'search' : 'link'} size={15} />
          <span className="orbit-remote-sr-only">Source address</span>
          <input
            type="text"
            inputMode="search"
            enterKeyHint="go"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_ADDRESS}
            value={draft}
            placeholder="Search the web or enter a URL"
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
      {invalid && <p id="orbit-remote-address-error" className="orbit-remote-address-error" role="alert">Enter a public search or HTTPS address. Use the workspace search for private items.</p>}
    </>
  );
}

// Following a link should leave Back at the same list. Keep this per visit,
// without serializing the extracted links or sending them to a search service.
const linkVisits = new WeakMap();
function PageLinks({ entry, links, only, onFollow }) {
  const list = useRef(null);
  const last = linkVisits.get(entry);
  useLayoutEffect(() => {
    if (last?.active && list.current?.open) {
      const link = [...list.current.querySelectorAll('a')].find(el => el.href === last.active);
      link?.focus({ preventScroll: true });
    }
  }, [entry]);
  function follow(event, link) {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
    linkVisits.set(entry, { open: true, active: link.url });
    if (onFollow({ url: link.url, title: link.title, direct: true }) !== false) event.preventDefault();
  }
  return <details className="orbit-page-links" ref={list} open={last?.open ?? only}
    onToggle={event => {
      const open = event.currentTarget.open;
      if (linkVisits.get(entry)?.open !== open) linkVisits.set(entry, { open });
    }}>
    <summary>Links on this page <span>{links.length}</span></summary>
    <nav aria-label="Links on this page">
      {links.map(link => <a key={link.url} href={link.url} {...external} onClick={event => follow(event, link)}>
        <span><bdi>{link.title}</bdi><small>{new URL(link.url).hostname}</small></span>
        <Icon name={videoPlayer(link.url) ? 'play' : 'right'} />
      </a>)}
    </nav>
  </details>;
}

function Reader({ source, title, paragraphs, excerpt, truncated, offset, onScroll, passage, onLocated, children }) {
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
          {!excerpt && paragraphs.length > 0 && <form className="orbit-reader-find" onSubmit={event => { event.preventDefault(); search(findText, found.count ? found.index + 1 : 0); }}>
            <input type="search" value={findText} maxLength={120} placeholder="Find in Reader" aria-label="Find in Reader"
              onChange={event => { setFindText(event.target.value); search(event.target.value); }} />
            <span className="orbit-reader-find-status" role="status">{findText.trim().length >= 2 ? (found.count ? (found.index + 1) + ' of ' + found.count : 'No matches') : ''}</span>
            <button type="submit" disabled={!found.count}>Next match</button>
          </form>}
        </div>
        <h2 id="orbit-remote-reader-title">{title}</h2>
        {children}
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

function SiteSearch({ site, onFollow }) {
  const allowed = useSearchAllowed();
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  if (!allowed) return null;
  const label = 'Search ' + site.name;
  const video = onFollow && site.name === 'YouTube' && videoPlayer(text)?.name === 'YouTube';
  function submit(event) {
    const input = event.currentTarget.elements.namedItem(site.field);
    const address = publicAddress(input.value);
    if (onFollow && browsingEnabled() && site.name === 'YouTube' && videoPlayer(address?.href)?.name === 'YouTube') {
      event.preventDefault();
      onFollow({ url: address.href, direct: true });
      return;
    }
    if (!browsingEnabled() || !publicSearchText(input.value)) {
      event.preventDefault();
      setError('Enter a public search without private details.');
      input.focus();
      return;
    }
    if (onFollow && event.nativeEvent.submitter?.value === 'orbit') {
      event.preventDefault();
      const visit = searchVisit(input.value, readStorage('orbit.settings', {})?.engine);
      if (!visit || onFollow(visit) === false) {
        setError('Enter a public search without private details.');
        input.focus();
      }
    }
  }
  return <form className="orbit-site-search" role="search" aria-label={label} action={site.action}
    method="get" {...external} onSubmit={submit}>
    <input type="search" name={site.field} placeholder={label} aria-label={label} maxLength={500}
      enterKeyHint="search" autoComplete="off" required aria-invalid={Boolean(error)} onChange={event => {
        setError('');
        setText(event.target.value);
      }} />
    {video ? <button type="submit"><Icon name="play" /> Open in Orbit</button>
      : <button type="submit" aria-label={label + ' in a new tab'}><Icon name="search" /> Search <Icon name="diagonal" size={14} /></button>}
    {onFollow && text.trim() && !video &&
      <button type="submit" value="orbit" className="orbit-site-local"><Icon name="orbit" /> Search in Orbit</button>}
    {site.name === 'YouTube' && onFollow && <small>Paste a YouTube video link to open the player here.</small>}
    {error && <span role="alert">{error}</span>}
  </form>;
}

function FindSitePages({ source, onFollow }) {
  const allowed = useSearchAllowed();
  const term = homeSearchName(source);
  if (!allowed || !term || !onFollow) return null;
  function search() {
    if (!browsingEnabled()) return;
    const visit = searchVisit(term, readStorage('orbit.settings', {})?.engine);
    if (visit) onFollow(visit);
  }
  return <button type="button" className="orbit-find-pages" onClick={search}>
    <Icon name="search" size={15} /> Search Orbit for {term}
  </button>;
}

function Recovery({ entry, message, onRetry, onReader, onEmbed, onSummarize, onClose, onFollow, siteOnly }) {
  const url = publicAddress(entry?.url);
  const site = siteSearch(url);
  return <section className="orbit-recovery" aria-label="Page recovery">
    <div>
      <span className="orbit-recovery-mark"><Icon name="globe" size={24} /></span>
      <h2>{site?.name || (siteOnly ? entry.title || url.hostname : url?.hostname || 'This page')}</h2>
      <p role={siteOnly ? 'status' : 'alert'}>{message}</p>
      {site && <SiteSearch site={site} onFollow={onFollow} />}
      <div className="orbit-recovery-actions">
        {url && <a href={url.href} title="Open on my device" {...external}><Icon name="diagonal" /> {site ? 'Open ' + site.name : 'Open Externally'}</a>}
        {url && <CopyLink href={url.href} />}
        {entry?.direct && <FindSitePages source={url} onFollow={onFollow} />}
        <button type="button" onClick={onRetry}><Icon name="refresh" /> Retry</button>
        {url && <>
          {onReader && <button type="button" onClick={onReader}><Icon name="note" /> Open in Reader View</button>}
          {onEmbed && <button type="button" onClick={onEmbed}><Icon name="globe" /> Try embedded page</button>}
          {onSummarize && <button type="button" onClick={() => onSummarize(entry)}><Icon name="sparkles" /> Summarize with Turbo AI</button>}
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
  const player = videoPlayer(source.href);
  const [target, setTarget] = useState(() => {
    if (readerOnly || player && passage || previous?.mode === 'reader') return 'reader';
    if (player && previous?.mode !== 'excerpt') return 'player';
    return previous?.mode || (excerpt ? 'excerpt' : 'web');
  });
  const [attempt, setAttempt] = useState(0);
  // Only reader text can resume from memory. Always check the site again before a new embed.
  const [page, setPage] = useState(() => target === 'reader' ? previous?.page ?? null : null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [denied, setDenied] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // An explicit request can try the embed after the text check failed.
  const [embedOnly, setEmbedOnly] = useState(false);
  const abortLoading = useRef(null);
  const freshLoad = useRef(false);
  const url = source.href;
  const title = page?.title || entry.title || source.hostname;
  const site = siteSearch(source);
  const hasText = Boolean(page?.paragraphs.length);
  const hasLinks = Boolean(page?.links?.length);
  const reader = target === 'reader' || target === 'excerpt';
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
  const emptyReader = target === 'reader' && page && !hasText && !hasLinks;
  const message = error || (blocked ? 'Open the interactive site in a new tab.' :
    emptyReader ? (page.requiresJavaScript
      ? 'This page builds its text with JavaScript. Reader cannot run scripts, so it found no public text. Try the web page or open the original.'
      : 'This page has no readable public text. It may need sign-in, a subscription, or JavaScript.') : '');
  const frame = target === 'web' && !page?.mediaType && !message && (Boolean(page) || embedOnly);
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
    if (!passage || notice) return;
    if (target === 'player' || target === 'excerpt' && !excerpt?.includes(passage.quote)) {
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
  }, [passage, hasText, target, notice]);

  function showSavedCopy() {
    const saved = getReading(url);
    if (!saved) return false;
    const data = { url: saved.url, title: saved.title, paragraphs: saved.paragraphs, truncated: saved.truncated, offline: true };
    setPage(data);
    setTarget('reader');
    onPage(data, 'reader', !attempt && previous?.mode === 'reader' ? previous.scrollTop : 0);
    return true;
  }

  function showText(reason) {
    if (!hasText && !excerpt && !hasLinks) { setError(reason); return; }
    const mode = hasText || hasLinks && !excerpt ? 'reader' : 'excerpt';
    setTarget(mode);
    setNotice(reason);
    onPage(page, mode, 0);
  }

  useEffect(() => {
    if (target === 'player' || target === 'excerpt' || page) return;
    if (!reader && embedOnly) return;
    if ((reader || navigator.onLine === false) && showSavedCopy()) return;
    const controller = new AbortController();
    abortLoading.current = () => controller.abort();
    const fresh = freshLoad.current;
    freshLoad.current = false;
    getReaderPage(url, controller.signal, { citation: target === 'reader' && Boolean(passage), fresh }).then(data => {
      if (controller.signal.aborted) return;
      // A failed frame check does not mean the site was unreadable. Display
      // the public text immediately without navigating the frame at all.
      let mode = target;
      if (data.blockedBy && (data.paragraphs.length || data.links?.length)) mode = 'reader';
      else if (excerpt && !data.paragraphs.length && (data.blockedBy || reader)) {
        mode = 'excerpt';
        setNotice('The page has no readable text. This is the source excerpt.');
      }
      setPage(data);
      setTarget(mode);
      onPage(data, mode, !attempt && previous?.mode === mode ? previous.scrollTop : 0);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      if ((reason instanceof TypeError || reason.name === 'TimeoutError' || reason.reason === 'offline' ||
        reason.reason === 'network' || reason.status >= 500 && !reason.reason) && showSavedCopy()) return;
      setDenied(['private', 'address', 'privacy-disabled', 'redirect', 'format'].includes(reason.reason));
      showText(reason.name === 'TimeoutError' ? 'The site took too long to respond.' :
        reason.reason === 'offline' ? 'You are offline. Reconnect, or read a saved copy in Reader View.' :
        reason instanceof TypeError ? 'The site could not be reached. Check your connection and try again.' : reason.message);
    });
    return () => { abortLoading.current = null; controller.abort(); };
  }, [url, target, page, attempt, embedOnly]);

  useEffect(() => {
    if (!frame) return;
    const timer = !loaded && setTimeout(() => showText('The interactive page took too long to open.'), 12000);
    function violation(event) {
      if (event.disposition === 'report' || !['frame-src', 'child-src', 'frame-ancestors'].includes(event.effectiveDirective)) return;
      if (!event.blockedURI || publicAddress(event.blockedURI)?.origin === source.origin) showText('The site’s security policy prevents embedding the interactive page.');
    }
    document.addEventListener('securitypolicyviolation', violation);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('securitypolicyviolation', violation);
    };
  }, [frame, loaded, source.origin]);

  function changeView(next, refresh = false) {
    setError('');
    setNotice('');
    setDenied(false);
    setLoaded(false);
    setEmbedOnly(false);
    if (player && next === 'web') {
      setPage(null);
      setTarget('player');
      onPage(null, 'web');
      return;
    }
    freshLoad.current = refresh;
    const reset = refresh || (next === 'web' && page && (page.offline || page === previous?.page));
    if (reset) setPage(null);
    onPage(reset ? null : page, next);
    setTarget(next);
    setAttempt(count => count + 1);
  }

  function tryEmbed() {
    setError('');
    setNotice('');
    setLoaded(false);
    freshLoad.current = true;
    setPage(null);
    setTarget('web');
    setEmbedOnly(true);
    setAttempt(count => count + 1);
  }

  function stopLoading() {
    if (frame) { showText('Opening stopped.'); return; }
    if (!abortLoading.current) return;
    abortLoading.current();
    showText('Opening stopped. Try again when you are ready.');
  }

  function read() {
    if (target !== 'excerpt' && !hasText && excerpt) changeView('excerpt');
    else changeView('reader', !hasText);
  }

  const waiting = !message && !embedOnly && target !== 'excerpt' && (!page || !reader && !loaded);
  const preview = waiting && (excerpt || page?.paragraphs?.[0]);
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
  if (target === 'player' || page?.mediaType) {
    return <VideoView source={source} entry={entry} player={player} file={page?.mediaType ? page : null}
      onRead={player ? () => changeView(excerpt ? 'excerpt' : 'reader') : null} />;
  }
  return <>
    <div className="orbit-remote-mode-row" role="group" aria-label="Source view">
      <button type="button" aria-pressed={reader} onClick={read}>
        <Icon name="note" size={14} /> Reader
      </button>
      {player ? <button type="button" onClick={() => changeView('web')}><Icon name="play" size={14} /> Video</button>
        : page?.blockedBy && reader
        ? <button type="button" aria-label="Refresh page" onClick={() => changeView('web', true)}><Icon name="refresh" size={14} /> Refresh</button>
        : <button type="button" aria-pressed={!reader} onClick={() => changeView('web', Boolean(message))}>
          <Icon name="globe" size={14} /> Web page
        </button>}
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
      {!message && (!reader || canAsk) && <button type="button" className="orbit-summarize" onClick={() => onSummarize(summarySource)}>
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
      {message && <Recovery entry={summarySource} message={message} siteOnly={blocked && !error} onFollow={onFollow}
        onSummarize={hasText || excerpt ? onSummarize : null}
        onRetry={() => changeView('web', true)} onReader={offline || hasText || excerpt ? read : null}
        onEmbed={player || page?.blockedBy || denied ? undefined : tryEmbed} />}
      {waiting && <div className="orbit-remote-loading">
        <div className="orbit-wait-label" role="status"><Icon name="orbit" size={23} />
          {reader ? 'Preparing Reader View…' : 'Opening ' + source.hostname + '…'}
        </div>
        {preview && <div className="orbit-wait-excerpt">
          <span>{excerpt ? 'Source excerpt' : 'Page preview'}</span>
          <strong dir="auto">{title}</strong>
          <p dir="auto">{preview.length > 380 ? preview.slice(0, 379) + '…' : preview}</p>
        </div>}
        <div className="orbit-wait-actions">
          {entry.direct && !preview && <FindSitePages source={source} onFollow={onFollow} />}
          <button type="button" className="orbit-remote-stop" onClick={stopLoading}>Stop loading</button>
        </div>
      </div>}
      {!message && reader && !waiting && <Reader source={source} title={title}
        passage={target === 'excerpt' && passage && !excerpt.includes(passage.quote) ? null : passage} onLocated={onLocated}
        excerpt={target === 'excerpt'} paragraphs={target === 'excerpt' ? [excerpt] : page.paragraphs}
        offset={!attempt && previous?.mode === target ? previous.scrollTop : 0}
        onScroll={top => onPage(page, target, top)}
        truncated={page?.truncated}>
        {(notice || page?.offline || page?.blockedBy || page?.descriptionOnly || hasLinks && !hasText) && <div className="orbit-reader-access">
          <span role="status">{notice || (page.offline ? 'Saved copy on this device.' :
            !hasText && hasLinks ? 'Follow a link below or open the interactive site in a new tab.' :
            page.descriptionOnly ? 'Site description. Open the original for the full page.' : 'Showing page text. The interactive site opens in a new tab.')}</span>
          {notice && <button type="button" onClick={() => changeView('web', true)}>Retry</button>}
          {!page?.offline && <a href={url} {...external}>Open {source.hostname.replace(/^www\./, '')} <Icon name="diagonal" size={14} /></a>}
        </div>}
        {site && !page?.offline && (page?.blockedBy || page?.descriptionOnly || notice) && <SiteSearch site={site} onFollow={onFollow} />}
        {target === 'reader' && hasLinks && <PageLinks entry={entry} links={page.links} only={!hasText} onFollow={onFollow} />}
      </Reader>}
      {frame && <iframe key={attempt} data-loaded={loaded} className="orbit-remote-frame" title={'Source page: ' + title}
        src={url} sandbox="allow-scripts allow-forms allow-same-origin" referrerPolicy="no-referrer"
        allow="camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'"
        onLoad={() => setLoaded(true)} onError={() => showText('The browser could not load the interactive page.')} />}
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
  const search = searchDetails(entry);
  const clip = selectedVideo(tab?.entries[tab.index - 1], entry?.url);
  const searchView = useRef(null);
  const [reload, setReload] = useState(0);
  const key = tab?.id + ':' + tab?.index + ':' + source?.href + (entry?.deferred ? ':deferred' : search ? ':results' : '');
  function navigate(value) {
    if (value === source?.href || value.url === source.href && Boolean(value.search) === Boolean(search)) {
      if (search && searchView.current) return searchView.current.refresh();
      if (!search) onPage(tab.id, entry.url, null, 'web');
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
      <span className="orbit-remote-name"><Icon name="globe" /> {search ? 'Search results' : 'Source browser'}</span>
      {source && !search && <a className="orbit-compact-external" href={source.href} {...external}>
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
    <AddressBar key={key} source={source} search={search} onNavigate={navigate} onBack={onBack} onForward={onForward}
      canBack={tab?.index > 0} canForward={tab?.index < tab?.entries.length - 1} />
    {source && <BrowserBoundary key={key + ':' + reload + ':' + readerRequest} entry={entry} onSummarize={onSummarize} onClose={onClose}>
      {(readerOnly, attempt) => search ? <WebResults key={attempt} entry={entry} {...search} onNavigate={onNavigate}
        controller={searchView} onSummarize={onSummarize} /> :
        clip && !readerOnly ? <VideoView entry={entry} source={source} file={clip} /> :
        <RemoteDocument key={attempt} entry={entry} source={source} readerOnly={readerOnly}
        passage={passage?.id === tab.id && passage.url === source.href ? passage : null} onLocated={onLocated} onAskPage={onAskPage}
        onSummarize={onSummarize} restore={() => attempt ? null : restorePage(tab.id, entry)}
        onFollow={value => onNavigate(value)}
        onPage={(page, mode, offset) => onPage(tab.id, entry.url, page, mode, offset)} />}
    </BrowserBoundary>}
  </aside>;
}
