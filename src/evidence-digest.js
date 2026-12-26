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
