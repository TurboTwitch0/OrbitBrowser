import test from 'node:test';
import assert from 'node:assert/strict';
import { choiceKey, hasChoices, multipleChoice } from '../src/exam.js';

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
