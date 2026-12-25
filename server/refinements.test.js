import assert from 'node:assert/strict';
import test from 'node:test';
import { instantPreview, refreshInstant, resetInstantWords } from '../src/instant.js';
import { suggestions } from '../src/intent.js';
import { fold, matchScore } from '../src/match.js';
import { comparisonTopics, referenceAnswer } from '../src/evidence.js';
import { chooseWorkflow, runWorkflow, followUps } from '../src/workflows.js';
import { localInventory, workspaceAnswer } from '../src/workspace-answers.js';
import { planTasks } from '../src/notes.js';
import { quickAccess, markRecent } from '../src/workspace-session.js';
import { restoreDock } from '../src/browser-tabs.js';
import { SPACES, pageReference } from '../src/pages.js';

const answer = query => instantPreview(query).answer;
const first = (query, history = []) => suggestions(query, SPACES, history).groups[0].items[0];
const context = {
  spaces: SPACES, spaceId: 'home', tabId: 'today', pageState: { journalBody: 'Second sketch of my paper calendar.' },
  readTab: tab => pageReference(tab.category, {}),
  webTabs: [{ spaceId: 'study', category: 'web', id: 'biology', sourceId: 'biology', title: 'Biology lab',
    url: 'https://example.com/', paragraphs: ['Chloroplasts absorb light in leaf cells.'] }],
};

test('the exact expression, percent and signed decimals are answered without evaluation', () => {
  for (const [query, value] of [
    ['7*6', '42'], ['What is (7 + 3) × 2?', '20'], ['2^3^2', '512'], ['15% of 200', '30'],
    ['2.5*3.5', '8.75'], ['3 x 7', '21'], ['0.1 + 0.2 =', '0.3'], ['-8 ÷ 4', '-2'],
  ]) {
    assert.equal(first(query).type, 'instant', query);
    assert.equal(first(query).title, value, query);
  }
  for (const term of ['2/0', '2+alert(1)', '5%', '123', '2^9999', '1'.repeat(500), 'user@example.com']) {
    assert.equal(answer(term), undefined, term);
  }
});

test('temperature, units, currency and code examples are bounded and labeled', () => {
  for (const [term, value] of [
    ['32F to C', '0 °C'], ['-40 celsius in fahrenheit', '-40 °F'], ['1 mi in km', '1.609344 km'],
    ['convert 1 kg to g', '1,000 g'], ['2.5 hours to minutes', '150 min'], ['1 GiB to MiB', '1,024 MiB'],
    ['10km to miles', '6.213712 mi'], ['250 mL to L', '0.25 L'], ['3 ft to inches', '36 in'],
  ]) assert.equal(answer(term)?.value, value, term);
  assert.equal(answer('10 kg to miles'), undefined);
  assert.equal(answer('-900 K to C'), undefined);
  assert.match(answer('€100 to usd').detail, /ECB · \d{4}-\d{2}-\d{2}/);
  assert.match(answer('20 USD to EUR').value, /EUR$/);
  assert.equal(answer('git status').value, 'git status');
  assert.match(answer('python for loop').value, /range\(5\)/);
  assert.match(answer('JS array.map example').value, /\.map\(/);
  assert.match(answer('define recursion').detail, /procedure/);
  assert.match(answer('meaning of ephemeral').detail, /short time/);
});

test('unknown word lookup transmits only an explicit single word and never overwrites the glossary', async t => {
  resetInstantWords();
  for (const term of ['my work', 'define my notes', 'define private', 'define secrets123', 'define user@example.com', 'define a\nb']) {
    assert.equal(instantPreview(term).request, undefined, term);
  }
  const network = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/orbit-instant');
    assert.deepEqual(JSON.parse(options.body), { kind: 'definition', word: 'luminous' });
    assert.equal(options.credentials, 'omit');
    return Response.json({ definition: { text: 'Emitting light.', part: 'adjective' } });
  });
  await refreshInstant(instantPreview('Define luminous').request, new AbortController().signal);
  assert.equal(first('define luminous').description, 'Emitting light.');
  assert.equal(network.mock.callCount(), 1);
  resetInstantWords();
  assert.ok(!answer('define luminous'));
});

test('matching allows transpositions without turning whole questions into jumps', () => {
  const score = term => matchScore('Little observations', fold(term));
  assert.ok(score('Little observations') > score('little'));
  assert.ok(score('little') > score('littel'));
  assert.equal(first('litlte observaitons').tabId, 'field-notes');
  assert.equal(first('sTduy').spaceId, 'study');
  assert.equal(first('open Reactoin rates').tabId, 'chemistry');
  assert.equal(first('What is a reaction?').workflow, 'ask');
  assert.equal(first('github.com').url, 'https://github.com/');
  assert.equal(first('photoysnthesis', [{ workflow: 'research', query: 'Photosynthesis' }]).type, 'recent');
  const saved = [{ ...SPACES[0], tabs: [{ id: 'link-1', category: 'bookmark', title: 'Code hosting', url: 'https://github.com/' }] }];
  assert.equal(suggestions('gihtub', saved, []).groups[0].items[0].tabId, 'link-1');
  assert.equal(suggestions('javascript:alert(1)', SPACES, []).groups.length, 0);
  assert.equal(score('tiny islands'), 0);
});

test('workspace scans and actionable Canvas plans reference real tabs and stay offline', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
  for (const prompt of ['Summarize what I have open in Study', 'Turn my open tabs into a Canvas plan',
    'What did I write in Little observations?', 'Find notes in Study', 'List my Canvas items']) {
    const workflow = chooseWorkflow(prompt, 'research', context);
    assert.equal(workflow, 'tabs');
    const steps = [];
    const result = await runWorkflow(prompt, { workflow, context, signal: new AbortController().signal, onStep: step => steps.push(step) });
    assert.ok(result.private);
    assert.ok(result.items.length, prompt);
    assert.ok(steps.length >= 3);
    assert.ok(followUps(result).length > 1);
    if (/in Study/.test(prompt)) assert.ok(result.items.every(item => item.spaceId === 'study'));
    if (prompt.startsWith('Turn')) {
      const tasks = planTasks(result.items);
      assert.equal(tasks.length, 10);
      assert.equal(tasks.find(task => task.sourceId)?.sourceId, 'biology');
      assert.match(tasks[0].title, /Little observations/);
      assert.ok(!tasks[0].done);
    }
    if (prompt.startsWith('What')) assert.match(result.text, /paper calendar/);
  }
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(workspaceAnswer('Find chloroplasts in Study', context).items[0].sourceId, 'biology');
  const currentCanvas = workspaceAnswer('Show my Canvas', { ...context, canvas: { scope: 'current', positions: { 'current/home/field-notes': { x: 140 } } } });
  assert.equal(currentCanvas.count, 5);
  assert.equal(currentCanvas.items[0].moved, true);
  assert.match(localInventory(context, 'my paper calendar'), /Second sketch/);
});

test('comparison facts keep their own source URL and matching follow-ups', () => {
  const sources = ['Earth', 'Mars'].map((title, index) => ({
    title, url: 'https://en.wikipedia.org/?curid=' + (index + 1),
    excerpt: title + ' is the ' + (index ? 'fourth' : 'third') + ' planet from the Sun. ' + (index ? 'Mars has two moons.' : 'It has one natural satellite.'),
  }));
  const question = 'Compare Earth and Mars';
  assert.deepEqual(comparisonTopics(question), ['Earth', 'Mars']);
  const result = referenceAnswer(sources, question, question, 'Research');
  assert.deepEqual(result.citations, sources.map(source => source.url));
  assert.equal(result.points.length, 2);
  assert.ok(result.points.every((point, i) => sources[i].excerpt.includes(point)));
  assert.match(result.text, /\[2\]/);
  assert.ok(followUps(result).some(item => item.question.includes('Earth')));
  assert.equal(new Set(result.points).size, result.points.length);
});

test('comparisons discard unrelated matches and never use an index or the other topic for a missing side', () => {
  const article = (index, title, excerpt) => ({ title, url: 'https://en.wikipedia.org/?curid=' + index, excerpt });
  const earth = article(1, 'Earth', 'Earth is the third planet from the Sun. Mars is also in the solar system.');
  const mars = article(2, 'Mars', 'Mars is the fourth planet from the Sun. It is also known as the Red Planet.');
  const others = [
    article(3, 'Mars (disambiguation)', 'Mars may refer to a number of subjects in art and science.'),
    article(4, 'Google Earth', 'Google Earth is a computer program that renders a 3D representation of Earth.'),
    article(5, 'Moon', 'The Moon is the natural satellite of Earth.'),
  ];
  const question = 'Could you compare the Earth with Mars?';
  const result = referenceAnswer([...others, mars, earth], question, question, 'Research');
  assert.deepEqual(result.sources, [earth, mars]);
  assert.deepEqual(result.points, [earth.excerpt, mars.excerpt]);
  assert.doesNotMatch(result.text, /disambiguation|Google Earth/);
  assert.deepEqual(followUps(result).filter(item => item.workflow === 'study').map(item => item.question),
    ['Quiz me on Earth', 'Quiz me on Mars']);
  const partial = referenceAnswer([earth, ...others], question, question, 'Research');
  assert.deepEqual(partial.points, [earth.excerpt]);
  assert.match(partial.caveat, /Mars/);
  assert.ok(partial.text.includes(partial.caveat));
  assert.deepEqual(partial.sources, [earth]);
  assert.equal(referenceAnswer(others, question, question, 'Research').sources.length, 0);
});

test('the quiz for a comparison reuses only the chosen source and hides a fact from each passage', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
  const sources = ['Earth', 'Mars'].map((title, i) => ({
    id: 'wikipedia:' + i, title, url: 'https://en.wikipedia.org/?curid=' + (i + 1),
    excerpt: title + ' is the ' + (i ? 'fourth' : 'third') + ' planet from the Sun. ' +
      (i ? 'Mars is often called the Red Planet.' : 'Earth has one natural satellite.'),
  }));
  const query = 'Earth vs Mars';
  const result = referenceAnswer(sources, query, query, 'Research');
  const quiz = await runWorkflow('Quiz me on Mars', { workflow: 'study', context,
    previous: { result }, signal: new AbortController().signal });
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(quiz.sources, [sources[1]]);
  assert.equal(quiz.study.questions.length, 2);
  for (const item of quiz.study.questions) {
    assert.match(item.question, /____/);
    assert.ok(sources[1].excerpt.includes(item.answer));
    assert.equal(item.sourceId, sources[1].id);
  }
  assert.doesNotMatch(quiz.study.questions[0].question, /fourth/);
});

test('Quick access is recency ordered and isolated, including live web tabs', () => {
  markRecent('study', 'chemistry');
  markRecent('study', 'biology');
  markRecent('home', 'field-notes');
  assert.equal(quickAccess(SPACES[1], context.webTabs).latest.id, 'biology');
  assert.equal(quickAccess(SPACES[1], []).latest.id, 'chemistry');
  assert.equal(quickAccess(SPACES[0], context.webTabs).latest.id, 'field-notes');
  assert.ok(!quickAccess(SPACES[2], context.webTabs).picks.some(tab => tab.id === 'biology'));
});

test('restored source histories accept only known view modes and finite nonnegative offsets', () => {
  const dock = restoreDock({ entries: [
    { url: 'https://example.com/', view: { mode: 'reader', scrollTop: 240 } },
    { url: 'https://github.com/', view: { mode: 'reader', scrollTop: -4 } },
    { url: 'https://example.org/', view: { mode: 'invalid', scrollTop: 5 } },
  ] });
  const [first, second, last] = dock.tabs[0].entries;
  assert.deepEqual(first.view, { mode: 'reader', scrollTop: 240 });
  assert.equal(second.view.scrollTop, 0);
  assert.equal(last.view, undefined);
});
