// Explain how much the evidence supports an answer. This is evidence
// confidence, not a probability that the answer is true. It uses only what is
// already in the result: linked sources, direct citations, claim checks and
// contradictions. It never adds a fact or a citation.

const levelFor = score => score >= 0.75 ? 'high' : score >= 0.5 ? 'medium' : 'low';

function sourceLabel(count) {
  return count + (count === 1 ? ' linked source' : ' linked sources');
}

export function explainConfidence(result) {
  if (!result || typeof result !== 'object' || typeof result.text !== 'string') return result;
  if (!Array.isArray(result.sources) || !result.sources.length) return result;
  if (['unavailable', 'clarify', 'address', 'market'].includes(result.kind)) return result;
  if (result.instant || result.searchDigest || result.fresh || result.repeat || result.confidence?.note) return result;
  if (result.styled === 'one-sentence') return result;
  const urls = new Set(result.sources.map(source => source?.url).filter(Boolean));
  const sources = [...urls];
  if (!sources.length) return result;
  const citations = Array.isArray(result.citations) ? [...new Set(result.citations.filter(url => urls.has(url)))] : [];
  const conflicts = Array.isArray(result.contradictions) ? result.contradictions : [];
  const reasons = [];
  let score = 0.45;
  if (sources.length) {
    score += Math.min(0.24, citations.length * 0.08);
    reasons.push(sourceLabel(sources.length) + (sources.length === 1 ? ' is available.' : ' are available.'));
  }
  if (citations.length) {
    score += 0.1;
    reasons.push(citations.length + (citations.length === 1 ? ' direct citation is linked.' : ' direct citations are linked.'));
  }
  if (citations.length && (result.verified === 'yes' || result.verified === 'no')) {
    score += 0.12;
    reasons.push('The answer is checked against a statement in the source.');
  }
  if (conflicts.length) {
    score -= 0.3;
    reasons.push('The sources disagree about ' + (conflicts[0].attribute || 'one value') + '.');
  }
  if (result.verified === 'uncertain' || result.factcheck?.rows?.some(row => row.verdict !== 'supported')) {
    score = Math.min(score, 0.4);
    reasons.push('At least one claim lacks clear support.');
  }
  if (result.partial || result.sourceIssue) {
    score = Math.min(score, 0.48);
    reasons.push('Only part of the requested evidence was available.');
  }
  if (!citations.length && sources.length === 1) reasons.push('Only one source is available, so check it directly.');
  if (result.quiet) reasons.push('This is a short excerpt, not a full article review.');
  score = Math.max(0.15, Math.min(0.95, Math.round(score * 100) / 100));
  const level = levelFor(score);
  const caution = conflicts.length
    ? 'Check both sources and compare the context of each passage.'
    : level === 'low'
      ? 'Treat this as a lead and open the source.'
      : 'This is evidence confidence, not a guarantee.';
  const note = `Confidence: ${level[0].toUpperCase() + level.slice(1)} — ${reasons.join(' ')} ${caution}`;
  return {
    ...result,
    confidence: { level, score, reasons, note },
    text: result.text.replace(/\s+$/, '') + '\n\n' + note,
  };
}

// A compact check for tests and callers that only need the label.
export function confidenceLevel(result) {
  return result?.confidence?.level || '';
}
