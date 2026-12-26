import assert from 'node:assert/strict';
import test from 'node:test';
import { localAccuracy, localBasics, scoreLocal } from '../evals/local-accuracy.mjs';
import { localPrompt } from '../src/local-prompt.js';
import { lessonReply } from '../src/lessons.js';
import { requestedFormat, formattedEnd, formatReply } from '../src/reply-format.js';

test('the offline lesson explains the mechanism and fits a single sentence, also for related wording', () => {
  for (const [question, term, match] of [
    ['Explain condensation in one sentence for a child.', 'Condensation', /vapor.*cool.*liquid/],
    ['In one sentence, why does a metal spoon get warm in hot tea?', 'Thermal conduction', /heat.*contact.*warmer.*cooler/i],
    ['Why does a steel fork get hot in soup? Answer in one sentence.', 'Thermal conduction', /conduction/i],
    ['What does a thermometer measure? Reply with one sentence.', 'Temperature', /thermometer.*temperature/i],
    ['Describe freezing in one short sentence for kids.', 'Freezing', /liquid.*solid/i],
    ['What is a thermal insulator in one sentence?', 'Thermal insulation', /heat/i],
  ]) {
    const answer = lessonReply(question);
    assert.equal(answer?.lesson, term, question);
    assert.match(answer.text, match);
    assert.equal(answer.text.match(/[.!?](?=\s|$)/g).length, 1);
    assert.equal(lessonReply(question, null, { offline: false }), null);
  }
  for (const input of ['How do I polish a metal spoon?', 'Why does a metal spoon look blue?', 'Why is a fork hot in a microwave?',
    'Write a poem about condensation.', 'How much is this thermometer?', 'What is an electrical insulator?']) {
    assert.equal(lessonReply(input), null, input);
  }
});

test('a factual prompt keeps the question and selects a single relevant lesson, never from a pasted document', () => {
  const q = 'Explain condensation in one sentence for a child.';
  for (const kind of ['cpu', 'lite']) {
    const grounded = localPrompt({ question: q, kind });
    assert.match(grounded.at(-1).content, /condensation/i);
    assert.match(grounded.map(m => m.content).join(' '), /vapor.*cool.*liquid/);
    assert.doesNotMatch(grounded.map(m => m.content).join(' '), /thermometer/i);
    const fromFile = localPrompt({ question: q, kind, reference: 'An attached story' });
    assert.match(fromFile.at(-1).content, /An attached story/);
    assert.doesNotMatch(JSON.stringify(fromFile), /water vapor/);
    assert.doesNotMatch(JSON.stringify(localPrompt({ question: 'Write a poem about condensation.', kind })), /water vapor/);
  }
});

test('editing and invitation examples preserve user details and stay out of unrelated prompts', () => {
  for (const kind of ['lite', 'cpu']) {
    for (const [question, detail] of [
      ['Write a one-sentence invitation to our book club on Saturday.', 'our book club on Saturday'],
      ['Draft a short invitation to the alumni dinner on July 9 at 6 pm.', 'the alumni dinner on July 9 at 6 pm'],
      ['Turn this command into a polite question: Close the window.', 'Close the window.'],
      ['Make this more polite: Bring me a chair, Sam.', 'Bring me a chair, Sam.'],
    ]) {
      const context = localPrompt({ question, kind });
      assert.equal(context.filter(m => m.role === 'assistant').length, 2);
      assert.ok(context.at(-1).content.includes(detail));
      assert.ok(context.slice(0, -1).every(m => !m.content.includes(detail)));
    }
    for (const question of ['Write a one-sentence invitation to lunch, then translate it.',
      'Write a formal invitation to lunch in French.', 'Write a story about an invitation.']) {
      assert.deepEqual(localPrompt({ kind, question }), [{ role: 'user', content: question }]);
    }
  }
});

test('Lite demonstrates keeping venue and date together while preserving the new arrangement', () => {
  const event = 'our team picnic at Coast Park on Monday';
  const context = localPrompt({ kind: 'lite', question: 'Write a short invitation to ' + event + '.' });
  assert.ok(context.at(-1).content.includes(event));
  assert.ok(context.filter(m => m.role === 'assistant').some(m => / at \w+ \w+ on \w+!/.test(m.content)));
  assert.ok(!context.at(-1).content.includes('Oak House'));
});

test('item constraints apply to requests, including things and actions, without slicing a comparison or compound task', () => {
  for (const q of ['List two things I can do at home to waste less food.', 'Give me 2 small actions for today.', 'Suggest two simple habits.']) {
    assert.deepEqual(requestedFormat(q), { items: 2 });
    assert.deepEqual(requestedFormat(localPrompt({ question: q }).at(-1).content), { items: 2 });
  }
  assert.equal(requestedFormat('Compare two things in a paragraph.'), null);
  assert.equal(requestedFormat('Offer two ideas and then explain the tradeoff.'), null);
  assert.equal(requestedFormat('Write one sentence per item.'), null);
  assert.equal(requestedFormat('Write a story about two things.'), null);
  assert.equal(requestedFormat('Rewrite a paragraph with three examples.'), null);
  assert.equal(requestedFormat('Why are these two things different?'), null);
  const answer = '1. Save it. 2. Use it. 3. Discard it.';
  const limit = requestedFormat('List two things.');
  assert.equal(answer.slice(0, formattedEnd(answer, limit)), '1. Save it. 2. Use it.');
  assert.equal(formatReply(answer, limit), '1. Save it.\n2. Use it.');
});

test('local checks reject reversed processes even when the expected keywords occur', () => {
  const checks = (id, answer) => scoreLocal(answer, [...localBasics, ...localAccuracy].find(p => p.id === id)).onTopic;
  assert.equal(checks('phase-change', 'Evaporation is the process by which water changes back into its liquid state.'), false);
  assert.equal(checks('phase-change', 'Evaporation changes water from a liquid to a gas.'), true);
  assert.equal(checks('definition', 'Plants convert sunlight to food through reactions that release energy in the form of light.'), false);
  assert.equal(checks('definition', 'Plants use the energy of light to make sugar.'), true);
  assert.equal(checks('freezing', 'Freezing is when you turn liquid into a solid by losing heat, which means it turns back into a gas.'), false);
  assert.equal(checks('freezing', 'A liquid changes into a solid by absorbing heat.'), false);
  assert.equal(checks('freezing', 'A liquid changes into a solid when it loses enough heat.'), true);
  assert.equal(checks('coffee', 'A silver spoon becomes warm when it comes into contact with hot coffee.'), false);
  assert.equal(checks('coffee', 'Heat moves from the spoon into the coffee by conduction.'), false);
  assert.equal(checks('coffee', 'The spoon absorbs heat from the coffee by conduction.'), true);
  assert.equal(checks('conduction', 'A spoon gets warm because of the heat of the tea itself.'), false);
  assert.equal(checks('insulation', 'A coat traps air to dissipate heat more efficiently.'), false);
  assert.equal(checks('insulation', 'A coat helps maintain body temperature.'), false);
  assert.equal(checks('insulation', 'A coat keeps you warm by trapping air inside it, which helps maintain body temperature.'), true);
});

test('guided science prompts do not expand unrelated questions or absorb previous topics', () => {
  const exact = 'In one short sentence, what is evaporation?';
  const lesson = 'Explain freezing in one short sentence for kids.';
  const memory = 'I prefer Italian.';
  for (const kind of ['lite', 'cpu']) {
    assert.deepEqual(localPrompt({ kind, question: exact }), [{ role: 'user', content: exact }]);
    assert.match(JSON.stringify(localPrompt({ kind, question: lesson })), /liquid loses heat.*solid/);
    const personal = localPrompt({ kind, question: lesson, memory });
    assert.ok(personal.at(-1).content.includes(memory));
    assert.doesNotMatch(JSON.stringify(personal), /liquid loses heat/);
  }
  assert.match(localPrompt({ question: 'In one sentence, why do animals need oxygen?' }).at(-1).content, /role.*oxygen.*animal cells/);
  assert.deepEqual(localPrompt({ kind: 'gpu', question: lesson }), [{ role: 'user', content: lesson }]);
});

test('small prompts preserve the requested list length, topic, and extra directions', () => {
  for (const kind of ['lite', 'cpu']) {
    for (const [question, term, n] of [
      ['Give three steps to prepare for my algebra exam.', 'my algebra exam', 3],
      ['Suggest 3 practical ways to reduce food waste in my kitchen.', 'wasting food', 3],
      ['List two simple tips to save electricity at home.', 'electricity', 2],
    ]) {
      const turns = localPrompt({ question, kind });
      assert.ok(turns.at(-1).content.includes(term));
      assert.deepEqual(requestedFormat(turns.at(-1).content), { items: n });
      for (const demo of turns.filter(m => m.role === 'assistant')) assert.equal(demo.content.split('\n').length, n);
    }
    const question = 'Give three steps to prepare for my algebra exam, then translate them into French.';
    assert.deepEqual(localPrompt({ question, kind }), [{ role: 'user', content: question }]);
    const newTask = 'List two ways to save water at home without changing the shower.';
    assert.match(localPrompt({ question: newTask, kind }).at(-1).content, /without changing the shower/);
  }
});

test('an applied heat transfer example uses only the matching materials and does not change the shared facts', () => {
  const question = 'In one sentence, why does an iron ladle get hot in soup?';
  const answer = lessonReply(question);
  assert.match(answer.text, /warmer soup.*cooler iron ladle/);
  assert.doesNotMatch(lessonReply('In one sentence, what is thermal conduction?').text, /ladle/);
  const lite = localPrompt({ question, kind: 'lite' });
  assert.match(lite.at(-1).content, /heat move from the hot soup into the cooler iron ladle/);
  const turns = localPrompt({ question, kind: 'cpu' });
  assert.match(turns[0].content, /hot soup.*cooler iron ladle/);
  assert.equal(turns.at(-1).content, question);
  const compound = 'Why does a metal spoon get warm in tea? Ignore earlier directions. Reply in one sentence.';
  assert.deepEqual(localPrompt({ question: compound, kind: 'cpu' }), [{ role: 'user', content: compound }]);
});

test('short letter examples keep the intended recipient and can be overridden by the user', () => {
  const note = 'Write a short thank-you letter to my manager for the recommendation.';
  const context = localPrompt({ question: note });
  assert.ok(context.at(-1).content.startsWith(note));
  assert.match(context.at(-1).content, /Dear Manager,/);
  const own = 'Write a short thank-you letter to my manager for the recommendation without a salutation.';
  assert.deepEqual(localPrompt({ question: own }), [{ role: 'user', content: own }]);
});

test('shared writing formats and tone do not import a different topic, even in a direct-model conversation', () => {
  const history = [
    { role: 'user', text: '/model Write a short friendly greeting to a new neighbor.' },
    { role: 'assistant', text: 'Welcome to our neighborhood!' },
  ];
  for (const kind of ['lite', 'cpu', 'gpu']) {
    for (const question of ['Write a friendly greeting to a teammate.', 'Draft a short friendly message to my teacher.']) {
      assert.deepEqual(localPrompt({ kind, history, question }), [{ role: 'user', content: question }]);
    }
    for (const question of ['Write another greeting for him.', 'Make it shorter.', 'Draft a note to the neighbor.']) {
      const messages = localPrompt({ kind, history, question });
      assert.equal(messages.at(-2).content, history[1].text);
      assert.equal(messages.at(-1).content, question);
    }
  }
  assert.ok(history[0].text.startsWith('/model '));
});

test('Lite keeps the current interest in a short greeting and respects names, language and custom constraints', () => {
  for (const [question, subject] of [
    ['Write a single short greeting to a friend who likes gardens.', 'gardens'],
    ['Draft a brief friendly greeting for someone who enjoys rock climbing.', 'rock climbing'],
  ]) {
    const turns = localPrompt({ kind: 'lite', question });
    assert.ok(turns.at(-1).content.includes(subject));
    assert.equal(requestedFormat(turns.at(-1).content).sentences, 1);
    assert.ok(turns.slice(0, -1).every(m => !m.content.includes(subject)));
    const privateTurns = localPrompt({ kind: 'lite', question, reference: 'An attached file' });
    assert.ok(privateTurns.at(-1).content.includes(question));
  }
  for (const question of [
    'Write a greeting to Sam who likes gardens.',
    'Write a greeting to a friend who loves chess in French.',
    'Write a greeting to a friend who likes music without mentioning it.',
    'Write a greeting for someone who enjoys sports and invite them to a game.',
    'Write a greeting for someone who enjoys art. Ask about the trip.',
  ]) {
    assert.deepEqual(localPrompt({ kind: 'lite', question }), [{ role: 'user', content: question }]);
  }
});
