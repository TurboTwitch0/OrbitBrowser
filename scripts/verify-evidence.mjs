// Score the actual workflow against a fixed local collection. Reject unrelated
// passages, false certainty and any attempted model or network request.
import { factCheckClaims } from '../src/agent-tools.js';
import { runWorkflow } from '../src/workflows.js';
import { replyState } from '../src/reply-state.js';

const sources = [
  'The harbor ferry is electric.',
  'The harbor ferry is not electric.',
  'The harbor ferry carries 80 passengers.',
].map((excerpt, i) => ({ title: 'Report ' + (i + 1), url: 'https://example.org/report/' + (i + 1), excerpt }));
const claims = [sources[2].excerpt, sources[0].excerpt, 'Goldfish climb pine trees.'];
const report = factCheckClaims(claims, sources);
const answer = { kind: 'digest', text: 'The harbor ferry', points: [claims[0], 'Uncited', claims[1]],
  citations: [sources[2].url, null, sources[0].url], sources };
const stale = { ...report, sources: [sources[0], sources[2]] };
const cases = [
  ['What supports the first claim?', report, [3]],
  ['Show me the evidence for claim 2.', report, [1, 2]],
  ['Which sources back the second claim?', report, [1, 2]],
  ['Why do the sources disagree on claim #2?', report, [1, 2]],
  ['Show both sides of claim two', report, [1, 2]],
  ['Quote the second source', report, [2]],
  ['What does source 3 say?', report, [3]],
  ['Show the first source', report, [1]],
  ['Cite the last point', answer, [1]],
  ['Where did point 1 come from?', answer, [3]],
  ['Which source supports the third point?', answer, [1]],
  ['Evidence for point #2', answer, [], 'limited'],
  ['What supports claim 3?', report, [], 'limited'],
  ['What supports claim 7?', report, [], 'limited'],
  ['Quote source 4', report, [], 'limited'],
  ['Show evidence for the second claim', stale, [1], 'limited'],
  ['Which passage supports that?', report, [], 'clarify'],
  ['Quote the first source', { ...answer, partial: true }, [], 'limited'],
  ['Source for claim 2?', { ...report, kind: 'unavailable' }, [], 'limited'],
  ['Show evidence for point 1', { ...answer, citationQuotes: ['Not in the saved excerpt.'] }, [], 'limited'],
];

let passed = 0;
let requests = 0;
let models = 0;
const attempted = () => { requests++; throw new Error('Unexpected external request'); };
const realFetch = globalThis.fetch;
try {
  globalThis.fetch = attempted;
  for (const [question, previous, expected, state = 'complete'] of cases) {
    const before = requests + models;
    try {
      const result = await runWorkflow(question, {
        previous: { question: 'Check these statements', result: previous }, workflow: 'auto',
        browse: 'auto', answerLocal: () => { models++; throw new Error('Unexpected generation'); }, localReady: true,
      });
      const quotes = sources.filter(source => result.text?.includes(source.excerpt)).map(source => sources.indexOf(source) + 1);
      const links = (result.sources || []).map(source => sources.findIndex(item => item.url === source.url) + 1);
      const correct = String(links) === String(expected) && String(quotes) === String(expected) && replyState(result) === state
        && !result.text.includes('Not in the saved excerpt.') && before === requests + models;
      if (correct) passed++;
      else console.log('FAIL', question, 'status', replyState(result), 'passages', quotes, 'links', links);
    } catch (error) { console.log('FAIL', question, error.message); }
  }
} finally { globalThis.fetch = realFetch; }
console.log('Grounded follow-ups', passed + '/' + cases.length, 'fetch attempts', requests, 'model calls', models);
if (passed !== cases.length || requests || models) process.exitCode = 1;
