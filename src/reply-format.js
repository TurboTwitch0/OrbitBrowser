// Generation stop conditions for explicit, bounded response formats. Leave
// open-ended writing, code, quoted examples and multi-part requests alone.
export function requestedFormat(prompt) {
  if (typeof prompt !== 'string' || /[\x60]|\b(?:code|then|also|followed by|after that)\b/i.test(prompt)) return null;
  const count = /\b(two|three|four|five|six|[2-6]) (?:(?:short|simple|quick|small|practical|easy|actionable|useful) )?(?:steps|tips|ideas|suggestions|ways|examples|bullet points|bullets|items|things|actions|habits|reasons|strategies|methods|exercises|questions|activities|options|facts|recommendations)\b/i.exec(prompt);
  if (count && /\b(?:difference|compare|contrast|story|poem|essay|email|paragraph|letter|sentence|translate|rewrite|rephrase)\b/i.test(prompt.slice(0, count.index))) return null;
  if (count && count.index && !/\b(?:give|list|suggest|offer|show|name|write|recommend|tell|provide|share|propose|need|want|make|create|what are|how about|in|with|include|using|use)\b/i.test(prompt.slice(0, count.index))) return null;
  if (count) return { items: Number(count[1]) || ['zero', 'one', 'two', 'three', 'four', 'five', 'six'].indexOf(count[1].toLowerCase()) };
  if (/\b(?:one|a single|1)[- ](?:short |brief |friendly |simple |clear )*sentence\b(?! (?:each|per|for each|about each)\b)/i.test(prompt)) return { sentences: 1 };
  return null;
}

// Some small models put the entire numbered list on one line. Count inline
// markers only in sequence, never individual numbers in dates or decimals.
function listItems(text) {
  let next = 1;
  const result = [];
  for (const m of text.matchAll(/(^[ \t]*|(?<=[.!?]) +)(?:([-*•])|(\d+)[.)])[ \t]+/gm)) {
    const inline = m.index > 0 && text[m.index - 1] !== '\n';
    if (inline && (!m[3] || next === 1 || Number(m[3]) !== next)) continue;
    next = m[3] ? Number(m[3]) + 1 : 1;
    result.push({ index: m.index, inline, whitespace: m[1].length });
  }
  return result;
}

export function formatReply(text, format) {
  if (!format?.items) return text;
  const end = formattedEnd(text, format);
  let output = end > 0 ? text.slice(0, end) : text;
  for (const { inline, index, whitespace } of listItems(output).reverse()) {
    if (inline) output = output.slice(0, index) + '\n' + output.slice(index + whitespace);
  }
  return output;
}

export function formattedEnd(text, format) {
  if (format?.sentences === 1) {
    for (const match of text.matchAll(/[.!?]+["”']?(?=\s|$)/g)) {
      const sentence = text.slice(0, match.index + match[0].length);
      if (/(?:\b[A-Z]|\b(?:e\.g|i\.e|Dr|Mr|Ms|Mrs|Prof|etc))\.$/.test(sentence) || sentence.trim().length < 5) continue;
      return sentence.length;
    }
  } else if (format?.items) {
    const points = listItems(text);
    if (points.length > format.items) return text.slice(0, points[format.items].index).trimEnd().length;
  }
  return -1;
}
