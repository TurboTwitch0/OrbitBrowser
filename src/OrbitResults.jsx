import React, { useEffect, useId, useMemo, useState } from 'react';
import { publicAddress } from './state.js';
import { sourceList, pointEvidence, reviewedClaims } from './citation-evidence.js';
import { sourceNumber } from './evidence-digest.js';
import { followUps } from './follow-ups.js';
import { REFERENCE_ATTRIBUTION } from './turbo-search.js';
import { copyAnswer } from './copy-answer.js';
import { Practice, practiceCards } from './Practice.jsx';
import { LearningResult, FlashcardsResult, ExamResult, TeachResult } from './LearningPanels.jsx';
import { hasChoices } from './exam.js';
import { subjectProgress } from './study-progress.js';
import './answer-controls.css';
import './orbit-results.css';
import './intelligence.css';

const AGENT_LABELS = { stocks: 'TurboStocks', study: 'OrbitStudy', browser: 'TurboBrowser' };

// The heading is drawn above the body, so a body that repeats it would print
// the title twice.
function withoutLeadingHeading(result) {
  const text = typeof result?.text === 'string' ? result.text : '';
  const heading = typeof result?.heading === 'string' ? result.heading.trim().toLowerCase() : '';
  if (!text || !heading) return text;
  const lines = text.split('\n');
  const first = lines.findIndex(line => line.trim());
  const match = first < 0 ? null : /^\s{0,3}#{1,6}\s*(.+?)\s*$/.exec(lines[first]);
  if (!match || match[1].toLowerCase() !== heading) return text;
  return lines.slice(first + 1).join('\n').replace(/^\s+/, '');
}
const RANGE_OPTIONS = [['1M', 31], ['3M', 93], ['ALL', Infinity]];

function Icon({ name, size = 17, ...props }) {
  const paths = {
    copy: <><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1" /></>,
    canvas: <><rect x="3" y="3" width="7" height="7" rx="1.4" /><rect x="14" y="3" width="7" height="7" rx="1.4" /><rect x="3" y="14" width="7" height="7" rx="1.4" /><rect x="14" y="14" width="7" height="7" rx="1.4" /></>,
    tabs: <><path d="M8 4h11a2 2 0 0 1 2 2v10"/><rect x="3" y="8" width="14" height="12" rx="2" /><path d="M3 12h14"/></>,
    arrow: <><path d="M5 12h14M12 5l7 7-7 7" /></>,
    external: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5" /></>,
    book: <><path d="M4 5h6a3 3 0 0 1 3 3v12a3 3 0 0 0-3-2H4zM13 8a3 3 0 0 1 3-3h5v13h-5a3 3 0 0 0-3 2" /></>,
    chart: <><path d="M4 4v16h17M7 14l4-5 4 3 6-7" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>,
    spark: <><path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    eye: <><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name] || paths.spark}</svg>;
}

function safeUrl(value) {
  return publicAddress(value)?.href || null;
}

function SourceLink({ source, onOpenSource, children, className = '', ...props }) {
  const url = safeUrl(source?.url);
  if (!url) return <span className={className}>{children}</span>;
  return typeof onOpenSource === 'function'
    ? <button type="button" className={className} onClick={() => onOpenSource({ ...source, url })} {...props}>{children}</button>
    : <a className={className} href={url} target="_blank" rel="noopener noreferrer" {...props}>{children}</a>;
}

function PlainText({ text, className = '' }) {
  return typeof text === 'string' && text.trim() ? <div className={`or-plain-text ${className}`}>{text}</div> : null;
}

function Sources({ sources, onOpenSource, result }) {
  if (!sources.length) return null;
  return <section className="or-sources" aria-label="Sources">
    <div className="or-section-label"><span>Sources</span><span>{sources.length} {sources.length === 1 ? 'source' : 'sources'}</span></div>
    <div className="or-source-grid">
      {sources.map((source, i) => <SourceLink key={source.url} source={source} onOpenSource={onOpenSource} className="or-source-card" aria-label={`Read source: ${source.title}`}>
        <span className="or-source-copy">
          <span className="or-source-domain">[{sourceNumber(result, i)}] {new URL(source.url).hostname.replace(/^www\./, '')}</span>
          <strong>{source.title}</strong>
          {source.excerpt && <span className="or-source-excerpt">{source.excerpt.slice(0, 600)}</span>}
        </span>
        <Icon name="external" size={14} />
      </SourceLink>)}
    </div>
    {sources.some(item => new URL(item.url).hostname.endsWith('.wikipedia.org')) &&
      <p className="or-credit">{REFERENCE_ATTRIBUTION.notice}{' '}
        <a href={REFERENCE_ATTRIBUTION.licenseUrl} target="_blank" rel="noopener noreferrer">{REFERENCE_ATTRIBUTION.license}</a>
      </p>}
    {sources.some(item => new URL(item.url).hostname === 'en.wiktionary.org') &&
      <p className="or-credit">Wiktionary contributors via Free Dictionary API ·{' '}
        <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 3.0</a>
      </p>}
    {sources.some(item => new URL(item.url).hostname === 'developer.mozilla.org') &&
      <p className="or-credit">Excerpts by MDN contributors, shortened for display.{' '}
        <a href="https://creativecommons.org/licenses/by-sa/2.5/" target="_blank" rel="noopener noreferrer">CC BY-SA 2.5</a>
      </p>}
  </section>;
}

function formatDate(value, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(date) : String(value || 'Date unavailable');
}

function money(value, currency) {
  if (!Number.isFinite(value)) return '—';
  const digits = Math.abs(value) > 0 && Math.abs(value) < 1 ? 4 : 2;
  if (currency === 'GBp') return `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: digits }).format(value)} GBp`;
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: digits }).format(value); }
  catch { return `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: digits }).format(value)}${currency ? ` ${currency}` : ''}`; }
}

function MarketChart({ rows, currency, symbol }) {
  const [range, setRange] = useState('1M');
  const gradientId = `orbit-chart-${useId().replace(/:/g, '')}`;
  const filtered = useMemo(() => {
    const days = RANGE_OPTIONS.find(option => option[0] === range)?.[1] || Infinity;
    const latestTime = Date.parse(rows.at(-1)?.date || '');
    const subset = rows.filter(row => days === Infinity || Date.parse(row.date) >= latestTime - days * 86400000);
    return subset.length ? subset : rows;
  }, [rows, range]);
  const [selectedIndex, setSelectedIndex] = useState(Math.max(filtered.length - 1, 0));
  useEffect(() => { setSelectedIndex(Math.max(filtered.length - 1, 0)); }, [filtered]);
  const index = Math.max(0, Math.min(selectedIndex, filtered.length - 1));
  const selected = filtered[index];
  if (!filtered.length) return <p className="or-empty-chart">Closing price history is unavailable.</p>;
  const prices = filtered.map(row => row.close);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const span = high - low || Math.max(high * 0.02, 1);
  const chartHeight = 176;
  const y = value => high === low ? chartHeight / 2 : 17 + (high - value) / span * (chartHeight - 32);
  const x = position => filtered.length === 1 ? 340 : 8 + position / (filtered.length - 1) * 664;
  const points = filtered.map((row, position) => `${x(position)},${y(row.close)}`).join(' ');
  const area = `M ${x(0)} ${chartHeight} L ${points.replaceAll(' ', ' L ')} L ${x(filtered.length - 1)} ${chartHeight} Z`;
  const periodChange = filtered.at(-1).close - filtered[0].close;
  function inspect(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    setSelectedIndex(Math.round(fraction * (filtered.length - 1)));
  }
  return <section className="or-chart-section" aria-label={`${symbol} closing price history`}>
    <div className="or-chart-controls"><div className="or-range-buttons" role="group" aria-label="Price history range">{RANGE_OPTIONS.map(([label]) => <button type="button" key={label} aria-pressed={range === label} onClick={() => setRange(label)}>{label === 'ALL' ? 'All' : label}</button>)}</div><span className={`or-period-change ${periodChange < 0 ? 'is-negative' : ''}`}>{periodChange < 0 ? '↘' : periodChange > 0 ? '↗' : '→'} {money(Math.abs(periodChange), currency)} <span>in selected period</span></span></div>
    <div className="or-chart-reading"><span>{formatDate(selected.date)}</span><strong>{money(selected.close, currency)}</strong><span className="or-chart-reading-label">close</span></div>
    <div className="or-chart" onPointerMove={inspect}>
      <svg viewBox={`0 0 688 ${chartHeight}`} preserveAspectRatio="none" role="img" aria-label={`${filtered.length} daily closing prices from ${formatDate(filtered[0].date)} to ${formatDate(filtered.at(-1).date)}. Lowest ${money(low, currency)}; highest ${money(high, currency)}.`}>
        <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="currentColor" stopOpacity="0.18" /><stop offset="100%" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
        {[24, 72, 120, 168].map(value => <line key={value} x1="0" x2="688" y1={value} y2={value} className="or-chart-grid" />)}
        <path d={area} fill={`url(#${gradientId})`} stroke="none" />
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
        <line x1={x(index)} x2={x(index)} y1="4" y2={chartHeight} className="or-chart-cursor" />
        <circle cx={x(index)} cy={y(selected.close)} r="4" fill="currentColor" stroke="#141a29" strokeWidth="3" />
      </svg>
    </div>
    <div className="or-chart-axis"><span>{formatDate(filtered[0].date, { month: 'short', day: 'numeric' })}</span><span>{formatDate(filtered[Math.floor((filtered.length - 1) / 2)].date, { month: 'short', day: 'numeric' })}</span><span>{formatDate(filtered.at(-1).date, { month: 'short', day: 'numeric' })}</span></div>
    <label className="or-chart-inspect"><span>Explore a trading day <span>← →</span></span><input type="range" min="0" max={Math.max(filtered.length - 1, 0)} value={index} step="1" onChange={event => setSelectedIndex(Number(event.target.value))} aria-label="Inspect closing price by trading day" aria-valuetext={`${formatDate(selected.date)}: ${money(selected.close, currency)}`} /></label>
  </section>;
}

function MarketResult({ result, sources, onOpenSource }) {
  const market = result.market || {};
  const rows = useMemo(() => Array.isArray(market.rows) ? market.rows.filter(row => typeof row?.date === 'string' && Number.isFinite(row.close)).sort((a, b) => a.date.localeCompare(b.date)) : [], [market.rows]);
  const latest = rows.at(-1);
  const previous = rows.at(-2);
  const change = latest && previous ? latest.close - previous.close : null;
  const percent = previous?.close ? change / previous.close * 100 : null;
  const symbol = market.symbol || result.ticker || 'Market';
  const source = market.source?.url ? { id: 'market-data-source', title: market.source.label || 'Market data source', url: market.source.url } : null;
  const links = Array.isArray(market.contextLinks) ? market.contextLinks.filter(link => safeUrl(link?.url)) : [];
  const headlines = Array.isArray(market.headlines) ? market.headlines.filter(item => typeof item?.title === 'string' && safeUrl(item.url)) : [];
  return <>
    <section className="or-market-panel">
      <div className="or-market-heading"><div><div className="or-eyebrow">{market.exchange || 'DAILY MARKET DATA'} {market.currency && <span>· {market.currency}</span>}</div><h2>{symbol}<span>Closing price</span></h2></div><span className="or-market-badge"><span />Daily history</span></div>
      {result.marketProxy && <p className="or-market-proxy">SPY tracks the S&amp;P 500 and serves as a US large-cap benchmark.</p>}
      <div className="or-price-row"><strong>{money(latest?.close, market.currency)}</strong>{change !== null && <span className={`or-price-change ${change < 0 ? 'is-negative' : ''}`}>{change < 0 ? '−' : '+'}{money(Math.abs(change), market.currency)} {percent !== null && `(${percent < 0 ? '−' : '+'}${Math.abs(percent).toFixed(2)}%)`}<small>from previous close</small></span>}</div>
      <MarketChart rows={rows} currency={market.currency} symbol={symbol} />
      <div className="or-data-footer"><span>As of {formatDate(market.asOf || latest?.date)}{market.timezone ? ` · ${market.timezone}` : ''}</span>{source && <SourceLink source={source} onOpenSource={onOpenSource}>Source: {source.title} <Icon name="external" size={11} /></SourceLink>}</div>
    </section>
    {headlines.length > 0 && <section className="or-market-headlines" aria-label="Recent company headlines">
      <h3>Recent company headlines</h3>
      <ul>{headlines.map(item => {
        const meta = [item.publisher, formatDate(item.publishedAt)].filter(Boolean).join(' · ');
        return <li key={item.url}><SourceLink source={{ ...item, excerpt: meta }} onOpenSource={onOpenSource}>
          <span><strong>{item.title}</strong><small>{meta}</small></span><Icon name="external" size={13} />
        </SourceLink></li>;
      })}</ul>
    </section>}
    {links.length > 0 && <section className="or-market-links" aria-label="Market context links">
      <div><Icon name="globe" size={15} /><span>Market news and filings</span></div>
      {links.map(link => <SourceLink key={link.url} source={{ id: link.url, title: link.label || 'Market context', url: link.url }} onOpenSource={onOpenSource}>
        {link.label || 'Read market context'} <Icon name="external" size={12} />
      </SourceLink>)}
    </section>}
    <Sources sources={sources} onOpenSource={onOpenSource} />
  </>;
}

function StudyResult({ result, sources, ...actions }) {
  const { onOpenSource } = actions;
  const study = result.study || {};
  const [practice, setPractice] = useState(Boolean(study.practice));
  const [multipleExam, setMultipleExam] = useState(Boolean(study.multiple));
  const [revealed, setRevealed] = useState({});
  const recallPrefix = `orbit-recall-${useId().replace(/:/g, '')}`;
  useEffect(() => { setRevealed({}); }, [result]);
  const notes = Array.isArray(study.notes) ? study.notes.filter(note => typeof note?.text === 'string' && note.text.trim()) : [];
  const questions = Array.isArray(study.questions) ? study.questions.filter(item => typeof item?.question === 'string' && typeof item?.answer === 'string') : [];
  const sourceFor = id => sources.find(source => source.id === id);
  const cards = practiceCards(questions).map(card => {
    const source = sourceFor(card.sourceId) || card.source;
    return source ? { ...card, source } : card;
  });
  const subject = study.subject || result.query || 'Study notes';
  const progress = subjectProgress(subject);
  function read(item) {
    const source = sourceFor(item.sourceId) || item.source;
    if (source) onOpenSource({ ...source, quote: item.answer || item.text });
    else if (item.target) jumpTo({ ...item.target, quote: item.answer || item.text }, actions);
  }
  if (practice && cards.length) return <Practice cards={cards} subject={subject} startMultiple={multipleExam} onRead={read}
    onExit={() => { setPractice(false); setMultipleExam(false); }} />;
  return <>
    <section className="or-study-intro"><h2>{subject}</h2>
      {cards.length > 0 && <div className="or-practice-options">
        <button type="button" className="or-practice-start" onClick={() => { setMultipleExam(false); setPractice(true); }}>
          <Icon name="book" size={16} /> Start quiz · {cards.length} {cards.length === 1 ? 'question' : 'questions'}
        </button>
        {hasChoices(cards) && <button type="button" className="or-practice-start or-practice-choice" onClick={() => { setMultipleExam(true); setPractice(true); }}>
          <Icon name="check" size={16} /> Multiple-choice exam
        </button>}
      </div>}
      {progress.attempts > 0 && <p className="or-study-progress">
        {progress.attempts} {progress.attempts === 1 ? 'answer' : 'answers'} saved · {Math.round(100 * progress.correct / progress.attempts)}% correct
      </p>}
    </section>
    {notes.length ? <section className="or-study-notes" aria-label={result.lesson ? 'Built-in study notes' : 'Sourced study notes'}>
      <div className="or-section-label"><span>Study notes</span></div>
      {notes.map((note, index) => {
        const source = sourceFor(note.sourceId);
        return <article className="or-study-note" key={`${note.sourceId || 'note'}-${index}`}>
          <p>{note.text}</p>
          {!source && note.target && <button type="button" className="or-inline-citation" onClick={() => read(note)}>
            {note.target.title}<Icon name="arrow" size={11} /></button>}
          {source && <SourceLink source={source} onOpenSource={onOpenSource} className="or-inline-citation">{source.title}<Icon name="external" size={11} /></SourceLink>}
        </article>;
      })}
    </section> : <PlainText text={result.text} />}
    {questions.length > 0 && <section className="or-recall-section" aria-label="Active recall">
      <div className="or-section-label"><span>Active recall</span></div>
      <div className="or-recall-hint">{result.lesson ? 'Try filling the blank before revealing the answer.' : 'Try answering before revealing the source.'}</div>
      {questions.map((item, index) => {
        const source = sourceFor(item.sourceId);
        const id = `${recallPrefix}-${index}`;
        const shown = Boolean(revealed[index]);
        return <article className={`or-recall-card ${shown ? 'is-revealed' : ''}`} key={`${item.sourceId || 'recall'}-${index}`}>
          <div className="or-recall-question"><h3>{item.question}</h3></div>
          <button type="button" className="or-reveal-button" aria-expanded={shown} aria-controls={id} onClick={() => setRevealed(current => ({ ...current, [index]: !shown }))}>
            <Icon name={shown ? 'check' : 'eye'} size={14} />{result.lesson ? (shown ? 'Hide answer' : 'Reveal answer') : (shown ? 'Hide source answer' : 'Reveal source answer')}
          </button>
          <div className="or-recall-answer" id={id} hidden={!shown}>
            <p>{item.answer}</p>
            {source && <SourceLink source={source} onOpenSource={onOpenSource} className="or-inline-citation">{source.title}<Icon name="external" size={11} /></SourceLink>}
          </div>
        </article>;
      })}
    </section>}
    <Sources sources={sources} onOpenSource={onOpenSource} />
  </>;
}

function AddressResult({ result, onOpenSource }) {
  const url = safeUrl(typeof result.address === 'string' ? result.address : result.address?.url || result.url);
  return <section className="or-address-card"><h2>{url ? new URL(url).hostname : 'Website address'}</h2>{url && <><div className="or-address-url">{url}</div><SourceLink source={{ id: url, title: new URL(url).hostname, url }} onOpenSource={onOpenSource} className="or-open-address">Open in browser<Icon name="external" size={14} /></SourceLink></>}</section>;
}

function jumpTo(item, { onTab, onSelectSource, onOpenSource }) {
  if (item.source) return onOpenSource({ ...item.source, quote: item.quote });
  if (item.sourceId) return onSelectSource(item.sourceId, item.quote, item.url);
  return onTab(item.spaceId, item.tabId, item.quote);
}

function WorkspaceResult({ result, ...actions }) {
  return <section className="or-workspace">
    <h2>{result.heading}</h2>
    <p>{result.intro}</p>
    <div className="or-tab-list" data-schedule={Boolean(result.minutes)} data-passages={Boolean(result.passages)}>
      {result.items.map((item, index) => <button type="button" key={item.spaceId + ':' + item.tabId + ':' + index}
        onClick={() => jumpTo(item, actions)}>
        <span>
          <small>{item.minutes ? item.startMinute + '–' + (item.startMinute + item.minutes) + ' min' :
            <>{result.plan && (index + 1) + ' · '}{item.space}{item.moved && result.subject === 'Canvas items' ? ' · Moved' : ''}</>}</small>
          <strong>{item.action || item.task || item.title}</strong>
        </span>
        <span>{item.detail}</span>
        {!!item.minutes && <time dateTime={'PT' + item.minutes + 'M'}>{item.minutes} min</time>}
        <Icon name="arrow" size={15} />
      </button>)}
    </div>
    {result.count > result.items.length && <p>Showing the first {result.items.length} matches. Search by title to narrow the list.</p>}
  </section>;
}

// Only render emphasis and short code spans. Model text cannot create links,
// inject arbitrary HTML or trigger any action.
function InlineText({ text }) {
  return text.split(/(\*\*[^*\n]{1,300}\*\*|\*[^*\n]{1,200}\*|`[^`\n]{1,500}`|https?:\/\/[^\s<>"')]{4,400})/g).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>;
    const href = safeUrl(part);
    return href && !href.startsWith('javascript:') ? <a key={i} href={href} target="_blank" rel="noopener noreferrer">{part}</a> : part;
  });
}

function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
}

function ResultTable({ table }) {
  if (!Array.isArray(table?.headers) || !Array.isArray(table?.rows) || !table.rows.length) return null;
  return <div className="or-table-wrap">
    <table className="or-table">
      <thead><tr>{table.headers.map((cell, i) => <th key={i} scope="col"><InlineText text={String(cell)} /></th>)}</tr></thead>
      <tbody>{table.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => c === 0
        ? <th key={c} scope="row"><InlineText text={String(cell)} /></th>
        : <td key={c}><InlineText text={String(cell)} /></td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function FormattedText({ text }) {
  const sections = [];
  let group = null;
  let table = null;
  const lines = String(text || '').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      if (group?.type === 'code') group = null;
      else {
        group = { type: 'code', lines: [] };
        sections.push(group);
      }
      table = null;
      continue;
    }
    if (group?.type === 'code') { group.lines.push(line); continue; }
    if (!line.trim()) { group = null; table = null; continue; }
    // Markdown tables: a header row, a divider row, then body rows.
    if (/^\s*\|.*\|\s*$/.test(line) && index + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[index + 1])) {
      table = { type: 'table', rows: [tableCells(line)] };
      sections.push(table);
      group = null;
      index += 1;
      continue;
    }
    if (table && /^\s*\|.*\|\s*$/.test(line)) { table.rows.push(tableCells(line)); continue; }
    table = null;
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) { sections.push({ type: 'rule' }); group = null; continue; }
    const heading = /^#{1,6}\s+(.+)/.exec(line);
    const quote = /^\s*>\s?(.*)$/.exec(line);
    const bullet = /^\s*[-*•]\s+(.+)/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.+)/.exec(line);
    const type = heading ? 'heading' : quote ? 'quote' : bullet ? 'list' : ordered ? 'ordered' : 'body';
    if (type === 'heading' || type === 'rule' || type !== group?.type) {
      group = { type, lines: [] };
      if (type !== 'rule') sections.push(group);
    }
    group.lines.push(heading?.[1] || bullet?.[1] || ordered?.[1] || quote?.[1] || line);
  }
  return sections.map((section, index) => {
    const { type, lines: content = [] } = section;
    if (type === 'rule') return <hr key={index} />;
    if (type === 'heading') return <h3 key={index}><InlineText text={content[0]} /></h3>;
    if (type === 'list') return <ul key={index}>{content.map((line, i) => <li key={i}><InlineText text={line} /></li>)}</ul>;
    if (type === 'ordered') return <ol key={index}>{content.map((line, i) => <li key={i}><InlineText text={line} /></li>)}</ol>;
    if (type === 'quote') return <blockquote key={index}>{content.map((line, i) => <p key={i}><InlineText text={line} /></p>)}</blockquote>;
    if (type === 'code') return <pre key={index}><code>{content.join('\n')}</code></pre>;
    if (type === 'table') return <div className="or-table-wrap" key={index}><table className="or-table">
      <thead><tr>{section.rows[0].map((cell, i) => <th key={i} scope="col"><InlineText text={cell} /></th>)}</tr></thead>
      <tbody>{section.rows.slice(1).map((row, r) => <tr key={r}>{row.map((cell, c) => c === 0
        ? <th key={c} scope="row"><InlineText text={cell} /></th> : <td key={c}><InlineText text={cell} /></td>)}</tr>)}</tbody>
    </table></div>;
    return <p key={index}><InlineText text={content.join('\n')} /></p>;
  });
}

function Excerpt({ source, number, quote, onOpenSource }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const start = quote ? Math.max(0, source.excerpt.indexOf(quote) - 125) : 0;
  const end = start + Math.max(420, quote?.length + 240 || 0);
  return <>
    <button type="button" className="or-excerpt-toggle" aria-controls={id} aria-expanded={open}
      aria-label={(open ? 'Hide' : 'Show') + ' saved excerpt from ' + source.title}
      onClick={() => setOpen(!open)}>{open ? 'Hide excerpt' : 'View excerpt'}</button>
    <span id={id} className="or-excerpt-body" hidden={!open}>
      {open && <>
        <span>{start > 0 && '…'}{source.excerpt.slice(start, end)}{end < source.excerpt.length && '…'}</span>
        <SourceLink className="or-excerpt-link" source={{ ...source, quote: quote || undefined }} onOpenSource={onOpenSource}>
          [{number}] {source.title}<Icon name="external" size={13} />
        </SourceLink>
      </>}
    </span>
  </>;
}

function Answer({ result, sources, review, onOpenSource }) {
  function footnote({ source, quote }) {
    const number = sourceNumber(result, sources.indexOf(source));
    return <SourceLink className="or-footnote" source={{ ...source, quote: quote || undefined }} onOpenSource={onOpenSource}
      aria-label={'Open citation ' + number + ' · ' + source.title} title={source.title}>{number}</SourceLink>;
  }

  function point(text, index) {
    const { hits, missing } = pointEvidence(result, index, sources);
    const hit = hits[0];
    const preview = hit?.source.excerpt && !text.includes(hit.source.excerpt) && !result.evidenceReply && !result.instant;
    return <>
      {result.pointTitles?.[index] && <strong className="or-point-title">{result.pointTitles[index]}</strong>}
      {result.instant === 'snippet' ? <code>{text.split('\n')[0]}</code> : text}
      {hit && <> {footnote(hit)}</>}
      {preview && <Excerpt {...hit} number={sources.indexOf(hit.source) + 1} onOpenSource={onOpenSource} />}
      {missing && result.citationQuotes?.[index] && <span className="or-missing-quote">Passage unavailable in the saved source.</span>}
      {result.instant === 'snippet' && <span className="or-snippet-label">{text.split('\n').slice(1).join(' ')}</span>}
    </>;
  }
  return <>
    <section className="or-formatted">
      {result.heading && <h2>{result.heading}</h2>}
      {review ? <ol className="or-claims">{review.claims.map((row, index) =>
        <li key={index} data-verdict={row.verdict}>
          <div className="or-claim-heading"><span>Claim {index + 1}</span><strong>{row.label}</strong></div>
          <p className="or-claim">{row.claim}</p>
          {row.hits.map((hit, i) => <div className="or-claim-passage" key={i}>
            <div>{row.hits.length > 1 && (hit.stance === 'supports' || hit.stance === 'opposes') &&
              <b>{hit.stance === 'supports' ? 'For' : 'Against'}</b>}
              {footnote(hit)} <span>{hit.source.title}</span>
            </div>
            <blockquote>“{hit.quote}”</blockquote>
          </div>)}
          {row.notice && <p className="or-missing-quote">{row.notice}</p>}
        </li>)}</ol>
        : result.points?.length > 1 ? <ul>{result.points.map((text, i) => <li key={i}>{point(text, i)}</li>)}</ul>
          : result.points?.length ? <p>{point(result.points[0], 0)}</p> : !result.caveat && !result.table && <FormattedText text={withoutLeadingHeading(result)} />}
      {result.table && <ResultTable table={result.table} />}
      {result.caveat && <p className="or-credit">{result.caveat}</p>}
      {result.confidence?.note && <p className="or-confidence" data-level={result.confidence.level}>{result.confidence.note}</p>}
    </section>
    <Sources sources={sources} result={result} onOpenSource={onOpenSource} />
  </>;
}

function Actions({ result, question, sources, onSave, notify, onTab, onOpenAll, onFollowUp, onRetry, onExpandPage, onWebSearch }) {
  const [note, setNote] = useState(null);
  const choices = followUps(result).filter(choice => choice.question.toLowerCase() !== question?.toLowerCase());
  if (result.kind === 'unavailable') return <div className="or-answer-actions">
    {onWebSearch && <button type="button" onClick={onWebSearch}>Search the web in Orbit</button>}
    {onExpandPage && <button type="button" onClick={onExpandPage} title="Use all the available Reader text for this question">
      <Icon name="book" size={15} />Check the full page</button>}
    <button type="button" onClick={onRetry}>Try again</button>
  </div>;
  return <>
    <div className="or-answer-actions" role="group" aria-label="Answer actions">
      {(result.partial || result.fallback) && onRetry && <button type="button" onClick={onRetry}>Retry search</button>}
      <button type="button" onClick={() => copyAnswer(result.text, notify)}><Icon name="copy" size={15} />Copy</button>
      {note ? <button type="button" onClick={() => onTab(note.spaceId, note.id)}>
        <Icon name="check" size={15} />View note</button>
        : <button type="button" onClick={() => setNote(onSave(sources, 'notes', result.factcheck ? result.text : undefined))}><Icon name="book" size={15} />Save to Notes</button>}
      <button type="button" onClick={() => onSave(sources, 'canvas', result.factcheck ? result.text : undefined)}><Icon name="canvas" size={15} />Send to Canvas</button>
      <button type="button" onClick={() => onSave(sources, 'tab', result.factcheck ? result.text : undefined)}><Icon name="tabs" size={15} />New tab</button>
      {!!sources.length && <button type="button" onClick={() => onOpenAll(sources)}>
        <Icon name="tabs" size={15} />Open sources in tabs</button>}
    </div>
    {!!choices.length && <div className="or-followups" role="group" aria-label="Follow-up questions">
      {choices.map(choice => <button type="button" key={choice.question} onClick={() => onFollowUp(choice)}>
        {choice.question}<Icon name="arrow" size={14} /></button>)}
    </div>}
  </>;
}

const STATUS_TEXT = { done: 'Done', failed: 'Failed', stopped: 'Stopped', partial: 'Partial' };

function CoordinatorPlan({ coordinator, allSources = [], onEditStep, onSave, onFollowUp, notify }) {
  const [editing, setEditing] = useState(-1);
  const [draft, setDraft] = useState('');
  const [savedStep, setSavedStep] = useState(-1);
  if (!coordinator?.steps?.length) return null;
  const stepSources = step => (Array.isArray(step.sourceUrls) ? step.sourceUrls : [])
    .filter(url => typeof url === 'string' && /^https:\/\//i.test(url))
    .map(url => allSources.find(source => source.url === url) || { url, title: url.replace(/^https:\/\/(?:www\.)?/, '').split('/')[0] });
  const done = coordinator.steps.filter(step => step.status === 'done').length;
  const meta = [
    done + ' of ' + coordinator.steps.length + ' steps done',
    coordinator.agents?.length ? coordinator.agents.join(', ') : '',
    coordinator.sourceCount ? coordinator.sourceCount + (coordinator.sourceCount === 1 ? ' source' : ' sources') : '',
  ].filter(Boolean).join(' · ');
  function saveStep(index, step, destination) {
    if (typeof onSave !== 'function') return;
    const text = `${step.label} · ${step.heading || coordinator.topic || ''}\n\n${step.detail || step.text || ''}`.trim();
    const saved = onSave(stepSources(step), destination, text);
    if (saved) {
      setSavedStep(index);
      notify?.(destination === 'canvas' ? 'Step sent to Canvas.' : 'Step saved to Notes.');
    }
  }
  return <section className="or-coordinator" aria-label="Coordinator plan">
    <h3 className="or-coordinator-title">Coordinator plan{coordinator.topic ? ' · ' + coordinator.topic : ''}</h3>
    <p className="or-coordinator-meta">{meta}</p>
    {coordinator.note && <p className="or-coordinator-note">{coordinator.note}</p>}
    <ol className="or-coordinator-steps">
      {coordinator.steps.map((step, index) => <li key={index}>
        <details className="or-coordinator-step" data-status={step.status} data-kind={step.kind} data-agent={step.agent} open={index === 0 || step.status === 'failed'}>
          <summary>
            <span className="or-coordinator-index" aria-hidden="true">{step.status === 'done' ? '✓' : index + 1}</span>
            <strong>{step.label}</strong>
            <span className="or-coordinator-agent">{step.agent}</span>
            <small>{[STATUS_TEXT[step.status] || step.status,
              step.sourceCount ? step.sourceCount + (step.sourceCount === 1 ? ' source' : ' sources') : ''].filter(Boolean).join(' · ')}</small>
          </summary>
          <div className="or-coordinator-body">
            <p className="or-coordinator-question">{step.question}</p>
            {editing === index
              ? <div className="or-coordinator-editor">
                <label htmlFor={`or-coordinator-edit-${index}`}>Edit this result</label>
                <textarea id={`or-coordinator-edit-${index}`} rows="5" value={draft} onChange={event => setDraft(event.target.value)} />
                <div className="or-coordinator-editor-actions">
                  <button type="button" onClick={() => { onEditStep?.(index, draft); setEditing(-1); notify?.('Step updated.'); }}>Save changes</button>
                  <button type="button" onClick={() => setEditing(-1)}>Cancel</button>
                </div>
              </div>
              : <>
                {step.heading && <p className="or-coordinator-heading">{step.heading}</p>}
                {step.status === 'failed'
                  ? <p className="or-coordinator-fail">{step.error || 'This step could not finish.'} Try the request again or ask for this step on its own.</p>
                  : (step.detail || step.text) && <p>{String(step.detail || step.text).slice(0, 520)}{String(step.detail || step.text).length > 520 ? '…' : ''}</p>}
                {step.quiz && <p className="or-coordinator-quiz-note">Quiz questions are ready in the final result below.</p>}
                {step.edited && <p className="or-coordinator-edited">Edited by you</p>}
              </>}
            {editing !== index && <div className="or-coordinator-actions" role="group" aria-label={'Step ' + (index + 1) + ' actions'}>
              {step.status === 'done' && <button type="button" onClick={() => { setEditing(index); setDraft(step.detail || step.text || ''); }}>Edit</button>}
              {typeof onFollowUp === 'function' && <button type="button" onClick={() => onFollowUp({ question: step.question, workflow: step.workflow || 'auto' })}>Run again</button>}
              {step.status === 'done' && typeof onSave === 'function' && <button type="button" onClick={() => saveStep(index, step, 'notes')}>Save to Notes</button>}
              {step.status === 'done' && typeof onSave === 'function' && <button type="button" onClick={() => saveStep(index, step, 'canvas')}>{savedStep === index ? 'Sent to Canvas' : 'Send to Canvas'}</button>}
            </div>}
          </div>
        </details>
      </li>)}
    </ol>
  </section>;
}

export function OrbitResults({ result, streaming, ...actions }) {
  const sources = useMemo(() => sourceList(result?.sources), [result?.sources]);
  const review = useMemo(() => reviewedClaims(result, sources), [result, sources]);
  if (!result) return null;
  if (review) result = { ...result, text: review.text, caveat: review.caveat };
  const { agent, kind } = result;
  const specific = { market: MarketResult, study: StudyResult, address: AddressResult, workspace: WorkspaceResult,
    learning: LearningResult, flashcards: FlashcardsResult, exam: ExamResult, teach: TeachResult };
  const Result = Object.hasOwn(specific, kind) ? specific[kind] : Answer;
  const label = result.label || AGENT_LABELS[agent] || 'Turbo AI';
  const symbol = agent === 'stocks' ? 'chart' : kind === 'study' ? 'book' : kind === 'workspace' ? 'tabs' : 'spark';
  return <div className={`orbit-results or-agent-${agent || 'general'} or-kind-${kind}`}>
    <header className="or-result-header"><span className="or-agent-tag"><Icon name={symbol} size={16} />{label}</span></header>
    {!streaming && (result.partial || result.fallback) && <p className="or-source-warning">
      <strong>{result.fallback ? 'On-device reply without verified sources.' : 'Partial results.'}</strong>{' '}
      {result.sourceIssue?.message || 'Some evidence is missing. Check the cited passages.'}
    </p>}
    {result.coordinator && <CoordinatorPlan coordinator={result.coordinator} allSources={sources}
      onEditStep={actions.onEditStep} onSave={actions.onSave} onFollowUp={actions.onFollowUp} notify={actions.notify} />}
    <Result result={result} sources={sources} review={review} {...actions} />
    {!streaming && <Actions result={result} sources={sources} {...actions} />}
  </div>;
}

export default OrbitResults;
