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

// Keep the citation numbers in plain text aligned with the linked sources.
export function digest(label, heading, points, sources, extra = {}) {
  const citations = extra.citations || points.map(point => sources.find(source => source.excerpt?.includes(point))?.url);
  const lines = points.map((point, i) => {
    const number = sources.findIndex(source => source.url === citations[i]) + 1;
    return (points.length > 1 ? '- ' : '') + point + (number ? ' [' + number + ']' : '');
  });
  const credits = sources.map((source, i) => '[' + (i + 1) + '] ' + source.title + ' · ' + source.url);
  return { kind: 'digest', label, heading, points, sources, citations,
    text: [heading, lines.join('\n'), extra.caveat, credits.join('\n')].filter(Boolean).join('\n\n'), ...extra };
}
