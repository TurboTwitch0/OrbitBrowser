import React, { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { readingMatches, rememberSearch } from './intent.js';
import { fold } from './match.js';
import { READINGS_KEY } from './readings.js';
import { searchDestination } from './search-request.js';
import { videoPlayer } from './video.js';
import { findVideos, videoProblem, videoTopic } from './video-search.js';
import { Icon } from './RemoteControls.jsx';
import { REFERENCE_ATTRIBUTION } from './turbo-search.js';
import { browsingEnabled, dashboardKey, engineLinks, findWebPages, searchProblem, webShortcut } from './web-search.js';
import './web-results.css';

// Keep the list and its position on Back, without storing provider responses
// in the user's history or sharing a cache between browser profiles.
const visits = new WeakMap();
const videoVisits = new WeakMap();
const external = { target: '_blank', rel: 'noopener noreferrer' };

// Only a live, validated Commons result has provider-supplied media metadata.
// Restored entries, bookmarks and pasted URLs go through the usual site check.
export function selectedVideo(previous, url) {
  return videoVisits.get(previous)?.find(item => item.url === url);
}

export function resultSources(entry) {
  return (visits.get(entry)?.items || []).slice(0, 5).map(({ url, title, snippet }) =>
    ({ url, title, excerpt: snippet }));
}

function NewTab({ href, children, label, className }) {
  return <a className={className} href={href} aria-label={label} {...external}>
    {children}<svg width="14" height="14" stroke="currentColor" fill="none" strokeWidth="1.7" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 18 18 6M7 6h11v11" /></svg>
  </a>;
}

export function useSearchAllowed(job) {
  const [allowed, setAllowed] = useState(browsingEnabled);
  useEffect(() => {
    const sync = event => {
      if (event.key && !['orbit.privacy.v1', dashboardKey].includes(event.key)) return;
      const enabled = browsingEnabled();
      if (!enabled) job?.current?.abort();
      setAllowed(enabled);
    };
    window.addEventListener('storage', sync);
    window.addEventListener('orbit:privacy-change', sync);
    window.addEventListener('orbit:browse', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('orbit:privacy-change', sync);
      window.removeEventListener('orbit:browse', sync);
    };
  }, [job]);
  return allowed;
}

function videoDetails({ seconds, size }) {
  const duration = seconds ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ' · ' : '';
  return duration + (size > 1e9 ? (size / 1e9).toFixed(1) + ' GB' :
    size < 1e6 ? Math.ceil(size / 1000) + ' KB' : (size / 1e6).toFixed(1) + ' MB');
}

// Commons is an explicit, second search. An empty or busy media index must
// not replace normal web results, and opening a list never fetches a video.
function VideoSearch({ entry, query, openPage }) {
  const [items, setItems] = useState(() => videoVisits.get(entry) || []);
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(false);
  const job = useRef(null);
  useEffect(() => () => job.current?.abort(), []);
  async function search() {
    const request = new AbortController();
    job.current?.abort();
    job.current = request;
    setPending(true);
    setProblem('');
    try {
      const matches = await findVideos(query, request.signal);
      if (request.signal.aborted) return;
      if (!matches.length) { setProblem('No supported videos matched on Wikimedia Commons. Try a shorter topic.'); return; }
      videoVisits.set(entry, matches);
      setItems(matches);
    } catch (error) {
      if (!request.signal.aborted) setProblem(videoProblem(error));
    } finally {
      if (!request.signal.aborted) setPending(false);
    }
  }
  function close() {
    job.current?.abort();
    videoVisits.delete(entry);
    setItems([]);
    setPending(false);
    setProblem('');
  }
  const count = items.length;
  return <section className="web-videos" aria-label="Wikimedia Commons videos">
    <div className="web-video-actions">
      {count || pending ? <span>{pending ? 'Searching Wikimedia Commons…' : 'Wikimedia Commons'}</span> : null}
      {!count && !pending && <button type="button" onClick={search}>
        <Icon name={problem ? 'refresh' : 'play'} /> {problem ? 'Retry video search' : 'Find videos on Wikimedia Commons'}
      </button>}
      {(count > 0 || pending || problem) && <button type="button" onClick={close}>
        <Icon name="close" /> {pending ? 'Stop video search' : 'Hide videos'}
      </button>}
    </div>
    <div aria-live="polite" aria-atomic="true" className={problem ? 'web-hint' : 'orbit-remote-sr-only'}>
      {problem || (pending ? 'Searching for videos' : count ? count + (count === 1 ? ' video' : ' videos') + ' from Wikimedia Commons' : '')}
    </div>
    {count > 0 && <ol>
      {items.map(item => <li key={item.url}>
        <a data-video-result="" href={item.url} {...external} onClick={event => openPage(event, item)}>
          <Icon name="play" size={19} />
          <span><bdi>{item.title}</bdi><small>{videoDetails(item)}</small></span>
        </a>
        <NewTab href={item.credits} label={'Source and license for ' + item.title}>Source</NewTab>
      </li>)}
    </ol>}
  </section>;
}

export function WebResults({ entry, query, engine, onNavigate, controller, onSummarize }) {
  const [result, setResult] = useState(() => visits.get(entry));
  const [problem, setProblem] = useState('');
  const list = useRef(null);
  const job = useRef(null);
  const allowed = useSearchAllowed(job);
  const [saved, setSaved] = useState(() => readingMatches(fold(query)));
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const enabled = allowed && online;
  const [pending, setPending] = useState(() => enabled && !entry.deferred && !result);
  const loading = enabled && pending;
  const shortcut = webShortcut(query);
  const links = engineLinks(query, engine);
  const alternate = engine === 'google' ? 'DuckDuckGo' : 'Google';

  // An offline submission belongs to the user. Show saved matches immediately
  // and wait for an explicit retry before sending anything on reconnection.
  useEffect(() => {
    function connection() {
      const connected = navigator.onLine !== false;
      if (!connected) {
        job.current?.abort();
        setPending(false);
        setProblem('');
      }
      setOnline(connected);
    }
    function updateSaved(event) {
      if (!event.key || event.key === READINGS_KEY) setSaved(readingMatches(fold(query)));
    }
    window.addEventListener('orbit:connection-change', connection);
    window.addEventListener('storage', updateSaved);
    connection();
    return () => {
      window.removeEventListener('orbit:connection-change', connection);
      window.removeEventListener('storage', updateSaved);
    };
  }, [query]);

  // A refresh is for the same visit. Only a successful replacement gets to
  // displace existing links, scroll position and sources for a local summary.
  function refresh() {
    if (!enabled || pending) return;
    if (entry.deferred) return onNavigate({ ...entry, deferred: false });
    setProblem('');
    setPending(true);
  }
  useImperativeHandle(controller, () => ({ refresh }));
  useEffect(() => {
    if (!enabled) { setPending(false); return; }
    if (!pending) return;
    const request = new AbortController();
    const { signal } = request;
    job.current = request;
    findWebPages(query, signal).then(data => {
      if (signal.aborted) return;
      if (!data.items.length) { setProblem('No matching pages in these indexes.'); return; }
      visits.set(entry, data);
      setResult(data);
      rememberSearch(query, 'auto');
    }).catch(error => {
      if (!signal.aborted) setProblem(searchProblem(error));
    }).finally(() => {
      if (!signal.aborted) setPending(false);
    });
    return () => request.abort();
  }, [entry, query, enabled, pending]);

  useLayoutEffect(() => {
    if (result && list.current) {
      list.current.scrollTop = result.top || 0;
      if (result.active) {
        const links = list.current.querySelectorAll('[data-result], [data-video-result]');
        Array.from(links).find(link => link.href === result.active)?.focus({ preventScroll: true });
      }
    }
  }, [result]);

  function openPage(event, item, offline = false) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (result) {
      result.top = list.current.scrollTop;
      result.active = item.url;
    }
    if (onNavigate({ url: item.url, title: item.title, excerpt: item.snippet, quote: offline ? item.quote : undefined,
      view: { mode: offline ? 'reader' : 'web', scrollTop: 0 } }) !== false) event.preventDefault();
  }
  function stop() {
    job.current?.abort();
    setPending(false);
    setProblem('Search stopped.');
  }
  const items = result?.items || [];
  const count = items.length + (items.length === 1 ? ' web result' : ' web results');
  const notice = !allowed ? 'Online search is off. Check Browse Web and Privacy Center.'
    : !online ? 'You’re offline. Reconnect to search the web.'
    : loading ? (result ? 'Refreshing results…' : 'Searching the web…')
    : problem || (!result ? 'Ready to search the web.' : '');
  const status = result ? (notice ? notice + ' Showing ' + count + ' from earlier.' : count) : notice;
  const videoIntent = /\b(?:youtube|videos?|clips?|footage|watch|documentary|movies?)\b/i.test(query);
  const videoSearch = enabled && videoTopic(query) && <VideoSearch entry={entry} query={query} openPage={openPage} />;
  return <section data-search-results="" className="web-results" aria-label="Web results" ref={list}
    onScroll={event => { if (result) result.top = event.currentTarget.scrollTop; }}>
    <div className="web-inner">
      <div className="web-eyebrow">Web search</div>
      <h2 dir="auto">{query}</h2>
      {enabled && <nav className="web-engines" aria-label="Open search in a new tab">
        {links.map(link => <NewTab key={link.label} href={link.url} label={'Search ' + link.label + ' in a new tab'}>{link.label}</NewTab>)}
      </nav>}
      {shortcut && enabled && <NewTab className="web-direct" href={shortcut.url}>
        <strong>{shortcut.label}</strong><small>{new URL(shortcut.url).hostname.replace(/^www\./, '')}</small>
      </NewTab>}
      {shortcut?.note && enabled && <p className="web-hint">{shortcut.note}</p>}
      {videoIntent && videoSearch}
      <div className="web-status">
        <span role="status">{status}</span>
        {loading && <button type="button" onClick={stop}>Stop search</button>}
        {result && !loading && (online ? <NewTab href={result.provider.url}>{result.provider.name}</NewTab> : <span className="web-provider">{result.provider.name}</span>)}
      </div>
      {enabled && !pending && (problem || !result) && <div className="web-retry">
        {problem && <>
          <NewTab href={links[0].url}>Search on {links[0].label}</NewTab>
          <NewTab href={searchDestination(query, alternate.toLowerCase())}>Try {alternate}</NewTab>
        </>}
        <button type="button" onClick={refresh}>Retry web search</button>
      </div>}
      {saved.length > 0 && <div className="web-saved">
        <h3>Saved on this device</h3>
        {saved.map(item => <div key={item.url}>
          <a href={item.url} {...external} onClick={event => openPage(event, item, true)}>
            {item.title}<span>Read offline</span>
          </a>
          {item.description && <p dir="auto">{item.description}</p>}
        </div>)}
      </div>}
      {loading && !result && <div className="web-pending" aria-hidden="true"><span /><span /><span /></div>}
      {items.length > 0 && <ol className="web-list">
        {items.map(item => <li key={item.url}>
          <div className="web-site">
            <span aria-hidden="true">{item.host[0].toUpperCase()}</span>
            <bdi>{item.host}{videoPlayer(item.url) && ' · Video'}</bdi>
            {online && <NewTab href={item.url} label={'Open ' + item.title + ' in a new tab'}>Open site</NewTab>}
          </div>
          <a data-result="" dir="auto" className="web-title" href={item.url} {...external} onClick={event => openPage(event, item)}>{item.title}</a>
          {item.snippet && <p dir="auto">{item.snippet}</p>}
        </li>)}
      </ol>}
      {items.some(item => item.snippet && /(^|\.)wikipedia\.org$/.test(item.host)) &&
        <p className="web-credit">{REFERENCE_ATTRIBUTION.notice}{' '}
          <NewTab href={REFERENCE_ATTRIBUTION.licenseUrl}>{REFERENCE_ATTRIBUTION.license}</NewTab>
        </p>}
      {!videoIntent && videoSearch}
      {result && <div className="web-bottom">
        {enabled && <NewTab className="web-more" href={links[0].url}>More results on {links[0].label}</NewTab>}
        <button type="button" className="web-more" onClick={() => onSummarize({ ...entry, results: resultSources(entry) })}>
          Summarize results
        </button>
      </div>}
    </div>
  </section>;
}
