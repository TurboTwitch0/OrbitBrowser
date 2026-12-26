import { digest } from './evidence-digest.js';
import { isClaimQuestion, validEvidence, checkPassages } from './claim-evidence.js';
export { isClaimQuestion } from './claim-evidence.js';

// Claim checks and cross-source conflict detection. Everything here is built
// only from supplied source text; nothing is inferred without a citation.
export function verifyClaim(question, sources, label = 'Research', topic = '') {
  if (!isClaimQuestion(question)) return null;
  const evidence = validEvidence(sources);
  if (!evidence.length) return null;
  const { verdict, matches, nearest } = checkPassages(question, evidence);
  const uncertain = verdict === 'uncertain';
  const mixed = verdict === 'mixed';
  const quotations = uncertain && nearest?.score >= 0.3 ? [nearest] : matches;
  const linked = [...new Set(quotations.map(row => row.source))];
  const prefix = { yes: 'Yes.', no: 'No.', uncertain: 'Closest passage.', mixed: '' }[verdict];
  const points = quotations.map(row => (mixed ? (row.stance === 'supports' ? 'For.' : 'Against.') : prefix) + ' “' + row.quote + '”');
  if (!points.length) points.push('I couldn’t find a passage that answers this claim. Try a more specific subject or another source.');
  const heading = mixed ? 'The passages disagree' : uncertain ? 'I couldn’t verify this claim' : linked[0].title || topic || 'Source check';
  return digest(label, heading, points, linked, {
    query: topic || question, agent: 'browser', citations: quotations.map(row => row.source.url), verified: verdict,
    citationQuotes: quotations.map(row => row.quote),
    ...(uncertain ? { limitation: true, caveat: 'The available text is insufficient to confirm or contradict this statement.' } : {}),
    ...(mixed ? {
      caveat: 'Check the dates, scope and original wording before drawing a conclusion.',
      contradictions: [{ attribute: 'the claim', values: quotations.map(row => ({ url: row.source.url, display: row.quote })) }],
    } : {}),
  });
}

export { findContradictions, contradictionNote } from './measurement-evidence.js';
