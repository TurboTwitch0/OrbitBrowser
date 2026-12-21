import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { cases } from '../evals/questions.mjs';
import { explainConfidence, confidenceLevel } from '../src/confidence.js';
import { planCoordinator } from '../src/agent-coordinator.js';
import { clarificationFor } from '../src/clarify.js';
import { resolveFollowupQuestion, styleRequest } from '../src/answer-style.js';
import { chooseWorkflow } from '../src/intent.js';
import { buildLocalContext } from '../src/turbo-context.js';
import { agentSystemPrompt } from '../src/turbo-agents.js';
import { followUps } from '../src/follow-ups.js';
import { normalizeQuestion } from '../src/language.js';

test('the expanded evaluation suite has 297 cases and improves on the measured v5 baseline', () => {
  assert.equal(cases.length, 297);
  assert.ok(cases.length >= 200);
  assert.ok(new Set(cases.map(item => item.category)).size >= 15);
  const before = JSON.parse(readFileSync(new URL('../evals/baseline-v5.json', import.meta.url), 'utf8')).summary;
  const after = JSON.parse(readFileSync(new URL('../evals/latest.json', import.meta.url), 'utf8')).summary;
  assert.equal(before.total, cases.length);
  assert.equal(after.total, cases.length);
  assert.ok(before.accuracy > 0.8, 'baseline is measured, not empty');
  assert.ok(after.accuracy > before.accuracy, 'accuracy improved');
  assert.ok(after.passed > before.passed, 'more questions pass');
  assert.ok(after.usefulness >= before.usefulness, 'usefulness did not fall');
});

const source = {
  title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=101',
  excerpt: 'Photosynthesis is the process by which green plants use sunlight to make food from carbon dioxide and water. It releases oxygen and stores energy in glucose.',
};
const base = { kind: 'digest', heading: 'Photosynthesis', text: 'Photosynthesis makes food.', sources: [source], citations: [source.url], points: ['Photosynthesis makes food.'] };

test('evidence confidence explains support, citations, conflicts and missing evidence', () => {
  const high = explainConfidence({ ...base, citations: [source.url, source.url], verified: 'yes' });
  assert.equal(high.confidence.level, 'high');
  assert.match(high.text, /Confidence: High/);
  assert.ok(high.confidence.reasons.some(reason => /citation/i.test(reason)));
  const conflict = explainConfidence({ ...base, contradictions: [{ attribute: 'height', values: [] }] });
  assert.equal(conflict.confidence.level, 'low');
  assert.match(conflict.confidence.note, /disagree/);
  assert.match(conflict.confidence.note, /Check both sources/);
  const none = { kind: 'local', text: 'No sources.', sources: [] };
  assert.equal(explainConfidence(none), none);
  assert.equal(confidenceLevel(high), 'high');
  const short = explainConfidence({ ...base, styled: 'one-sentence' });
  assert.equal(short.confidence, undefined);
});

test('compound requests become an ordered plan with real actions', () => {
  const plan = planCoordinator('research photosynthesis and then quiz me on it');
  assert.equal(plan.length, 2);
  assert.deepEqual(plan.map(step => step.kind), ['research', 'quiz']);
  assert.equal(plan[0].topic, 'photosynthesis');
  assert.equal(planCoordinator('solve 2x + 3 = 11'), null);
  assert.equal(planCoordinator('compare Earth and Mars'), null);
  const explain = planCoordinator('look up black holes, then explain the result simply');
  assert.deepEqual(explain.map(step => step.kind), ['research', 'explain']);
});

test('new ambiguity checks ask for the missing detail, not a guess', () => {
  for (const phrase of ['convert it', 'which one is better?', 'do that', 'how much?', 'explain the second one']) {
    const answer = clarificationFor(phrase);
    assert.equal(answer?.clarify, true, phrase);
    assert.match(answer.text, /what|which|value|unit|options|task|amount/i, phrase);
  }
  assert.equal(clarificationFor('convert it', { previous: { result: base } }), null);
});

test('references resolve ordinals and the other source from the last answer', () => {
  const previous = { question: 'Compare Earth and Mars.', result: {
    ...base, heading: 'Earth vs. Mars', pointTitles: ['Earth', 'Mars'],
    sources: [{ title: 'Earth', url: 'https://en.wikipedia.org/?curid=102', excerpt: base.excerpt },
      { title: 'Mars', url: 'https://en.wikipedia.org/?curid=103', excerpt: base.excerpt }],
  } };
  assert.equal(resolveFollowupQuestion('what does the other one say?', previous), 'What is Mars?');
  assert.equal(resolveFollowupQuestion('and the first one?', previous), 'What is Earth?');
  assert.equal(resolveFollowupQuestion('what is the second source?', previous), 'What is Mars?');
  assert.equal(styleRequest('explain that to a 10 year old').simple, true);
});

test('agent selection uses the available specialist for math concepts and plans', () => {
  assert.equal(chooseWorkflow('help me understand fractions'), 'math');
  assert.equal(chooseWorkflow('explain algebra step by step'), 'math');
  assert.equal(chooseWorkflow('plan my study week'), 'tabs');
  assert.equal(chooseWorkflow('what is photosynthesis?'), 'auto');
});

test('local context keeps a clipped latest answer and the system prompt teaches evidence care', () => {
  const long = 'A long answer about photosynthesis. '.repeat(400);
  const context = buildLocalContext([
    { role: 'user', text: 'What is photosynthesis?' },
    { role: 'assistant', text: long },
  ], 'Why does it matter?', { maxBytes: 600, maxMessages: 5 });
  assert.equal(context.at(-1).content, 'Why does it matter?');
  assert.equal(context[0].role, 'user');
  assert.equal(context[1].role, 'assistant');
  assert.ok(context[1].content.length > 20 && context[1].content.length < long.length);
  assert.match(agentSystemPrompt('general'), /another model|on-device|Never|do not invent|citations|uncertainty/i);
  assert.match(agentSystemPrompt('math'), /steps|check/i);
  assert.equal(agentSystemPrompt('discover'), null);
});

test('confidence adds a context-aware evidence follow-up and abbreviations normalize', () => {
  const result = { kind: 'digest', text: 'x', sources: [{ title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=101' }],
    citations: ['https://en.wikipedia.org/?curid=101'], confidence: { level: 'high', note: 'Confidence: High — one source.' } };
  assert.ok(followUps(result).some(choice => /evidence/i.test(choice.question)));
  assert.equal(normalizeQuestion('pls cmpare earth n mars'), 'please compare earth and mars');
});
