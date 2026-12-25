import { fold } from './match.js';
import { publicAddress, read, save } from './state.js';
import { rankPassages, keywords, passages as splitPassages } from './passages.js';
import { findContradictions, contradictionNote } from './verify.js';

// Local-first research workspace. Every stored quote comes from source text the
// user supplied or Orbit fetched from the page. Nothing here invents an author,
// a date, a quotation or a reference. Missing metadata stays missing.

export const RESEARCH_KEY = 'orbit.research.v1';
export const RESEARCH_LIMIT = 40;
export const EVIDENCE_LIMIT = 300;
export const SNAPSHOT_LIMIT = 12;
export const CITATION_STYLES = ['apa', 'mla', 'chicago'];
export const STANCE_LABELS = { supports: 'Supports', contradicts: 'Contradicts', context: 'Context' };
const STANCES = new Set(Object.keys(STANCE_LABELS));
const MAX_SOURCE_CHARS = 60000;
const MAX_PARAGRAPHS = 80;
const MAX_QUOTE = 2000;
const MAX_TEXT = 4000;

const uid = prefix => prefix + '-' + (globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2, 10));
const clone = value => globalThis.structuredClone ? structuredClone(value) : JSON.parse(JSON.stringify(value));
const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const cleanMultiline = value => typeof value === 'string'
  ? value.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  : '';
const code = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{2,60}$/i.test(value) ? value : '';
const nowIso = () => new Date().toISOString();
const today = (now = new Date()) => [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');

function isoDate(value) {
  const text = clean(value);
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(text)) return '';
  const [y, m, d] = text.split('-').map(Number);
  if (y < 1000 || y > 2999) return '';
  if (m && (m < 1 || m > 12)) return '';
  if (d && (d < 1 || d > 31)) return '';
  return text;
}

function normalizeDoi(value) {
  const text = clean(value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  return /^10\.\d{4,9}\/\S+$/i.test(text) ? text.toLowerCase() : '';
}

export function emptyProject(name = 'Untitled research') {
  return {
    id: uid('rp'), name: clean(name).slice(0, 120) || 'Untitled research', description: '',
    createdAt: nowIso(), updatedAt: nowIso(),
    questions: [], sources: [], collections: [], evidence: [], highlights: [],
    timeline: [], outline: [], snapshots: [],
  };
}

export function emptyResearch() {
  return { version: 1, activeProjectId: '', projects: [] };
}

function normalizeSource(row) {
  const url = publicAddress(row?.url);
  if (!url) return null;
  const paragraphs = Array.isArray(row.paragraphs)
    ? row.paragraphs.filter(item => typeof item === 'string' && item.trim()).slice(0, MAX_PARAGRAPHS)
      .map(item => item.replace(/\s+/g, ' ').trim().slice(0, 8000))
    : [];
  const excerpt = clean(row.excerpt).slice(0, MAX_QUOTE);
  return {
    id: code(row.id) || uid('src'), url: url.href, title: clean(row.title).slice(0, 180) || url.hostname,
    author: clean(row.author).slice(0, 160), publishedDate: isoDate(row.publishedDate),
    publisher: clean(row.publisher).slice(0, 160), siteName: clean(row.siteName).slice(0, 120) || url.hostname,
    doi: normalizeDoi(row.doi), sourceType: clean(row.sourceType).slice(0, 40) || 'web page',
    notes: cleanMultiline(row.notes).slice(0, MAX_TEXT), tags: [],
    paragraphs, excerpt, truncated: row.truncated === true, accessedAt: isoDate(row.accessedAt) || today(),
    addedAt: clean(row.addedAt) || nowIso(),
  };
}

function normalizeEvidence(row, project) {
  const source = project.sources.find(item => item.id === row?.sourceId);
  if (!source) return null;
  const quote = clean(row.quote).slice(0, MAX_QUOTE);
  if (!quoteInSource(quote, source)) return null;
  return {
    id: code(row.id) || uid('ev'), sourceId: source.id, quote,
    analysis: cleanMultiline(row.analysis).slice(0, 1000), stance: STANCES.has(row.stance) ? row.stance : 'context',
    questionId: project.questions.some(item => item.id === row.questionId) ? row.questionId : '',
    collectionId: project.collections.some(item => item.id === row.collectionId) ? row.collectionId : '',
    createdAt: clean(row.createdAt) || nowIso(),
  };
}

function normalizeHighlight(row, project) {
  const source = project.sources.find(item => item.id === row?.sourceId);
  if (!source) return null;
  const quote = clean(row.quote).slice(0, MAX_QUOTE);
  if (!quoteInSource(quote, source)) return null;
  return {
    id: code(row.id) || uid('rh'), sourceId: source.id, quote,
    note: cleanMultiline(row.note).slice(0, 500),
    collectionId: project.collections.some(item => item.id === row.collectionId) ? row.collectionId : '',
    createdAt: clean(row.createdAt) || nowIso(),
  };
}

function normalizeProject(row) {
  if (!row || typeof row !== 'object' || !code(row.id)) return null;
  const project = {
    ...emptyProject(row.name), id: row.id, description: cleanMultiline(row.description).slice(0, 2000),
    createdAt: clean(row.createdAt) || nowIso(), updatedAt: clean(row.updatedAt) || nowIso(),
  };
  const sources = (Array.isArray(row.sources) ? row.sources : []).map(normalizeSource).filter(Boolean).slice(0, RESEARCH_LIMIT);
  const seen = new Set();
  project.sources = sources.filter(source => {
    const key = duplicateKey(source);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  project.questions = (Array.isArray(row.questions) ? row.questions : []).map(item => ({
    id: code(item?.id) || uid('rq'), text: clean(item?.text).slice(0, 400),
    status: ['open', 'partial', 'answered'].includes(item?.status) ? item.status : 'open',
    note: cleanMultiline(item?.note).slice(0, 1000), createdAt: clean(item?.createdAt) || nowIso(),
  })).filter(item => item.text).slice(0, 100);
  project.collections = (Array.isArray(row.collections) ? row.collections : []).map(item => ({
    id: code(item?.id) || uid('rc'), name: clean(item?.name).slice(0, 120) || 'Collection',
    createdAt: clean(item?.createdAt) || nowIso(),
  })).slice(0, 50);
  project.evidence = (Array.isArray(row.evidence) ? row.evidence : [])
    .map(item => normalizeEvidence(item, project)).filter(Boolean).slice(0, EVIDENCE_LIMIT);
  project.highlights = (Array.isArray(row.highlights) ? row.highlights : [])
    .map(item => normalizeHighlight(item, project)).filter(Boolean).slice(0, EVIDENCE_LIMIT);
  project.timeline = (Array.isArray(row.timeline) ? row.timeline : []).map(item => ({
    id: code(item?.id) || uid('rt'), date: isoDate(item?.date), label: clean(item?.label).slice(0, 240),
    sourceId: project.sources.some(source => source.id === item?.sourceId) ? item.sourceId : '',
    createdAt: clean(item?.createdAt) || nowIso(),
  })).filter(item => item.date && item.label).slice(0, 200);
  project.outline = (Array.isArray(row.outline) ? row.outline : []).map((item, index) => ({
    id: code(item?.id) || uid('ro'), level: [1, 2, 3].includes(item?.level) ? item.level : 2,
    text: clean(item?.text).slice(0, 400), order: Number.isFinite(item?.order) ? item.order : index,
  })).filter(item => item.text).slice(0, 100);
  project.snapshots = (Array.isArray(row.snapshots) ? row.snapshots : []).map(item => ({
    id: code(item?.id) || uid('rs'), label: clean(item?.label).slice(0, 160) || 'Snapshot',
    createdAt: clean(item?.createdAt) || nowIso(), data: item?.data && typeof item.data === 'object' ? item.data : null,
  })).filter(item => item.data).slice(0, SNAPSHOT_LIMIT);
  return project;
}

export function loadResearch() {
  const raw = read(RESEARCH_KEY, null);
  const workspace = emptyResearch();
  if (!raw || typeof raw !== 'object') return workspace;
  workspace.projects = (Array.isArray(raw.projects) ? raw.projects : []).map(normalizeProject).filter(Boolean).slice(0, 30);
  workspace.activeProjectId = workspace.projects.some(item => item.id === raw.activeProjectId)
    ? raw.activeProjectId : workspace.projects[0]?.id || '';
  return workspace;
}

export function saveResearch(workspace) {
  return save(RESEARCH_KEY, workspace);
}

export function activeProject(workspace) {
  return workspace.projects.find(item => item.id === workspace.activeProjectId) || workspace.projects[0] || null;
}

export function updateProject(workspace, id, update) {
  return {
    ...workspace,
    projects: workspace.projects.map(project => {
      if (project.id !== id) return project;
      const next = typeof update === 'function' ? update(clone(project)) : { ...clone(project), ...update };
      next.updatedAt = nowIso();
      return next;
    }),
  };
}

export function createProject(workspace, name, description = '') {
  const project = emptyProject(name);
  project.description = cleanMultiline(description).slice(0, 2000);
  return { ...workspace, projects: [project, ...workspace.projects].slice(0, 30), activeProjectId: project.id };
}

export function removeProject(workspace, id) {
  const projects = workspace.projects.filter(item => item.id !== id);
  return { ...workspace, projects, activeProjectId: workspace.activeProjectId === id ? projects[0]?.id || '' : workspace.activeProjectId };
}

// ------------------------------------------------------------------ sources

export function sourceText(source) {
  const body = Array.isArray(source?.paragraphs) && source.paragraphs.length
    ? source.paragraphs.join('\n') : source?.excerpt || '';
  return body.slice(0, MAX_SOURCE_CHARS);
}

export function quoteInSource(quote, source) {
  const needle = fold(clean(quote));
  if (needle.length < 3) return false;
  return fold(sourceText(source)).includes(needle);
}

function duplicateKey(source) {
  if (source.doi) return 'doi:' + normalizeDoi(source.doi);
  const url = publicAddress(source.url);
  if (!url) return 'title:' + fold(source.title);
  url.hash = '';
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return 'url:' + url.hostname.replace(/^www\./, '') + path + url.search;
}

function titleTokens(value) {
  return new Set(fold(value).match(/[\p{L}\p{N}]{4,}/gu) || []);
}

function similarTitles(left, right) {
  const a = titleTokens(left);
  const b = titleTokens(right);
  if (a.size < 3 || b.size < 3) return fold(left) === fold(right);
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  return shared / Math.max(a.size, b.size) >= .8;
}

export function findDuplicateSources(sources) {
  const groups = [];
  const used = new Set();
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    const match = groups.find(group => group.some(item => duplicateKey(item) === duplicateKey(source)
      || similarTitles(item.title, source.title)));
    if (match) {
      match.push(source);
      used.add(source.id);
    } else groups.push([source]);
  }
  return groups.filter(group => group.length > 1);
}

export function addSource(project, input = {}) {
  const next = clone(project);
  if (next.sources.length >= RESEARCH_LIMIT) {
    return { ok: false, error: 'This project already has ' + RESEARCH_LIMIT + ' sources. Remove one first.' };
  }
  const source = normalizeSource({ ...input, id: '', addedAt: nowIso(), accessedAt: input.accessedAt || today() });
  if (!source) return { ok: false, error: 'Enter a public HTTPS website address.' };
  const duplicate = next.sources.find(item => duplicateKey(item) === duplicateKey(source)
    || similarTitles(item.title, source.title));
  if (duplicate) {
    return { ok: false, duplicate: true, existing: duplicate, error: 'This source may already be in the project: ' + duplicate.title };
  }
  next.sources = [source, ...next.sources];
  return { ok: true, source, project: next };
}

export function updateSource(project, id, patch = {}) {
  const next = clone(project);
  const index = next.sources.findIndex(item => item.id === id);
  if (index < 0) return { ok: false, error: 'That source was removed.' };
  const source = normalizeSource({ ...next.sources[index], ...patch, id, url: patch.url || next.sources[index].url,
    paragraphs: patch.paragraphs || next.sources[index].paragraphs });
  if (!source) return { ok: false, error: 'Enter a public HTTPS website address.' };
  next.sources[index] = source;
  return { ok: true, source, project: next };
}

export function removeSource(project, id) {
  const next = clone(project);
  next.sources = next.sources.filter(item => item.id !== id);
  next.evidence = next.evidence.filter(item => item.sourceId !== id);
  next.highlights = next.highlights.filter(item => item.sourceId !== id);
  return next;
}

// ----------------------------------------------------------------- questions

export function addQuestion(project, text) {
  const next = clone(project);
  const value = clean(text).slice(0, 400);
  if (!value) return { ok: false, error: 'Write a research question first.' };
  const question = { id: uid('rq'), text: value, status: 'open', note: '', createdAt: nowIso() };
  next.questions = [question, ...next.questions];
  return { ok: true, question, project: next };
}

export function updateQuestion(project, id, patch = {}) {
  const next = clone(project);
  const question = next.questions.find(item => item.id === id);
  if (!question) return { ok: false, error: 'That question was removed.' };
  question.text = clean(patch.text ?? question.text).slice(0, 400) || question.text;
  if (['open', 'partial', 'answered'].includes(patch.status)) question.status = patch.status;
  question.note = cleanMultiline(patch.note ?? question.note).slice(0, 1000);
  return { ok: true, project: next };
}

export function removeQuestion(project, id) {
  const next = clone(project);
  next.questions = next.questions.filter(item => item.id !== id);
  next.evidence = next.evidence.map(item => item.questionId === id ? { ...item, questionId: '' } : item);
  return next;
}

// ------------------------------------------------------------------ evidence

export function addEvidence(project, input = {}) {
  const next = clone(project);
  if (next.evidence.length >= EVIDENCE_LIMIT) return { ok: false, error: 'This project has reached its evidence limit.' };
  const source = next.sources.find(item => item.id === input.sourceId);
  if (!source) return { ok: false, error: 'Choose a source first.' };
  const quote = clean(input.quote).slice(0, MAX_QUOTE);
  if (!quoteInSource(quote, source)) return { ok: false, error: 'That passage is not in the saved source text. Copy it exactly.' };
  const duplicate = next.evidence.find(item => item.sourceId === source.id && fold(item.quote) === fold(quote));
  if (duplicate) return { ok: true, duplicate: true, evidence: duplicate, project: next };
  const evidence = {
    id: uid('ev'), sourceId: source.id, quote, analysis: cleanMultiline(input.analysis).slice(0, 1000),
    stance: STANCES.has(input.stance) ? input.stance : 'context',
    questionId: next.questions.some(item => item.id === input.questionId) ? input.questionId : '',
    collectionId: next.collections.some(item => item.id === input.collectionId) ? input.collectionId : '',
    createdAt: nowIso(),
  };
  next.evidence = [evidence, ...next.evidence];
  return { ok: true, evidence, project: next };
}

export function updateEvidence(project, id, patch = {}) {
  const next = clone(project);
  const evidence = next.evidence.find(item => item.id === id);
  if (!evidence) return { ok: false, error: 'That evidence card was removed.' };
  if (STANCES.has(patch.stance)) evidence.stance = patch.stance;
  if (patch.questionId !== undefined) evidence.questionId = next.questions.some(item => item.id === patch.questionId) ? patch.questionId : '';
  if (patch.collectionId !== undefined) evidence.collectionId = next.collections.some(item => item.id === patch.collectionId) ? patch.collectionId : '';
  if (patch.analysis !== undefined) evidence.analysis = cleanMultiline(patch.analysis).slice(0, 1000);
  return { ok: true, project: next };
}

export function removeEvidence(project, id) {
  return { ...clone(project), evidence: project.evidence.filter(item => item.id !== id) };
}

// ----------------------------------------------------------------- highlights

export function addCollection(project, name) {
  const next = clone(project);
  const value = clean(name).slice(0, 120);
  if (!value) return { ok: false, error: 'Name the collection first.' };
  if (next.collections.some(item => fold(item.name) === fold(value))) return { ok: false, error: 'That collection already exists.' };
  const collection = { id: uid('rc'), name: value, createdAt: nowIso() };
  next.collections = [...next.collections, collection];
  return { ok: true, collection, project: next };
}

export function removeCollection(project, id) {
  const next = clone(project);
  next.collections = next.collections.filter(item => item.id !== id);
  next.highlights = next.highlights.map(item => item.collectionId === id ? { ...item, collectionId: '' } : item);
  next.evidence = next.evidence.map(item => item.collectionId === id ? { ...item, collectionId: '' } : item);
  return next;
}

export function addResearchHighlight(project, input = {}) {
  const next = clone(project);
  const source = next.sources.find(item => item.id === input.sourceId);
  if (!source) return { ok: false, error: 'Choose a source first.' };
  const quote = clean(input.quote).slice(0, MAX_QUOTE);
  if (!quoteInSource(quote, source)) return { ok: false, error: 'That passage is not in the saved source text.' };
  if (next.highlights.some(item => item.sourceId === source.id && fold(item.quote) === fold(quote))) {
    return { ok: false, error: 'That highlight is already saved in this project.' };
  }
  const highlight = {
    id: uid('rh'), sourceId: source.id, quote, note: cleanMultiline(input.note).slice(0, 500),
    collectionId: next.collections.some(item => item.id === input.collectionId) ? input.collectionId : '',
    createdAt: nowIso(),
  };
  next.highlights = [highlight, ...next.highlights];
  return { ok: true, highlight, project: next };
}

export function removeResearchHighlight(project, id) {
  return { ...clone(project), highlights: project.highlights.filter(item => item.id !== id) };
}

// Import highlights the user saved in Reader View for this project's sources.
export function importReaderHighlights(project, readerHighlights = []) {
  const next = clone(project);
  let added = 0;
  for (const item of readerHighlights) {
    const source = next.sources.find(source => duplicateKey(source) === duplicateKey({ url: item.url, title: item.title }));
    const quote = clean(item.quote).slice(0, MAX_QUOTE);
    if (!source || !quote || !quoteInSource(quote, source)) continue;
    if (next.highlights.some(highlight => highlight.sourceId === source.id && fold(highlight.quote) === fold(quote))) continue;
    next.highlights.push({ id: uid('rh'), sourceId: source.id, quote, note: clean(item.note).slice(0, 500),
      collectionId: '', createdAt: clean(item.createdAt) || nowIso() });
    added++;
  }
  return { project: next, added };
}

// ------------------------------------------------------------------ timeline

export function addTimelineEvent(project, { date, label, sourceId = '' } = {}) {
  const next = clone(project);
  const day = isoDate(date);
  const text = clean(label).slice(0, 240);
  if (!day || !text) return { ok: false, error: 'Add a date and a label.' };
  const event = { id: uid('rt'), date: day, label: text, sourceId: next.sources.some(item => item.id === sourceId) ? sourceId : '', createdAt: nowIso() };
  next.timeline = [...next.timeline, event];
  return { ok: true, event, project: next };
}

export function removeTimelineEvent(project, id) {
  return { ...clone(project), timeline: project.timeline.filter(item => item.id !== id) };
}

export function researchTimeline(project) {
  const dated = [
    ...project.sources.filter(source => source.publishedDate).map(source => ({
      id: 'pub-' + source.id, date: source.publishedDate, type: 'publication',
      label: 'Published: ' + source.title, sourceId: source.id, detail: source.siteName,
    })),
    ...project.timeline.map(item => ({ id: item.id, date: item.date, type: 'event', label: item.label,
      sourceId: item.sourceId, detail: project.sources.find(source => source.id === item.sourceId)?.siteName || '' })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  return { dated, undated: project.sources.filter(source => !source.publishedDate) };
}

// --------------------------------------------------------------------- ask

export function askSources(project, question, sourceIds = []) {
  const asked = clean(question);
  const selected = project.sources.filter(source => !sourceIds.length || sourceIds.includes(source.id));
  const result = {
    question: asked, sources: selected, sourced: [], interpretations: [], unanswered: [], contradictions: [],
    labels: { sourced: 'From your sources', interpretations: 'Your interpretations', unanswered: 'Not answered by these sources' },
  };
  if (!asked || !selected.length) {
    result.unanswered = [asked || 'Choose at least one source.'];
    return result;
  }
  const documents = selected.map(source => ({ id: source.id, title: source.title, text: sourceText(source) }));
  const rows = rankPassages(documents, asked, { limit: 8 });
  const askedTerms = keywords(asked);
  const seen = new Set();
  for (const row of rows) {
    const source = selected.find(item => item.id === row.doc.id);
    if (!source) continue;
    // A research answer needs evidence for the question itself. A passage that
    // only shares the source title is not an answer to a different topic.
    const line = fold(row.quote);
    const coverage = askedTerms.length
      ? askedTerms.filter(term => line.includes(term) || fold(source.title).includes(term)).length / askedTerms.length : 0;
    if (askedTerms.length && !row.direct && (!row.matched || coverage < .6)) continue;
    const paragraph = (source.paragraphs || []).findIndex(part => fold(part).includes(fold(row.quote)));
    const key = source.id + '\n' + fold(row.quote);
    if (seen.has(key)) continue;
    seen.add(key);
    result.sourced.push({ text: row.quote, quote: row.quote, sourceId: source.id, title: source.title,
      url: source.url, author: source.author, publishedDate: source.publishedDate,
      paragraph: paragraph >= 0 ? paragraph : 0, score: row.score });
  }
  // Interpretations are the user's own written analysis, never model output.
  const terms = new Set(fold(asked).match(/[\p{L}\p{N}]{4,}/gu) || []);
  result.interpretations = (result.sourced.length ? project.evidence : [])
    .filter(item => item.analysis && selected.some(source => source.id === item.sourceId)
      && (terms.size === 0 || [...terms].some(term => fold(item.analysis).includes(term) || fold(item.quote).includes(term))))
    .slice(0, 4)
    .map(item => ({ text: item.analysis, quote: item.quote, sourceId: item.sourceId, stance: item.stance,
      title: selected.find(source => source.id === item.sourceId)?.title || 'Source',
      url: selected.find(source => source.id === item.sourceId)?.url || '' }));
  if (!result.sourced.length) result.unanswered = [asked];
  // Open project questions with no evidence are reported as real gaps.
  for (const item of project.questions) {
    if (result.unanswered.length >= 3) break;
    const covered = project.evidence.some(evidence => evidence.questionId === item.id);
    if (item.status === 'open' && !covered && item.text !== asked && !result.sourced.length) result.unanswered.push(item.text);
  }
  const numeric = findContradictions(selected.map(source => ({ title: source.title, url: source.url, excerpt: sourceText(source) })), asked);
  result.contradictions = numeric.map(conflict => ({ type: 'number', attribute: conflict.attribute, values: conflict.values }));
  for (const question of project.questions) {
    const cards = project.evidence.filter(item => item.questionId === question.id);
    const supports = cards.filter(item => item.stance === 'supports');
    const contradicts = cards.filter(item => item.stance === 'contradicts');
    if (supports.length && contradicts.length) {
      result.contradictions.push({ type: 'stance', question: question.text,
        supports: supports.map(item => item.quote), contradicts: contradicts.map(item => item.quote) });
    }
  }
  return result;
}

// ------------------------------------------------------------- compare/report

export function sourceComparison(project, style = 'apa') {
  const sources = project.sources.slice(0, 8);
  const quoteFor = source => project.evidence.find(item => item.sourceId === source.id)?.quote || '';
  const dated = source => source.publishedDate
    ? new Date(source.publishedDate + 'T12:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
    : 'Not stated';
  const rows = [
    ['Author', ...sources.map(source => source.author || 'Not stated')],
    ['Publication date', ...sources.map(dated)],
    ['Publisher or site', ...sources.map(source => source.publisher || source.siteName || 'Not stated')],
    ['Source type', ...sources.map(source => source.sourceType || 'web page')],
    ['Saved evidence', ...sources.map(source => {
      const count = project.evidence.filter(item => item.sourceId === source.id).length;
      return count + (count === 1 ? ' card' : ' cards') + (quoteFor(source) ? ' · “' + quoteFor(source).slice(0, 120) + '”' : '');
    })],
  ];
  return { headers: ['Aspect', ...sources.map((source, index) => (index + 1) + '. ' + source.title)], rows,
    citations: sources.map(source => formatCitation(source, style)) };
}

export function projectContradictions(project) {
  // A measurement conflict matters even when the user has not asked about it
  // yet. The cue words let the shared checker compare height and population.
  const conflicts = project.sources.length > 1
    ? findContradictions(project.sources.map(source => ({ title: source.title, url: source.url, excerpt: sourceText(source) })), 'height population')
    : [];
  const rows = conflicts.map(conflict => ({ type: 'number', attribute: conflict.attribute, values: conflict.values,
    note: contradictionNote([conflict]) }));
  for (const question of project.questions) {
    const cards = project.evidence.filter(item => item.questionId === question.id);
    const supports = cards.filter(item => item.stance === 'supports');
    const contradicts = cards.filter(item => item.stance === 'contradicts');
    if (supports.length && contradicts.length) rows.push({ type: 'stance', question: question.text,
      supports, contradicts, note: 'Your evidence cards take both sides on this question.' });
  }
  return rows;
}

export function suggestOutline(project, style = 'apa') {
  const items = [];
  const push = (level, text) => items.push({ id: uid('ro'), level, text, order: items.length });
  push(1, 'Literature review: ' + project.name);
  if (project.description) push(2, 'Scope: ' + project.description.split('\n')[0].slice(0, 200));
  const questions = project.questions.length ? project.questions : [{ id: '', text: 'Main question not set', status: 'open' }];
  for (const question of questions) {
    push(2, question.text);
    const cards = project.evidence.filter(item => item.questionId === question.id);
    for (const card of cards.slice(0, 6)) {
      const source = project.sources.find(item => item.id === card.sourceId);
      push(3, '“' + card.quote.slice(0, 220) + '” — ' + formatCitation(source, style));
      if (card.analysis) push(3, 'Interpretation: ' + card.analysis.slice(0, 220));
    }
    if (!cards.length) push(3, 'Gap: no evidence card yet for this question.');
  }
  const contradictions = projectContradictions(project);
  if (contradictions.length) {
    push(2, 'Contradictions to discuss');
    for (const row of contradictions.slice(0, 5)) push(3, row.note);
  }
  const open = project.questions.filter(item => item.status !== 'answered');
  if (open.length) {
    push(2, 'Unanswered questions');
    for (const item of open.slice(0, 8)) push(3, item.text);
  }
  push(2, 'Sources');
  for (const source of project.sources) push(3, formatCitation(source, style));
  return items;
}

export function addOutlineItem(project, { level = 2, text } = {}) {
  const next = clone(project);
  const value = clean(text).slice(0, 400);
  if (!value) return { ok: false, error: 'Write the outline point first.' };
  const item = { id: uid('ro'), level: [1, 2, 3].includes(Number(level)) ? Number(level) : 2, text: value, order: next.outline.length };
  next.outline = [...next.outline, item];
  return { ok: true, item, project: next };
}

export function updateOutlineItem(project, id, patch = {}) {
  const next = clone(project);
  const item = next.outline.find(row => row.id === id);
  if (!item) return { ok: false, error: 'That outline point was removed.' };
  if (typeof patch.text === 'string') item.text = clean(patch.text).slice(0, 400) || item.text;
  if ([1, 2, 3].includes(Number(patch.level))) item.level = Number(patch.level);
  return { ok: true, project: next };
}

export function removeOutlineItem(project, id) {
  return { ...clone(project), outline: project.outline.filter(item => item.id !== id) };
}

export function moveOutlineItem(project, id, delta) {
  const next = clone(project);
  const index = next.outline.findIndex(item => item.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= next.outline.length) return { ok: false, project: next };
  [next.outline[index], next.outline[target]] = [next.outline[target], next.outline[index]];
  next.outline.forEach((item, order) => { item.order = order; });
  return { ok: true, project: next };
}

export function formatOutline(project) {
  return project.outline.map(item => '  '.repeat(Math.max(0, item.level - 1)) + '- ' + item.text).join('\n');
}

// ------------------------------------------------------------------ snapshots

export function createSnapshot(project, label = '') {
  const next = clone(project);
  const data = clone(next);
  delete data.snapshots;
  const snapshot = { id: uid('rs'), label: clean(label).slice(0, 160) || 'Snapshot ' + (next.snapshots.length + 1),
    createdAt: nowIso(), data };
  next.snapshots = [snapshot, ...next.snapshots].slice(0, SNAPSHOT_LIMIT);
  return { ok: true, snapshot, project: next };
}

export function restoreSnapshot(project, id) {
  const snapshot = project.snapshots.find(item => item.id === id);
  if (!snapshot?.data) return { ok: false, error: 'That snapshot is no longer available.' };
  const next = clone(snapshot.data);
  next.id = project.id;
  next.snapshots = project.snapshots;
  next.updatedAt = nowIso();
  return { ok: true, project: next };
}

export function removeSnapshot(project, id) {
  return { ...clone(project), snapshots: project.snapshots.filter(item => item.id !== id) };
}

// ------------------------------------------------------------------- citation

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const shortMonths = months.map(name => name.slice(0, 3));

function sourceParts(source) {
  const date = isoDate(source?.publishedDate);
  const [year, month, day] = date ? date.split('-').map(Number) : [];
  const url = publicAddress(source?.url)?.href || '';
  const title = clean(source?.title) || url;
  const container = clean(source?.publisher) || clean(source?.siteName);
  return { author: clean(source?.author), title, container, year, month, day, url, doi: normalizeDoi(source?.doi) };
}

function isOrganization(text) {
  return /\b(?:university|institute|organization|organisation|association|agency|department|ministry|council|foundation|group|company|press|society|network|service|team)\b/i.test(text);
}

function personName(value, style) {
  const text = clean(value);
  if (!text) return '';
  if (text.includes(',')) return text.replace(/\.+$/, '');
  const words = text.split(/\s+/);
  if (words.length < 2 || words.length > 4 || isOrganization(text)) return text;
  const last = words.pop();
  if (style !== 'apa') return last + ', ' + words.join(' ');
  const initials = words.map(word => word.charAt(0).toUpperCase() + '.').join(' ');
  return last + ', ' + initials;
}

function authorList(value, style) {
  const names = clean(value).split(/\s*;\s*|\s+and\s+/i).filter(Boolean);
  if (!names.length) return '';
  const formatted = names.map(name => personName(name, style));
  if (style === 'apa') return formatted.length === 1 ? formatted[0] : formatted.slice(0, -1).join(', ') + ' & ' + formatted.at(-1);
  return formatted.length === 1 ? formatted[0] : formatted.slice(0, -1).join(', ') + ', and ' + formatted.at(-1);
}

export function formatCitation(source, style = 'apa') {
  if (!source) return '';
  const parts = sourceParts(source);
  if (!parts.title) return '';
  const mode = CITATION_STYLES.includes(style) ? style : 'apa';
  const authors = authorList(parts.author, mode);
  const year = parts.year || 'n.d.';
  const target = parts.doi ? 'https://doi.org/' + parts.doi : parts.url;
  if (mode === 'apa') {
    const date = parts.month ? '(' + parts.year + ', ' + months[parts.month - 1] + (parts.day ? ' ' + parts.day : '') + ')' : '(' + year + ')';
    return [(authors ? authors.replace(/\.+$/, '') + '.' : ''), date + '.', parts.title + '.', parts.container ? parts.container + '.' : '', target]
      .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  if (mode === 'mla') {
    const date = parts.day && parts.month ? parts.day + ' ' + shortMonths[parts.month - 1] + '. ' + parts.year : parts.year || 'n.d.';
    return [authors ? authors.replace(/\.+$/, '') + '.' : '', '"' + parts.title + '."', parts.container ? parts.container + ',' : '', date + ',', target + '.']
      .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  const date = parts.month ? months[parts.month - 1] + (parts.day ? ' ' + parts.day + ',' : '') + ' ' + parts.year : parts.year || 'n.d.';
  return [authors ? authors + '.' : '', '"' + parts.title + '."', parts.container ? parts.container + ',' : '', date.replace(/\.+$/, '') + '.', target + '.' ]
    .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export function bibliography(project, style = 'apa') {
  return project.sources.map(source => formatCitation(source, style)).filter(Boolean).sort((a, b) => a.localeCompare(b));
}

// Parse a pasted reference list into source fields. Every value is copied from
// the pasted line. A missing author or date is left empty, never guessed.
export function extractReferences(text) {
  const output = [];
  const lines = String(text || '').split(/\n+/).map(clean).filter(line => line.length >= 12).slice(0, 40);
  for (const line of lines) {
    const url = /https?:\/\/[^\s<>"']+/i.exec(line)?.[0]?.replace(/[.,;)\]]+$/, '') || '';
    let address = '';
    try { address = url ? publicAddress(url)?.href || '' : ''; } catch { address = ''; }
    const year = /\((?:19|20)\d{2}[a-z]?\)/.exec(line)?.[0]?.replace(/[()]/g, '')
      || /\b(?:19|20)\d{2}\b/.exec(line)?.[0] || '';
    if (!url && !year) continue;
    const quotedMatch = /[“"]([^”"]{3,220})[”"]/.exec(line);
    const quoted = quotedMatch?.[1] || '';
    let author = '';
    let title = quoted;
    let publisher = '';
    const yearSplit = year ? new RegExp('\\(' + year + '[a-z]?\\)|\\b' + year + '\\b') : null;
    if (quotedMatch) {
      author = clean(line.slice(0, quotedMatch.index)).replace(/[.,;:]$/, '').slice(0, 160);
      const rest = line.slice(quotedMatch.index + quotedMatch[0].length);
      publisher = clean((yearSplit ? rest.split(yearSplit)[0] : rest.split(/\.\s+/)[0]) || '').replace(/[.,;:]$/, '').slice(0, 160);
    } else {
      const afterYear = year ? line.split(yearSplit)[1] || '' : line;
      const pieces = afterYear.split(/\.\s+/).map(clean).filter(Boolean);
      title = (pieces[0] || '').replace(/^["“]|["”]$/g, '');
      publisher = pieces[1] || '';
      const before = year ? line.split(yearSplit)[0] || '' : '';
      author = clean(before.replace(/[.,;:]$/, '')).slice(0, 160);
    }
    if (author.length > 120 || /https?:/i.test(author)) author = '';
    if (publisher.length > 120 || /https?:/i.test(publisher)) publisher = '';
    title = clean(title).replace(/^["“]|["”]$/g, '').replace(/[.,;:]$/, '').slice(0, 180);
    if (!title && !address) continue;
    let siteName = '';
    try { siteName = address ? new URL(address).hostname.replace(/^www\./, '') : ''; } catch { siteName = ''; }
    output.push({ title: title || siteName, url: address, author, publishedDate: year ? year : '', publisher,
      siteName, excerpt: line.slice(0, 800), sourceType: 'reference' });
  }
  return output;
}

// Extract the citation-ready passages from one source. Each line is verbatim.
export function extractPassages(source, limit = 40) {
  const list = Array.isArray(source?.paragraphs) && source.paragraphs.length
    ? source.paragraphs : [source?.excerpt || ''];
  return splitPassages(list.join('\n'), limit);
}

// --------------------------------------------------------------------- report

const slug = value => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'research-report';
const mdSafe = value => String(value || '').replace(/\r/g, '');

export function researchReport(project, style = 'apa') {
  const mode = CITATION_STYLES.includes(style) ? style : 'apa';
  const now = new Date();
  const lines = ['# ' + project.name, ''];
  if (project.description) lines.push(mdSafe(project.description), '');
  lines.push('_Report generated ' + now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) +
    '. Citation style: ' + mode.toUpperCase() + '._', '');
  lines.push('## Research questions', '');
  if (!project.questions.length) lines.push('_No research questions saved yet._', '');
  for (const question of project.questions) {
    lines.push('### ' + question.text, '', 'Status: **' + question.status + '**');
    if (question.note) lines.push('', 'Note: ' + question.note);
    lines.push('');
  }
  lines.push('## Evidence from sources', '');
  if (!project.evidence.length) lines.push('_No evidence cards saved yet._', '');
  const byQuestion = new Map();
  for (const card of project.evidence) {
    const key = card.questionId || 'unassigned';
    if (!byQuestion.has(key)) byQuestion.set(key, []);
    byQuestion.get(key).push(card);
  }
  for (const [questionId, cards] of byQuestion) {
    const question = project.questions.find(item => item.id === questionId);
    lines.push('### ' + (question?.text || 'Evidence not linked to a question'), '');
    for (const card of cards) {
      const source = project.sources.find(item => item.id === card.sourceId);
      lines.push('> ' + card.quote.replace(/\n/g, ' '), '');
      lines.push('Source: ' + formatCitation(source, mode), '');
      lines.push('Stance: ' + (STANCE_LABELS[card.stance] || 'Context'));
      if (card.analysis) lines.push('', '**Interpretation (written by you):** ' + card.analysis);
      lines.push('');
    }
  }
  lines.push('## Sources', '');
  const references = bibliography(project, mode);
  lines.push(...(references.length ? references.map(item => '- ' + item) : ['_No sources saved yet._']), '');
  const contradictions = projectContradictions(project);
  if (contradictions.length) {
    lines.push('## Contradictions and disagreements', '');
    for (const row of contradictions) lines.push('- ' + row.note);
    lines.push('');
  }
  const open = project.questions.filter(item => item.status !== 'answered');
  lines.push('## Unanswered questions', '');
  lines.push(...(open.length ? open.map(item => '- ' + item.text) : ['_No open research questions._']), '');
  if (project.outline.length) {
    lines.push('## Literature review outline', '', formatOutline(project), '');
  }
  lines.push('---', '_Quotations above are copied from the saved source text. Interpretations are marked separately._', '');
  return { markdown: lines.join('\n'), filename: slug(project.name) + '-report.md', style: mode };
}

// ------------------------------------------------------------------- overview

export function projectSummary(project) {
  const questions = project.questions.length;
  const open = project.questions.filter(item => item.status !== 'answered').length;
  return {
    sources: project.sources.length,
    questions,
    openQuestions: open,
    evidence: project.evidence.length,
    highlights: project.highlights.length,
    collections: project.collections.length,
    duplicates: findDuplicateSources(project.sources).length,
    contradictions: projectContradictions(project).length,
    snapshots: project.snapshots.length,
    datedSources: project.sources.filter(item => item.publishedDate).length,
    withAuthor: project.sources.filter(item => item.author).length,
  };
}
