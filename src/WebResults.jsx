import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { readingMatches, rememberSearch } from './intent.js';
import { fold } from './match.js';
import { searchDestination } from './search-request.js';
import { REFERENCE_ATTRIBUTION } from './turbo-search.js';
import { browsingEnabled, dashboardKey, engineLinks, findWebPages, searchProblem, webShortcut } from './web-search.js';
import './web-results.css';

// Keep the list and its position on Back, without storing provider responses
// in the user's history or sharing a cache between browser profiles.
const visits = new WeakMap();
const external = { target: '_blank', rel: 'noopener noreferrer' };

export function refreshResults(entry) {
  visits.delete(entry);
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

export function WebResults({ entry, query, engine, onNavigate, onRetry, onSummarize }) {
  const [result, setResult] = useState(() => visits.get(entry));
  const [problem, setProblem] = useState('');
  const list = useRef(null);
  const job = useRef(null);
  const allowed = useSearchAllowed(job);
  const saved = useMemo(() => readingMatches(fold(query)), [query]);
  const shortcut = webShortcut(query);
  const links = engineLinks(query, engine);
  const alternate = engine === 'google' ? 'DuckDuckGo' : 'Google';

  useEffect(() => {
    if (!allowed || result || problem) return;
    if (navigator.onLine === false) { setProblem(searchProblem()); return; }
    const controller = new AbortController();
    const { signal } = controller;
    job.current = controller;
    findWebPages(query, signal).then(data => {
      if (signal.aborted) return;
      if (!data.items.length) { setProblem('No matching pages in these indexes.'); return; }
      visits.set(entry, data);
      setResult(data);
      rememberSearch(query, 'auto');
    }).catch(error => {
      if (!signal.aborted) setProblem(searchProblem(error));
    });
    return () => controller.abort();
  }, [entry, query, allowed, result, problem]);

  useLayoutEffect(() => {
    if (result && list.current) {
      list.current.scrollTop = result.top || 0;
      if (result.active) {
        const links = list.current.querySelectorAll('[data-result]');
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
    if (onNavigate({ url: item.url, title: item.title, excerpt: item.snippet,
      view: { mode: offline ? 'reader' : 'web', scrollTop: 0 } }) !== false) event.preventDefault();
  }
  function stop() {
    job.current?.abort();
    setProblem('Search stopped.');
  }
  const items = result?.items || [];
  const loading = allowed && !result && !problem;
  const status = result ? items.length + (items.length === 1 ? ' web result' : ' web results')
    : !allowed ? 'Online search is off. Check Browse Web and Privacy Center.'
    : problem || 'Searching the web…';
  return <section data-search-results="" className="web-results" aria-label="Web results" ref={list}
    onScroll={event => { if (result) result.top = event.currentTarget.scrollTop; }}>
    <div className="web-inner">
      <div className="web-eyebrow">Web search</div>
      <h2 dir="auto">{query}</h2>
      {allowed && <nav className="web-engines" aria-label="Open search in a new tab">
        {links.map(link => <NewTab key={link.label} href={link.url} label={'Search ' + link.label + ' in a new tab'}>{link.label}</NewTab>)}
      </nav>}
      {shortcut && allowed && <NewTab className="web-direct" href={shortcut.url}>
        <strong>{shortcut.label}</strong><small>{new URL(shortcut.url).hostname.replace(/^www\./, '')}</small>
      </NewTab>}
      {shortcut?.note && allowed && <p className="web-hint">{shortcut.note}</p>}
      <div className="web-status">
        <span role="status">{status}</span>
        {loading && <button type="button" onClick={stop}>Stop search</button>}
        {result && <NewTab href={result.provider.url}>{result.provider.name}</NewTab>}
      </div>
      {allowed && problem && <div className="web-retry">
        <NewTab href={links[0].url}>Search on {links[0].label}</NewTab>
        <NewTab href={searchDestination(query, alternate.toLowerCase())}>Try {alternate}</NewTab>
        <button type="button" onClick={onRetry}>Retry web search</button>
      </div>}
      {saved.length > 0 && <div className="web-saved">
        <h3>Saved on this device</h3>
        {saved.map(item => <a key={item.url} href={item.url} {...external} onClick={event => openPage(event, item, true)}>
          {item.title}<span>Read offline</span>
        </a>)}
      </div>}
      {loading && <div className="web-pending" aria-hidden="true"><span /><span /><span /></div>}
      {items.length > 0 && <ol className="web-list">
        {items.map(item => <li key={item.url}>
          <div className="web-site">
            <span aria-hidden="true">{item.host[0].toUpperCase()}</span>
            <bdi>{item.host}</bdi>
            <NewTab href={item.url} label={'Open ' + item.title + ' in a new tab'}>Open site</NewTab>
          </div>
          <a data-result="" dir="auto" className="web-title" href={item.url} {...external} onClick={event => openPage(event, item)}>{item.title}</a>
          {item.snippet && <p dir="auto">{item.snippet}</p>}
        </li>)}
      </ol>}
      {items.some(item => item.snippet && /(^|\.)wikipedia\.org$/.test(item.host)) &&
        <p className="web-credit">{REFERENCE_ATTRIBUTION.notice}{' '}
          <NewTab href={REFERENCE_ATTRIBUTION.licenseUrl}>{REFERENCE_ATTRIBUTION.license}</NewTab>
        </p>}
      {result && <div className="web-bottom">
        {allowed && <NewTab className="web-more" href={links[0].url}>More results on {links[0].label}</NewTab>}
        <button type="button" className="web-more" onClick={() => onSummarize({ ...entry, results: resultSources(entry) })}>
          Summarize results
        </button>
      </div>}
    </div>
  </section>;
}
