import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyProject, addSource, updateSource, removeSource, addQuestion, addEvidence, addCollection,
  addResearchHighlight, importReaderHighlights, addTimelineEvent, researchTimeline, askSources,
  sourceComparison, projectContradictions, suggestOutline, addOutlineItem, moveOutlineItem,
  createSnapshot, restoreSnapshot, formatCitation, extractReferences, researchReport,
  findDuplicateSources, projectSummary, saveResearch, loadResearch, createProject, activeProject,
  sourceText, quoteInSource,
} from '../src/research.js';

function storage(t) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  t.after(() => { delete globalThis.localStorage; });
  return store;
}

const source = (project, overrides = {}) => {
  const result = addSource(project, {
    url: 'https://example.org/tower',
    title: 'Tower study',
    paragraphs: ['The tower is 330 metres tall. It opened in 1889.', 'The tower receives many visitors each year.'],
    ...overrides,
  });
  assert.ok(result.ok, result.error);
  return result;
};

test('citation styles use only stored metadata and keep missing fields honest', () => {
  const full = { title: 'The tower study', url: 'https://example.org/tower', author: 'Jane Smith',
    publishedDate: '2020-03-03', publisher: 'Orbit Press' };
  assert.equal(formatCitation(full, 'apa'),
    'Smith, J. (2020, March 3). The tower study. Orbit Press. https://example.org/tower');
  assert.equal(formatCitation(full, 'mla'),
    'Smith, Jane. "The tower study." Orbit Press, 3 Mar. 2020, https://example.org/tower.');
  assert.equal(formatCitation(full, 'chicago'),
    'Smith, Jane. "The tower study." Orbit Press, March 3, 2020. https://example.org/tower.');
  const bare = { title: 'The tower study', url: 'https://example.org/tower' };
  assert.equal(formatCitation(bare, 'apa'), '(n.d.). The tower study. https://example.org/tower');
  assert.equal(formatCitation(bare, 'mla'), '"The tower study." n.d., https://example.org/tower.');
  assert.equal(formatCitation(bare, 'chicago'), '"The tower study." n.d. https://example.org/tower.');
  assert.equal(formatCitation({ ...full, author: 'World Health Organization' }, 'apa'),
    'World Health Organization. (2020, March 3). The tower study. Orbit Press. https://example.org/tower');
});

test('source storage rejects non-public addresses and detects duplicates', (t) => {
  storage(t);
  let project = emptyProject('Duplicates');
  const first = source(project);
  project = first.project;
  assert.equal(addSource(project, { url: 'http://example.org/tower', title: 'Other' }).ok, false);
  assert.equal(addSource(project, { url: 'https://www.example.org/tower/', title: 'Other' }).ok, false);
  const renamed = addSource(project, { url: 'https://example.net/other', title: 'Tower study', paragraphs: ['Other text.'] });
  assert.equal(renamed.duplicate, true);
  assert.equal(findDuplicateSources(project.sources).length, 0);
  const duplicateGroup = findDuplicateSources([first.source, { ...first.source, id: 'b' }]);
  assert.equal(duplicateGroup.length, 1);
  assert.equal(duplicateGroup[0].length, 2);
});

test('evidence cards accept only passages that exist in the source text', (t) => {
  storage(t);
  let project = emptyProject('Evidence');
  const added = source(project);
  project = added.project;
  const madeUp = addEvidence(project, { sourceId: added.source.id, quote: 'The tower is 999 metres tall.', analysis: 'Tall claim.' });
  assert.equal(madeUp.ok, false);
  assert.match(madeUp.error, /not in the saved source text/);
  const real = addEvidence(project, { sourceId: added.source.id, quote: 'The tower is 330 metres tall.',
    analysis: 'The source gives a precise height.', stance: 'supports' });
  assert.ok(real.ok);
  assert.equal(real.evidence.stance, 'supports');
  project = real.project;
  const duplicate = addEvidence(project, { sourceId: added.source.id, quote: '  the tower is 330 metres tall. ' });
  assert.equal(duplicate.duplicate, true);
  assert.equal(project.evidence.length, 1);
});

test('reference extraction copies fields from the pasted line and invents nothing', () => {
  const rows = extractReferences('Smith, Jane. "The tower study." Orbit Press, 2020, https://example.org/tower\n'
    + 'Anonymous note with no date or address.');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].author, 'Smith, Jane');
  assert.equal(rows[0].title, 'The tower study');
  assert.equal(rows[0].publishedDate, '2020');
  assert.equal(rows[0].publisher, 'Orbit Press');
  assert.equal(rows[0].url, 'https://example.org/tower');
  assert.equal(rows[0].siteName, 'example.org');
});

test('questions, timeline and comparison use saved facts', (t) => {
  storage(t);
  let project = emptyProject('Tower project');
  const first = source(project, { publishedDate: '2020-01-02' });
  project = first.project;
  const second = addSource(project, { url: 'https://example.net/tower', title: 'Second study',
    publishedDate: '2019-05-01', author: 'Alex Doe', paragraphs: ['The tower is 300 metres tall.'] });
  project = second.project;
  const question = addQuestion(project, 'How tall is the tower?');
  project = question.project;
  const evidence = addEvidence(project, { sourceId: first.source.id, quote: 'The tower is 330 metres tall.',
    analysis: 'The first study measures the whole structure.', questionId: question.question.id, stance: 'supports' });
  project = evidence.project;
  project = addTimelineEvent(project, { date: '1889-03-31', label: 'Tower opened' }).project;
  const timeline = researchTimeline(project);
  assert.deepEqual(timeline.dated.map(row => row.type), ['publication', 'publication', 'event']);
  assert.equal(timeline.dated[0].date, '2020-01-02');
  assert.equal(timeline.undated.length, 0);
  const table = sourceComparison(project, 'mla');
  assert.equal(table.headers[0], 'Aspect');
  assert.ok(table.headers[2].includes('Tower study'));
  const authors = table.rows.find(row => row[0] === 'Author');
  assert.deepEqual(authors.slice(1), ['Alex Doe', 'Not stated']);
  assert.equal(table.rows.find(row => row[0] === 'Publication date')[1], 'May 1, 2019');
  assert.ok(table.citations.some(citation => /Doe, Alex/.test(citation)));
});

test('question answers cite the exact passage and mark interpretations and gaps', (t) => {
  storage(t);
  let project = emptyProject('Ask project');
  const first = source(project);
  project = first.project;
  const question = addQuestion(project, 'How tall is the tower?');
  project = question.project;
  project = addEvidence(project, { sourceId: first.source.id, quote: 'The tower is 330 metres tall.',
    analysis: 'I read this as the height without antennas.', questionId: question.question.id }).project;
  const answer = askSources(project, 'How tall is the tower?');
  assert.ok(answer.sourced.length >= 1);
  assert.equal(answer.sourced[0].sourceId, first.source.id);
  assert.equal(answer.sourced[0].url, 'https://example.org/tower');
  assert.match(answer.sourced[0].quote, /330 metres/);
  assert.equal(answer.sourced[0].paragraph, 0);
  assert.equal(answer.interpretations[0].text, 'I read this as the height without antennas.');
  assert.deepEqual(answer.unanswered, []);
  const miss = askSources(project, 'What is the opening price of the tower restaurant?');
  assert.deepEqual(miss.sourced, []);
  assert.ok(miss.unanswered.length >= 1);
  assert.equal(miss.interpretations.length, 0);
});

test('contradictions include number conflicts and opposing evidence cards', (t) => {
  storage(t);
  let project = emptyProject('Conflict project');
  project = source(project).project;
  project = addSource(project, { url: 'https://example.net/tower', title: 'Second study',
    paragraphs: ['The tower is 300 metres tall.'] }).project;
  const question = addQuestion(project, 'How tall is the tower?');
  project = question.project;
  const a = project.sources.find(item => item.title === 'Tower study').id;
  const b = project.sources.find(item => item.title === 'Second study').id;
  project = addEvidence(project, { sourceId: a, quote: 'The tower is 330 metres tall.', stance: 'supports', questionId: question.question.id }).project;
  project = addEvidence(project, { sourceId: b, quote: 'The tower is 300 metres tall.', stance: 'contradicts', questionId: question.question.id }).project;
  const rows = projectContradictions(project);
  assert.ok(rows.some(row => row.type === 'number' && row.attribute === 'height'));
  assert.ok(rows.some(row => row.type === 'stance' && row.question === 'How tall is the tower?'));
});

test('outline suggests cited sections and lets the user reorder them', (t) => {
  storage(t);
  let project = emptyProject('Outline project');
  const added = source(project, { publishedDate: '2020', author: 'Jane Smith' });
  project = added.project;
  const question = addQuestion(project, 'How tall is the tower?');
  project = question.project;
  project = addEvidence(project, { sourceId: added.source.id, quote: 'The tower is 330 metres tall.',
    analysis: 'The height is well measured.', questionId: question.question.id }).project;
  project = { ...project, outline: suggestOutline(project, 'apa') };
  assert.ok(project.outline.some(item => item.level === 1 && item.text.includes('Literature review')));
  assert.ok(project.outline.some(item => item.text.includes('330 metres') && item.text.includes('Smith, J.')));
  assert.ok(project.outline.some(item => item.text.includes('Interpretation: The height is well measured.')));
  const second = addOutlineItem(project, { level: 2, text: 'Methods' });
  project = second.project;
  const before = project.outline.map(item => item.id);
  const moved = moveOutlineItem(project, second.item.id, -1);
  assert.ok(moved.ok);
  assert.equal(moved.project.outline.at(-2).id, second.item.id);
  assert.equal(moved.project.outline.length, before.length);
});

test('snapshots restore earlier work without losing the snapshot list', (t) => {
  storage(t);
  let project = emptyProject('Snapshot project');
  project = source(project).project;
  const made = createSnapshot(project, 'Before second source');
  project = made.project;
  project = addSource(project, { url: 'https://example.net/more', title: 'More', paragraphs: ['More text.'] }).project;
  assert.equal(project.sources.length, 2);
  const restored = restoreSnapshot(project, made.snapshot.id);
  assert.ok(restored.ok);
  assert.equal(restored.project.sources.length, 1);
  assert.equal(restored.project.snapshots.length, 1);
});

test('highlights import from Reader View and keep collections', (t) => {
  storage(t);
  let project = emptyProject('Highlight project');
  const added = source(project);
  project = added.project;
  const collection = addCollection(project, 'Height');
  project = collection.project;
  const made = addResearchHighlight(project, { sourceId: added.source.id, quote: 'It opened in 1889.', collectionId: collection.collection.id });
  assert.ok(made.ok);
  project = made.project;
  const imported = importReaderHighlights(project, [{ url: 'https://example.org/tower', quote: 'The tower receives many visitors each year.', note: 'Reader note' }]);
  assert.equal(imported.added, 1);
  assert.equal(imported.project.highlights.length, 2);
  assert.equal(imported.project.highlights[1].note, 'Reader note');
});

test('report labels sourced text, interpretations, contradictions and gaps', (t) => {
  storage(t);
  let project = emptyProject('Tower report');
  const added = source(project, { publishedDate: '2020', author: 'Jane Smith', publisher: 'Orbit Press' });
  project = added.project;
  const question = addQuestion(project, 'How tall is the tower?');
  project = question.project;
  project = addEvidence(project, { sourceId: added.source.id, quote: 'The tower is 330 metres tall.',
    analysis: 'My reading of the measurement.', questionId: question.question.id }).project;
  project = { ...project, outline: suggestOutline(project, 'apa') };
  const report = researchReport(project, 'apa');
  assert.equal(report.filename, 'tower-report-report.md');
  assert.match(report.markdown, /## Evidence from sources/);
  assert.match(report.markdown, /> The tower is 330 metres tall\./);
  assert.match(report.markdown, /\*\*Interpretation \(written by you\):\*\* My reading/);
  assert.match(report.markdown, /Smith, J\. \(2020\)\. Tower study\. Orbit Press\./);
  assert.match(report.markdown, /## Unanswered questions/);
  assert.doesNotMatch(report.markdown, /Unknown author/);
});

test('workspace persists projects, sources and the active project', (t) => {
  const store = storage(t);
  let workspace = loadResearch();
  assert.deepEqual(workspace.projects, []);
  workspace = createProject(workspace, 'First');
  const project = activeProject(workspace);
  assert.equal(project.name, 'First');
  const saved = addSource(project, { url: 'https://example.org/tower', title: 'Tower', paragraphs: ['The tower is 330 metres tall.'] });
  workspace = { ...workspace, projects: [saved.project] };
  assert.ok(saveResearch(workspace));
  const reloaded = loadResearch();
  assert.equal(reloaded.projects[0].sources[0].title, 'Tower');
  assert.equal(reloaded.activeProjectId, workspace.activeProjectId);
  assert.equal(sourceText(reloaded.projects[0].sources[0]), 'The tower is 330 metres tall.');
  assert.equal(quoteInSource('the tower is 330 METRES tall', reloaded.projects[0].sources[0]), true);
  assert.ok(store.get('orbit.research.v1'));
  const summary = projectSummary(reloaded.projects[0]);
  assert.equal(summary.sources, 1);
  assert.equal(summary.evidence, 0);
});

test('source edits and removal clean dependent records', (t) => {
  storage(t);
  let project = emptyProject('Cleanup');
  const added = source(project);
  project = added.project;
  project = addEvidence(project, { sourceId: added.source.id, quote: 'The tower is 330 metres tall.' }).project;
  const edited = updateSource(project, added.source.id, { author: 'Jane Smith', publishedDate: '2020-03-03' });
  assert.ok(edited.ok);
  assert.equal(edited.source.author, 'Jane Smith');
  project = edited.project;
  project = removeSource(project, added.source.id);
  assert.deepEqual(project.evidence, []);
  assert.deepEqual(project.sources, []);
});
