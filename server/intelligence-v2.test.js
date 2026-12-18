import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkflow, chooseWorkflow } from '../src/workflows.js';
import { referenceAnswer } from '../src/evidence.js';
import { solveMath } from '../src/math-solver.js';
import { improveWriting, writeAnswer } from '../src/writer.js';
import { addMemory, clearMemories, deleteMemory, listMemories, memoryCommandAnswer, memoryEnabled, memoryPrompt, setMemoryEnabled, updateMemory } from '../src/memory.js';
import { todayOverview } from '../src/today.js';
import { AGENT_MENU, agentById, suggestions } from '../src/intent.js';

const Store = new Map();
function useStorage(t) {
  Store.clear();
  globalThis.localStorage = { getItem: key => Store.get(key) ?? null, setItem: (key, value) => Store.set(key, String(value)) };
  t.after(() => { delete globalThis.localStorage; });
}

const signals = () => new AbortController().signal;
const emptyContext = {
  spaceId: 'home', tabId: 'today', webTabs: [], pageState: {}, recent: {},
  spaces: [{ id: 'home', label: 'Home', tabs: [] }],
};

function mockSources(sources) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const body = JSON.parse(options.body || '{}');
    const query = String(body.query || '').toLowerCase();
    calls.push({ url: String(url), query });
    const match = sources.find(item => item.match.some(word => query.includes(word)));
    const lines = match ? [{ type: 'source', source: match.source }] : [];
    const text = [...lines, { type: 'done', count: lines.length }].map(line => JSON.stringify(line)).join('\n') + '\n';
    return new Response(text, { headers: { 'content-type': 'application/x-ndjson' } });
  };
  return calls;
}

const Earth = { id: 'wikipedia:1', title: 'Earth', url: 'https://en.wikipedia.org/?curid=1', excerpt: 'Earth is the third planet from the Sun. Earth has one natural satellite.' };
const Mars = { id: 'wikipedia:2', title: 'Mars', url: 'https://en.wikipedia.org/?curid=2', excerpt: 'Mars is the fourth planet from the Sun. It has two moons named Phobos and Deimos.' };
const Jupiter = { id: 'wikipedia:3', title: 'Jupiter', url: 'https://en.wikipedia.org/?curid=3', excerpt: 'Jupiter is the fifth planet from the Sun. It has 95 known moons, including Io.' };

test('conversation A: comparison follow-ups verify counts, difference, a third topic, table and sources', async t => {
  t.after(() => { delete globalThis.fetch; });
  const calls = mockSources([{ match: ['jupiter'], source: Jupiter }]);
  const ask = (question, previous) => runWorkflow(question, {
    workflow: chooseWorkflow(question, 'auto', emptyContext), context: emptyContext,
    previous: previous && { result: previous }, signal: signals(),
  });
  const start = referenceAnswer([Earth, Mars], 'Earth vs Mars', 'Compare Earth and Mars', 'Research');
  const more = await ask('Which one has more moons?', start);
  assert.equal(more.kind, 'digest');
  assert.deepEqual(more.comparison.entries.map(entry => [entry.title, entry.value]), [['Mars', 2], ['Earth', 1]]);
  assert.match(more.points[0], /Mars has more moons: 2 moons, compared with 1 moon for Earth/);
  const difference = await ask('How many more?', more);
  assert.match(difference.points[0], /Mars has 1 more moon than Earth/);
  const three = await ask('What about Jupiter?', start);
  assert.deepEqual(three.pointTitles, ['Earth', 'Mars', 'Jupiter']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].query, 'jupiter');
  const table = await ask('Put all three into a comparison table.', three);
  assert.ok(table.table);
  assert.deepEqual(table.table.rows.map(row => row[0]), ['Earth', 'Mars', 'Jupiter']);
  const sources = await ask('Show your sources.', table);
  assert.equal(sources.points.length, 3);
  assert.deepEqual(sources.sources.map(source => source.title), ['Earth', 'Mars', 'Jupiter']);
});

test('conversation C: measurement follow-up, date follow-up and comparison with a new subject', async t => {
  t.after(() => { delete globalThis.fetch; });
  const eiffel = { id: 'wikipedia:10', title: 'Eiffel Tower', url: 'https://en.wikipedia.org/?curid=10',
    excerpt: 'The Eiffel Tower is a wrought-iron lattice tower in Paris. It is 330 metres (1,083 ft) tall and 125 metres (410 ft) wide at the base. The tower was completed in 1889 for the World Fair.' };
  const burj = { id: 'wikipedia:11', title: 'Burj Khalifa', url: 'https://en.wikipedia.org/?curid=11',
    excerpt: 'The Burj Khalifa is a skyscraper in Dubai. With a height of 828 metres (2,717 ft), it is the tallest building in the world.' };
  mockSources([{ match: ['burj'], source: burj }, { match: ['eiffel'], source: eiffel }]);
  const ask = (question, previous) => runWorkflow(question, {
    workflow: chooseWorkflow(question, 'auto', emptyContext), context: emptyContext,
    previous: previous && { result: previous }, signal: signals(),
  });
  const start = referenceAnswer([{ ...eiffel, excerpt: 'It is 330 metres (1,083 ft) tall and 125 metres (410 ft) wide at the base.' }],
    'Eiffel Tower', 'How tall is the Eiffel Tower?', 'Research');
  const width = await ask('How wide is it?', start);
  assert.equal(width.kind, 'digest');
  assert.match(width.points[0], /125 metres/);
  const dated = await ask('When was it built?', referenceAnswer([eiffel], 'Eiffel Tower', 'How tall is the Eiffel Tower?', 'Research'));
  assert.equal(dated.kind, 'digest');
  assert.match(dated.points[0], /1889/);
  const compare = await ask('Compare its height with the Burj Khalifa.', start);
  assert.equal(compare.kind, 'digest');
  assert.match(compare.points[0], /Burj Khalifa has the larger height/);
  assert.ok(compare.table);
  const sources = await ask('Show your sources.', compare);
  assert.deepEqual(sources.sources.map(source => source.title), ['Burj Khalifa', 'Eiffel Tower']);
});

test('workspace acceptance flows: notes -> concepts -> quiz -> hints -> revision plan and tasks -> prioritize -> time -> session', async () => {
  const chemistry = { id: 'rates', title: 'Reaction rates', category: 'notes',
    text: ['Particles must collide with enough energy to react.', 'A catalyst provides a path with lower activation energy.',
      'Temperature controls how quickly particles move.', 'Smaller pieces increase the exposed surface area.'].join('\n') };
  const tasks = { id: 'works', title: 'Two tasks', category: 'canvas-card', text: 'Rough draft',
    tasks: [{ title: 'Draw the first sketch', done: false }, { title: 'Pick a palette', done: true }] };
  const context = {
    spaceId: 'home', tabId: 'today', webTabs: [], pageState: {}, recent: { study: ['rates'], workshop: ['works'] },
    spaces: [
      { id: 'home', label: 'Home', tabs: [] },
      { id: 'study', label: 'Study', tabs: [chemistry] },
      { id: 'workshop', label: 'Workshop', tabs: [tasks] },
    ],
  };
  const ask = (question, previous) => runWorkflow(question, {
    workflow: chooseWorkflow(question, 'auto', context), context,
    previous: previous && { result: previous }, signal: signals(),
  });
  const found = await ask('Find my chemistry notes.');
  assert.equal(found.kind, 'workspace');
  assert.deepEqual(found.items.map(item => item.title), ['Reaction rates']);
  const concepts = await ask('Explain the hardest concepts.', found);
  assert.equal(concepts.kind, 'workspace');
  assert.equal(concepts.items.length, 4);
  const quiz = await ask('Make a quiz from those.', concepts);
  assert.equal(quiz.kind, 'study');
  assert.ok(quiz.study.questions.length >= 3);
  const hints = await ask('Give me hints.', quiz);
  assert.equal(hints.heading, 'Quiz hints');
  assert.match(hints.text, /Starts with/);
  const revision = await ask('Create a revision plan based on what I got wrong.', quiz);
  assert.equal(revision.kind, 'workspace');
  assert.equal(revision.minutes, 25);
  const agenda = await ask('What do I have left to finish?');
  assert.equal(agenda.items.length, 1);
  const prioritized = await ask('Prioritize the important things.', agenda);
  assert.equal(prioritized.prioritized, true);
  assert.equal(prioritized.heading, 'Prioritized');
  const twenty = await ask('I only have 20 minutes.', prioritized);
  assert.equal(twenty.minutes, 20);
  assert.equal(twenty.plan, true);
  const session = await ask('Create a 30-minute study session.');
  assert.equal(session.minutes, 30);
  assert.ok(session.items.length >= 1);
  const organized = await ask('Organize my Study space.');
  assert.equal(organized.plan, true);
  const resumed = await ask('Continue where I left off.');
  assert.equal(resumed.kind, 'workspace');
  assert.ok(resumed.items.length >= 1);
});

test('math solver solves linear equations with checks and rejects non-linear input', () => {
  const solved = solveMath('Solve 2x + 3 = 11');
  assert.equal(solved.value, '4');
  assert.match(solved.text, /2x = 8/);
  assert.match(solved.text, /Both match/);
  assert.equal(solveMath('solve for y: 3y - 9 = 0').value, '3');
  assert.match(solveMath('solve 2x + 4 = 2x + 4').text, /Every value of x works/);
  assert.match(solveMath('solve 2x + 4 = 2x + 9').text, /no solution/i);
  assert.match(solveMath('solve x^2 = 9').text, /linear equations only|couldn’t solve/);
  assert.equal(solveMath('what is a browser?'), null);
});

test('writer fixes spelling, grammar and tone deterministically', () => {
  const formal = improveWriting('we dont know if its gonna work, teh team done good stuff.', 'formal');
  assert.match(formal.text, /We do not know if it is going to work, the team did good work\./);
  const grammar = improveWriting('i think  its really very good alot', 'grammar');
  assert.match(grammar.text, /^I think/);
  assert.match(grammar.text, /a lot/);
  assert.match(grammar.text, /it's/);
  const answer = writeAnswer('Make this more formal: we dont know', {});
  assert.equal(answer.mode, 'formal');
  assert.match(answer.text, /Revised text/);
  assert.match(answer.text, /What changed/);
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  assert.match(writeAnswer('Improve this', {}).text, /Paste the text/);
  delete globalThis.localStorage;
});

test('memory is local, explicit, editable, sensitive-data safe and relevant only when enabled', t => {
  useStorage(t);
  const saved = addMemory('Remember that I prefer concise answers with examples.');
  assert.equal(saved.ok, true);
  assert.equal(saved.item.type, 'preference');
  assert.equal(addMemory('I prefer concise answers with examples.').duplicate, true);
  const secret = addMemory('my api key is alpha-numeric-token-value-000000');
  assert.equal(secret.ok, false);
  assert.equal(secret.sensitive, true);
  assert.equal(addMemory('my password is hunter2').ok, false);
  assert.equal(addMemory('card 4111111111111111').ok, false);
  assert.equal(listMemories().length, 1);
  assert.match(memoryPrompt('Explain this concisely please'), /concise answers/);
  assert.equal(memoryPrompt('What is the boiling point of water?'), '');
  setMemoryEnabled(false);
  assert.equal(memoryEnabled(), false);
  assert.equal(memoryPrompt('concise answers'), '');
  setMemoryEnabled(true);
  const updated = updateMemory(saved.item.id, 'I prefer short answers with one example.');
  assert.equal(updated.ok, true);
  assert.match(listMemories()[0].text, /short answers/);
  assert.equal(memoryCommandAnswer('What do you remember?').heading, 'Saved memories');
  assert.match(memoryCommandAnswer('Remember that my favourite editor is Vim.').heading, /Saved to memory/);
  assert.match(memoryCommandAnswer('Forget about Vim').text, /Removed 1 memory/);
  assert.match(memoryCommandAnswer('Remember that my password is hunter2').text, /privacy/i);
  assert.equal(deleteMemory(saved.item.id), true);
  clearMemories();
  assert.equal(listMemories().length, 0);
});

test('Orbit Today derives real tasks, notes, recents and suggestions from workspace data', () => {
  const space = { id: 'study', label: 'Study', tabs: [
    { id: 'board', title: 'Board', category: 'canvas-card', tasks: [
      { title: 'Revise chapter 2', done: false, detail: 'Due tomorrow' },
      { title: 'Make flashcards', done: true },
      { title: 'Finish practice paper', done: false },
    ] },
  ] };
  const notes = [
    { id: 'n1', spaceId: 'study', title: 'Reaction rates quiz', category: 'answer-note' },
    { id: 'n2', spaceId: 'home', title: 'Other note', category: 'answer-note' },
  ];
  const overview = todayOverview(space, { pageState: {}, notes, webTabs: [], recent: { study: ['n1', 'board'] } });
  assert.deepEqual(overview.tasks.map(task => task.task), ['Revise chapter 2', 'Finish practice paper']);
  assert.equal(overview.counts.tasks, 2);
  assert.deepEqual(overview.notes.map(note => note.id), ['n1']);
  assert.deepEqual(overview.recent.map(tab => tab.id), ['n1', 'board']);
  assert.ok(overview.suggestions.some(item => item.question === 'What do I have left to finish?'));
  assert.ok(overview.suggestions.some(item => item.question === 'Create a 30-minute study session'));
  assert.ok(overview.suggestions.length <= 3);
  assert.deepEqual(todayOverview({ id: 'home', label: 'Home', tabs: [] }, {}).tasks, []);
});

test('TurboAgents menu exposes the new specialized agents and maps them to workflows', () => {
  const names = AGENT_MENU.map(agent => agent.name);
  for (const name of ['Research', 'Compare', 'Summarize', 'Study', 'TabManager', 'Planner', 'Code', 'Writer', 'Math']) {
    assert.ok(names.includes(name), name + ' is listed');
  }
  assert.equal(agentById('writer').name, 'Writer');
  assert.equal(chooseWorkflow('Make this more formal: hello', 'writer', emptyContext), 'write');
  assert.equal(chooseWorkflow('Solve 2x + 3 = 11', 'math', emptyContext), 'math');
  assert.equal(chooseWorkflow('Compare Earth and Mars', 'compare', emptyContext), 'research');
  assert.equal(chooseWorkflow('Organize my Study space', 'planner', emptyContext), 'tabs');
  for (const agent of AGENT_MENU) {
    const result = suggestions('', [{ id: 'home', label: 'Home', tabs: [] }], [], agent);
    assert.equal(result.groups[0].items[0].workflow, agent.id);
  }
});
