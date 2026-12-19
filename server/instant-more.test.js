import test from 'node:test';
import assert from 'node:assert/strict';
import { extraInstant } from '../src/instant-extra.js';
import { instantPreview } from '../src/instant.js';
import { runWorkflow } from '../src/workflows.js';

test('number base conversion handles binary, octal, decimal and hexadecimal locally', () => {
  assert.deepEqual(extraInstant('1010 binary to decimal'), { kind: 'base', label: 'Number base', value: '10', detail: 'binary 1010 → decimal' });
  assert.equal(extraInstant('255 decimal to hex').value, '0xFF');
  assert.equal(extraInstant('FF hex to decimal').value, '255');
  assert.equal(extraInstant('0b1010 to decimal').value, '10');
  assert.equal(extraInstant('0xff to binary').value, '0b11111111');
  assert.equal(extraInstant('777 octal to decimal').value, '511');
  assert.equal(extraInstant('2 decimal to binary').value, '0b10');
  assert.equal(extraInstant('0 to hexadecimal').value, '0x0');
  assert.equal(extraInstant('convert 100000000 to hexadecimal').value, '0x5F5E100');
  assert.equal(extraInstant('377 octal to hex').value, '0xFF');
  assert.equal(extraInstant('102 binary to decimal'), null);
  assert.equal(extraInstant('29 binary to decimal'), null);
  assert.equal(extraInstant('G hex to decimal'), null);
  assert.equal(extraInstant('1'.repeat(65) + ' binary to decimal'), null);
});

test('Roman numeral conversion accepts canonical numerals only', () => {
  assert.deepEqual(extraInstant('XIV to number'), { kind: 'roman', label: 'Roman numerals', value: '14', detail: 'XIV = 14' });
  assert.equal(extraInstant('14 to roman numerals').value, 'XIV');
  assert.equal(extraInstant('2024 in roman numerals').value, 'MMXXIV');
  assert.equal(extraInstant('roman numeral for 2024').value, 'MMXXIV');
  assert.equal(extraInstant('convert IV to decimal').value, '4');
  assert.equal(extraInstant('roman numeral MCMXCIV').value, '1994');
  assert.equal(extraInstant('3888 to roman').value, 'MMMDCCCLXXXVIII');
  for (const invalid of ['IIII to number', 'VX to number', '0 to roman', '4000 to roman', 'XIV', 'roman numeral for 0', 'romans to number']) {
    assert.equal(extraInstant(invalid), null, invalid);
  }
});

test('element lookups cover names, symbols and atomic numbers offline', () => {
  assert.deepEqual(extraInstant('atomic number of gold'), { kind: 'element', label: 'Element', value: '79', detail: 'Au · Gold' });
  assert.equal(extraInstant('gold atomic number').value, '79');
  assert.equal(extraInstant('symbol for iron').value, 'Fe');
  assert.match(extraInstant('symbol for iron').detail, /Iron · atomic number 26/);
  assert.equal(extraInstant('element with atomic number 79').value, 'Gold');
  assert.equal(extraInstant('atomic number 79').value, 'Gold');
  assert.equal(extraInstant('element 6').value, 'Carbon');
  assert.equal(extraInstant('which element has symbol au').value, 'Gold');
  assert.equal(extraInstant('what element is fe').value, 'Iron');
  assert.equal(extraInstant('Au element').value, 'Gold');
  assert.equal(extraInstant('aluminum atomic number').value, '13');
  assert.equal(extraInstant('sulphur symbol').value, 'S');
  assert.equal(extraInstant('oganesson atomic number').value, '118');
  for (const invalid of ['unobtainium atomic number', 'element 0', 'element 119', 'symbol for water', 'atomic number of cheese']) {
    assert.equal(extraInstant(invalid), null, invalid);
  }
});

test('instant preview and research workflow use the new local answers', async () => {
  const preview = instantPreview('What is the atomic number of gold?');
  assert.equal(preview.answer.kind, 'element');
  assert.equal(preview.answer.value, '79');
  assert.equal(instantPreview('what is 14 in roman numerals?').answer.value, 'XIV');
  assert.equal(instantPreview('convert 1010 binary to decimal').answer.value, '10');
  assert.equal(instantPreview('what is the symbol for oxygen?').answer.value, 'O');
  assert.equal(instantPreview('what is my symbol for oxygen?').answer, undefined);

  const result = await runWorkflow('atomic number of gold', {
    workflow: 'research', context: { spaceId: 'home', tabId: 'today', spaces: [] }, signal: new AbortController().signal,
  });
  assert.equal(result.instant, 'element');
  assert.match(result.text, /79/);
  assert.match(result.text, /Gold/);
});
