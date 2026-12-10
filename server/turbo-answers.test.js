import assert from 'node:assert/strict';
import test from 'node:test';
import { bestReferencePassage } from '../src/turbo-search.js';
import { answerTurboCalculation } from '../src/turbo-tools.js';

const eclipse = {
  title: 'Lunar eclipse',
  excerpt: 'A lunar eclipse occurs when Earth blocks sunlight from reaching the Moon. Lunar eclipses are visible over a large part of Earth.',
};

test('source answers quote a relevant sentence from the selected article', () => {
  const reference = bestReferencePassage('Why do lunar eclipses happen?', 'lunar eclipses', [eclipse]);
  assert.equal(reference.source, eclipse);
  assert.equal(reference.quote, 'A lunar eclipse occurs when Earth blocks sunlight from reaching the Moon.');
});

test('a definition can use a Wikipedia lead that ends with invisible markup characters', () => {
  const lead = 'A lunar eclipse is an astronomical event that occurs when the Moon moves through Earth’s shadow.';
  const source = { title: 'Lunar eclipse', excerpt: `${lead}\u200d\u200d Lunar eclipses are visible during eclipse season.` };
  assert.equal(bestReferencePassage('What is a lunar eclipse?', 'lunar eclipse', [source]).quote, lead);
});

test('source answers use the prior topic for follow-ups and omit unrelated excerpts', () => {
  const moon = { title: 'Moon landing', excerpt: 'The first crewed Moon landing happened on July 20, 1969.' };
  assert.equal(bestReferencePassage('When did it happen?', 'Moon landing', [moon, eclipse]).source, moon);
  assert.equal(bestReferencePassage('When did it happen?', 'lunar eclipse', [eclipse]), null);
  assert.equal(bestReferencePassage('What do bees eat?', 'bees', [eclipse]), null);
});

test('only explicit bounded arithmetic is answered by the calculator in chat', () => {
  assert.match(answerTurboCalculation('What is 12 × 7?'), /84/);
  assert.match(answerTurboCalculation('Please calculate (7 − 1) ÷ 2.'), /3/);
  for (const text of ['Explain what 12 × 7 means', 'What is 45%?', 'What is 2+2? Explain.', 'What is 1/0?', '12*7']) {
    assert.equal(answerTurboCalculation(text), null, text);
  }
});
