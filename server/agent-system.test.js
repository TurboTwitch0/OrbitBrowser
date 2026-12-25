import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_MENU, AGENT_ORDER, AGENT_SYSTEM, agentFollowUps, agentSummary } from '../src/agent-system.js';
import { agentSystemPrompt } from '../src/turbo-agents.js';
import { chooseWorkflow } from '../src/intent.js';
import { factCheckClaims, analyzeData, critiqueText, presentationOutline, claimsFrom } from '../src/agent-tools.js';
import { planCoordinator, runCoordinator, updateCoordinatorStep } from '../src/agent-coordinator.js';
import { followUps } from '../src/follow-ups.js';

const emptyContext = { spaces: [{ id: 'home', label: 'Home', tabs: [] }], spaceId: 'home', tabId: 'today' };
const REQUIRED = ['research', 'compare', 'study', 'code', 'writer', 'planner', 'math', 'organizer',
  'factcheck', 'teacher', 'brainstorm', 'presentation', 'translator', 'dataanalyst', 'critic'];

test('the coordinated agents are complete and each one is distinct', () => {
  assert.deepEqual(AGENT_ORDER.slice(0, 15), REQUIRED);
  assert.equal(new Set(AGENT_ORDER).size, AGENT_ORDER.length);
  for (const id of REQUIRED) {
    const agent = AGENT_SYSTEM[id];
    assert.ok(agent, id + ' is defined');
    assert.ok(agent.tools.length >= 2, id + ' lists real tools');
    assert.ok(agent.input.length > 10 && agent.output.length > 10, id + ' states input and output');
    assert.ok(agent.instruction.length > 30, id + ' has its own instructions');
    assert.ok(agent.followUps.length >= 3, id + ' has follow-ups');
    const prompt = agentSystemPrompt(id);
    assert.ok(prompt && prompt.includes(agent.instruction), id + ' passes its own instruction to the model');
    for (const choice of agent.followUps) {
      assert.ok(choice.question.length > 5 && choice.workflow, id + ' follow-up is actionable');
    }
    assert.match(agentSummary(id), new RegExp(agent.name));
  }
  // Distinct instructions: no two agents share the same guidance text.
  const instructions = REQUIRED.map(id => AGENT_SYSTEM[id].instruction);
  assert.equal(new Set(instructions).size, instructions.length);
  const menuNames = AGENT_MENU.map(agent => agent.name);
  assert.deepEqual(menuNames.slice(0, 15), REQUIRED.map(id => AGENT_SYSTEM[id].name));
});

test('each agent selects its own workflow, including the new ones', () => {
  const cases = {
    organizer: 'organize', dataanalyst: 'analyze', translator: 'translate', factcheck: 'factcheck',
    presentation: 'presentation', critic: 'critique', brainstorm: 'brainstorm', teacher: 'teach',
    research: 'research', compare: 'research', writer: 'write', math: 'math', study: 'study',
    code: 'code', planner: 'tabs', summarize: 'summarize', tabs: 'tabs',
  };
  for (const [id, workflow] of Object.entries(cases)) {
    assert.equal(chooseWorkflow('a request for this agent', id, emptyContext), workflow, id);
  }
  assert.equal(chooseWorkflow('Organize my Study space', 'organizer', emptyContext), 'tabs');
  assert.equal(chooseWorkflow('Translate hello into Spanish', 'auto', emptyContext), 'translate');
  assert.equal(chooseWorkflow('Create a presentation about the sea', 'auto', emptyContext), 'presentation');
});

test('coordinator plans the research, compare, fact-check and presentation chain', () => {
  const plan = planCoordinator('Research renewable energy, compare the options, fact-check the findings, and create a presentation outline.');
  assert.deepEqual(plan.map(step => step.kind), ['research', 'compare', 'factcheck', 'presentation']);
  assert.equal(plan[0].topic, 'renewable energy');
  assert.equal(plan[1].question, 'Compare those two');
  assert.equal(plan[2].question, 'Fact-check those findings');
  assert.match(plan[3].question, /presentation outline/i);
  // Single-action requests stay single.
  assert.equal(planCoordinator('Fact-check these findings'), null);
  assert.equal(planCoordinator('Create a presentation outline'), null);
});

test('coordinator runs real steps, reports status and reuses collected sources', async () => {
  const plan = planCoordinator('Research renewable energy, compare the options, fact-check the findings, and create a presentation outline.');
  const sources = [
    { id: 'wikipedia:1', title: 'Renewable energy', url: 'https://en.wikipedia.org/?curid=1',
      excerpt: 'Renewable energy comes from natural sources that replenish themselves. Solar power uses sunlight to make electricity.' },
    { id: 'wikipedia:2', title: 'Wind power', url: 'https://en.wikipedia.org/?curid=2',
      excerpt: 'Wind power uses moving air to turn turbines. Wind turbines convert kinetic energy into electrical energy.' },
  ];
  const calls = [];
  const events = [];
  const result = await runCoordinator(plan, {
    context: emptyContext, signal: new AbortController().signal, onStepEvent: event => events.push(event),
    runWorkflow: async (question, { workflow }) => {
      calls.push({ question, workflow });
      if (workflow === 'research') {
        return { kind: 'reference', query: 'Renewable energy', heading: 'Renewable energy', agent: 'browser', label: 'Research',
          points: ['Solar power uses sunlight to make electricity.', 'Wind power uses moving air to turn turbines.'], sources, text: 'Renewable energy uses natural sources.' };
      }
      throw new Error('unexpected workflow: ' + question);
    },
  });
  assert.deepEqual(calls.map(call => call.question), ['Research renewable energy', 'Compare those two'],
    'later steps use the collected sources and do not look up the web again');
  assert.equal(result.coordinator.steps.length, 4);
  assert.ok(result.coordinator.steps.every(step => step.status === 'done'));
  assert.deepEqual(result.coordinator.steps.map(step => step.agent), ['Research', 'Compare', 'FactCheck', 'Presentation']);
  assert.equal(result.coordinator.sourceCount, 2);
  assert.equal(result.coordinator.failed, 0);
  const factStep = result.coordinator.steps[2];
  assert.ok(factStep.sourceCount >= 1);
  assert.match(factStep.heading, /Fact check/i);
  const slideStep = result.coordinator.steps[3];
  assert.match(slideStep.heading, /Presentation outline/i);
  assert.match(result.coordinator.plan, /Fact-check/);
  assert.ok(events.filter(event => event.type === 'step-start').length === 4);
  assert.ok(events.some(event => event.type === 'step-end' && event.agent === 'FactCheck'));
});

test('a step with no evidence fails honestly and the plan says why', async () => {
  const plan = planCoordinator('Research renewable energy and fact-check the findings');
  assert.deepEqual(plan.map(step => step.kind), ['research', 'factcheck']);
  const result = await runCoordinator(plan, {
    context: emptyContext, signal: new AbortController().signal,
    runWorkflow: async question => question.startsWith('Research')
      ? { kind: 'reference', query: 'Renewable energy', heading: 'Renewable energy', points: [], sources: [], text: 'No sources were returned.', agent: 'browser', label: 'Research' }
      : { kind: 'unavailable', label: 'FactCheck', text: 'This must not run without evidence.', sources: [] },
  });
  assert.equal(result.coordinator.steps[0].status, 'done');
  assert.equal(result.coordinator.steps[1].status, 'failed');
  assert.match(result.coordinator.steps[1].error, /FactCheck needs cited sources/i);
  assert.equal(result.coordinator.failed, 1);
  assert.match(result.coordinator.note, /1 of 2 steps could not finish/);
});

test('editing one intermediate result updates the saved plan text', async () => {
  const plan = planCoordinator('Research renewable energy, compare the options, fact-check the findings, and create a presentation outline.');
  const sources = [{ id: 'wikipedia:1', title: 'Renewable energy', url: 'https://en.wikipedia.org/?curid=1',
    excerpt: 'Solar power uses sunlight to make electricity.' }];
  const result = await runCoordinator(plan, {
    context: emptyContext, signal: new AbortController().signal,
    runWorkflow: async () => ({ kind: 'reference', query: 'Renewable energy', heading: 'Renewable energy',
      points: ['Solar power uses sunlight to make electricity.'], sources, text: 'Overview.', agent: 'browser', label: 'Research' }),
  });
  const edited = updateCoordinatorStep(result, 0, 'My own checked notes on renewable energy.');
  assert.equal(edited.coordinator.steps[0].edited, true);
  assert.match(edited.coordinator.plan, /My own checked notes/);
  assert.notEqual(edited.coordinator, result.coordinator);
  assert.equal(updateCoordinatorStep(result, 9, 'x'), result);
  assert.equal(updateCoordinatorStep(result, 0, '   '), result);
});

test('fact check marks supported, unclear and unsupported claims from real sources only', () => {
  const sources = [{ title: 'Solar power', url: 'https://en.wikipedia.org/?curid=7',
    excerpt: 'Solar power uses sunlight to make electricity. Wind power uses moving air to turn turbines.' }];
  const checked = factCheckClaims([
    'Solar power uses sunlight to make electricity.',
    'Wind power uses 99 hidden turbines.',
    'Bananas grow in cold mountain lakes during winter.',
  ], sources, { topic: 'Power' });
  assert.deepEqual(checked.factcheck.rows.map(row => row.verdict), ['supported', 'unclear', 'unsupported']);
  assert.match(checked.factcheck.summary, /1 supported, 1 unclear, 1 not found/);
  assert.match(checked.caveat, /shared wording match is not a proof/i);
  const empty = factCheckClaims(['Solar power uses sunlight.'], []);
  assert.match(empty.error, /needs cited sources/i);
  assert.match(factCheckClaims([], sources).error, /no claims/i);
  assert.deepEqual(claimsFrom({ points: ['A point long enough to check.'] }), ['A point long enough to check.']);
});

test('data analysis computes real statistics and refuses non-numeric data', () => {
  const csv = analyzeData('city,rain\nA,3\nB,7\nC,11');
  assert.equal(csv.analysis.rows, 3);
  const rain = csv.analysis.results.find(column => column.name === 'rain');
  assert.equal(rain.count, 3);
  assert.equal(rain.mean, 7);
  assert.equal(rain.median, 7);
  assert.equal(rain.min, 3);
  assert.equal(rain.max, 11);
  assert.match(csv.caveat, /city/);
  const list = analyzeData('2, 4, 6, 8');
  assert.equal(list.analysis.results[0].mean, 5);
  assert.equal(list.analysis.results[0].count, 4);
  assert.match(analyzeData('red, green, blue').error, /at least two numbers/i);
  assert.match(analyzeData('').error, /Paste CSV/i);
  assert.match(analyzeData('a,b\n1,2', { column: 'missing' }).error, /Column “missing” is not in this data/);
});

test('critique reports counted problems with an exact quote', () => {
  const review = critiqueText('The report was written by the team. It was very really quite good. This is a very long sentence that keeps going and going without a full stop in the middle of it because the writer did not check the length before sending it to the reader today.');
  assert.equal(review.critique.words > 20, true);
  assert.ok(review.points[0].includes('words'));
  assert.ok(review.points.some(point => /active voice/i.test(point)));
  assert.ok(review.points.some(point => /filler/i.test(point)));
  assert.match(review.caveat, /counted patterns/i);
  assert.match(critiqueText('Too short.').error, /too short/i);
});

test('presentation outlines use supplied points and mark missing ones as gaps', () => {
  const empty = presentationOutline({ topic: 'Tidal power' });
  assert.ok(empty.presentation.gaps);
  assert.match(empty.caveat, /need a real fact/);
  assert.ok(empty.presentation.slides.some(slide => slide.bullets.includes('[Add a verified point here]')));
  const filled = presentationOutline({
    topic: 'Tidal power',
    points: ['Tidal power uses the rise and fall of tides to make electricity.', 'Tidal range depends on the Moon and the Sun.'],
    sources: [{ title: 'Tidal power', url: 'https://en.wikipedia.org/?curid=9' }],
  });
  assert.equal(filled.presentation.gaps, true, 'two points still leave gaps');
  assert.ok(filled.presentation.slides.some(slide => /rise and fall of tides/.test(slide.bullets.join(' '))));
  assert.ok(filled.presentation.slides.some(slide => /Tidal power/.test(slide.title) && slide.number === 1));
  assert.ok(filled.presentation.slides.every((slide, index) => slide.number === index + 1));
});

test('follow-ups stay useful for a plan and for each new agent', () => {
  const plan = followUps({ coordinator: { topic: 'Renewable energy', steps: [
    { kind: 'research', agent: 'Research', label: 'Research', status: 'done', workflow: 'research', question: 'Research renewable energy' },
    { kind: 'factcheck', agent: 'FactCheck', label: 'Fact-check', status: 'failed', workflow: 'factcheck', question: 'Fact-check those findings' },
  ] } });
  assert.ok(plan.length >= 3);
  assert.ok(plan.some(choice => choice.workflow === 'presentation'));
  assert.ok(plan.some(choice => choice.workflow === 'organize'));
  assert.ok(plan.some(choice => /Quiz me on Renewable energy/.test(choice.question)));
  assert.ok(plan.some(choice => /Retry the failed step/.test(choice.question)));
  for (const id of REQUIRED) {
    const choices = agentFollowUps(id);
    assert.ok(choices.length >= 3, id + ' offers follow-ups');
    assert.equal(new Set(choices.map(choice => choice.question)).size, choices.length, id + ' follow-ups are distinct');
  }
  assert.ok(followUps({ agent: 'dataanalyst', heading: 'Data summary · rain' }).length >= 3);
  assert.ok(agentSummary('critic').includes('Critic'));
});
