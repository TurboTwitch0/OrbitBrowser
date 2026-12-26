const spokenOperators = {
  '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by',
  '%': 'remainder after division by', '^': 'to the power of',
  '(': 'open parenthesis', ')': 'close parenthesis',
};

// Both calculator cards and direct tool replies use * for multiplication.
// Read their numeric expressions before stripping Markdown emphasis. Leave
// unrelated dates, links, code samples and ordinary percentages alone.
function calculatorSpeech(original, value, expression) {
  if (!/^[\d.()+*/% ^-]+$/.test(expression) && !/^[+-]?[\d.]+ *% +of +[+-]?[\d.]+$/.test(expression)) return original;
  const words = expression.replace(/% +of /, ' percent of ')
    .replace(/[()+*/%^-]/g, sign => ' ' + spokenOperators[sign] + ' ');
  const label = original.startsWith('Calculator') ? 'Calculator. ' : '';
  return label + 'Result: ' + value.replace(/^-/, 'minus ') + '. Expression: ' + words;
}

// Plain words for a screen-reader announcement. A reader says Markdown
// punctuation aloud ("hash hash", "asterisk asterisk"), so drop it first.
export function spokenText(markdown, limit = 160) {
  if (typeof markdown !== 'string') return '';
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}```.*$/gm, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^(?:Calculator\n+|Result: )(-?[\d.]+(?:e[+-]?\d+)?)\n+(?:Expression: )?([^\n]{1,512})(?=\n|$)/, calculatorSpeech)
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/gm, ' ')
    .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return limit > 0 ? plain.slice(0, limit).trim() : plain;
}
