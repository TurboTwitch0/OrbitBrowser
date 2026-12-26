import test from 'node:test';
import assert from 'node:assert/strict';
import { arithmeticRequest, isFormula } from '../src/arithmetic.js';
import { billMath } from '../src/bill.js';
import { fractionAnswer } from '../src/fractions.js';
import { elapsedTime, statistics, shapeMath } from '../src/applied-math.js';
import { mathReply, solveAdvancedMath, solveQuadratic, solveSystem } from '../src/math-reason.js';
import { solveMath } from '../src/math-solver.js';
import { instantPreview } from '../src/instant.js';
import { runWorkflow, chooseWorkflow, followUps } from '../src/workflows.js';

test('arithmetic understands operating order and complete sequences of commands', () => {
  const cases = [
    ['12 minus 2 times five', 2], ['What is two thirds of 33?', 22],
    ['Divide forty-eight by six, then triple it, then subtract 2.', 22],
    ['Subtract -4 from -3', 1], ['What is half of fifty-two?', 26],
    ['What is 5 squared plus 3 cubed?', 52], ['Add 15 and 25, then halve it.', 20],
    ['Compute 3 raised to 4 minus 1', 80], ['What is 3 times negative 5?', -15],
    ['Double (12 minus seven), then divide by 2.', 5], ['What is one quarter of 120?', 30],
    ['Increase 90 by 15 percent, then decrease it by 10 percent.', 93.15],
  ];
  for (const [q, expected] of cases) assert.equal(Number(arithmeticRequest(q)?.value), expected, q);
  const steps = arithmeticRequest('Calculate 2 plus 3 times 4 and show your work');
  assert.match(steps.text, /3 × 4 = 12[\s\S]*2 \+ 12 = 14/);
});

test('property checks on chained commands preserve subtraction order, signs and grouping', () => {
  for (let n = -25; n <= 25; n++) {
    const first = arithmeticRequest('Multiply ' + n + ' by 3 then add 9');
    const second = arithmeticRequest('Subtract that from ' + (2 * n), first.calculation);
    const third = arithmeticRequest('Now divide it by 2', second.calculation);
    assert.equal(Number(first.value), 3 * n + 9);
    assert.equal(Number(second.value), -n - 9);
    assert.equal(Number(third.value), (-n - 9) / 2);
    assert.match(arithmeticRequest('Show your steps', third.calculation).text, /÷ 2 =/);
  }
});

test('a previous answer must carry a numeric expression and be complete', async () => {
  const context = { spaceId: 'home', tabId: 'today', pageState: {}, spaces: [] };
  const ask = (q, last) => runWorkflow(q, { context, browse: 'off', workflow: chooseWorkflow(q, 'auto', context),
    previous: { result: last, question: 'Earlier question' } });
  const number = await ask('What is 2 + 5?');
  assert.equal(number.calculation, '2 + 5');
  for (const option of followUps(number)) {
    const result = await ask(option.question, number);
    assert.equal(result.kind, 'local');
    assert.equal(result.label, 'Math');
  }
  assert.match((await ask('Multiply it by 8', number)).text, /Result: 56/);
  for (const previous of [{ text: 'Result: 5' }, { ...number, partial: true }, { ...number, kind: 'unavailable' },
    { ...number, error: true }, { ...number, calculation: 'window.alert(1234)' }]) {
    assert.ok((await ask('Divide it by two', previous)).clarify);
  }
  assert.equal(isFormula('1'.repeat(520)), false);
  for (const invalid of ['Divide the workload by 3', 'add 2 tabs', 'write 8 divided by 4 in JavaScript',
    '2026-10-01', 'Find these items in my notes: 4 and 2', 'double my budget', 'add 3 and 2 then email the answer']) {
    assert.equal(arithmeticRequest(invalid, '2+3'), null, invalid);
  }
  assert.ok(mathReply('8 divided by zero').limitation);
  assert.ok(mathReply('What is the percentage change from 0 to 7?').limitation);
});

test('fractions use exact signed integers and clearly reject undefined results', () => {
  assert.equal(fractionAnswer('What is 4/7 minus -1/7 as a fraction?').value, '5/7');
  assert.equal(fractionAnswer('3/7 divided by 5/8').value, '24/35');
  assert.equal(fractionAnswer('Simplify 111111111111111111111111/333333333333333333333333').value, '1/3');
  assert.equal(fractionAnswer('-3/-4 + 1/4').value, '1');
  assert.equal(fractionAnswer('1/2 ÷ 0/3').limitation, true);
  assert.equal(fractionAnswer('Simplify 1/2 + 1/2 + 5'), null);
});

test('equal shares allocate every cent and line items round only once', () => {
  assert.match(instantPreview('split $10 between 3 people').answer.value, /1 × \$3\.34 and 2 × \$3\.33/);
  const dinner = billMath('Split a €27.50 bill with a 15% tip among 3 friends.');
  assert.match(dinner.text, /€31\.63/);
  assert.match(dinner.text, /1 × €10\.55 and 2 × €10\.54/);
  assert.equal(billMath('A shirt is £65 with 10% off and 12.5% tax. What is the total?').value, '£65.81');
  assert.equal(billMath('A phone is $110 with 10% tax included.'), null);
  assert.equal(billMath('Does $30 with 10% tax or $29.50 with 15% tax cost more?'), null);
  assert.equal(billMath('Split $40 plus $5 delivery three ways'), null);
  assert.equal(solveAdvancedMath('If 2 hats cost $10, how much do 3 gloves cost?'), null);
});

test('clock arithmetic handles midnight, noon, invalid entries and 24-hour formats', () => {
  assert.equal(elapsedTime('From 23:50 to 00:01').value, '11 minutes');
  assert.equal(elapsedTime('How long between 12:01 am and 12:30 pm?').value, '749 minutes');
  assert.equal(elapsedTime('How long between 19:00 and 09:20?').value, '860 minutes');
  assert.ok(elapsedTime('From 12:74 am to 3 pm').limitation);
  assert.ok(elapsedTime('From 11:50 to 2:15 pm').clarify);
  assert.equal(elapsedTime('Between 15 and 20 people'), null);
});

test('statistics and dimension tools keep decimal values, units and question scope', () => {
  assert.equal(statistics('Find the mean, median, mode, and range of -1.2, 1.2, 1.2, 1.2').value, '0.6, 1.2, 1.2, 2.4');
  assert.match(statistics('Mode of -1, 2, 3').text, /none repeated/);
  assert.equal(statistics('What is the average speed of a train covering 50 km in 30 min?'), null);
  assert.equal(statistics('Find the mean of 8, ???, 4'), null);
  assert.match(shapeMath('What is the area of a rectangle 10 m by 20 cm?').text, /= 2 m²/);
  assert.match(shapeMath('What is the circumference of a circle with diameter 4 inches?').text, /12\.566/);
  assert.ok(shapeMath('Triangle with base 2 m and height 3 m. Find area and perimeter.').partial);
  assert.equal(shapeMath('Find the area of a rectangle 5 m wide.'), null);
});

test('linear and quadratic solvers preserve variable names and verify signed solutions', () => {
  const negative = solveMath('Solve for y: -2(y+1) = 10 and show the steps.');
  assert.equal(negative.value, '-6');
  assert.doesNotMatch(negative.text, /2x/);
  assert.equal(solveMath('Solve -t - 3 = 2').value, '-5');
  assert.equal(solveMath('Solve x = 0.0000000000002').value, '2e-13');
  assert.match(solveQuadratic('solve 2a^2 − 4a = 0').text, /a = 2 or a = 0/);
  assert.equal(solveQuadratic('solve x^2 - 100000000x + 1 = 0').value, '100000000, 1e-8');
  assert.equal(solveSystem('solve 2x+y=7, x-y=2').value, 'x = 3, y = 1');
  assert.ok(solveAdvancedMath('Is 9007199254740881 prime?').limitation);
  assert.equal(solveAdvancedMath('Find the lcm of 999999937 and 999999929').value, String(999999937n * 999999929n));
});
