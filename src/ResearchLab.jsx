import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { icon } from './icons.js';
import { getReaderPage } from './online.js';
import { loadHighlights } from './highlights.js';
import {
  CITATION_STYLES, STANCE_LABELS, loadResearch, saveResearch, activeProject, createProject,
  removeProject, addSource, updateSource, removeSource, addQuestion, updateQuestion, removeQuestion,
  addEvidence, updateEvidence, removeEvidence, addCollection, removeCollection, addResearchHighlight,
  removeResearchHighlight, importReaderHighlights, addTimelineEvent, removeTimelineEvent, researchTimeline,
  askSources, sourceComparison, projectContradictions, suggestOutline, addOutlineItem, updateOutlineItem,
  removeOutlineItem, moveOutlineItem, formatCitation, extractReferences, researchReport, findDuplicateSources,
  projectSummary, formatOutline, createSnapshot, restoreSnapshot, removeSnapshot,
} from './research.js';
import './research.css';

const H = ({ name, size = 16 }) => <span className="rs-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon(name, size) }} />;
const when = value => value ? new Date(value.length === 10 ? value + 'T12:00:00Z' : value)
  .toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'Not stated';
const sections = [
  ['overview', 'Overview', 'orbit'], ['ask', 'Ask sources', 'sparkles'], ['sources', 'Sources', 'globe'],
  ['questions', 'Questions', 'help'], ['evidence', 'Evidence', 'note'], ['highlights', 'Highlights', 'bookmark'],
  ['compare', 'Compare', 'canvas'], ['timeline', 'Timeline', 'clock'], ['outline', 'Outline', 'menu'],
  ['report', 'Report', 'file'], ['snapshots', 'Snapshots', 'copy'],
];

function Field({ label, children, hint }) {
  return <label className="rs-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function Status({ children, tone = '' }) {
  return <p className={'rs-status ' + (tone ? 'rs-status-' + tone : '')} role="status">{children}</p>;
}

function ProjectSwitch({ workspace, onChange, onNew }) {
  const [name, setName] = useState('');
  return <div className="rs-project-bar">
    <div className="rs-project-pick">
      <H name="search" size={15} />
      <label className="rs-sr-only" htmlFor="rs-project">Research project</label>
      <select id="rs-project" value={workspace.activeProjectId} onChange={event => onChange(event.target.value)}>
        {!workspace.projects.length && <option value="">No project yet</option>}
        {workspace.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
    </div>
    <form className="rs-project-new" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      onNew(name.trim());
      setName('');
    }}>
      <label className="rs-sr-only" htmlFor="rs-new-project">New project name</label>
      <input id="rs-new-project" value={name} maxLength={120} placeholder="New project name" onChange={event => setName(event.target.value)} />
      <button type="submit" className="rs-button rs-button-quiet"><H name="plus" size={14} /> New project</button>
    </form>
  </div>;
}

function Overview({ project, go }) {
  const summary = useMemo(() => projectSummary(project), [project]);
  const duplicates = useMemo(() => findDuplicateSources(project.sources), [project.sources]);
  const contradictions = useMemo(() => projectContradictions(project), [project]);
  const recent = project.sources.slice(0, 4);
  const open = project.questions.filter(item => item.status !== 'answered');
  const stat = (value, label) => <button type="button" className="rs-stat" onClick={() => go(label === 'Sources' ? 'sources' : label === 'Evidence' ? 'evidence' : label === 'Questions' ? 'questions' : 'ask')}>
    <strong>{value}</strong><span>{label}</span></button>;
  return <div className="rs-stack">
    {!project.sources.length && !project.questions.length && <section className="rs-empty-hero">
      <span className="rs-empty-mark"><H name="search" size={30} /></span>
      <h2>Start with a real question.</h2>
      <p>Add a public page to this project. Orbit keeps the saved text, quotes and citations on this device.</p>
      <div><button type="button" className="rs-button" onClick={() => go('sources')}>Add a source</button>
        <button type="button" className="rs-button rs-button-quiet" onClick={() => go('questions')}>Write a question</button></div>
    </section>}
    <section className="rs-panel" aria-labelledby="rs-summary-title">
      <div className="rs-panel-head"><h2 id="rs-summary-title">Project at a glance</h2>
        <span className="rs-muted">Every quote links back to its source</span></div>
      <div className="rs-stats">{stat(summary.sources, 'Sources')}{stat(summary.evidence, 'Evidence')}
        {stat(summary.questions, 'Questions')}{stat(summary.highlights, 'Highlights')}
        {stat(summary.contradictions, 'Conflicts')}{stat(summary.snapshots, 'Snapshots')}</div>
      {project.description && <p className="rs-project-description">{project.description}</p>}
    </section>
    {duplicates.length > 0 && <section className="rs-panel rs-warn" aria-labelledby="rs-dupes-title">
      <div className="rs-panel-head"><h2 id="rs-dupes-title">Possible duplicate sources</h2><span>{duplicates.length} group{duplicates.length === 1 ? '' : 's'}</span></div>
      {duplicates.map(group => <p key={group.map(item => item.id).join('-')}>These sources look the same: {group.map(item => item.title).join(' · ')}. Check the links before you cite them.</p>)}
      <button type="button" className="rs-link" onClick={() => go('sources')}>Open sources</button>
    </section>}
    {contradictions.length > 0 && <section className="rs-panel rs-warn" aria-labelledby="rs-conflicts-title">
      <div className="rs-panel-head"><h2 id="rs-conflicts-title">Contradictions to check</h2><span>{contradictions.length}</span></div>
      <ul className="rs-plain-list">{contradictions.slice(0, 4).map((row, index) => <li key={index}>{row.note}</li>)}</ul>
      <button type="button" className="rs-link" onClick={() => go('compare')}>Compare sources</button>
    </section>}
    <div className="rs-two-col">
      <section className="rs-panel" aria-labelledby="rs-questions-mini">
        <div className="rs-panel-head"><h2 id="rs-questions-mini">Open questions</h2><button type="button" className="rs-link" onClick={() => go('questions')}>All questions</button></div>
        {open.length ? <ul className="rs-question-list">{open.slice(0, 5).map(item => <li key={item.id}>
          <span className="rs-dot" data-status={item.status} aria-hidden="true" />
          <span>{item.text}<small>{item.status}</small></span></li>)}</ul>
          : <p className="rs-muted">No open questions yet. Add the question your research must answer.</p>}
      </section>
      <section className="rs-panel" aria-labelledby="rs-recent-sources">
        <div className="rs-panel-head"><h2 id="rs-recent-sources">Recent sources</h2><button type="button" className="rs-link" onClick={() => go('sources')}>All sources</button></div>
        {recent.length ? <ul className="rs-source-mini">{recent.map(source => <li key={source.id}>
          <span><strong>{source.title}</strong><small>{source.author || 'Author not stated'} · {when(source.publishedDate)}</small></span></li>)}</ul>
          : <p className="rs-muted">No sources yet.</p>}
      </section>
    </div>
    <section className="rs-panel rs-next" aria-labelledby="rs-next-title">
      <div className="rs-panel-head"><h2 id="rs-next-title">Next steps</h2></div>
      <div className="rs-next-grid">
        <button type="button" onClick={() => go('sources')}><H name="globe" /> Add a source</button>
        <button type="button" onClick={() => go('questions')}><H name="note" /> Track a question</button>
        <button type="button" onClick={() => go('ask')}><H name="sparkles" /> Ask the sources</button>
        <button type="button" onClick={() => go('report')}><H name="file" /> Build the report</button>
      </div>
    </section>
  </div>;
}

function CitationLine({ source, style, onOpen }) {
  const citation = formatCitation(source, style);
  return <div className="rs-citation-line">
    <p>{citation}</p>
    <div className="rs-row-actions">
      <button type="button" className="rs-link" onClick={() => onOpen?.({ url: source.url, title: source.title, view: { mode: 'reader', scrollTop: 0 } })}>Open in Reader</button>
      <button type="button" className="rs-link" onClick={() => navigator.clipboard?.writeText(citation).then(() => {})}>Copy citation</button>
    </div>
  </div>;
}

function Sources({ project, style, commit, notify, onOpen }) {
  const [fetched, setFetched] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [references, setReferences] = useState([]);
  const duplicates = useMemo(() => findDuplicateSources(project.sources), [project.sources]);

  async function fetchText(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const address = String(new FormData(form).get('url') || '').trim();
    if (!address) { setMessage({ tone: 'error', text: 'Enter a public HTTPS address first.' }); return; }
    setBusy(true);
    setMessage(null);
    try {
      const page = await getReaderPage(address);
      setFetched({ address, title: page.title, paragraphs: page.paragraphs, excerpt: page.paragraphs.slice(0, 3).join(' '), truncated: page.truncated });
      if (page.title && !form.elements.title.value) form.elements.title.value = page.title;
      setMessage({ tone: page.paragraphs.length ? '' : 'warn',
        text: page.paragraphs.length ? 'Fetched ' + page.paragraphs.length + ' passages. Check the details, then add the source.'
          : 'No public text was found. You can still paste a short excerpt below.' });
    } catch (error) {
      setMessage({ tone: 'error', text: error?.message || 'The page could not be read.' });
    } finally { setBusy(false); }
  }

  function add(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const useFetched = fetched && fetched.address.replace(/\/+$/, '') === String(data.url).trim().replace(/\/+$/, '');
    const result = addSource(project, {
      ...data,
      title: data.title || (useFetched ? fetched.title : ''),
      paragraphs: useFetched ? fetched.paragraphs : [],
      excerpt: data.excerpt || (useFetched ? fetched.excerpt : ''),
      truncated: useFetched ? fetched.truncated : false,
    });
    if (!result.ok) { setMessage({ tone: result.duplicate ? 'warn' : 'error', text: result.error }); return; }
    commit(result.project);
    form.reset();
    setFetched(null);
    setMessage({ tone: '', text: 'Source added. Author and date appear only when you enter them.' });
    notify?.('Source added.');
  }

  function addExtracted(row) {
    const result = addSource(project, row);
    if (!result.ok) { setMessage({ tone: result.duplicate ? 'warn' : 'error', text: result.error }); return; }
    commit(result.project);
    setReferences(current => current.filter(item => item !== row));
    notify?.('Reference added as a source.');
  }

  function savePassage(source, kind, index) {
    const quote = source.paragraphs[Number(index)] || source.excerpt || '';
    if (!quote) return;
    const result = kind === 'evidence'
      ? addEvidence(project, { sourceId: source.id, quote, analysis: '', stance: 'context' })
      : addResearchHighlight(project, { sourceId: source.id, quote });
    if (!result.ok) { notify?.(result.error, 'error'); return; }
    if (result.duplicate) { notify?.('That passage is already saved.'); return; }
    commit(result.project);
    notify?.(kind === 'evidence' ? 'Evidence card added. Write your interpretation next.' : 'Highlight saved.');
  }

  return <div className="rs-stack">
    <section className="rs-panel" aria-labelledby="rs-add-source">
      <div className="rs-panel-head"><h2 id="rs-add-source">Add a source</h2><span className="rs-muted">Public HTTPS pages only</span></div>
      <form className="rs-form" onSubmit={add}>
        <Field label="Page address"><input name="url" type="url" required maxLength={2048} placeholder="https://example.org/article" /></Field>
        <div className="rs-form-row"><Field label="Title (optional)"><input name="title" maxLength={180} placeholder="Taken from the page when available" /></Field>
          <Field label="Author (optional)"><input name="author" maxLength={160} placeholder="Enter only the stated author" /></Field></div>
        <div className="rs-form-row"><Field label="Publication date (optional)"><input name="publishedDate" type="date" /></Field>
          <Field label="Publisher or site (optional)"><input name="publisher" maxLength={160} placeholder="Leave empty if the page does not state it" /></Field></div>
        <div className="rs-form-row"><Field label="Source type"><select name="sourceType" defaultValue="web page">
          {['web page', 'journal article', 'news article', 'book', 'report', 'reference work', 'other'].map(item => <option key={item}>{item}</option>)}
        </select></Field><Field label="DOI (optional)"><input name="doi" maxLength={200} placeholder="10.xxxx/xxxxx" /></Field></div>
        <Field label="Short excerpt (optional)" hint="Paste text exactly. Orbit never invents a quotation."><textarea name="excerpt" rows="3" maxLength={2000} placeholder="A short, exact passage from the page" /></Field>
        <div className="rs-fetch-row">
          <button type="button" className="rs-button rs-button-quiet" disabled={busy} onClick={fetchText}>
            <H name="refresh" size={14} /> {busy ? 'Reading page…' : 'Fetch page text'}</button>
          <button type="submit" className="rs-button"><H name="plus" size={14} /> Add source</button>
        </div>
        {message && <Status tone={message.tone}>{message.text}</Status>}
      </form>
    </section>

    <section className="rs-panel" aria-labelledby="rs-import-refs">
      <div className="rs-panel-head"><h2 id="rs-import-refs">Extract citations</h2><span className="rs-muted">Paste a reference list</span></div>
      <form className="rs-form" onSubmit={event => {
        event.preventDefault();
        const rows = extractReferences(new FormData(event.currentTarget).get('references'));
        setReferences(rows);
        if (!rows.length) setMessage({ tone: 'warn', text: 'No references found. Put one reference on each line, with a year or a full address.' });
      }}>
        <Field label="Reference text" hint="Each line becomes a candidate. Orbit copies the author, title, year and address it can see.">
          <textarea name="references" rows="4" maxLength={20000} placeholder={'Smith, Jane. "The tower study." Orbit Press, 2020, https://example.org/tower'} /></Field>
        <button type="submit" className="rs-button rs-button-quiet">Extract references</button>
      </form>
      {references.length > 0 && <ul className="rs-extracted">{references.map((row, index) => <li key={index}>
        <span><strong>{row.title}</strong><small>{[row.author || 'Author not stated', row.publishedDate || 'Date not stated', row.url || 'Address not stated'].join(' · ')}</small></span>
        <button type="button" className="rs-link" onClick={() => addExtracted(row)}>Add as source</button>
      </li>)}</ul>}
    </section>

    {duplicates.length > 0 && <section className="rs-panel rs-warn"><div className="rs-panel-head"><h2>Possible duplicates</h2><span>{duplicates.length}</span></div>
      {duplicates.map(group => <p key={group[0].id}>{group.map(item => item.title).join(' · ')}</p>)}</section>}

    <section aria-labelledby="rs-source-list"><div className="rs-panel-head"><h2 id="rs-source-list">Saved sources <span className="rs-count">{project.sources.length}</span></h2>
      <span className="rs-muted">Quotes stay verbatim</span></div>
      {!project.sources.length && <p className="rs-empty">No sources yet. Add a page above.</p>}
      <ol className="rs-source-list">{project.sources.map((source, index) => <li key={source.id} className="rs-panel rs-source">
        <div className="rs-source-head"><div><span className="rs-source-number">{String(index + 1).padStart(2, '0')}</span>
          <h3>{source.title}</h3><p className="rs-muted">{source.author || 'Author not stated'} · {when(source.publishedDate)} · {source.publisher || source.siteName}</p></div>
          <div className="rs-row-actions">
            <button type="button" className="rs-link" onClick={() => onOpen?.({ url: source.url, title: source.title, view: { mode: 'reader', scrollTop: 0 } })}>Read</button>
            <button type="button" className="rs-link rs-danger" onClick={() => {
              commit(removeSource(project, source.id)); notify?.('Source and its evidence removed.');
            }}>Remove</button>
          </div></div>
        <CitationLine source={source} style={style} onOpen={onOpen} />
        {source.paragraphs.length > 0 && <div className="rs-passage-pick">
          <label htmlFor={'rs-passage-' + source.id}>Saved passage</label>
          <select id={'rs-passage-' + source.id}>{source.paragraphs.map((part, at) => <option key={at} value={at}>{part.slice(0, 150)}</option>)}</select>
          <button type="button" className="rs-button rs-button-quiet" onClick={event => savePassage(source, 'evidence', event.currentTarget.parentElement.querySelector('select').value)}>Add evidence</button>
          <button type="button" className="rs-button rs-button-quiet" onClick={event => savePassage(source, 'highlight', event.currentTarget.parentElement.querySelector('select').value)}>Highlight</button>
        </div>}
        <details className="rs-details"><summary>Edit details and notes</summary>
          <form className="rs-form rs-compact" onSubmit={event => {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(event.currentTarget));
            const result = updateSource(project, source.id, data);
            if (!result.ok) { notify?.(result.error, 'error'); return; }
            commit(result.project); notify?.('Source details updated.');
          }}>
            <div className="rs-form-row"><Field label="Title"><input name="title" defaultValue={source.title} maxLength={180} /></Field>
              <Field label="Author"><input name="author" defaultValue={source.author} maxLength={160} /></Field></div>
            <div className="rs-form-row"><Field label="Publication date"><input name="publishedDate" type="date" defaultValue={source.publishedDate} /></Field>
              <Field label="Publisher or site"><input name="publisher" defaultValue={source.publisher} maxLength={160} /></Field></div>
            <Field label="DOI"><input name="doi" defaultValue={source.doi} maxLength={200} /></Field>
            <Field label="Your notes on this source"><textarea name="notes" rows="3" maxLength={4000} defaultValue={source.notes} /></Field>
            <button type="submit" className="rs-button rs-button-quiet">Save details</button>
          </form>
        </details>
      </li>)}</ol>
    </section>
  </div>;
}

function Questions({ project, commit, notify }) {
  return <div className="rs-stack">
    <section className="rs-panel" aria-labelledby="rs-question-title">
      <div className="rs-panel-head"><h2 id="rs-question-title">Research questions</h2><span className="rs-muted">Track what is open</span></div>
      <form className="rs-inline-form" onSubmit={event => {
        event.preventDefault();
        const result = addQuestion(project, new FormData(event.currentTarget).get('question'));
        if (!result.ok) { notify?.(result.error, 'error'); return; }
        commit(result.project); event.currentTarget.reset();
      }}>
        <label className="rs-sr-only" htmlFor="rs-new-question">New research question</label>
        <input id="rs-new-question" name="question" maxLength={400} placeholder="What do the sources need to answer?" />
        <button type="submit" className="rs-button"><H name="plus" size={14} /> Add question</button>
      </form>
    </section>
    <section aria-labelledby="rs-question-list-title"><div className="rs-panel-head"><h2 id="rs-question-list-title">All questions <span className="rs-count">{project.questions.length}</span></h2></div>
      {!project.questions.length && <p className="rs-empty">No questions yet. A good question keeps the reading focused.</p>}
      <ul className="rs-question-cards">{project.questions.map(question => <li key={question.id} className="rs-panel">
        <div className="rs-question-head"><span className="rs-dot" data-status={question.status} aria-hidden="true" />
          <strong>{question.text}</strong>
          <button type="button" className="rs-link rs-danger" onClick={() => { commit(removeQuestion(project, question.id)); notify?.('Question removed.'); }}>Remove</button></div>
        <form className="rs-form rs-compact" onSubmit={event => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget));
          const result = updateQuestion(project, question.id, data);
          if (!result.ok) { notify?.(result.error, 'error'); return; }
          commit(result.project); notify?.('Question updated.');
        }}>
          <div className="rs-form-row"><Field label="Status"><select name="status" defaultValue={question.status}>
            <option value="open">Open</option><option value="partial">Partly answered</option><option value="answered">Answered</option>
          </select></Field><Field label="Short note"><input name="note" defaultValue={question.note} maxLength={1000} placeholder="What is still missing?" /></Field></div>
          <div className="rs-evidence-actions"><span className="rs-muted">{project.evidence.filter(item => item.questionId === question.id).length} evidence cards</span>
            <button type="submit" className="rs-button rs-button-quiet">Save question</button></div>
        </form>
      </li>)}</ul>
    </section>
  </div>;
}

function Evidence({ project, style, commit, notify, onOpen }) {
  const [sourceId, setSourceId] = useState(project.sources[0]?.id || '');
  const [quote, setQuote] = useState('');
  const [error, setError] = useState('');
  const source = project.sources.find(item => item.id === sourceId) || project.sources[0];
  const quoteOpen = item => onOpen?.({ url: project.sources.find(s => s.id === item.sourceId)?.url, title: 'Passage', quote: item.quote, view: { mode: 'reader', scrollTop: 0 } });

  function add(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const result = addEvidence(project, { ...data, sourceId });
    if (!result.ok) { setError(result.error); return; }
    if (result.duplicate) { setError('That passage already has an evidence card.'); return; }
    commit(result.project);
    event.currentTarget.reset();
    setQuote('');
    setError('');
    notify?.('Evidence card added.');
  }

  return <div className="rs-stack">
    <section className="rs-panel" aria-labelledby="rs-add-evidence">
      <div className="rs-panel-head"><h2 id="rs-add-evidence">Add an evidence card</h2><span className="rs-muted">Quote only from saved source text</span></div>
      {!project.sources.length ? <p className="rs-empty">Add a source first. An evidence card needs a real passage.</p> : <form className="rs-form" onSubmit={add}>
        <div className="rs-form-row"><Field label="Source"><select value={sourceId} onChange={event => { setSourceId(event.target.value); setQuote(''); }}>
          {project.sources.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></Field>
          <Field label="Link to question"><select name="questionId" defaultValue="">
            <option value="">No question</option>{project.questions.map(item => <option key={item.id} value={item.id}>{item.text.slice(0, 90)}</option>)}</select></Field></div>
        <Field label="Saved passage"><select value={quote} onChange={event => setQuote(event.target.value)}>
          <option value="">Choose an exact passage</option>
          {(source?.paragraphs?.length ? source.paragraphs : [source?.excerpt].filter(Boolean)).map((part, index) => <option key={index} value={part}>{part.slice(0, 170)}</option>)}
        </select></Field>
        <Field label="Or paste the exact quote" hint="It must appear word for word in the saved page text.">
          <textarea name="quote" rows="2" maxLength={2000} value={quote} onChange={event => setQuote(event.target.value)} placeholder="Paste the exact sentence" /></Field>
        <div className="rs-form-row"><Field label="Stance"><select name="stance" defaultValue="context">
          <option value="supports">Supports the question</option><option value="contradicts">Contradicts the question</option><option value="context">Gives context</option>
        </select></Field><Field label="Collection (optional)"><select name="collectionId" defaultValue="">
          <option value="">No collection</option>{project.collections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field></div>
        <Field label="Your interpretation" hint="This is your analysis. It is shown apart from source evidence.">
          <textarea name="analysis" rows="2" maxLength={1000} placeholder="What do you think this passage means?" /></Field>
        <button type="submit" className="rs-button"><H name="plus" size={14} /> Add evidence card</button>
        {error && <Status tone="error">{error}</Status>}
      </form>}
    </section>
    <section aria-labelledby="rs-evidence-list"><div className="rs-panel-head"><h2 id="rs-evidence-list">Evidence cards <span className="rs-count">{project.evidence.length}</span></h2></div>
      {!project.evidence.length && <p className="rs-empty">No evidence yet. Open a source passage and save it here.</p>}
      <ul className="rs-evidence-list">{project.evidence.map(card => {
        const cardSource = project.sources.find(item => item.id === card.sourceId);
        const question = project.questions.find(item => item.id === card.questionId);
        return <li key={card.id} className="rs-panel rs-evidence">
          <div className="rs-evidence-top"><span className="rs-badge" data-stance={card.stance}>{STANCE_LABELS[card.stance]}</span>
            <span className="rs-muted">{cardSource?.title || 'Source removed'}</span></div>
          <blockquote>{card.quote}</blockquote>
          {card.analysis && <div className="rs-interpretation"><span>Your interpretation</span><p>{card.analysis}</p></div>}
          <div className="rs-evidence-meta"><span>{question ? 'Question: ' + question.text : 'No question linked'}</span>
            <div className="rs-row-actions">
              <button type="button" className="rs-link" onClick={() => quoteOpen(card)}>Open passage in Reader</button>
              <button type="button" className="rs-link" onClick={() => { navigator.clipboard?.writeText(card.quote + '\n\n' + formatCitation(cardSource, style)); notify?.('Quote and citation copied.'); }}>Copy quote and citation</button>
              <button type="button" className="rs-link rs-danger" onClick={() => { commit(removeEvidence(project, card.id)); notify?.('Evidence card removed.'); }}>Remove</button>
            </div></div>
          <details className="rs-details"><summary>Change stance or interpretation</summary>
            <form className="rs-form rs-compact" onSubmit={event => {
              event.preventDefault();
              const data = Object.fromEntries(new FormData(event.currentTarget));
              const result = updateEvidence(project, card.id, data);
              if (!result.ok) { notify?.(result.error, 'error'); return; }
              commit(result.project); notify?.('Evidence card updated.');
            }}>
              <div className="rs-form-row"><Field label="Stance"><select name="stance" defaultValue={card.stance}>
                <option value="supports">Supports</option><option value="contradicts">Contradicts</option><option value="context">Context</option></select></Field>
                <Field label="Question"><select name="questionId" defaultValue={card.questionId}><option value="">No question</option>
                  {project.questions.map(item => <option key={item.id} value={item.id}>{item.text.slice(0, 90)}</option>)}</select></Field></div>
              <Field label="Interpretation"><textarea name="analysis" rows="2" maxLength={1000} defaultValue={card.analysis} /></Field>
              <button type="submit" className="rs-button rs-button-quiet">Save card</button>
            </form>
          </details>
        </li>;
      })}</ul>
    </section>
  </div>;
}

function Highlights({ project, commit, notify, onOpen }) {
  const [sourceId, setSourceId] = useState(project.sources[0]?.id || '');
  const [quote, setQuote] = useState('');
  const [message, setMessage] = useState('');
  const [collection, setCollection] = useState('');
  const source = project.sources.find(item => item.id === sourceId) || project.sources[0];
  const readOpen = item => {
    const saved = project.sources.find(s => s.id === item.sourceId);
    onOpen?.({ url: saved?.url, title: saved?.title, quote: item.quote, view: { mode: 'reader', scrollTop: 0 } });
  };

  return <div className="rs-stack">
    <section className="rs-panel" aria-labelledby="rs-collections-title">
      <div className="rs-panel-head"><h2 id="rs-collections-title">Highlight collections</h2><span className="rs-muted">{project.collections.length}</span></div>
      <form className="rs-inline-form" onSubmit={event => {
        event.preventDefault();
        const result = addCollection(project, new FormData(event.currentTarget).get('name'));
        if (!result.ok) { setMessage(result.error); return; }
        commit(result.project); event.currentTarget.reset(); setMessage('');
      }}>
        <label className="rs-sr-only" htmlFor="rs-collection-name">Collection name</label>
        <input id="rs-collection-name" name="name" maxLength={120} placeholder="Collection name, e.g. Height evidence" />
        <button type="submit" className="rs-button rs-button-quiet"><H name="plus" size={14} /> Add collection</button>
      </form>
      {project.collections.length > 0 && <ul className="rs-collections">{project.collections.map(item => <li key={item.id}>
        <strong>{item.name}</strong><span className="rs-muted">{project.highlights.filter(highlight => highlight.collectionId === item.id).length} highlights</span>
        <button type="button" className="rs-link rs-danger" onClick={() => { commit(removeCollection(project, item.id)); notify?.('Collection removed. Highlights were kept.'); }}>Remove</button>
      </li>)}</ul>}
      {message && <Status tone="error">{message}</Status>}
    </section>
    <section className="rs-panel" aria-labelledby="rs-add-highlight">
      <div className="rs-panel-head"><h2 id="rs-add-highlight">Add a highlight</h2>
        <button type="button" className="rs-button rs-button-quiet" onClick={() => {
          const result = importReaderHighlights(project, loadHighlights());
          commit(result.project);
          setMessage(result.added ? 'Imported ' + result.added + ' Reader highlight' + (result.added === 1 ? '' : 's') + '.' : 'No new Reader highlights match these sources.');
        }}><H name="bookmark" size={14} /> Import Reader highlights</button></div>
      {!project.sources.length ? <p className="rs-empty">Add a source first.</p> : <form className="rs-form" onSubmit={event => {
        event.preventDefault();
        const result = addResearchHighlight(project, { sourceId, quote, collectionId: collection });
        if (!result.ok) { setMessage(result.error); return; }
        commit(result.project); setQuote(''); setMessage('Highlight saved.'); notify?.('Highlight saved.');
      }}>
        <div className="rs-form-row"><Field label="Source"><select value={sourceId} onChange={event => { setSourceId(event.target.value); setQuote(''); }}>
          {project.sources.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></Field>
          <Field label="Collection"><select value={collection} onChange={event => setCollection(event.target.value)}><option value="">No collection</option>
            {project.collections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field></div>
        <Field label="Exact passage"><select value={quote} onChange={event => setQuote(event.target.value)}>
          <option value="">Choose a passage</option>
          {(source?.paragraphs?.length ? source.paragraphs : [source?.excerpt].filter(Boolean)).map((part, index) => <option key={index} value={part}>{part.slice(0, 170)}</option>)}
        </select></Field>
        <button type="submit" className="rs-button rs-button-quiet" disabled={!quote}>Save highlight</button>
        {message && <Status>{message}</Status>}
      </form>}
    </section>
    <section aria-labelledby="rs-highlight-list"><div className="rs-panel-head"><h2 id="rs-highlight-list">Saved highlights <span className="rs-count">{project.highlights.length}</span></h2></div>
      {!project.highlights.length && <p className="rs-empty">No highlights yet.</p>}
      <ul className="rs-highlight-list">{project.highlights.map(item => {
        const saved = project.sources.find(s => s.id === item.sourceId);
        const group = project.collections.find(c => c.id === item.collectionId);
        return <li key={item.id} className="rs-panel"><blockquote>{item.quote}</blockquote>
          {item.note && <p className="rs-note">{item.note}</p>}
          <div className="rs-evidence-meta"><span>{saved?.title || 'Source removed'}{group ? ' · ' + group.name : ''}</span>
            <div className="rs-row-actions"><button type="button" className="rs-link" onClick={() => readOpen(item)}>Open passage</button>
              <button type="button" className="rs-link rs-danger" onClick={() => { commit(removeResearchHighlight(project, item.id)); notify?.('Highlight removed.'); }}>Remove</button></div></div>
        </li>;
      })}</ul>
    </section>
  </div>;
}

function Ask({ project, onOpen }) {
  const [selected, setSelected] = useState(() => project.sources.map(item => item.id));
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState(null);
  useEffect(() => { setSelected(project.sources.map(item => item.id)); }, [project.id, project.sources.length]);
  function ask(event) {
    event.preventDefault();
    if (!question.trim()) return;
    setResult(askSources(project, question, selected));
  }
  const open = item => onOpen?.({ url: item.url, title: item.title, quote: item.quote, view: { mode: 'reader', scrollTop: 0 } });
  return <div className="rs-stack">
    <section className="rs-panel" aria-labelledby="rs-ask-title">
      <div className="rs-panel-head"><h2 id="rs-ask-title">Ask across your sources</h2><span className="rs-muted">Local answers from saved text</span></div>
      <p className="rs-muted">Orbit finds sentences in the selected sources. It does not write new facts or references.</p>
      <form className="rs-form" onSubmit={ask}>
        <Field label="Your question"><input value={question} onChange={event => setQuestion(event.target.value)} maxLength={400} placeholder="What do the sources say about…?" /></Field>
        <fieldset className="rs-source-select"><legend>Sources to search</legend>
          <div className="rs-select-actions"><button type="button" className="rs-link" onClick={() => setSelected(project.sources.map(item => item.id))}>Select all</button>
            <button type="button" className="rs-link" onClick={() => setSelected([])}>Clear</button></div>
          {project.sources.map(item => <label key={item.id}><input type="checkbox" checked={selected.includes(item.id)}
            onChange={() => setSelected(current => current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id])} />
            <span>{item.title}<small>{item.author || 'Author not stated'} · {when(item.publishedDate)}</small></span></label>)}
        </fieldset>
        <button type="submit" className="rs-button" disabled={!project.sources.length || !question.trim()}><H name="sparkles" size={14} /> Ask the sources</button>
      </form>
    </section>
    {result && <section className="rs-answer" aria-live="polite" aria-labelledby="rs-answer-title">
      <div className="rs-answer-head"><h2 id="rs-answer-title">{result.question}</h2><span>{result.sources.length} source{result.sources.length === 1 ? '' : 's'} searched</span></div>
      <div className="rs-answer-group rs-answer-sourced">
        <h3><H name="globe" size={15} /> {result.labels.sourced} <span>{result.sourced.length}</span></h3>
        {result.sourced.length ? <ul>{result.sourced.map((item, index) => <li key={index}>
          <blockquote>{item.text}</blockquote>
          <div className="rs-answer-cite"><span><strong>{item.title}</strong> · {formatCitation({ title: item.title, url: item.url, author: item.author, publishedDate: item.publishedDate }, 'apa')}</span>
            <button type="button" className="rs-link" onClick={() => open(item)}>Open exact passage in Reader View</button></div>
        </li>)}</ul> : <p>No sentence in the selected sources answers this question.</p>}
      </div>
      <div className="rs-answer-group rs-answer-interpretation">
        <h3><H name="note" size={15} /> {result.labels.interpretations} <span>{result.interpretations.length}</span></h3>
        {result.interpretations.length ? <ul>{result.interpretations.map((item, index) => <li key={index}>
          <p>{item.text}</p><small>{item.title} · Your note, not a source fact</small>
          <button type="button" className="rs-link" onClick={() => open(item)}>Open the related passage</button>
        </li>)}</ul> : <p>No saved interpretation matches this question.</p>}
      </div>
      <div className="rs-answer-group rs-answer-gaps">
        <h3><H name="help" size={15} /> {result.labels.unanswered} <span>{result.unanswered.length}</span></h3>
        {result.unanswered.length ? <ul>{result.unanswered.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p>Every part of this question has a source passage.</p>}
      </div>
      {result.contradictions.length > 0 && <div className="rs-answer-group rs-answer-conflict">
        <h3>Sources disagree</h3><ul>{result.contradictions.map((row, index) => <li key={index}>
          {row.type === 'number' ? row.values.map(value => value.title + ' says ' + value.display).join(' · ') : row.question}
        </li>)}</ul></div>}
    </section>}
  </div>;
}

function Compare({ project, style, onOpen }) {
  const table = useMemo(() => sourceComparison(project, style), [project, style]);
  if (!project.sources.length) return <p className="rs-empty">Add at least one source to build a comparison table.</p>;
  return <div className="rs-stack">
    <section className="rs-panel">
      <div className="rs-panel-head"><h2>Source comparison</h2><span className="rs-muted">{project.sources.length} sources</span></div>
      <div className="rs-table-wrap"><table className="rs-table"><thead><tr>{table.headers.map((head, index) => <th key={index} scope="col">{head}</th>)}</tr></thead>
        <tbody>{table.rows.map(row => <tr key={row[0]}>{row.map((cell, index) => index === 0 ? <th key={index} scope="row">{cell}</th> : <td key={index}>{cell}</td>)}</tr>)}</tbody></table></div>
    </section>
    <section className="rs-panel"><div className="rs-panel-head"><h2>Citations</h2><button type="button" className="rs-link" onClick={() => {
      const text = [table.headers, ...table.rows].map(row => row.join('\t')).join('\n');
      navigator.clipboard?.writeText(text + '\n\n' + table.citations.join('\n'));
    }}>Copy table</button></div>
      <ol className="rs-citation-list">{table.citations.map((citation, index) => <li key={index}>
        <p>{citation}</p><button type="button" className="rs-link" onClick={() => onOpen?.({ url: project.sources[index].url, title: project.sources[index].title, view: { mode: 'reader', scrollTop: 0 } })}>Open source</button>
      </li>)}</ol>
    </section>
  </div>;
}

function Timeline({ project, commit, notify }) {
  const timeline = useMemo(() => researchTimeline(project), [project]);
  return <div className="rs-stack">
    <section className="rs-panel">
      <div className="rs-panel-head"><h2>Research timeline</h2><span className="rs-muted">Publication dates appear only when saved</span></div>
      <form className="rs-form rs-compact" onSubmit={event => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget));
        const result = addTimelineEvent(project, data);
        if (!result.ok) { notify?.(result.error, 'error'); return; }
        commit(result.project); event.currentTarget.reset(); notify?.('Timeline event added.');
      }}>
        <div className="rs-form-row"><Field label="Date"><input name="date" type="date" required /></Field>
          <Field label="Label"><input name="label" maxLength={240} placeholder="What happened?" required /></Field></div>
        <Field label="Related source (optional)"><select name="sourceId" defaultValue=""><option value="">No source</option>
          {project.sources.map(source => <option key={source.id} value={source.id}>{source.title}</option>)}</select></Field>
        <button type="submit" className="rs-button rs-button-quiet">Add event</button>
      </form>
    </section>
    <section className="rs-panel"><div className="rs-panel-head"><h2>Dated events <span className="rs-count">{timeline.dated.length}</span></h2></div>
      {timeline.dated.length ? <ol className="rs-timeline">{timeline.dated.map(item => <li key={item.id}>
        <time dateTime={item.date}>{when(item.date)}</time><span><strong>{item.label}</strong><small>{item.type === 'publication' ? 'Source publication date' : 'Project event'}{item.detail ? ' · ' + item.detail : ''}</small></span>
        {item.type === 'event' && <button type="button" className="rs-link rs-danger" onClick={() => { commit(removeTimelineEvent(project, item.id)); notify?.('Event removed.'); }}>Remove</button>}
      </li>)}</ol> : <p className="rs-empty">No dates yet. Add a source date or a project event.</p>}
      {timeline.undated.length > 0 && <p className="rs-muted">{timeline.undated.length} source{timeline.undated.length === 1 ? '' : 's'} have no publication date. Edit the source details to add one you can verify.</p>}
    </section>
  </div>;
}

function Outline({ project, style, commit, notify }) {
  const [message, setMessage] = useState('');
  return <div className="rs-stack">
    <section className="rs-panel">
      <div className="rs-panel-head"><h2>Literature review outline</h2><span className="rs-muted">Built from saved questions and evidence</span></div>
      <div className="rs-outline-actions">
        <button type="button" className="rs-button rs-button-quiet" onClick={() => { commit({ ...project, outline: suggestOutline(project, style) }); setMessage('Suggested outline created. Edit any line.'); }}>Suggest an outline</button>
        {project.outline.length > 0 && <button type="button" className="rs-button rs-button-quiet" onClick={() => { navigator.clipboard?.writeText(formatOutline(project)); setMessage('Outline copied.'); }}>Copy outline</button>}
        {project.outline.length > 0 && <button type="button" className="rs-button rs-button-quiet" onClick={() => { commit({ ...project, outline: [] }); setMessage('Outline cleared.'); }}>Clear</button>}
      </div>
      {message && <Status>{message}</Status>}
      {!project.outline.length && <p className="rs-empty">No outline yet. Suggest one, then edit it. Gaps stay visible.</p>}
      <ol className="rs-outline">{project.outline.map((item, index) => <li key={item.id} className={'rs-outline-item rs-level-' + item.level}>
        <select aria-label={'Level for ' + item.text.slice(0, 40)} value={item.level} onChange={event => {
          const result = updateOutlineItem(project, item.id, { level: event.target.value });
          if (result.ok) commit(result.project);
        }}><option value="1">Heading</option><option value="2">Section</option><option value="3">Point</option></select>
        <input aria-label={'Outline point ' + (index + 1)} defaultValue={item.text} onBlur={event => {
          if (event.target.value.trim() && event.target.value !== item.text) {
            const result = updateOutlineItem(project, item.id, { text: event.target.value });
            if (result.ok) commit(result.project); else notify?.(result.error, 'error');
          }
        }} maxLength={400} />
        <div className="rs-row-actions"><button type="button" className="rs-link" aria-label="Move up" onClick={() => { const result = moveOutlineItem(project, item.id, -1); if (result.ok) commit(result.project); }}>↑</button>
          <button type="button" className="rs-link" aria-label="Move down" onClick={() => { const result = moveOutlineItem(project, item.id, 1); if (result.ok) commit(result.project); }}>↓</button>
          <button type="button" className="rs-link rs-danger" aria-label="Remove point" onClick={() => commit(removeOutlineItem(project, item.id))}>×</button></div>
      </li>)}</ol>
      <form className="rs-inline-form" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const result = addOutlineItem(project, { level: form.level.value, text: form.point.value });
        if (!result.ok) { setMessage(result.error); return; }
        commit(result.project); form.reset(); setMessage('');
      }}>
        <label className="rs-sr-only" htmlFor="rs-outline-new">New outline point</label>
        <select name="level" aria-label="New point level" defaultValue="2"><option value="1">Heading</option><option value="2">Section</option><option value="3">Point</option></select>
        <input id="rs-outline-new" name="point" maxLength={400} placeholder="Add your own outline point" />
        <button type="submit" className="rs-button rs-button-quiet"><H name="plus" size={14} /> Add</button>
      </form>
    </section>
  </div>;
}

function Report({ project, style, notify }) {
  const [report, setReport] = useState(null);
  const generate = () => setReport(researchReport(project, style));
  function download() {
    const data = generate();
    const blob = new Blob([data.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = data.filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify?.('Report downloaded.');
  }
  return <div className="rs-stack">
    <section className="rs-panel">
      <div className="rs-panel-head"><h2>Research report</h2><span className="rs-muted">Markdown with full citations</span></div>
      <div className="rs-outline-actions"><button type="button" className="rs-button" onClick={generate}><H name="file" size={14} /> Build report</button>
        <button type="button" className="rs-button rs-button-quiet" onClick={download}>Download .md</button>
        {report && <button type="button" className="rs-button rs-button-quiet" onClick={() => { navigator.clipboard?.writeText(report.markdown); notify?.('Report copied.'); }}>Copy report</button>}</div>
      <p className="rs-muted">The report marks source evidence, your interpretations and unanswered questions. Missing authors or dates stay “Not stated”.</p>
      {report && <pre className="rs-report-preview">{report.markdown}</pre>}
    </section>
  </div>;
}

function Snapshots({ project, commit, notify }) {
  const [message, setMessage] = useState('');
  return <div className="rs-stack">
    <section className="rs-panel">
      <div className="rs-panel-head"><h2>Project snapshots</h2><span className="rs-muted">{project.snapshots.length} of 12</span></div>
      <form className="rs-inline-form" onSubmit={event => {
        event.preventDefault();
        const result = createSnapshot(project, new FormData(event.currentTarget).get('label'));
        if (!result.ok) { setMessage(result.error); return; }
        commit(result.project); event.currentTarget.reset(); setMessage('Snapshot saved.');
      }}>
        <label className="rs-sr-only" htmlFor="rs-snapshot-label">Snapshot label</label>
        <input id="rs-snapshot-label" name="label" maxLength={160} placeholder="Snapshot label, e.g. Before review" />
        <button type="submit" className="rs-button rs-button-quiet">Save snapshot</button>
      </form>
      {message && <Status>{message}</Status>}
      {!project.snapshots.length && <p className="rs-empty">No snapshots yet. A snapshot copies this project’s sources, notes and outline.</p>}
      <ul className="rs-snapshots">{project.snapshots.map(item => <li key={item.id}>
        <span><strong>{item.label}</strong><small>{new Date(item.createdAt).toLocaleString()} · {(item.data.sources || []).length} sources · {(item.data.evidence || []).length} evidence cards</small></span>
        <div className="rs-row-actions"><button type="button" className="rs-link" onClick={() => {
          if (!window.confirm('Restore this snapshot? Current work in this project will be replaced. A snapshot of the current state is not made automatically.')) return;
          const result = restoreSnapshot(project, item.id);
          if (!result.ok) { notify?.(result.error, 'error'); return; }
          commit(result.project); notify?.('Snapshot restored.');
        }}>Restore</button>
          <button type="button" className="rs-link rs-danger" onClick={() => { commit(removeSnapshot(project, item.id)); notify?.('Snapshot removed.'); }}>Delete</button></div>
      </li>)}</ul>
    </section>
  </div>;
}

function ResearchLab({ onOpenSource, notify }) {
  const [workspace, setWorkspace] = useState(() => loadResearch());
  const [section, setSection] = useState('overview');
  const [style, setStyle] = useState(() => { try { return localStorage.getItem('orbit.research.style') || 'apa'; } catch { return 'apa'; } });
  const project = activeProject(workspace);
  const persist = (updated, message) => {
    setWorkspace(updated);
    if (!saveResearch(updated)) {
      notify?.('Browser storage is full. Export a backup, then remove old research or cached files.', 'error');
      return false;
    }
    if (message) notify?.(message);
    return true;
  };
  const commit = next => {
    if (!next || !project) return;
    persist({ ...workspace, projects: workspace.projects.map(item => item.id === next.id ? next : item) });
  };
  function switchProject(id) {
    persist({ ...workspace, activeProjectId: id });
    setSection('overview');
  }
  function newProject(name) {
    persist(createProject(workspace, name), 'Research project created.');
    setSection('overview');
  }
  useEffect(() => { try { localStorage.setItem('orbit.research.style', style); } catch { /* storage is optional */ } }, [style]);

  if (!project) return <div className="rs-root rs-root-empty">
    <div className="rs-empty-hero"><span className="rs-empty-mark"><H name="search" size={30} /></span>
      <h1>Research, kept honest.</h1><p>Name a project. Add real sources. Save exact passages. Ask only across the evidence you hold.</p>
      <form className="rs-inline-form" onSubmit={event => { event.preventDefault(); newProject(new FormData(event.currentTarget).get('name')); }}>
        <label className="rs-sr-only" htmlFor="rs-first-project">Project name</label>
        <input id="rs-first-project" name="name" maxLength={120} placeholder="Project name" required />
        <button type="submit" className="rs-button">Create project</button>
      </form></div>
  </div>;

  const summary = projectSummary(project);
  return <div className="rs-root">
    <header className="rs-header">
      <div className="rs-title-row"><div><p className="rs-eyebrow"><H name="search" size={13} /> Research workspace</p>
        <h1>{project.name}</h1><p className="rs-muted">{summary.sources} source{summary.sources === 1 ? '' : 's'} · {summary.evidence} evidence card{summary.evidence === 1 ? '' : 's'} · {summary.openQuestions} open question{summary.openQuestions === 1 ? '' : 's'}</p></div>
        <div className="rs-header-tools">
          <label className="rs-style-pick"><span>Citation style</span><select value={style} onChange={event => setStyle(event.target.value)}>
            {CITATION_STYLES.map(item => <option key={item} value={item}>{item.toUpperCase()}</option>)}</select></label>
          <details className="rs-project-tools"><summary aria-label="Project settings">Project settings</summary>
            <form className="rs-form rs-compact" onSubmit={event => {
              event.preventDefault();
              const data = Object.fromEntries(new FormData(event.currentTarget));
              commit({ ...project, name: data.name.trim().slice(0, 120) || project.name, description: data.description.slice(0, 2000) });
              notify?.('Project details saved.');
            }}>
              <Field label="Project name"><input name="name" defaultValue={project.name} maxLength={120} /></Field>
              <Field label="Scope"><textarea name="description" rows="3" defaultValue={project.description} maxLength={2000} /></Field>
              <button type="submit" className="rs-button rs-button-quiet">Save project</button>
            </form>
            <button type="button" className="rs-link rs-danger" onClick={() => {
              if (!window.confirm('Delete this project and all its local research data?')) return;
              const updated = removeProject(workspace, project.id);
              setWorkspace(updated); saveResearch(updated); setSection('overview'); notify?.('Research project deleted.');
            }}>Delete project</button>
          </details>
        </div>
      </div>
      <ProjectSwitch workspace={workspace} onChange={switchProject} onNew={newProject} />
    </header>
    <div className="rs-layout">
      <nav className="rs-tabs" aria-label="Research sections">
        {sections.map(([id, label, iconName]) => <button key={id} type="button" className={section === id ? 'is-active' : ''}
          aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}><H name={iconName} size={14} /> {label}</button>)}
      </nav>
      <main className="rs-main" id="rs-main" tabIndex="-1">
        {section === 'overview' && <Overview project={project} go={setSection} />}
        {section === 'ask' && <Ask project={project} onOpen={onOpenSource} />}
        {section === 'sources' && <Sources project={project} style={style} commit={commit} notify={notify} onOpen={onOpenSource} />}
        {section === 'questions' && <Questions project={project} commit={commit} notify={notify} />}
        {section === 'evidence' && <Evidence project={project} style={style} commit={commit} notify={notify} onOpen={onOpenSource} />}
        {section === 'highlights' && <Highlights project={project} commit={commit} notify={notify} onOpen={onOpenSource} />}
        {section === 'compare' && <Compare project={project} style={style} onOpen={onOpenSource} />}
        {section === 'timeline' && <Timeline project={project} commit={commit} notify={notify} />}
        {section === 'outline' && <Outline project={project} style={style} commit={commit} notify={notify} />}
        {section === 'report' && <Report project={project} style={style} notify={notify} />}
        {section === 'snapshots' && <Snapshots project={project} commit={commit} notify={notify} />}
      </main>
    </div>
  </div>;
}

export function openResearchLab(host, options = {}) {
  const root = createRoot(host);
  root.render(<ResearchLab onOpenSource={options.onOpenSource} notify={options.notify} />);
  return () => root.unmount();
}
