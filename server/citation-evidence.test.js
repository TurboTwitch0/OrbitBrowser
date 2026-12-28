import assert from 'node:assert/strict';
import test from 'node:test';
import { evidenceAnswer, evidenceRequest, pointEvidence, reviewedClaims, sourceList } from '../src/citation-evidence.js';
import { chatTranscript } from '../src/chat-export.js';
import { factCheckClaims } from '../src/agent-tools.js';
import { replyAnnouncement } from '../src/reply-state.js';

const sources = [
  { url: 'https://example.org', title: 'River', excerpt: 'The harbor ferry is electric.' },
  { url: 'https://example.com/port', title: 'Pier', excerpt: 'The harbor ferry is not electric.' },
  { url: 'https://example.org/report', title: 'Report', excerpt: 'The harbor ferry carries 80 passengers.' },
];
const check = factCheckClaims([sources[2].excerpt, sources[0].excerpt, 'Goldfish climb pine trees.'], sources);

test('explicit source and claim requests distinguish the number spaces and leave new topics alone', () => {
  for (const question of ['Which sources back the second claim?', 'Source for claim #2?', 'Where did point two come from?',
    'Could you show both sides of claim 2?', 'What is the source for the second statement?', 'Please cite the 2nd fact.']) {
    assert.deepEqual(evidenceRequest(question), { type: 'point', number: 2 }, question);
  }
  assert.deepEqual(evidenceRequest('Quote source#2'), { type: 'source', number: 2 });
  assert.deepEqual(evidenceRequest('Show me the last reference'), { type: 'source', number: -1 });
  for (const question of ['Look up point 2 of the treaty', 'Source code for a queue', 'What is a primary source?',
    'What is the second source?', 'Open source 2', 'Give me 2 sources for climate change', 'Quote the second source and email it',
    'What supports photosynthesis?', 'Show the second law of motion', 'What is the point of evidence?', null]) {
    assert.equal(evidenceRequest(question), null, question);
  }
});

test('a numbered claim cites only its own exact passages and preserves the original citation numbers', () => {
  const first = evidenceAnswer('Evidence for point 1', check);
  assert.deepEqual(first.sourceNumbers, [3]);
  assert.match(first.text, /\[3\] Report/);
  assert.doesNotMatch(first.text, /\[1\]|electric/);
  const second = evidenceAnswer('Show both sides of claim two', check);
  assert.deepEqual(second.citationQuotes, sources.slice(0, 2).map(s => s.excerpt));
  assert.match(second.caveat, /disagree/);
  const quote = evidenceAnswer('What does the second source say?', check);
  assert.deepEqual(quote.citationQuotes, [sources[1].excerpt]);
  assert.deepEqual(quote.sourceNumbers, [2]);
  const unclear = evidenceAnswer('What supports that?', check);
  assert.match(replyAnnouncement(unclear), /^More information needed/);
  const missing = evidenceAnswer('Show the source for claim 3', check);
  assert.match(replyAnnouncement(missing), /^Answer limited/);
  assert.equal(missing.sources.length, 0);
});

test('a saved quotation cannot be attributed to a different, missing, or unsafe source', () => {
  const forged = 'Never in the report.';
  const wrong = structuredClone(check);
  wrong.factcheck.rows[1].passages[1].quote = forged;
  wrong.factcheck.rows[2].passages = [{ quote: forged, url: sources[1].url }];
  wrong.text = forged;
  const display = reviewedClaims(wrong, sourceList(wrong.sources));
  assert.equal(display.claims[1].verdict, 'incomplete');
  assert.equal(display.claims[2].hits.length, 0);
  assert.deepEqual(display.claims[1].hits.map(hit => hit.quote), [sources[0].excerpt]);
  assert.doesNotMatch(display.text, /Never in|Conflicting evidence/);
  assert.doesNotMatch(chatTranscript([{ question: 'Check it', result: wrong }]), /Never in/);
  assert.match(evidenceAnswer('What supports the second claim?', wrong).caveat, /incomplete/);
  const mismatched = { points: ['Paraphrase'], citations: [sources[0].url], citationQuotes: [sources[1].excerpt] };
  const safe = sourceList([...sources, { ...sources[0], url: 'https://example.org/' },
    { ...sources[1], url: 'javascript:void(0)' }, { ...sources[0], url: 'https://user:password@example.net' }]);
  assert.equal(safe.length, 3);
  assert.deepEqual(pointEvidence(mismatched, 0, safe), { hits: [], missing: true });
});

test('a linked paraphrase is labeled as such, with no fabricated quotation', () => {
  const result = { points: ['Ferry capacity is eighty.'], sources, citations: [sources[2].url] };
  const answer = evidenceAnswer('Which source backs point 1?', result);
  assert.equal(answer.limitation, true);
  assert.deepEqual(answer.sourceNumbers, [3]);
  assert.match(answer.text, /No exact quotation/);
  assert.doesNotMatch(answer.text, /carries 80/);
});

test('no passage or title leaks through failed, private or partial evidence lookups', () => {
  for (const prior of [{ partial: true }, { error: true }, { private: true }, { fallback: true },
    { limitation: true }, { kind: 'unavailable' }, { coordinator: { failed: true } }]) {
    const answer = evidenceAnswer('Quote the first source', { ...check, ...prior });
    assert.equal(answer.limitation, true);
    assert.deepEqual(answer.sources, []);
    assert.doesNotMatch(answer.text, /harbor|River|electric/);
  }
});
