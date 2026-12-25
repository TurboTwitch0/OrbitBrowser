import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkflow, chooseWorkflow } from '../src/workflows.js';
import { referenceAnswer } from '../src/evidence.js';
import { solveMath } from '../src/math-solver.js';
import { improveWriting, writeAnswer } from '../src/writer.js';
import { addMemory, clearMemories, deleteMemory, exportMemories, importMemories, listMemories, memoryCommandAnswer, memoryEnabled, memoryPrompt, memoryStats, searchMemories, setMemoryEnabled, toggleMemoryPin, updateMemory } from '../src/memory.js';
import { todayOverview } from '../src/today.js';
import { AGENT_MENU, agentById, suggestions } from '../src/intent.js';
import { clearStudyProgress, dueQuestions, prioritizeCards, recordAttempt, reviewForecast, studySummary, subjectProgress, weakQuestions } from '../src/study-progress.js';
import { planCoordinator, runCoordinator } from '../src/agent-coordinator.js';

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

test('extra instant answers cover tip, split bill, text counts and color conversion locally', async () => {
  const { extraInstant } = await import('../src/instant-extra.js');
  assert.deepEqual(extraInstant('tip 20% on 45'), { kind: 'tip', label: 'Tip', value: '$9.00 tip · $54.00 total', detail: '20% on $45.00' });
  assert.match(extraInstant('20% tip on $30.50').value, /\$6\.10 tip · \$36\.60 total/);
  assert.match(extraInstant('split $60 between 4 people').value, /\$15\.00 each/);
  assert.equal(extraInstant('split 90 among 3').value, '$30.00 each');
  assert.equal(extraInstant('how many words in hello brave new world').value, '4 words');
  assert.match(extraInstant('character count: hello world').value, /^11 characters \(10 without spaces\)$/);
  assert.equal(extraInstant('#ff8800 to rgb').value, 'rgb(255, 136, 0)');
  assert.equal(extraInstant('rgb(255, 136, 0) to hex').value, '#FF8800');
  assert.equal(extraInstant('#336699 to hsl').value, 'hsl(210, 50%, 40%)');
  assert.equal(extraInstant('split $60 between 0'), null);
  assert.equal(extraInstant('tip 200% on 30'), null);
  assert.equal(extraInstant('plain text'), null);
});

test('study progress records attempts, schedules review, finds weak topics and builds real revision plans', t => {
  useStorage(t);
  const day = 86400000;
  const now = new Date('2026-12-18T10:00:00Z');
  recordAttempt({ subject: 'Reaction rates', question: 'Fill in the blank · ____ provides a path with lower activation energy.', answer: 'A catalyst', correct: false, now });
  recordAttempt({ subject: 'Reaction rates', question: 'Fill in the blank · ____ must collide with enough energy to react.', answer: 'Particles', correct: true, now });
  recordAttempt({ subject: 'Reaction rates', question: 'Fill in the blank · ____ must collide with enough energy to react.', answer: 'Particles', correct: true, now: new Date(now.getTime() + day) });
  const progress = subjectProgress('Reaction rates');
  assert.equal(progress.attempts, 3);
  assert.equal(progress.correct, 2);
  assert.equal(weakQuestions('Reaction rates').length, 1);
  assert.match(weakQuestions('Reaction rates')[0].question, /activation energy/);
  assert.equal(dueQuestions('Reaction rates', now).length, 1);
  assert.equal(dueQuestions('Reaction rates', new Date(now.getTime() + 2 * day)).length, 1);
  assert.equal(dueQuestions('Reaction rates', new Date(now.getTime() + 5 * day)).length, 2);
  const summary = studySummary(new Date(now.getTime() + day));
  assert.equal(summary.attempted, 3);
  assert.equal(summary.accuracy, 67);
  assert.equal(summary.streak, 2);
  assert.equal(summary.weak.length, 1);
  assert.equal(summary.activity.length, 7);
  assert.equal(summary.activity.filter(item => item.active).length, 2);
  assert.equal(summary.activity.at(-1).current, true);
  assert.equal(summary.activity[0].current, false);
  assert.ok(summary.activity.every(item => /^[A-Z][a-z]{2}$/.test(item.label)));
  const forecast = reviewForecast(new Date(now.getTime() + day));
  assert.equal(forecast.total, 2);
  assert.equal(forecast.dueNow.length, 1);
  assert.equal(forecast.days.length, 1);
  assert.match(forecast.days[0].label, /^(Tomorrow|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d+)$/);
  assert.equal(forecast.days[0].items.length, 1);
  assert.equal(forecast.days[0].items[0].subject, 'Reaction rates');
  assert.ok(forecast.next);
  const cards = [{ question: 'Fill in the blank · ____ must collide with enough energy to react.', missing: 'Particles' }, { question: 'Fill in the blank · ____ provides a path with lower activation energy.', missing: 'A catalyst' }];
  assert.match(prioritizeCards(cards, 'Reaction rates', new Date(now.getTime() + 2 * day))[0].question, /activation energy/);
  clearStudyProgress();
  assert.equal(studySummary(now).attempted, 0);
});

test('revision plans use recorded wrong answers for the quiz subject', async t => {
  useStorage(t);
  const now = new Date();
  recordAttempt({ subject: 'Reaction rates', question: 'Fill in the blank · ____ provides a path with lower activation energy.', answer: 'A catalyst', correct: false, now });
  const quiz = { kind: 'study', label: 'Study', agent: 'study', private: true, text: 'quiz',
    study: { subject: 'Reaction rates', questions: [
      { question: 'Fill in the blank · ____ must collide with enough energy to react.', answer: 'Particles' },
      { question: 'Fill in the blank · ____ provides a path with lower activation energy.', answer: 'A catalyst' },
    ] } };
  const context = { spaceId: 'home', tabId: 'today', spaces: [{ id: 'home', label: 'Home', tabs: [] }] };
  const result = await runWorkflow('Create a revision plan based on what I got wrong.', { workflow: 'study', context, previous: { result: quiz }, signal: signals() });
  assert.equal(result.kind, 'workspace');
  assert.equal(result.items.length, 1);
  assert.match(result.items[0].task, /activation energy/);
  assert.match(result.intro, /1 answer you got wrong on this device/);
});

test('memory supports expiry, export and safe merge import', t => {
  useStorage(t);
  const now = Date.parse('2026-12-18T10:00:00Z');
  const temp = addMemory('Temporary project note about physics revision', { expiresInDays: 7, now });
  assert.ok(temp.item.expiresAt > now);
  assert.equal(listMemories(now).length, 1);
  assert.equal(listMemories(now + 8 * 86400000).length, 0);
  addMemory('I prefer bullet points', { now });
  const exported = exportMemories(now);
  const parsed = JSON.parse(exported);
  assert.equal(parsed.kind, 'orbit-memory');
  assert.ok(parsed.memories.length >= 2);
  clearMemories();
  const merged = importMemories(exported, { now });
  assert.equal(merged.ok, true);
  assert.equal(merged.added, 2);
  assert.equal(listMemories(now).length, 2);
  const again = importMemories(exported, { now });
  assert.equal(again.added, 0);
  assert.equal(again.skipped, 2);
  const hostile = JSON.stringify({ memories: [
    { text: 'my password is hunter2' }, { text: 'Valid imported memory' }, { text: 'Valid imported memory' },
  ] });
  const imported = importMemories(hostile, { mode: 'replace', now });
  assert.equal(imported.ok, true);
  assert.equal(imported.added, 1);
  assert.equal(imported.skipped, 2);
  assert.equal(listMemories(now).length, 1);
  assert.equal(importMemories('not json').ok, false);
  assert.equal(importMemories('{"memories":"no"}').ok, false);
  const command = memoryCommandAnswer('Remember that my chemistry exam is on Friday for 7 days');
  assert.match(command.text, /forgotten after/);
});

test('recent tab activity boosts matching open tabs without changing fresh ordering', t => {
  useStorage(t);
  const spaces = [{ id: 'study', label: 'Study', tabs: [
    { id: 'a', title: 'Physics notes', category: 'notes' },
    { id: 'b', title: 'Physics revision', category: 'notes' },
    { id: 'c', title: 'Physics formulas', category: 'notes' },
  ] }];
  const fresh = suggestions('Physics', spaces, [], null);
  const base = fresh.groups.find(group => group.title === 'Open tabs').items.map(item => item.tabId);
  Store.set('orbit.recent-tabs.v1', JSON.stringify({ study: ['c'] }));
  const boosted = suggestions('Physics', spaces, [], null);
  const after = boosted.groups.find(group => group.title === 'Open tabs').items.map(item => item.tabId);
  assert.equal(after[0], 'c');
  assert.deepEqual([...after].sort(), [...base].sort());
});

test('coordinator plans multi-step requests and builds study material from collected sources', async () => {
  const example = 'Research renewable energy, compare different technologies, create a study guide, and make a quiz.';
  const plan = planCoordinator(example);
  assert.deepEqual(plan.map(step => step.kind), ['research', 'compare', 'study', 'quiz']);
  assert.equal(plan[0].topic, 'renewable energy');
  assert.equal(plan[1].question, 'Compare those two');
  assert.equal(plan[2].question, 'Make study notes on renewable energy');
  assert.equal(plan[3].question, 'Quiz me on renewable energy');
  assert.equal(planCoordinator('Compare Earth and Mars'), null);
  assert.equal(planCoordinator('Research photosynthesis and make a quiz on photosynthesis').length, 2);
  assert.equal(planCoordinator('What is photosynthesis?'), null);
  assert.equal(planCoordinator('Explain how engines work'), null);

  const sources = [
    { id: 'wikipedia:1', title: 'Renewable energy', url: 'https://en.wikipedia.org/?curid=1',
      excerpt: 'Renewable energy comes from natural sources that replenish themselves. Solar power uses sunlight to make electricity.' },
    { id: 'wikipedia:2', title: 'Solar energy', url: 'https://en.wikipedia.org/?curid=2',
      excerpt: 'Solar energy is radiant light and heat from the Sun. It is harnessed using photovoltaics and solar thermal systems.' },
    { id: 'wikipedia:3', title: 'Wind power', url: 'https://en.wikipedia.org/?curid=3',
      excerpt: 'Wind power is the use of wind energy to generate useful work. Wind turbines convert kinetic energy into electrical energy.' },
  ];
  const calls = [];
  const result = await runCoordinator(plan, {
    context: { spaceId: 'home', tabId: 'today', spaces: [] }, signal: new AbortController().signal,
    runWorkflow: async (question, { workflow }) => {
      calls.push({ question, workflow });
      if (workflow === 'research' && /^Research/.test(question)) {
        return { kind: 'reference', query: 'Renewable energy', heading: 'Renewable energy', agent: 'research', label: 'Research', text: 'Renewable energy uses natural sources.', sources, points: ['Renewable energy uses natural sources.'] };
      }
      if (/^Compare those two/.test(question)) {
        return { kind: 'reference', query: 'Renewable energy vs. Solar energy', heading: 'Renewable energy vs. Solar energy', agent: 'research', label: 'Research', text: 'Comparison table from sources.', sources, table: { headers: ['Aspect', 'Renewable energy', 'Solar energy'], rows: [] } };
      }
      throw new Error('Unexpected workflow call: ' + question);
    },
  });
  assert.deepEqual(calls.map(call => call.question), ['Research renewable energy', 'Compare those two']);
  assert.equal(result.kind, 'study');
  assert.equal(result.coordinator.topic, 'Renewable energy');
  assert.equal(result.coordinator.steps.length, 4);
  assert.ok(result.coordinator.steps.every(step => step.status === 'done'));
  assert.ok(result.coordinator.steps[0].sourceCount >= 1);
  assert.ok(result.study.questions.length >= 2);
  assert.ok(result.sources.length >= 2);
  assert.match(result.sources[0].url, /en\.wikipedia\.org/);
});

test('coordinator reports failed steps without inventing output and respects cancellation', async () => {
  const plan = planCoordinator('Research renewable energy and compare different technologies');
  assert.equal(plan.length, 2);
  const failed = await runCoordinator(plan, {
    context: { spaceId: 'home', tabId: 'today', spaces: [] }, signal: new AbortController().signal,
    runWorkflow: async question => question.startsWith('Research')
      ? { kind: 'reference', query: 'Renewable energy', heading: 'Renewable energy', text: 'Overview from sources.', sources: [], agent: 'research', label: 'Research' }
      : { kind: 'unavailable', heading: 'Compare', text: 'Choose two different topics to compare.', sources: [] },
  });
  assert.equal(failed.kind, 'reference');
  assert.equal(failed.coordinator.steps[0].status, 'done');
  assert.equal(failed.coordinator.steps[1].status, 'failed');
  assert.match(failed.coordinator.steps[1].text, /Choose two different/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runCoordinator(plan, {
    context: { spaceId: 'home', tabId: 'today', spaces: [] }, signal: controller.signal,
    runWorkflow: async () => { throw new Error('must not run after cancellation'); },
  }), { name: 'AbortError' });
});

test('coordinator supports summarize steps and explicit quiz topics', async () => {
  const plan = planCoordinator('Research photosynthesis, summarize the findings, and make a quiz on chlorophyll');
  assert.deepEqual(plan.map(step => step.kind), ['research', 'summarize', 'quiz']);
  assert.equal(plan[2].question, 'Quiz me on chlorophyll');
  assert.equal(plan[2].topic, 'chlorophyll');
  const calls = [];
  const sources = [{ id: 'wikipedia:4', title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=4',
    excerpt: 'Photosynthesis is used by plants to convert light energy into chemical energy. Chlorophyll absorbs light.' }];
  const result = await runCoordinator(plan, {
    context: { spaceId: 'home', tabId: 'today', spaces: [] }, signal: new AbortController().signal,
    runWorkflow: async (question, { workflow }) => {
      calls.push({ question, workflow });
      if (workflow === 'research') return { kind: 'reference', query: 'Photosynthesis', heading: 'Photosynthesis', text: 'Plants convert light.', sources, agent: 'research', label: 'Research' };
      if (workflow === 'summarize') return { kind: 'local', heading: 'Photosynthesis', label: 'Summarize', text: 'Plants turn light into chemical energy.', sources, points: ['Plants turn light into chemical energy.'], agent: 'general' };
      throw new Error('unexpected call');
    },
  });
  assert.deepEqual(calls.map(call => call.workflow), ['research', 'summarize']);
  assert.equal(result.kind, 'study');
  assert.equal(result.study.subject, 'Photosynthesis');
  assert.equal(result.coordinator.steps[1].label, 'Summarize');
  assert.equal(result.coordinator.steps[1].heading, 'Photosynthesis');
});

test('notes support templates, tags, folders, Markdown export and validated import', async () => {
  const tools = await import('../src/note-tools.js');
  assert.ok(tools.NOTE_TEMPLATES.length >= 4);
  assert.match(tools.templateById('study').body, /## Key terms/);
  assert.equal(tools.templateById('missing').id, 'blank');
  assert.deepEqual(tools.parseTags(' Biology, revision; #exam, biology!!, , Cell structure '), ['Biology', 'revision', 'exam', 'Cell structure']);
  assert.equal(tools.parseTags(Array.from({ length: 20 }, (_, i) => 'tag' + i)).length, 8);
  assert.equal(tools.formatTags(['a', 'A', 'b']), 'a, b');
  assert.equal(tools.normalizeFolder('  Biology   unit 2  '), 'Biology unit 2');
  const md = tools.noteToMarkdown({ title: 'Cell division', folder: 'Biology', tags: ['revision', 'exam'], text: '## Notes\n- **Mitosis** makes two cells.', sources: [{ title: 'Mitosis', url: 'https://en.wikipedia.org/?curid=1' }, { title: 'Bad', url: 'javascript:alert(1)' }] });
  assert.match(md, /^# Cell division/);
  assert.match(md, /_Folder: Biology_/);
  assert.match(md, /_Tags: revision, exam_/);
  assert.match(md, /- \[Mitosis\]\(https:\/\/en\.wikipedia\.org\/\?curid=1\)/);
  assert.equal(md.includes('javascript:'), false);
  const noteA = { id: 'note-11111111-1111-1111-1111-111111111111', title: 'A', text: 'Alpha note body', spaceId: 'study', category: 'answer-note', tags: ['x'], folder: 'F', sources: [], tasks: [] };
  const noteB = { id: 'note-22222222-2222-2222-2222-222222222222', title: 'B', text: 'Beta note body', spaceId: 'home', category: 'canvas-card', tags: [], folder: '', sources: [{ title: 'Src', url: 'https://example.com/' }], tasks: [{ title: 'Step', done: true, minutes: 10 }] };
  const exported = JSON.parse(tools.exportNotesJson([noteA, noteB]));
  assert.equal(exported.kind, 'orbit-notes');
  assert.equal(exported.notes.length, 2);
  assert.equal(exported.notes[1].tasks[0].done, true);
  assert.equal(exported.notes[0].searchText, undefined);
  let counter = 0;
  const idFactory = () => 'note-' + String(++counter).padStart(8, '0') + '-0000-4000-8000-000000000000';
  const imported = tools.importNotesJson(JSON.stringify(exported), { targetSpaceId: 'workshop', existing: [], newId: idFactory, now: 1234 });
  assert.equal(imported.ok, true);
  assert.equal(imported.added.length, 2);
  assert.equal(imported.added[0].spaceId, 'study');
  assert.deepEqual(imported.added[0].tags, ['x']);
  assert.equal(imported.added[0].folder, 'F');
  assert.match(imported.added[0].searchText, /Alpha note body/);
  const duplicate = tools.importNotesJson(exported, { existing: imported.added, newId: idFactory, now: 1234 });
  assert.equal(duplicate.added.length, 0);
  assert.equal(duplicate.skipped, 2);
  const fallback = tools.importNotesJson({ kind: 'orbit-notes', notes: [{ title: '', text: 'Imported body text', spaceId: 'unknown' }, { title: 'Empty', text: '   ' }, { title: 'Unsafe space', text: 'Kept safely', spaceId: '../../secret' }] }, { targetSpaceId: 'workshop', existing: [], newId: idFactory, now: 99 });
  assert.equal(fallback.added.length, 2);
  assert.equal(fallback.added[0].spaceId, 'workshop');
  assert.equal(fallback.added[0].title, 'Imported body text');
  assert.equal(fallback.added[1].spaceId, 'workshop');
  assert.equal(fallback.skipped, 1);
  assert.equal(tools.importNotesJson('not json').ok, false);
  assert.equal(tools.importNotesJson('{"kind":"other","notes":[]}').ok, false);
  const outline = tools.canvasToMarkdown([{ label: 'Study', tabs: [{ title: 'Plan', category: 'canvas-card', tasks: [{ title: 'Read notes', done: true }, { title: 'Quiz', done: false }] }, { title: 'Answer', category: 'answer-tab' }] }]);
  assert.match(outline, /^# Orbit Canvas/);
  assert.match(outline, /## Study/);
  assert.match(outline, /- \*\*Plan\*\* — canvas card/);
  assert.match(outline, /  - \[x\] Read notes/);
  assert.match(outline, /  - \[ \] Quiz/);
});


test('memory search, type filters, pinning and context scoring prioritize relevant items', t => {
  useStorage(t);
  const now = 1766000000000;
  const pref = addMemory('I prefer concise answers with examples', { now }).item;
  addMemory('Building a biology revision project about cells', { now: now + 1 });
  const vocab = addMemory('I am learning Spanish vocabulary', { now: now + 2 }).item;
  addMemory('My workflow is draft then review each morning', { now: now + 3 });
  assert.equal(memoryStats(now).total, 4);
  assert.equal(searchMemories({ query: 'Spanish', now }).length, 1);
  assert.equal(searchMemories({ query: 'Spanish', now })[0].text, 'I am learning Spanish vocabulary');
  assert.equal(searchMemories({ type: 'workflow', now }).length, 1);
  assert.equal(searchMemories({ type: 'workflow', query: 'Spanish', now }).length, 0);
  assert.equal(searchMemories({ type: 'bogus', now }).length, 4);
  assert.equal(toggleMemoryPin(vocab.id).item.pinned, true);
  assert.equal(memoryStats(now).pinned, 1);
  assert.equal(searchMemories({ now })[0].id, vocab.id);
  assert.equal(searchMemories({ now })[0].pinned, true);
  const prompt = memoryPrompt('Explain this concisely with an example');
  assert.match(prompt, /\[preference\] I prefer concise answers/);
  assert.match(memoryPrompt('I am learning Spanish for my exam'), /\[learning\] I am learning Spanish/);
  assert.equal(memoryPrompt('What is the capital of France?'), '');
  assert.equal(toggleMemoryPin(vocab.id).item.pinned, false);
  clearMemories();
});


test('extra instant answers cover loan payments, compound interest, percentage change and scientific constants', async () => {
  const { extraInstant } = await import('../src/instant-extra.js');
  const mortgage = extraInstant('monthly payment on $250,000 at 6.5% for 30 years');
  assert.equal(mortgage.kind, 'loan');
  assert.match(mortgage.value, /^\$1,580\.17 \/ month$/);
  assert.match(mortgage.detail, /\$318,861\.22 total interest/);
  assert.match(mortgage.detail, /30 years/);
  assert.match(extraInstant('car loan 30000 at 4.5% for 60 months').value, /^\$559\.29 \/ month$/);
  assert.match(extraInstant('mortgage of 200k at 0% for 20 years').value, /^\$833\.33 \/ month$/);
  assert.equal(extraInstant('loan at 5% for 10 years'), null);
  assert.equal(extraInstant('loan 1000 at 500% for 5 years'), null);
  const growth = extraInstant('compound interest on 10000 at 5% for 10 years');
  assert.equal(growth.kind, 'compound');
  assert.match(growth.value, /^\$16,288\.95$/);
  assert.match(growth.detail, /\$6,288\.95 interest/);
  assert.match(extraInstant('investment of $1,000 at 7% for 20 years compounded monthly').value, /^\$4,038\.74$/);
  assert.match(extraInstant('$5000 at 4% compounded quarterly for 5 years').detail, /compounded quarterly/);
  assert.equal(extraInstant('loan 5000 at 4% compounded quarterly for 5 years').kind, 'loan');
  const raise = extraInstant('15% increase of 80');
  assert.equal(raise.kind, 'change');
  assert.equal(raise.value, '$92.00');
  assert.match(raise.detail, /\+\$12\.00/);
  assert.equal(extraInstant('decrease 200 by 12.5%').value, '$175.00');
  assert.match(extraInstant('$80 less 25%').value, /^\$60\.00$/);
  assert.equal(extraInstant('speed of light').value, '299,792,458 m/s');
  assert.equal(extraInstant('speed of light in km/s').value, '299,792.458 km/s');
  assert.match(extraInstant("avogadro's number").value, /6\.02214076/);
  assert.match(extraInstant('acceleration due to gravity').detail, /Standard gravity/);
  assert.equal(extraInstant('what is my loan application password'), null);
});


test('offline readings validate public pages, dedupe, bound paragraphs and remove cleanly', async t => {
  useStorage(t);
  const readings = await import('../src/readings.js');
  assert.equal(readings.loadReadings().length, 0);
  assert.equal(readings.saveReading({ url: 'http://example.com/', title: 'No', paragraphs: ['Text'] }).ok, false);
  assert.equal(readings.saveReading({ url: 'https://localhost/', title: 'No', paragraphs: ['Text'] }).ok, false);
  assert.equal(readings.saveReading({ url: 'javascript:alert(1)', title: 'No', paragraphs: ['Text'] }).ok, false);
  assert.equal(readings.saveReading({ url: 'https://example.com/', title: 'Empty', paragraphs: ['  ', 42] }).ok, false);
  const first = readings.saveReading({ url: 'https://example.com/article#part', title: ' Example  Article ', paragraphs: ['  First   paragraph. ', '', 'Second paragraph.'], truncated: true }, 1000);
  assert.equal(first.ok, true);
  assert.equal(first.reading.url, 'https://example.com/article');
  assert.equal(first.reading.title, 'Example  Article');
  assert.deepEqual(first.reading.paragraphs, ['First paragraph.', 'Second paragraph.']);
  assert.equal(readings.getReading('https://example.com/article#other').title, 'Example  Article');
  assert.equal(readings.loadReadings().length, 1);
  const updated = readings.saveReading({ url: 'https://example.com/article', title: 'Updated', paragraphs: ['Replacement body.'] }, 2000);
  assert.equal(updated.ok, true);
  assert.equal(readings.loadReadings().length, 1);
  assert.equal(readings.loadReadings()[0].paragraphs[0], 'Replacement body.');
  for (let i = 0; i < 15; i += 1) readings.saveReading({ url: 'https://example.org/page-' + i, title: 'Page ' + i, paragraphs: ['Body ' + i] }, 3000 + i);
  assert.equal(readings.loadReadings().length, readings.READINGS_LIMIT);
  assert.equal(readings.loadReadings()[0].title, 'Page 14');
  const many = readings.saveReading({ url: 'https://many.example.org/', title: 'Many', paragraphs: Array.from({ length: 200 }, (_, i) => 'Paragraph ' + i) });
  assert.ok(many.reading.paragraphs.length <= 90);
  assert.equal(readings.removeReading('https://many.example.org/#x'), true);
  assert.equal(readings.removeReading('https://many.example.org/'), false);
  assert.equal(readings.getReading('https://many.example.org/'), null);
});

test('source browser tabs duplicate histories, pin state and restore safely', async () => {
  const tabs = await import('../src/browser-tabs.js');
  const dock = tabs.addSourceTabs({ tabs: [], activeId: undefined, visible: false, left: false, expanded: false, width: 46 },
    [{ url: 'https://example.com/a', title: 'A' }, { url: 'https://example.com/b', title: 'B' }], 'study').state;
  assert.equal(dock.tabs.length, 2);
  assert.equal(dock.tabs[0].pinned, false);
  const first = dock.tabs[0].id;
  const pinned = tabs.togglePinSourceTab(dock, first);
  assert.equal(pinned.tabs[0].pinned, true);
  assert.equal(pinned.tabs[1].pinned, false);
  const copy = tabs.duplicateSourceTab(pinned, first);
  assert.equal(copy.tabs.length, 3);
  assert.equal(copy.activeId, copy.tabs[1].id);
  assert.notEqual(copy.tabs[1].id, first);
  assert.equal(copy.tabs[1].pinned, false);
  assert.equal(copy.tabs[1].entries[0].url, 'https://example.com/a');
  copy.tabs[1].entries[0].title = 'Changed';
  assert.equal(copy.tabs[0].entries[0].title, 'A');
  const full = { ...copy, tabs: Array.from({ length: 20 }, (_, i) => ({ ...copy.tabs[0], id: 'id-' + i })) };
  assert.equal(tabs.duplicateSourceTab(full, 'id-1'), full);
  assert.equal(tabs.togglePinSourceTab(copy, 'missing'), copy);
  const restored = tabs.restoreDock(JSON.parse(JSON.stringify(pinned)));
  assert.equal(restored.tabs[0].pinned, true);
  assert.equal(restored.tabs[1].pinned, false);
  const unpinned = tabs.togglePinSourceTab(restored, first);
  assert.equal(unpinned.tabs[0].pinned, false);
});


test('theme accents and ambient moods normalize safely and apply to the document root', async () => {
  const themes = await import('../src/themes.js');
  assert.deepEqual(themes.ACCENTS.map(item => item.id), ['ember', 'ocean', 'forest', 'violet', 'rose']);
  assert.deepEqual(themes.AMBIENT_MOODS.map(item => item.id), ['space', 'aurora', 'sunset', 'calm']);
  assert.equal(themes.normalizeAccent('ocean'), 'ocean');
  assert.equal(themes.normalizeAccent('neon-hack'), 'ember');
  assert.equal(themes.normalizeAccent(undefined), 'ember');
  assert.equal(themes.normalizeMood('aurora'), 'aurora');
  assert.equal(themes.normalizeMood('script'), 'space');
  const attrs = new Map();
  const root = { setAttribute: (key, value) => attrs.set(key, value), removeAttribute: key => attrs.delete(key) };
  assert.equal(themes.applyAccent('violet', root), 'violet');
  assert.equal(attrs.get('data-orbit-accent'), 'violet');
  assert.equal(themes.applyAccent('ember', root), 'ember');
  assert.equal(attrs.has('data-orbit-accent'), false);
  assert.equal(themes.applyAccent('unknown', root), 'ember');
});


test('deployment config sends baseline security headers without breaking app routes', async () => {
  const { readFile } = await import('node:fs/promises');
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(config.outputDirectory, 'dist');
  const headers = Object.fromEntries(config.headers.flatMap(group => group.headers.map(item => [item.key, item.value])));
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.match(headers['Permissions-Policy'], /camera=\(\)/);
  assert.match(headers['Permissions-Policy'], /microphone=\(\)/);
  assert.match(headers['Permissions-Policy'], /geolocation=\(\)/);
  assert.match(headers['Permissions-Policy'], /display-capture=\(self\)/);
  assert.doesNotMatch(headers['Permissions-Policy'], /display-capture=\(\)/, 'screen sharing must work on the Orbit site');
  assert.match(headers['Referrer-Policy'], /strict-origin/);
  assert.ok(config.headers.some(group => group.source === '/(.*)'));
  const assets = config.headers.find(group => group.source === '/assets/(.*)');
  assert.ok(assets, 'hashed files need their own cache rule');
  assert.deepEqual(assets.headers, [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }]);
});


test('reader highlights validate URLs and quotes, dedupe, bound pages and support notes and removal', async t => {
  useStorage(t);
  const hl = await import('../src/highlights.js');
  assert.equal(hl.loadHighlights().length, 0);
  assert.equal(hl.addHighlight({ url: 'http://example.com/', quote: 'Valid quote text' }).ok, false);
  assert.equal(hl.addHighlight({ url: 'https://localhost/page', quote: 'Valid quote text' }).ok, false);
  assert.equal(hl.addHighlight({ url: 'https://example.com/a', quote: '  ' }).ok, false);
  const saved = hl.addHighlight({ url: 'https://example.com/a#part', quote: '  The   atmosphere  keeps warmth. ', title: '  Example   Page ' }, 1000);
  assert.equal(saved.ok, true);
  assert.equal(saved.item.url, 'https://example.com/a');
  assert.equal(saved.item.title, 'Example Page');
  assert.equal(saved.item.quote, 'The atmosphere keeps warmth.');
  const duplicate = hl.addHighlight({ url: 'https://example.com/a#other', quote: 'the atmosphere keeps warmth.' }, 2000);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(hl.loadHighlights().length, 1);
  assert.equal(hl.highlightsFor('https://example.com/a').length, 1);
  assert.equal(hl.highlightsFor('https://example.com/b').length, 0);
  const noted = hl.updateHighlightNote(saved.item.id, '  Important   for exam ');
  assert.equal(noted.ok, true);
  assert.equal(noted.item.note, 'Important for exam');
  for (let i = 0; i < 25; i += 1) {
    const result = hl.addHighlight({ url: 'https://example.org/many', quote: 'Sentence number ' + i + ' in this page.' }, 3000 + i);
    if (i < 20) assert.equal(result.ok, true); else assert.equal(result.ok, false);
  }
  assert.equal(hl.highlightsFor('https://example.org/many').length, 20);
  assert.equal(hl.removeHighlight(saved.item.id), true);
  assert.equal(hl.removeHighlight(saved.item.id), false);
  assert.equal(hl.highlightsFor('https://example.com/a').length, 0);
  hl.clearHighlights();
  assert.equal(hl.loadHighlights().length, 0);
});


test('Orbit Today lists upcoming plans for the next week in date order and excludes finished or distant items', async () => {
  const schedule = { id: 'planner', title: 'Planner', category: 'schedule' };
  const space = { id: 'study', label: 'Study', tabs: [schedule] };
  const pageState = { planDays: {
    '2026-12-17': { title: 'Past review', start: '09:00', end: '10:00', done: false },
    '2026-12-18': { title: 'Today cells', subject: 'Biology', start: '14:00', end: '15:00', done: false },
    '2026-12-20': { title: 'Weekend quiz', subject: 'Chemistry', start: '10:00', end: '11:00', done: false },
    '2026-12-19': { title: 'Finished essay', start: '08:00', end: '09:00', done: true },
    '2026-12-25': { title: 'Next week', start: '12:00', end: '13:00', done: false },
    '2026-12-26': { title: 'Too far', start: '12:00', end: '13:00', done: false },
  } };
  const overview = todayOverview(space, { pageState, notes: [], recent: {}, now: new Date(2026, 11, 18, 9, 0) });
  assert.deepEqual(overview.upcoming.map(item => item.task), ['Today cells', 'Weekend quiz', 'Next week']);
  assert.match(overview.upcoming[0].detail, /14:00/);
  assert.match(overview.upcoming[0].detail, /Biology/);
  assert.deepEqual(overview.upcoming.map(item => item.date), ['2026-12-18', '2026-12-20', '2026-12-25']);
  assert.equal(overview.counts.upcoming, 3);
  assert.ok(overview.tasks.some(task => task.task === 'Past review'));
});


test('high contrast setting normalizes and applies the document attribute safely', async () => {
  const themes = await import('../src/themes.js');
  assert.deepEqual(themes.CONTRASTS.map(item => item.id), ['standard', 'high']);
  assert.equal(themes.normalizeContrast('high'), 'high');
  assert.equal(themes.normalizeContrast('more'), 'standard');
  const attrs = new Map();
  const root = { setAttribute: (key, value) => attrs.set(key, value), removeAttribute: key => attrs.delete(key) };
  assert.equal(themes.applyContrast('high', root), 'high');
  assert.equal(attrs.get('data-orbit-contrast'), 'high');
  assert.equal(themes.applyContrast('standard', root), 'standard');
  assert.equal(attrs.has('data-orbit-contrast'), false);
  assert.equal(themes.applyContrast('neon', root), 'standard');
});


test('reading progress handles short, long and edge-case scroll positions', async () => {
  const { readingPercent } = await import('../src/highlight.js');
  assert.equal(readingPercent(0, 400, 800), 100);
  assert.equal(readingPercent(0, 2400, 800), 0);
  assert.equal(readingPercent(800, 2400, 800), 50);
  assert.equal(readingPercent(1600, 2400, 800), 100);
  assert.equal(readingPercent(9999, 2400, 800), 100);
  assert.equal(readingPercent(-40, 2400, 800), 0);
  assert.equal(readingPercent(NaN, 2400, 800), 0);
});


test('closed source tabs reopen with their space and pin state, capped at ten', async () => {
  const tabs = await import('../src/browser-tabs.js');
  let dock = tabs.restoreDock(null);
  dock = tabs.addSourceTabs(dock, ['https://example.com', 'https://github.com'], 'study').state;
  const pinned = tabs.togglePinSourceTab(dock, dock.tabs[0].id);
  const closed = tabs.closeSourceTab(pinned, pinned.activeId);
  const restored = tabs.restoreDock(JSON.parse(JSON.stringify(closed)));
  assert.deepEqual(restored.closed, closed.closed);
  const reopened = tabs.reopenClosedSourceTab(restored);
  const tab = reopened.tabs.find(item => item.id === reopened.activeId);
  assert.equal(tabs.currentSource(tab).url, 'https://example.com/');
  assert.equal(tab.spaceId, 'study');
  assert.equal(tab.pinned, true);
  let crowd = { ...restored, closed: Array.from({ length: 14 }, (_, i) => ({ entry: { url: 'https://example.com/' + i }, spaceId: 'home', pinned: false })) };
  const capped = tabs.restoreDock(JSON.parse(JSON.stringify(crowd)));
  assert.equal(capped.closed.length, 10);
  const next = tabs.reopenClosedSourceTab(capped);
  assert.equal(tabs.currentSource(next.tabs.find(item => item.id === next.activeId)).url, 'https://example.com/13');
});
