// A legacy scalar identifies a single answer only. An explicit gap in the
// positional list must remain empty, even when a legacy field is also present.
export function pointCitation(result, index) {
  const rows = result.factcheck?.rows;
  if (Array.isArray(rows)) {
    const row = rows[index];
    return row && row.verdict !== 'unsupported' ? row.source || null : null;
  }
  if (Array.isArray(result.citations)) return result.citations[index] || null;
  return index === 0 && result.points?.length === 1 ? result.citation || null : null;
}

// A follow-up may display just one source from a longer numbered list.
export function sourceNumber(answer, index) {
  const n = answer?.evidenceReply && answer.sourceNumbers?.[index];
  return Number.isInteger(n) && n > 0 && n <= 999 ? n : index + 1;
}

// Keep the citation numbers in plain text aligned with the linked sources.
export function digest(label, heading, points, sources, extra = {}) {
  const citations = extra.citations || points.map(point => sources.find(source => source.excerpt?.includes(point))?.url);
  const lines = points.map((point, i) => {
    const index = sources.findIndex(source => source.url === citations[i]);
    const number = index < 0 ? 0 : sourceNumber(extra, index);
    return (points.length > 1 ? '- ' : '') + point + (number ? ' [' + number + ']' : '');
  });
  const credits = sources.map((source, i) => '[' + sourceNumber(extra, i) + '] ' + source.title + ' · ' + source.url);
  return { kind: 'digest', label, heading, points, sources, citations,
    text: [heading, lines.join('\n'), extra.caveat, credits.join('\n')].filter(Boolean).join('\n\n'), ...extra };
}
