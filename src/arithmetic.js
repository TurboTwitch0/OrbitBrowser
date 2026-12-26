import { calculate } from './turbo-tools.js';

// Translate only complete, bounded arithmetic requests. The calculator's
// parser owns operator precedence, limits and errors. Never parse a number
// out of an assistant reply, a citation or an unrelated conversation.
const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const words = new Map([...small.map((word, i) => [word, i]), ...tens.map((word, i) => [word, 10 * (i + 2)])]);
const fractionParts = new Map([['half', 2], ['halves', 2], ['third', 3], ['quarter', 4], ['fourth', 4], ['fifth', 5],
  ['sixth', 6], ['seventh', 7], ['eighth', 8], ['ninth', 9], ['tenth', 10]]);
const compound = new RegExp('\\b(' + tens.join('|') + ')[ -](' + small.slice(1, 10).join('|') + ')\\b', 'g');
const reference = /\b(?:it|that|this|(?:the |my |your )?(?:last |previous )?(?:answer|result|total|number))\b/g;
const numeric = /^[\d+*/%(). \-^]+$/;
const show = n => String(Number(n.toPrecision(14)));
const signs = { '*': '×', '/': '÷', '-': '−', '%': 'mod' };

export const isFormula = expression => typeof expression === 'string' && expression.length <= 512 &&
  numeric.test(expression) && /\d/.test(expression);

function toNumbers(text) {
  return text.replace(compound, (_, a, b) => String(words.get(a) + words.get(b)))
    .replace(/\b[a-z]+\b/g, word => words.has(word) ? String(words.get(word)) : word)
    .replace(/\b(?:a|one) (half|quarter|third) of\b/g, '1 $1 of')
    .replace(/\b(half|quarter) of\b/g, (all, name, i, input) => /\d $/.test(input.slice(0, i)) ? all : '1 ' + all)
    .replace(/\b(\d{1,3})[ -](half|halves|thirds?|quarters?|fourths?|fifths?|sixths?|sevenths?|eighths?|ninths?|tenths?) of\b/g,
      (_, n, part) => '(' + n + '/' + fractionParts.get(part === 'halves' ? part : part.replace(/s$/, '')) + ') *');
}

function formula(part, past) {
  const prior = past ? '(' + past + ')' : '@';
  let term = part.replace(/^(?:now|next|finally|and|then|please)[, ]+/, '').replace(reference, prior);
  // An instruction without a left operand may refer only to the immediately
  // preceding calculation. Preserve operand order for "subtract x from y".
  let match = /^(add|subtract|multiply|divide) (.+?) (and|to|from|by|with) (.+)$/.exec(term);
  if (match) {
    const [, action, a, link, b] = match;
    if (action === 'subtract' && link === 'from') term = '(' + b + ') - (' + a + ')';
    else if (action === 'add' && /^(?:to|and)$/.test(link)) term = '(' + a + ') + (' + b + ')';
    else if (action === 'multiply' && /^(?:by|and|with)$/.test(link)) term = '(' + a + ') * (' + b + ')';
    else if (action === 'divide' && link === 'by') term = '(' + a + ') / (' + b + ')';
    else return null;
  } else if ((match = /^(add|subtract|multiply by|divide by|plus|minus|times) (.+)$/.exec(term))) {
    const op = { add: '+', plus: '+', subtract: '-', minus: '-', 'multiply by': '*', times: '*', 'divide by': '/' };
    term = prior + ' ' + op[match[1]] + ' (' + match[2] + ')';
  } else if ((match = /^(double|triple|halve|square)(?: (.+))?$/.exec(term))) {
    const operand = match[2] || prior;
    term = '(' + operand + ') ' + { double: '* 2', triple: '* 3', halve: '/ 2', square: '^ 2' }[match[1]];
  } else if ((match = /^(increase|decrease|reduce) (.+?) by (\d+(?:\.\d+)?)\s*(?:%|percent)$/.exec(term))) {
    term = '(' + match[2] + ') * (1 ' + (match[1] === 'increase' ? '+' : '-') + ' ' + match[3] + '/100)';
  }
  term = term.replace(/(\d+(?:\.\d+)?)\s*(?:%|percent) of /g, '($1 / 100) * ')
    .replace(/\b(?:multiplied by|times|x)\b/g, '*').replace(/\b(?:divided by|over)\b/g, '/')
    .replace(/\bplus\b/g, '+').replace(/\b(?:minus|negative)\b/g, '-')
    .replace(/\b(?:to the power of|raised to)\b/g, '^').replace(/\bsquared\b/g, '^2').replace(/\bcubed\b/g, '^3')
    .replace(/\b(?:modulo|mod)\b/g, '%').replaceAll('**', '^').replace(/ +/g, ' ').trim();
  return term.length <= 512 && /^[\d+*/%(). @\-^]+$/.test(term) && /[+*/%^-]/.test(term.slice(1)) ? term : null;
}

function compute(expression) {
  const steps = [];
  const { value } = calculate(expression, (a, sign, b, answer) => {
    if (steps.length < 16) steps.push(show(a) + ' ' + (signs[sign] || sign) + ' ' + show(b) + ' = ' + show(answer));
  });
  return { calculation: expression, value, text: 'Result: ' + value + '\n\n' + steps.map((s, i) => 'Step ' + (i + 1) + ' · ' + s).join('\n') };
}

export function arithmeticRequest(input, previous) {
  if (typeof input !== 'string' || input.length > 480 || /[\n\r={};]/.test(input)) return null;
  const text = input.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[?.!]+$/, '')
    .replace(/^(?:please )?(?:(?:can|could|would) you )?(?:please )?/, '')
    .replace(/^(?:what is|what's|how much is|calculate|compute|evaluate|work out|solve) /, '');
  const past = isFormula(previous) ? previous : '';
  if (past && /^(?:why[?.,!]* )?(?:how (?:did you (?:do|get|calculate)|do you get) (?:it|that|this)|show (?:me )?(?:the |your |all )?(?:steps|work|working|calculation)|explain (?:it|this|that)|why)$/.test(text)) {
    try { return compute(past); } catch { return null; }
  }
  const working = /(?:,| and)? (?:show|explain) (?:me )?(?:the |all |your )?(?:work|working|steps|calculation)$/.test(text);
  const prepared = toNumbers(text.replace(/(?:,| and)? (?:show|explain) (?:me )?(?:the |all |your )?(?:work|working|steps|calculation)$/, '')
    .replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-').replaceAll('²', '^2').replaceAll('³', '^3'));
  if (!prepared || !/[\d]|double|halve|triple|square/.test(prepared)) return null;
  const change = /^(?:the )?(?:%|percent(?:age)?) (?:change|increase|decrease|difference) from (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?)$/.exec(prepared);
  if (change && !prepared.includes('difference')) {
    const a = Number(change[1]), b = Number(change[2]);
    if (!a) return { limitation: true, text: 'Percentage change from zero is undefined because the starting value is the divisor.' };
    const delta = 100 * (b - a) / a;
    if (!Number.isFinite(delta)) return null;
    return { value: show(delta) + '%', text: show(Math.abs(delta)) + '% ' +
      (delta < 0 ? 'decrease' : delta > 0 ? 'increase' : 'change') + '\n\n(' + b + ' − ' + a + ') ÷ ' + a + ' × 100 = ' + show(delta) + '%' };
  }
  // Never treat a date, telephone number or percentage sign as an instruction
  // to subtract or take a remainder in prose.
  if (/^\d{1,4}([./-])\d{1,2}\1\d{1,4}$/.test(prepared) || /%\s*(?:$|\d)/.test(prepared)) return null;
  const parts = prepared.split(/(?:,?\s+(?:and\s+)?then\s+|,\s*(?=(?:add|subtract|double|halve|multiply|divide|triple|square)\b))/);
  if (!parts.length || parts.length > 10) return null;
  let prior = past;
  for (const part of parts) {
    prior = formula(part, prior);
    if (!prior) return null;
  }
  if (prior.includes('@')) return { clarify: true, text: 'Which number should I start with? Enter a value or do a calculation first.' };
  if (!isFormula(prior)) return null;
  try {
    const result = compute(prior);
    // Preserve the compact calculator card for already supported expressions.
    const plain = !working && !/[a-wyz]/.test(text.replace(/% of /g, ' ')) && parts.length === 1;
    return { ...result, plain };
  } catch (error) {
    if (/zero|divisor|finite|too large|too many|too close|exponent|too deeply/i.test(error.message)) {
      return { limitation: true, text: error.message };
    }
    return null;
  }
}
