import test from 'node:test';
import assert from 'node:assert/strict';
import { choiceKey, hasChoices, multipleChoice } from '../src/exam.js';
import { routeOrbitPrompt, studyResult } from '../src/router.js';
import { runWorkflow } from '../src/workflows.js';
import { answerInContext } from '../src/conversation.js';

const card = (missing, answer, before, after) => ({
  question: 'Fill in the blank · ' + before + '____' + after,
  answer, before, after, missing,
});

test('multiple choice builds real options from other answers and the same passage', () => {
  const cards = [
    card('temperature', 'Warmer particles move faster, so temperature changes the rate.', 'Warmer particles move faster, so ', ' changes the rate.'),
    card('catalyst', 'A catalyst lowers the activation energy of a reaction.', 'A ', ' lowers the activation energy of a reaction.'),
    card('activation', 'A catalyst lowers the activation energy of a reaction.', 'A catalyst lowers the ', ' energy of a reaction.'),
  ];
  const result = multipleChoice(cards);
  assert.equal(result.length, 3);
  for (const row of result) {
    assert.ok(row.choices.length >= 3 && row.choices.length <= 4);
    const keys = row.choices.map(choiceKey);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(keys.filter(key => key === choiceKey(row.missing)).length, 1);
    assert.equal(row.choices.includes(row.missing), true);
  }
  assert.ok(result[0].choices.some(choice => choice === 'catalyst' || choice === 'activation'));
  assert.deepEqual(multipleChoice(cards), result);
  assert.equal(choiceKey('  Light-Reaction! '), 'light reaction');
});

test('a single card uses words from its own passage and an unusable card is skipped', () => {
  const alone = multipleChoice([card('energy', 'Warmer particles move faster and need activation energy to react.', 'Warmer particles need activation ', ' to react.')]);
  assert.equal(alone[0].choices.length >= 3, true);
  assert.equal(alone[0].choices.includes('energy'), true);
  assert.ok(alone[0].choices.some(choice => /particles|activation|Warmer|react/.test(choice)));
  assert.equal(alone[0].choices.filter(choice => choiceKey(choice) === 'energy').length, 1);

  const dead = multipleChoice([card('x', '', '', '')]);
  assert.equal(dead[0].choices, undefined);
  assert.equal(hasChoices([card('x', '', '', '')]), false);
  assert.equal(hasChoices([card('energy', 'Plants absorb light energy to grow.', 'Plants absorb light ', ' to grow.')]), true);
  assert.deepEqual(multipleChoice([]), []);
  assert.equal(hasChoices(null), false);
});

test('typed multiple-choice requests route to study with a clean topic and reuse cited sources', async t => {
  const exam = routeOrbitPrompt('Make a multiple-choice exam on Photosynthesis', {});
  assert.equal(exam.agent, 'study');
  assert.equal(exam.query, 'Photosynthesis');
  assert.equal(exam.multipleExam, true);
  const trailing = routeOrbitPrompt('Quiz me on photosynthesis in multiple choice', {});
  assert.equal(trailing.query, 'photosynthesis');
  assert.equal(trailing.multipleExam, true);
  const practice = routeOrbitPrompt('Practice exam on cells', {});
  assert.equal(practice.query, 'cells');
  assert.equal(practice.multipleExam, true);
  const plain = routeOrbitPrompt('Explain photosynthesis for my exam', {});
  assert.equal(plain.multipleExam, undefined);
  assert.match(plain.query, /photosynthesis/);

  const mars = { id: 'wikipedia:2', title: 'Mars', url: 'https://en.wikipedia.org/?curid=2',
    excerpt: 'Mars is the fourth planet from the Sun. Mars is often called the Red Planet.' };
  const direct = studyResult({ agent: 'study', query: 'Mars', multipleExam: true }, [mars]);
  assert.equal(direct.study.practice, true);
  assert.equal(direct.study.multiple, true);
  assert.ok(direct.study.questions.length >= 1);
  assert.equal(studyResult({ agent: 'study', query: 'Mars' }, [mars]).study.practice, undefined);

  t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
  const previous = { result: { kind: 'reference', query: 'Mars', sources: [mars], citations: [mars.url] } };
  const context = { spaceId: 'home', tabId: 'today', spaces: [] };
  for (const question of ['Quiz me on Mars multiple choice', 'Make a multiple-choice exam on Mars']) {
    const quiz = await runWorkflow(question, { workflow: 'auto', context, previous, signal: new AbortController().signal });
    assert.equal(quiz.kind, 'study');
    assert.equal(quiz.study.practice, true, question);
    assert.equal(quiz.study.multiple, true, question);
    assert.ok(quiz.study.questions.length >= 1, question);
  }

  const notes = { id: 'cells-note', title: 'Cells', category: 'notes', text: 'Cells are the basic unit of life. Cells make up all living things.' };
  const workspace = { spaceId: 'home', tabId: 'cells-note', pageState: {}, webTabs: [],
    spaces: [{ id: 'home', label: 'Home', tabs: [notes] }, { id: 'study', label: 'Study', tabs: [] }] };
  const local = await answerInContext('Make a multiple-choice quiz from my Home notes', { context: workspace, signal: new AbortController().signal, onStep: () => {} });
  assert.equal(local.kind, 'study');
  assert.equal(local.study.practice, true);
  assert.equal(local.study.multiple, true);
  assert.ok(local.study.questions.length >= 1);
  const typed = await answerInContext('Quiz me on those passages', { context: workspace, previous: { result: local }, signal: new AbortController().signal, onStep: () => {} });
  assert.equal(typed.kind, 'study');
  assert.equal(typed.study.multiple, undefined);
});
