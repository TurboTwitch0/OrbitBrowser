import test from 'node:test';
import assert from 'node:assert/strict';
import { assertions, passageChecks, measurements } from '../evals/reliability.mjs';
import { verifyClaim, findContradictions, contradictionNote } from '../src/verify.js';
import { explainConfidence } from '../src/confidence.js';
import { factCheckClaims } from '../src/agent-tools.js';
import { pointCitation } from '../src/evidence-digest.js';
import { applyAnswerStyle, applyMemoryStyle } from '../src/answer-style.js';
import { followUpAnswer } from '../src/reasoning.js';
import { runWorkflow } from '../src/workflows.js';
import { replyAnnouncement } from '../src/reply-state.js';

function docs(...passages) {
  return passages.map((excerpt, i) => ({
    title: ['Dawn', 'Dusk', 'Noon'][i], url: 'https://example.org/paper-' + i, excerpt,
  }));
}

test('verification distinguishes support, negation, conflicting passages and no evidence', () => {
  for (const [question, rows, target, selected] of assertions) {
    const sources = docs(...rows);
    const result = verifyClaim(question, sources);
    assert.equal(result.verified, target, question);
    if (selected !== undefined) assert.equal(result.citations[0], sources[selected].url, question);
    for (const [index, url] of result.citations.entries()) {
      const page = sources.find(item => item.url === url);
      assert.ok(page.excerpt.includes(result.citationQuotes[index]), question);
      assert.ok(result.points[index].includes(result.citationQuotes[index]), question);
    }
    if (target === 'uncertain') {
      assert.match(replyAnnouncement(result), /^Claim unverified/);
      assert.notEqual(explainConfidence(result).confidence?.level, 'high');
    }
  }
  assert.equal(verifyClaim('Is water wet?', [{ url: 'javascript:alert(1)', excerpt: 'Water is wet.' }]), null);
  assert.equal(verifyClaim('Can you summarize this?', docs('The train is electric.')), null);
});

test('coordinated FactCheck uses ordered claims with distinct source citations and preserves absent positions', () => {
  for (const [claim, rows, expected] of passageChecks) {
    const checked = factCheckClaims([claim], docs(...rows));
    const row = checked.factcheck.rows[0];
    assert.equal(row.verdict, expected, claim);
    if (expected === 'mixed') {
      assert.equal(row.passages.length, 2);
      assert.match(checked.text, /\[1\][\s\S]*\[2\]/);
    }
  }
  const sources = docs('A bus stops at three stations.');
  const result = factCheckClaims(['Apples grow on trees.', sources[0].excerpt], sources);
  assert.deepEqual(result.citations, [null, sources[0].url]);
  assert.equal(explainConfidence(result).confidence.level, 'low');
});

test('a weak match between two supported claims has no quote, link or shifted citation', () => {
  const first = 'A bus stops at three stations.';
  const last = 'Solar power uses sunlight to make electricity.';
  const sources = docs(first, last);
  const checked = factCheckClaims([first, 'A bus crosses remote mountain passes during thunderstorms.', last], sources);
  const rows = checked.factcheck.rows;
  assert.deepEqual(rows.map(row => row.verdict), ['supported', 'unsupported', 'supported']);
  assert.equal(rows[1].quote, '');
  assert.equal(rows[1].source, '');
  assert.deepEqual(rows[1].passages, []);
  assert.deepEqual(checked.citations, [sources[0].url, null, sources[1].url]);
  assert.deepEqual(checked.citationQuotes, [first, null, last]);
  // Older saved answers sometimes had their empty slots removed.
  const old = { ...checked, citations: checked.citations.filter(Boolean) };
  assert.deepEqual(old.points.map((_, index) => pointCitation(old, index)), checked.citations);
});

test('only a single-point answer can use a legacy citation and explicit empty slots win', () => {
  const citation = 'https://example.org/paper-0';
  const answer = { points: ['One', 'Two'], citation };
  assert.equal(pointCitation(answer, 0), null);
  assert.equal(pointCitation(answer, 1), null);
  assert.equal(pointCitation({ ...answer, points: ['One'] }, 0), citation);
  assert.equal(pointCitation({ ...answer, points: ['One'], citations: [null] }, 0), null);
  assert.equal(pointCitation({ ...answer, citations: [null, citation] }, 1), citation);
});

test('reformatting or extending a response keeps each quote and title with its own point', () => {
  const first = 'The bus has three stops.';
  const second = 'The train has five stops.';
  const sources = docs(first, second);
  const [a, b] = sources.map(source => source.url);
  const result = {
    kind: 'digest', text: 'Transit', points: [first, first, 'Unknown route.', second], sources,
    citations: [a, a, null, b], citationQuotes: [first, first, null, second], pointTitles: ['Bus', 'Bus', '', 'Rail'],
  };
  for (const shown of [applyAnswerStyle(result, 'Give me 3 bullet points'), applyMemoryStyle(result, { bullets: true })]) {
    assert.deepEqual(shown.points, [first, 'Unknown route.', second]);
    assert.deepEqual(shown.citations, [a, null, b]);
    assert.deepEqual(shown.citationQuotes, [first, null, second]);
    assert.deepEqual(shown.pointTitles, ['Bus', '', 'Rail']);
  }
  const extra = applyAnswerStyle({ kind: 'reference', text: first, sources }, 'Give me 2 bullet points');
  assert.deepEqual(extra.citations, [a, b]);
  assert.deepEqual(extra.citationQuotes, [first, second]);
});

test('quantitative conflicts compare units and scopes, preserving source units for display', () => {
  for (const [question, a, b, expected] of measurements) {
    assert.equal(findContradictions(docs(a, b), question).length > 0, expected, [question, a, b].join(' '));
  }
  const sources = docs('The oven is at 20 °C.', 'The oven is at 80 °F.');
  const conflicts = findContradictions(sources, 'What is the temperature of the oven?');
  assert.match(contradictionNote(conflicts), /20 °C.*80 °F/);
  sources[1].url = sources[0].url + '#temperatures';
  assert.deepEqual(findContradictions(sources, 'What is the temperature of the oven?'), []);
});

test('comparison uses the requested direction and pins each reordered quotation to its own source', async () => {
  const sources = docs('Dawn has 3 platforms.', 'Dusk has 7 platforms.');
  const start = { sources, pointTitles: sources.map(row => row.title) };
  const result = await followUpAnswer('Which has fewer platforms?', { last: start });
  assert.match(result.points[0], /Dawn has fewer platforms/);
  assert.deepEqual(result.citations.slice(1), sources.map(row => row.url));
  const reverse = await followUpAnswer('Which has more platforms?', { last: start });
  assert.match(reverse.points[0], /Dusk has more platforms/);
  for (const [index, point] of reverse.points.slice(1).entries()) {
    assert.ok(point.includes(sources.find(row => row.url === reverse.citations[index + 1]).excerpt));
  }
  const gap = await followUpAnswer('By how much?', { last: result });
  assert.match(gap.text, /4 more platforms/);
});

test('a comparative follow-up compares radii and diameters on a common scale', async () => {
  const sources = docs('Dawn is 4.5 billion years old. Its radius is 2,500 kilometres.', 'Dusk is about 4,000 kilometres in diameter.');
  let calls = [];
  const result = await followUpAnswer('Is it bigger than Dusk?', {
    last: { sources: [sources[0]] }, lookUp: async topic => { calls.push(topic); return sources.slice(1); },
  });
  assert.deepEqual(calls, ['Dusk']);
  assert.match(result.text, /Dawn has the larger diameter/);
  assert.match(result.text, /2 × radius/);
  assert.equal(result.comparison.entries[0].value, 5000000);
  assert.equal(result.comparison.entries[1].value, 4000000);
  assert.match((await followUpAnswer('By how much?', { last: result })).text, /1,000 km/);
  const offline = await followUpAnswer('Is it smaller than Dusk?', { last: { sources }, browse: 'off' });
  assert.match(offline.points[0], /Dusk has the smaller diameter/);
});

test('source confidence counts distinct cited URLs, never invalid citations or link volume', () => {
  const sources = docs('The cafe serves tea.', 'The cafe serves coffee.');
  const result = explainConfidence({ kind: 'digest', text: 'The cafe serves tea.', sources: [sources[0], ...sources],
    citations: [sources[0].url, sources[0].url, 'https://example.org/missing'], partial: true });
  assert.equal(result.confidence.level, 'low');
  assert.match(result.confidence.note, /2 linked sources/);
  assert.match(result.confidence.note, /1 direct citation/);
  assert.doesNotMatch(result.confidence.note, /support this answer/);
});

test('missing model lifecycle callbacks yield an honest unavailable result, without a throw', async () => {
  const context = { spaceId: 'home', tabId: 'today', pageState: {}, spaces: [] };
  for (const workflow of ['auto', 'code']) {
    const response = await runWorkflow('Discuss my unusual personal project', { context, workflow, browse: 'off' });
    assert.equal(response.kind, 'unavailable');
    assert.match(response.text, /local model/i);
  }
});

test('fallback measurements belong to the subject and do not conflate nearby objects', async () => {
  const sources = docs('Dawn is a landmark. The next bay is 82 metres deep.', 'Dusk is 11 metres deep.');
  const last = { sources: sources.slice(0, 1) };
  assert.equal(await followUpAnswer('How deep is it?', { last }), null);
  assert.deepEqual(findContradictions([
    sources[0], { ...sources[1], excerpt: 'Dawn is 27 metres deep.' },
  ], 'How deep is Dawn?'), []);
  sources[0].excerpt = 'Dawn is a landmark. Its base is 12 inches wide.';
  sources[1].excerpt = 'Dusk is 0.3048 m wide.';
  const result = await followUpAnswer('Which is wider?', { last: { sources, pointTitles: ['Dawn', 'Dusk'] } });
  assert.match(result.text, /same|equal/i);
});
