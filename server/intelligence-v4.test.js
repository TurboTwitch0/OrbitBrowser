import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { cases } from '../evals/questions.mjs';
import { normalizeQuestion, smallTalkAnswer } from '../src/language.js';
import { clarificationFor } from '../src/clarify.js';
import { currentInfo, freshnessAnswer, freshnessChatAnswer, applyFreshness } from '../src/freshness.js';
import { solveQuadratic, solveSystem, solveAdvancedMath, looksLikeMath } from '../src/math-reason.js';
import { verifyClaim, findContradictions, contradictionNote } from '../src/verify.js';
import { codeHelpAnswer, isCodeQuestion } from '../src/code-help.js';
import { resolveFollowupQuestion, applyAnswerStyle, contextualFollowUp, styleRequest } from '../src/answer-style.js';
import { chooseWorkflow } from '../src/intent.js';
import { memoryCommandAnswer, parseMemoryCommand, rememberedName, memoryAnswerStyle } from '../src/memory.js';
import { followUps } from '../src/follow-ups.js';

const Store = new Map();
globalThis.localStorage = {
  getItem: key => Store.get(key) ?? null,
  setItem: (key, value) => { Store.set(key, String(value)); },
  removeItem: key => { Store.delete(key); },
  clear: () => Store.clear(),
};

test('evaluation suite has at least 200 diverse cases and measured results beat baseline', () => {
  assert.ok(cases.length >= 200, 'eval suite size');
  const categories = new Set(cases.map(item => item.category));
  assert.ok(categories.size >= 10, 'diverse categories');
  assert.ok(cases.every(item => typeof item.question === 'string' && typeof item.check === 'function'));
  for (const key of ['math', 'multi-turn', 'clarification', 'verification', 'coding', 'freshness', 'memory']) {
    assert.ok(cases.filter(item => item.category === key).length >= 10, key + ' coverage');
  }
  const baselineReport = JSON.parse(readFileSync(new URL('../evals/baseline.json', import.meta.url), 'utf8'));
  const baseline = baselineReport.summary || baselineReport;
  const report = JSON.parse(readFileSync(new URL('../evals/latest.json', import.meta.url), 'utf8'));
  const latest = report.summary || report;
  assert.equal(latest.total, cases.length);
  assert.ok(latest.accuracy >= 0.85, 'eval accuracy improved');
  assert.ok(latest.accuracy > baseline.accuracy + 0.25, 'accuracy beats baseline');
  assert.ok(latest.usefulness > baseline.usefulness, 'usefulness beats baseline');
  assert.ok(latest.p95Ms < 100, 'local pipeline remains fast');
});

test('casual language and spelling repair valid words and keep code intact', () => {
  assert.equal(normalizeQuestion('pls solve 2x + 3 = 11'), 'please solve 2x + 3 = 11');
  assert.equal(normalizeQuestion('wat is photosynthsis?'), 'what is photosynthesis?');
  assert.equal(normalizeQuestion('hw do i solve 3x = 12'), 'how do i solve 3x = 12');
  assert.equal(normalizeQuestion('simple interest on $1000 at 5% for 3 years'), 'simple interest on $1000 at 5% for 3 years');
  assert.equal(normalizeQuestion('compound interest on 10000 at 5% for 10 years'), 'compound interest on 10000 at 5% for 10 years');
  assert.match(normalizeQuestion('const x = {\n  a: 1\n};'), /\n/);
  assert.match(smallTalkAnswer('hi', { name: 'Sam' }).text, /Hello, Sam/);
  assert.match(smallTalkAnswer('thanks').text, /welcome/i);
});

test('clarification asks one useful question for incomplete requests', () => {
  for (const phrase of ['solve', 'compare them', 'summarize this page', "what's the latest?", 'quiz me', 'explain it', 'asdfghjkl', '?']) {
    const answer = clarificationFor(phrase);
    assert.equal(answer?.clarify, true, phrase);
    assert.ok(answer.text.length > 30, phrase);
    assert.match(answer.text, /open|paste|what|which|topic|error|equation|options|plan|text|word|claim|subject/i, phrase);
  }
  assert.equal(clarificationFor('What is photosynthesis?'), null);
});

test('freshness detection refuses to guess live prices, weather, results and versions', () => {
  assert.equal(currentInfo('what is the weather in London?').kind, 'weather');
  assert.equal(currentInfo('bitcoin price today').kind, 'price');
  assert.equal(currentInfo('current exchange rate USD to EUR').kind, 'currency');
  assert.equal(currentInfo('what is the latest version of React?').kind, 'version');
  assert.equal(currentInfo('what time is it in Tokyo?'), null);
  const price = freshnessAnswer('bitcoin price today');
  assert.equal(price.fresh, true);
  assert.match(price.text, /can’t check live prices|won’t guess/i);
  assert.doesNotMatch(price.text, /\$\s?\d/);
  const styled = applyFreshness({ kind: 'digest', text: 'React was released in 2013.' }, currentInfo('latest version of React'));
  assert.match(styled.text, /current information|check its date/i);
  assert.equal(freshnessChatAnswer('hi'), null);
});

test('advanced math shows steps for quadratics, systems, word problems and number theory', () => {
  const quad = solveQuadratic('solve x^2 - 5x + 6 = 0');
  assert.match(quad.text, /x = 3/);
  assert.match(quad.text, /x = 2/);
  const system = solveSystem('solve 2x + y = 7 and x - y = 2');
  assert.match(system.text, /x = 3, y = 1/);
  assert.match(solveAdvancedMath('if 3 apples cost $2.40, how much do 7 apples cost?').text, /\$5\.60/);
  assert.match(solveAdvancedMath('simple interest on $1000 at 5% for 3 years').text, /\$150\.00/);
  assert.match(solveAdvancedMath('what is the average of 4, 8, 15, 16, 23 and 42?').text, /Mean \(average\): 18/);
  assert.match(solveAdvancedMath('what is the gcd of 48 and 18?').text, /GCD of 48 and 18 = 6/);
  assert.match(solveAdvancedMath('is 97 prime?').text, /97 is a prime number/);
  assert.match(solveAdvancedMath('how many minutes are between 9:30 and 11:15?').text, /105 minutes/);
  assert.equal(looksLikeMath('how do i solve 3x = 12'), true);
  assert.equal(looksLikeMath('what is photosynthesis?'), false);
});

test('claim verification and contradiction checks stay tied to source text', () => {
  const moon = { id: 'wikipedia:105', title: 'Moon', url: 'https://en.wikipedia.org/?curid=105',
    excerpt: "The Moon is Earth's only natural satellite. Its surface is made of rock and dust. The Moon is not made of cheese." };
  const cheese = verifyClaim('Is the Moon made of cheese?', [moon], 'Research', 'Moon');
  assert.equal(cheese.verified, 'no');
  assert.match(cheese.text, /not made of cheese/);
  const earth = { id: 'wikipedia:102', title: 'Earth', url: 'https://en.wikipedia.org/?curid=102',
    excerpt: 'Earth is the third planet from the Sun. Earth has one natural satellite, the Moon.' };
  const moons = verifyClaim('Does Earth have three moons?', [earth], 'Research', 'Earth');
  assert.equal(moons.verified, 'no');
  assert.match(moons.text, /one natural satellite/);
  const coffeeA = { title: 'Coffee (study A)', url: 'https://en.wikipedia.org/?curid=201', excerpt: 'A typical cup of coffee contains about 95 mg of caffeine.' };
  const coffeeB = { title: 'Coffee (study B)', url: 'https://en.wikipedia.org/?curid=202', excerpt: 'A cup of coffee contains about 150 mg of caffeine.' };
  const conflicts = findContradictions([coffeeA, coffeeB], 'How much caffeine is in a cup of coffee?');
  assert.equal(conflicts.length, 1);
  assert.match(contradictionNote(conflicts), /Sources disagree.*95 mg.*150 mg/);
  assert.deepEqual(findContradictions([coffeeA], 'How much caffeine is in a cup of coffee?'), []);
});

test('offline coding tools format JSON, encode data, explain common errors and pick code intent', () => {
  assert.match(codeHelpAnswer('format this JSON: {"b":1,"a":2}').text, /"a": 2/);
  assert.match(codeHelpAnswer('is this JSON valid: {"a":1}').text, /This is valid JSON/);
  assert.match(codeHelpAnswer('is this JSON valid: {bad}').text, /not valid JSON/);
  assert.match(codeHelpAnswer('base64 encode hello').text, /aGVsbG8=/);
  assert.match(codeHelpAnswer('decode base64 aGVsbG8=').text, /hello/);
  assert.match(codeHelpAnswer('why am I getting a 404 error?').text, /Not Found|wrong URL/);
  assert.match(codeHelpAnswer('explain this Python error: IndentationError').text, /4 spaces/);
  assert.equal(isCodeQuestion('what does Array.map do in JavaScript?'), true);
  assert.equal(isCodeQuestion('how do I center a div in CSS?'), true);
  assert.equal(isCodeQuestion('what is machine learning?'), false);
});

test('follow-up resolution and answer styles use cited text only', () => {
  const previous = { question: 'What is the Eiffel Tower?', result: {
    heading: 'Eiffel Tower', query: 'the Eiffel Tower', agent: 'browser', kind: 'digest', text: 'x', sources: [{
      title: 'Eiffel Tower', url: 'https://en.wikipedia.org/?curid=106',
      excerpt: 'The Eiffel Tower is a wrought-iron lattice tower in Paris. It is 330 metres (1,083 ft) tall. The tower was completed in 1889 for the World Fair.',
    }],
    points: ['The Eiffel Tower is a wrought-iron lattice tower in Paris.'],
  } };
  assert.equal(resolveFollowupQuestion('and its height?', previous), 'How tall is Eiffel Tower?');
  assert.equal(resolveFollowupQuestion('what about Mars?', previous), 'What is Mars?');
  assert.equal(resolveFollowupQuestion('srry i meant Mars', previous), 'What is Mars?');
  const matter = contextualFollowUp('why does it matter?', { question: 'What is photosynthesis?', result: {
    heading: 'Photosynthesis', agent: 'browser', kind: 'digest', text: 'x', points: ['Photosynthesis makes food.'],
    sources: [{ title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=101',
      excerpt: 'Photosynthesis makes food from sunlight. It releases oxygen and stores energy in glucose.' }],
  } });
  assert.match(matter.text, /oxygen|glucose|energy/);
  assert.equal(styleRequest('Explain this in one sentence').oneSentence, true);
  assert.equal(styleRequest('give me 3 bullet points').count, 3);
  const styled = applyAnswerStyle({ kind: 'digest', heading: 'Gravity', points: [], sources: [{
    title: 'Gravity', url: 'https://en.wikipedia.org/?curid=110',
    excerpt: 'Gravity is the force that attracts two bodies toward each other. On Earth, gravity gives objects weight. Gravity keeps the Moon in orbit around Earth.',
  }], text: 'x' }, 'Use bullet points to explain gravity.');
  assert.equal((styled.text.match(/^\s*[-*]\s+/gm) || []).length, 3);
});

test('intent detection selects specialized workflows automatically', () => {
  assert.equal(chooseWorkflow('Summarize this tab'), 'summarize');
  assert.equal(chooseWorkflow('summarize my open tabs'), 'tabs');
  assert.equal(chooseWorkflow('make study notes on photosynthesis'), 'study');
  assert.equal(chooseWorkflow('make this more formal: we dont know'), 'write');
  assert.equal(chooseWorkflow('fix the grammar in this sentence: she go to school'), 'write');
  assert.equal(chooseWorkflow('solve x^2 - 5x + 6 = 0'), 'math');
  assert.equal(chooseWorkflow('pls solve 2x + 3 = 11'), 'math');
  assert.equal(chooseWorkflow('format this JSON: {"b":1}'), 'code');
  assert.equal(chooseWorkflow('what is a closure in JavaScript?'), 'code');
  assert.equal(chooseWorkflow('why am I getting a 404 error?'), 'code');
  assert.equal(chooseWorkflow('what is the latest AI news?'), 'auto');
});

test('personal memory recalls names, learning topics and clears on request', () => {
  Store.clear();
  assert.match(memoryCommandAnswer('Remember that my name is Sam.').text, /remember/i);
  assert.match(memoryCommandAnswer('What is my name?').text, /Sam/);
  assert.equal(rememberedName(), 'Sam');
  assert.match(memoryCommandAnswer('Remember that I am learning Spanish.').text, /remember/i);
  assert.match(memoryCommandAnswer('What am I learning?').text, /Spanish/);
  assert.match(memoryCommandAnswer('call me Alex').text, /remember/i);
  assert.equal(rememberedName(), 'Alex');
  memoryCommandAnswer('Remember that I prefer short answers and bullet points.');
  assert.equal(memoryAnswerStyle().concise, true);
  assert.equal(memoryAnswerStyle().bullets, true);
  assert.match(memoryCommandAnswer('Forget everything').text, /Cleared all/);
  assert.match(memoryCommandAnswer('What do you remember?').text, /nothing is saved|no saved memories|no memories|not remembering/i);
  assert.equal(rememberedName(), '');
  const parsed = parseMemoryCommand('Remember that the sky is blue');
  assert.equal(parsed.action, 'save');
  assert.equal(parsed.text, 'the sky is blue');
});

test('follow-up chips skip clarifications, live-info answers, code tools and small talk', () => {
  assert.deepEqual(followUps({ kind: 'local', agent: 'general', clarify: true, text: 'What equation?' }), []);
  assert.deepEqual(followUps({ kind: 'local', agent: 'general', fresh: true, text: 'Check a live source.' }), []);
  assert.deepEqual(followUps({ kind: 'local', agent: 'build', coding: true, text: 'Formatted JSON' }), []);
  assert.deepEqual(followUps({ kind: 'local', agent: 'general', text: 'Hello!' }), []);
  assert.ok(followUps({ kind: 'digest', sources: [{ title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=101' }], citations: ['https://en.wikipedia.org/?curid=101'], text: 'x' }).length > 0);
});
