import assert from 'node:assert/strict';
import test from 'node:test';
import { referenceAnswer } from '../src/evidence.js';
import { agendaRequest, durationInMinutes, pendingWork, timePlan } from '../src/focus-plan.js';
import { relatedTabs, suggestions } from '../src/intent.js';
import { instantPreview } from '../src/instant.js';
import { timeAnswer } from '../src/time-answers.js';
import { candidatesFor, combineMatches, meaningQuery } from '../src/meaning.js';
import { planTasks } from '../src/notes.js';
import { clearSourceCache } from '../src/online.js';
import { keywords, passages, rankPassages, textMatch } from '../src/passages.js';
import { chooseWorkflow, factTopic, followUps, runWorkflow } from '../src/workflows.js';

const chemistry = {
  id: 'rates', title: 'Reaction rates', category: 'notes',
  text: 'Particles must collide with enough energy to react.\nA catalyst provides a path with lower activation energy.\nTemperature controls how quickly particles move.\nSmaller pieces increase the exposed surface area.',
};
const other = { id: 'stars', title: 'Night sky', category: 'answer-note', text: 'The telescope stands near the window.' };
const train = { id: 'trip', title: 'Little observations', category: 'journal',
  text: 'The train fare to Austin is $45 each way.\nI went to a concert last weekend.' };
const page = { id: 'reef', sourceId: 'reef', title: 'Coral reef', spaceId: 'study', category: 'web', url: 'https://example.org/reef',
  paragraphs: ['Coral reefs are habitats for numerous marine species.', 'Parrotfish graze on algae and help the reef grow.'] };
const tasks = { id: 'works', title: 'Two tasks', category: 'canvas-card', text: 'Rough draft',
  tasks: [{ title: 'Draw the first sketch', done: false }, { title: 'Pick a palette', done: true }] };

function workspace() {
  return structuredClone({
    spaceId: 'home', tabId: 'trip', webTabs: [page], page, pageState: {},
    spaces: [{ id: 'home', label: 'Home', tabs: [train] },
      { id: 'study', label: 'Study', tabs: [chemistry, other] },
      { id: 'workshop', label: 'Workshop', tabs: [tasks] }],
  });
}

function ask(question, result, extra = {}) {
  const context = extra.context || workspace();
  return runWorkflow(question, { context, signal: new AbortController().signal,
    workflow: chooseWorkflow(question, 'auto', context), previous: result && { result }, ...extra });
}

function denyRequests(t) {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request'); });
  t.after(() => assert.equal(network.mock.callCount(), 0));
}

const earth = { id: 'wikipedia:1', title: 'Earth', url: 'https://en.wikipedia.org/?curid=1',
  excerpt: 'Earth is the third planet from the Sun. Earth has one natural satellite.' };
const mars = { id: 'wikipedia:2', title: 'Mars', url: 'https://en.wikipedia.org/?curid=2',
  excerpt: 'Mars is the fourth planet from the Sun. It has two moons named Phobos and Deimos.' };
const compare = () => referenceAnswer([earth, mars], 'Earth vs Mars', 'Earth vs Mars', 'Research');

test('both search fields can restrict local results by space, item type, text and exact site boundary', () => {
  const { spaces } = workspace();
  spaces[1].tabs.push(page, { id: 'wrong', category: 'bookmark', url: 'https://notexample.org/', title: 'Reef' });
  const matches = query => suggestions(query, spaces, [{ query: 'activation energy', workflow: 'auto' }]);
  const items = matches('IN:study is:notes activation energy').groups.flatMap(group => group.items);
  assert.deepEqual(items.map(row => row.tabId), ['rates']);
  assert.equal(items[0].quote, 'activation energy');
  assert.match(items[0].description, /catalyst/);
  assert.deepEqual(matches('site:example.org').groups[0].items.map(item => item.tabId), ['reef']);
  assert.deepEqual(matches('in:workshop is:canvas').groups[0].items.map(item => item.tabId), ['works']);
  for (const invalid of ['is:unknown', 'in:remote', 'site:', 'site:example.org.evil', 'in:home telescope']) {
    assert.ok(matches(invalid).error, invalid);
    assert.deepEqual(matches(invalid).groups, []);
  }
});

test('passages preserve literal text, remove duplicates and keep article processing bounded', () => {
  assert.deepEqual(passages('One two three.\nOne two three.\nIt costs 3.50 euros.'), ['One two three.', 'It costs 3.50 euros.']);
  assert.ok(passages('X'.repeat(90000), 9).every(row => row.length <= 420));
  assert.equal(passages(Array.from({ length: 400 }, (_, i) => 'Paragraph ' + i).join('\n')).length, 150);
  assert.equal(textMatch('  Café and tickets', 'cafe').match, 'Café');
  assert.equal(textMatch('Cafe\u0301 and tickets', 'cafe').match, 'Cafe\u0301');
  assert.equal(textMatch('Cafe\u0301 and oﬃce tickets', 'office').match, 'oﬃce');
  assert.ok(keywords('catalysts').includes('catalyst'));
  assert.match(rankPassages([chemistry], 'catlayst')[0].quote, /catalyst/);
  assert.deepEqual(rankPassages([chemistry], '"activation point"'), []);
  assert.deepEqual(rankPassages([chemistry], 'volcano'), []);
});

test('private questions, refinements, transformations and source links use only supported passages', async t => {
  denyRequests(t);
  const answer = await ask('What do my Study notes say about catalysts?');
  assert.equal(answer.private, true);
  assert.equal(answer.items.length, 1);
  assert.deepEqual(answer.references.map(row => row.tabId), ['rates']);
  assert.match(answer.items[0].quote, /activation energy/);
  const brief = await ask('Make that shorter', answer);
  assert.equal(brief.items[0].quote, answer.items[0].quote);
  const quiz = await ask('Quiz me on those passages', brief);
  assert.equal(quiz.study.practice, true);
  assert.equal(quiz.study.questions.length, 1);
  assert.equal(quiz.study.questions[0].answer, answer.items[0].quote);
  assert.equal(quiz.study.questions[0].target.tabId, 'rates');
  const plan = await ask('Make a 20-minute plan from those', answer);
  assert.match(plan.text, /catalyst/);
  assert.doesNotMatch(plan.text, /telescope|Temperature|concert/);
  const next = await ask('What about temperature?', answer);
  assert.match(next.items[0].quote, /Temperature/);
  const more = await ask('Tell me more', next);
  assert.ok(!more.items.some(item => item.quote === next.items[0].quote));
  assert.ok(more.items.every(item => item.tabId === 'rates'));
  const unrelated = await ask('What about volcanos?', next);
  assert.equal(unrelated.kind, 'unavailable');
  assert.match((await ask('What about surface area?', unrelated)).text, /Smaller pieces/);
  assert.match((await ask('What did I write about Austin?')).text, /\$45/);
});

test('ordinal references retain original positions when a workspace tab is closed', async t => {
  denyRequests(t);
  const context = workspace();
  const list = await ask('Find notes in Study', null, { context });
  assert.deepEqual(list.items.map(item => item.tabId), ['rates', 'stars']);
  context.spaces[1].tabs.shift();
  assert.equal((await ask('Summarize the first one', list, { context })).kind, 'unavailable');
  assert.equal((await ask('Summarize source 0', list, { context })).kind, 'unavailable');
  assert.match((await ask('Summarize the second one', list, { context })).text, /telescope/);
  assert.match((await ask('Summarize the last one', list, { context })).text, /telescope/);
});

test('a Reader selection stays scoped and old attachments are rejected after navigation', async t => {
  denyRequests(t);
  const context = workspace();
  const pageScope = { tabId: page.id, spaceId: page.spaceId, url: page.url, selection: page.paragraphs[1] };
  const result = await ask('Key points', null, { pageScope, context });
  assert.equal(result.items[0].quote, pageScope.selection);
  assert.equal(result.items[0].sourceId, 'reef');
  assert.equal(result.private, true);
  assert.doesNotMatch(result.text, /numerous|Austin/);
  assert.equal((await ask('What about habitats?', result)).kind, 'unavailable');
  const quiz = await ask('Quiz me', result);
  assert.equal(quiz.study.questions[0].answer, pageScope.selection);
  context.webTabs[0].url = 'https://example.org/different';
  const stale = await ask('Explain it', result, { pageScope, context });
  assert.equal(stale.kind, 'unavailable');
  assert.match(stale.text, /changed or closed/);
  assert.equal((await ask('Quiz me on those passages', result, { context })).kind, 'unavailable');
});

test('typed practice can use a note without punctuation, while exact-quote searches never widen', async t => {
  denyRequests(t);
  const context = workspace();
  context.spaces[0].tabs[0].text = 'Carrots grow below the surface of the ground';
  const quiz = await ask('Quiz me on my Home notes', null, { context });
  assert.match(quiz.study.questions[0].question, /____/);
  const result = await ask('Find "surface of Mars" in my Home notes', null, { context, semantic: () => assert.fail('Exact search widened') });
  assert.equal(result.kind, 'unavailable');
});

test('semantic ranking is optional, balanced across tabs, bounded and rejects weak matches', async t => {
  denyRequests(t);
  assert.equal(meaningQuery('Where did I write about travel costs?'), 'travel costs');
  assert.equal(meaningQuery('What do my notes say about travel costs?'), 'travel costs');
  assert.equal(meaningQuery('Find travel costs in my notes'), 'travel costs');
  const many = { ...chemistry, text: Array.from({ length: 1000 }, (_, i) => 'Long passage number ' + i).join('\n') };
  const rows = candidatesFor([many, train, other], []);
  assert.equal(rows.length, 48);
  assert.ok(rows[1].quote.includes('train fare'));
  const weak = rows.map(() => .17);
  assert.deepEqual(combineMatches(rows, weak, []), []);
  const scores = weak.map((value, i) => i === 1 ? .29 : value);
  assert.equal(combineMatches(rows, scores, [])[0].doc, train);
  assert.deepEqual(combineMatches(rows, [NaN], [rows[0]]), [rows[0]]);
  assert.deepEqual(combineMatches(rows.slice(0, 2), [.29, .05], []), []);
  const answer = await ask('Where did I write about travel costs?', null, {
    semantic(docs, question, lexical) {
      assert.equal(lexical.length, 0);
      const options = candidatesFor(docs, lexical);
      return combineMatches(options, options.map(row => row.quote.includes('train fare') ? .52 : .11), lexical);
    },
  });
  assert.match(answer.text, /train fare/);
  assert.match(answer.intro, /On-device/);
});

test('a canceled search cannot commit late semantic matches', async () => {
  const controller = new AbortController();
  await assert.rejects(ask('What do my notes say about payments?', null, {
    signal: controller.signal, semantic() { controller.abort(); return []; },
  }), { name: 'AbortError' });
});

test('the agenda reads current tasks, distinguishes finished work and refreshes before a follow-up plan', async t => {
  denyRequests(t);
  const context = workspace();
  for (const question of ["What's left in Workshop?", 'What have I finished?', 'What tasks are still open?', 'Show my remaining tasks']) {
    assert.ok(agendaRequest(question), question);
  }
  const agenda = await ask('What’s left in Workshop?', null, { context });
  assert.equal(agenda.items.length, 1);
  assert.match(agenda.text, /Draw the first sketch/);
  assert.doesNotMatch(agenda.text, /palette/);
  const done = await ask('What have I finished in Workshop?', agenda, { context });
  assert.match(done.text, /Pick a palette/);
  const plan = await ask(followUps(agenda)[0].question, agenda, { context });
  assert.equal(plan.minutes, 25);
  assert.equal(plan.items[0].minutes, 25);
  assert.match(plan.items[0].task, /Draw the first sketch/);
  context.spaces[2].tabs[0].tasks[0].done = true;
  const after = await ask('Fit those into 25 minutes', agenda, { context });
  assert.equal(after.count, 0);
  assert.equal(after.agenda, true);
  assert.equal((await ask('What have I finished?', after, { context })).count, 2);
});

test('agenda dates compare calendar days and respect the requested space', () => {
  const context = workspace();
  context.pageState.planDays = {
    '2026-03-07': { title: 'Old review' }, '2026-03-08': { title: 'Lab today' },
    '2026-03-09': { title: 'Read ahead' }, '2026-03-10': { title: 'Finished already', done: true },
  };
  const docs = [{
    tab: { category: 'schedule' }, category: 'schedule', spaceId: 'study', space: 'Study', title: 'Calendar', tabId: 'schedule',
  }];
  const now = new Date(2026, 2, 8, 23, 59);
  const query = text => pendingWork(text, context, docs, now).items.map(item => item.task);
  assert.deepEqual(query('My overdue tasks'), ['Old review']);
  assert.deepEqual(query("What's left in Study today?"), ['Lab today']);
  assert.deepEqual(query("What's left tomorrow?"), ['Read ahead']);
  assert.deepEqual(query('What have I finished in Workshop?'), []);
  assert.deepEqual(query('My schedule'), ['Lab today', 'Old review', 'Read ahead']);
});

test('time budgets always sum to the requested minutes and survive Canvas serialization', async t => {
  denyRequests(t);
  assert.equal(durationInMinutes('a 1.5-hour study plan'), 90);
  assert.equal(durationInMinutes('1440 minutes'), 1440);
  assert.equal(durationInMinutes('0 min'), -1);
  assert.equal(durationInMinutes('92 hours'), -1);
  assert.equal(durationInMinutes('0.2 minutes'), -1);
  for (const minutes of [1, 2, 3, 7, 19, 51, 92, 1440]) {
    const docs = [chemistry, train, other].map(item => ({ ...item, tabId: item.id, spaceId: 'study', space: 'Study' }));
    for (const group of [[docs[0]], docs, [...docs, ...docs, ...docs]]) {
      const result = timePlan(group, minutes);
      let total = 0;
      for (const step of result.items) {
        assert.ok(Number.isInteger(step.minutes) && step.minutes > 0);
        assert.equal(step.startMinute, total);
        total += step.minutes;
      }
      assert.equal(total, minutes);
      const saved = planTasks(planTasks(result.items));
      assert.equal(saved.reduce((sum, item) => sum + item.minutes, 0), minutes);
      assert.ok(saved.every(item => !item.done && item.tabId));
    }
  }
  assert.equal((await ask('Make a 0-minute plan for my Study notes')).kind, 'unavailable');
  const plan = await ask('Make a 30 minute plan for my Study notes');
  assert.equal(plan.minutes, 30);
  assert.deepEqual(plan.items.map(step => step.tabId), ['rates', 'stars']);
});

test('public references resolve by citation, preserve attribution and work offline without any provider', async t => {
  denyRequests(t);
  const offline = { browse: 'off' };
  const selected = await ask('Summarize the second source', compare(), offline);
  assert.deepEqual(selected.sources, [mars]);
  assert.ok(selected.citations.every(url => url === mars.url));
  assert.doesNotMatch(selected.text, /Earth/);
  const next = await ask('How many moons does it have?', selected, offline);
  assert.match(next.text, /two moons/);
  assert.equal(next.points.length, 1);
  const quiz = await ask('Quiz me on Mars', selected, { ...offline, workflow: 'study' });
  assert.equal(quiz.kind, 'study');
  assert.deepEqual(quiz.sources, [mars]);
  const result = await ask('Compare those two', compare(), offline);
  assert.deepEqual(result.sources, [earth, mars]);
  const partial = await ask('Compare it with Venus', selected, offline);
  assert.deepEqual(partial.sources, [mars]);
  assert.match(partial.caveat, /Venus/);
});

test('a comparative follow-up only sends the missing topic and never a previous prompt or workspace text', async t => {
  clearSourceCache();
  t.after(clearSourceCache);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, JSON.parse(options.body)]);
    const body = [{ type: 'source', source: mars }, { type: 'done' }].map(event => JSON.stringify(event) + '\n').join('');
    return new Response(body, { headers: { 'content-type': 'application/x-ndjson' } });
  });
  const result = referenceAnswer([earth], 'Earth', 'What is Earth?', 'Research');
  const comparison = await ask('Compare it with Mars', result);
  assert.deepEqual(comparison.pointTitles, ['Earth', 'Mars']);
  assert.deepEqual(requests, [['/api/orbit-sources', { query: 'Mars', kind: 'reference' }]]);
  const first = await ask('Summarize source 1', comparison);
  assert.deepEqual(first.sources, [earth]);
  const local = await ask('What do my Study notes say about catalysts?', comparison);
  await ask('Compare it with Venus', local);
  assert.equal(requests.length, 1);
});

test('a question missing from an excerpt can read just that cited article and keeps the request private', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, JSON.parse(options.body)]);
    return Response.json({ url: mars.url, title: mars.title, paragraphs: ['Mars has two polar ice caps.'] });
  });
  const result = await ask('Summarize source 2', compare());
  const answer = await ask('Does it have polar ice caps?', result);
  assert.match(answer.points[0], /two polar ice caps/);
  assert.deepEqual(answer.citations, [mars.url]);
  assert.deepEqual(calls, [['/api/orbit-reader', { url: mars.url }]]);
  const missing = await ask('Does it have any penguins?', answer);
  assert.equal(missing.kind, 'unavailable');
  assert.equal(calls.length, 1);
});

test('calendar answers count whole dates, even over leap years and changes of timezone offset', () => {
  const lookup = text => timeAnswer(text, new Date(2026, 11, 29, 22, 30));
  assert.equal(lookup('days until january 1').value, '3 days');
  assert.equal(lookup('how many days since december 28').value, '1 day ago');
  assert.equal(lookup('days between 2024-02-28 and 2024-03-01').value, '2 days');
  assert.equal(lookup('days between 2026-03-07 and 2026-03-09').value, '2 days');
  assert.equal(lookup('30 days from today').value, 'Thursday, January 28, 2027');
  assert.equal(lookup('1 week before 2027-01-01').value, 'Friday, December 25, 2026');
  assert.equal(lookup('next tuesday').value, 'Tuesday, January 5, 2027');
  assert.equal(lookup('what day is 31 december 2026').value, 'Thursday, December 31, 2026');
  assert.equal(lookup('what day will february 29 be').value, 'Tuesday, February 29, 2028');
  assert.equal(lookup("what's today's date").value, 'Tuesday, December 29, 2026');
  assert.equal(lookup('what day is it').value, 'Tuesday, December 29, 2026');
  assert.equal(lookup('how many days are left until january 1').value, '3 days');
  assert.equal(lookup('how many days are there until 2027-01-01').value, '3 days');
  assert.equal(lookup("what's 30 days from today").value, 'Thursday, January 28, 2027');
  assert.equal(lookup('what is the date 5 days from today').value, 'Sunday, January 3, 2027');
  assert.equal(lookup('what date is it 1 week before 2027-01-01').value, 'Friday, December 25, 2026');
  assert.equal(lookup('days until 2025-02-29'), undefined);
  assert.equal(lookup('days until june 31'), undefined);
  assert.equal(lookup('1 day ago today'), undefined);
});

test('date questions in the README return an instant answer through search', () => {
  for (const query of ["what's today's date", 'what’s today’s date', 'what is today’s date', 'what is the date 5 days from today']) {
    const answer = instantPreview(query).answer;
    assert.equal(answer?.kind, 'calendar', query);
    assert.ok(answer.value.length > 0, query);
  }
});

test('world clocks account for offset changes, day crossings and skipped or ambiguous local times', () => {
  const now = new Date('2026-01-01T12:30:00Z');
  const convert = term => timeAnswer(term, now);
  assert.match(convert('time in tokyo').value, /9:30 PM/);
  assert.match(convert('what time is it in austin').value, /6:30 AM/);
  assert.match(convert('14:00 in london to tokyo tomorrow').detail, /Jan 2, 2026/);
  assert.match(convert('3 pm in tokyo to chicago').value, /12:00 AM/);
  assert.match(convert('3 pm in tokyo to chicago on 2026-07-17').value, /1:00 AM/);
  assert.match(convert('2:30 am chicago to utc on 2026-03-08').value, /skipped/);
  assert.match(convert('1:30 am chicago to utc on 2026-11-01').value, /6:30 AM UTC or 7:30 AM UTC/);
  assert.match(convert('1 am Tokyo to Chicago'.toLowerCase()).detail, /Dec 31, 2025/);
  for (const invalid of ['time in atlantis', '13 pm utc to denver', '24:61 utc to denver', '9 london to chicago', '14:00 utc to utc on 2025-02-29']) {
    assert.equal(convert(invalid), undefined, invalid);
  }
});

test('discounts, percentage changes and dates appear first in search and remain local after previous research', async t => {
  denyRequests(t);
  for (const [query, expected] of [
    ['20% off $85', '$68.00'], ['20 percent off 60', '48'], ['25 is what percentage of 50?', '50%'],
    ['percentage change from 80 to 60', '-25%'], ['percent change from 80 to 100', '+25%'],
    ['How many days between March 3, 2027 and March 9, 2027?', '6 days'],
  ]) {
    const first = suggestions(query, workspace().spaces, []).groups[0].items[0];
    assert.equal(first.type, 'instant', query);
    assert.equal(first.title, expected);
    const answer = await ask(query, compare());
    assert.equal(answer.points[0].split('\n')[0], expected);
  }
  for (const invalid of ['110% off 25', 'what percent is 5 of 0', 'percent change from 0 to 3', '10% off <script>']) {
    assert.equal(instantPreview(invalid).answer, undefined);
  }
  assert.equal((await ask('What time is it in London?', compare())).instant, 'clock');
});

test('semantic dropdown results only consider the requested space and ignore canceled or exact searches', async t => {
  denyRequests(t);
  const { spaces } = workspace();
  const prompt = 'in:home is:note travel costs';
  const { request } = suggestions(prompt, spaces, []);
  assert.equal(request.kind, 'meaning');
  const controller = new AbortController();
  const rank = async (docs, query) => {
    assert.equal(query, 'travel costs');
    assert.deepEqual(docs.map(doc => doc.choice.tabId), ['trip']);
    return passages(docs[0].text).map(quote => ({ doc: docs[0], quote }));
  };
  const rows = await relatedTabs(request, spaces, rank, controller.signal);
  assert.equal(rows.length, 1);
  assert.match(rows[0].quote, /train fare/);
  assert.equal(rows[0].spaceId, 'home');
  assert.equal(suggestions('is:note train fare', spaces, []).request, undefined);
  assert.equal(suggestions('is:note "travel costs"', spaces, []).request, undefined);
  controller.abort();
  await assert.rejects(relatedTabs(request, spaces, rank, controller.signal), { name: 'AbortError' });
});

test('a budget change keeps the previous task order and scope while avoiding nested duration labels', async t => {
  denyRequests(t);
  assert.equal(durationInMinutes('1 hour and 5 minutes'), 65);
  assert.equal(durationInMinutes('1h 45m'), 105);
  assert.equal(durationInMinutes('half an hour'), 30);
  assert.equal(durationInMinutes('a one-hour plan'), 60);
  assert.equal(durationInMinutes('-15 minutes'), -1);
  const first = await ask('What do my Study notes say about catalysts?');
  const plan = await ask('Make a 20-minute plan from those', first);
  const resized = await ask(followUps(plan)[0].question, plan);
  assert.equal(resized.minutes, 15);
  assert.deepEqual(resized.items.map(item => item.action), plan.items.map(item => item.action));
  assert.deepEqual(resized.items.map(item => item.minutes), [5, 7, 3]);
  assert.ok(resized.items.every(item => item.task.match(/min · /g).length === 1));
  assert.match(resized.text, /activation energy/);
  const fromStudy = await ask('Make me a 30 minute Study plan');
  assert.equal(fromStudy.scope, 'Study');
  assert.doesNotMatch(fromStudy.text, /sketch|train fare/);
  assert.match((await ask('How much did I pay for the train fare?')).text, /\$45/);
});

test('a topic with several namesakes keeps the exact subject and avoids unrelated supporting claims', () => {
  const musician = { ...mars, id: 'wikipedia:12', url: 'https://en.wikipedia.org/?curid=12', title: 'Bruno Mars',
    excerpt: 'Bruno Mars is an American singer and record producer.' };
  const disambiguation = { ...mars, id: 'wikipedia:13', url: 'https://en.wikipedia.org/?curid=13', title: 'Mars (disambiguation)',
    excerpt: 'Mars may refer to numerous topics including the fourth planet.' };
  const answer = referenceAnswer([musician, disambiguation, mars], 'Mars', 'Mars', 'Research');
  assert.equal(answer.heading, 'Mars');
  assert.deepEqual(answer.sources, [mars]);
  assert.ok(answer.points.every(line => mars.excerpt.includes(line)));
  assert.doesNotMatch(answer.text, /Bruno|singer|disambiguation/);
});

test('count questions match the requested noun even deep in an article with other numbers', () => {
  const example = 'The park has three large (formerly separate) lakes in its eastern valley.';
  const doc = { title: 'The park', text: ['The trail around the lake is 23 miles long.',
    'The nearest lake is 50 metres deep.', ...Array.from({ length: 300 }, (_, i) => 'Hiking route number ' + i + '.'),
    example, 'For the lake survey, 42 people joined the field team.'].join('\n') };
  const answer = rankPassages([doc], 'How many lakes does it have?');
  assert.equal(answer.length, 1);
  assert.equal(answer[0].quote, example);
  assert.equal(rankPassages([doc], 'How deep is the lake?')[0].quote, 'The nearest lake is 50 metres deep.');
});

test('a dimension must match its quantity, even when the article gives other measurements in the same units', async t => {
  denyRequests(t);
  const excerpt = [
    'The tower is 340 metres (1,115 ft) tall.',
    'Its base is square, measuring 120 metres (394 ft) on each side.',
    'The pump has a 2.5 m diameter wheel.',
    'The lifts serve the first two floors of the tower.',
    'The tower is 17 kilometres from the city centre.',
  ].join(' ');
  const source = { ...mars, title: 'Radio tower', excerpt };
  const intro = referenceAnswer([source], source.title, source.title, 'Research');
  const options = { browse: 'off' };
  assert.match((await ask('How wide is it?', intro, options)).points[0], /120 metres/);
  assert.match((await ask('How tall is it?', intro, options)).points[0], /340 metres/);
  assert.equal((await ask('How deep is it?', intro, options)).kind, 'unavailable');
  assert.equal((await ask('How long is it?', intro, options)).kind, 'unavailable');
  assert.equal((await ask('How many floors does it have?', intro, options)).kind, 'unavailable');
  const pageScope = { tabId: page.id, spaceId: page.spaceId, url: page.url, selection: 'The reef is 230 kilometres long.' };
  const narrow = await ask('How deep is it?', null, { ...options, pageScope });
  assert.equal(narrow.kind, 'unavailable');
  assert.match(narrow.text, /selected text/);
});

test('age, diameter and orbit questions distinguish the subject from unrelated numbers', () => {
  const doc = { title: 'Planet', text: [
    'The mean height of land is about 797 m above sea level.',
    'The oldest dated rock is 4,100 million years old.',
    'The planet has storms reaching speeds of 160 km/h.',
    'Its diameter is 43 km longer here than at the poles.',
    'A nearby crater is 1,800 kilometres in diameter.',
    'The planet is orbited by one permanent natural satellite, the Moon.',
    'The planet formed about 4.5 billion years ago from gas and dust.',
    'The planet has an equatorial diameter of 12,756 km.',
  ].join(' ') };
  const fact = query => rankPassages([doc], query).filter(row => row.direct)[0]?.quote;
  assert.match(fact('How old is it?'), /4.5 billion/);
  assert.match(fact('How wide is it?'), /12,756 km/);
  assert.match(fact('How many moons does it have?'), /one permanent natural satellite/);
  assert.equal(fact('How deep is it?'), undefined);
  assert.equal(fact('How fast is it?'), undefined);
  assert.equal(fact('How high is it?'), undefined);
  doc.text += ' The orbital speed of the planet is 29.8 km/s.';
  assert.match(fact('How fast is it?'), /29.8 km/);
});

test('measurement questions separate the subject from the requested fact and skip private and ambiguous subjects', () => {
  assert.deepEqual(factTopic('How many moons does Mars have?'), { subject: 'Mars', focus: 'How many moons does it have' });
  assert.equal(factTopic('How far is Earth from the Sun?').subject, 'Earth');
  assert.equal(factTopic('How tall is the Eiffel Tower?').subject, 'the Eiffel Tower');
  assert.equal(factTopic('When was the Eiffel Tower built?').subject, 'the Eiffel Tower');
  for (const question of ['How tall is it?', 'How far is my home from Austin?', 'When was this created?', 'How old is https://example.org?']) {
    assert.equal(factTopic(question), undefined);
  }
});

test('a direct public measurement question verifies the quantity and cites the requested subject', async t => {
  clearSourceCache();
  t.after(clearSourceCache);
  const tower = { id: 'wikipedia:204', title: 'Eiffel Tower', url: 'https://en.wikipedia.org/?curid=204',
    excerpt: 'The Eiffel Tower is a wrought-iron landmark in Paris.' };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push([path, JSON.parse(options.body)]);
    if (path.endsWith('reader')) return Response.json({
      url: tower.url, title: tower.title,
      paragraphs: ['The tower is 330 metres (1,083 ft) tall and is in Paris.',
        'The tower was one of the first structures to surpass the 200-metre mark in height.',
        'A nearby building measures 80 metres.'],
    });
    return new Response([JSON.stringify({ type: 'source', source: tower }), '{"type":"done"}', ''].join('\n'),
      { headers: { 'content-type': 'application/x-ndjson' } });
  });
  const result = await ask('How tall is the Eiffel Tower?');
  assert.match(result.points[0], /330 metres/);
  assert.equal(result.points.length, 1);
  assert.deepEqual(result.citations, [tower.url]);
  assert.match(result.sources[0].excerpt, /330 metres/);
  assert.deepEqual(calls, [['/api/orbit-sources', { query: 'the Eiffel Tower', kind: 'reference' }], ['/api/orbit-reader', { url: tower.url }]]);
  const unknown = await ask('How many floors does it have?', result);
  assert.equal(unknown.kind, 'unavailable');
  const intro = referenceAnswer([tower], 'Eiffel Tower', 'Eiffel Tower', 'Research');
  const height = await ask('How tall is it?', intro);
  assert.match(height.points[0], /330 metres/);
  assert.deepEqual(height.citations, [tower.url]);
  assert.equal(calls.length, 2);
});
