// Exact rational arithmetic for two fractions and simplification. Only small
// integer tokens reach BigInt. No strings from a model are evaluated.
const absolute = n => n < 0n ? -n : n;
function gcd(a, b) {
  a = absolute(a);
  b = absolute(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

export function fractionAnswer(question) {
  const text = question.toLowerCase().trim().replace(/[?.!]+$/, '')
    .replace(/^(?:what is|what's|calculate|compute|evaluate|solve|simplify) (?:the fraction )?/, '')
    .replace(/ (?:expressed )?(?:as (?:a |an )?(?:simplified |improper |reduced )?fraction|in (?:lowest|simplest) terms)$/, '')
    .replaceAll('−', '-').replace(/\bplus\b/g, '+').replace(/\bminus\b/g, '-')
    .replace(/\b(?:times|multiplied by)\b/g, '*').replace(/\bdivided by\b/g, '÷');
  const match = /^(-?\d{1,48})\s*\/\s*(-?\d{1,48})(?:\s*([+*×÷-])\s*(-?\d{1,48})\s*\/\s*(-?\d{1,48}))?$/.exec(text);
  if (!match || (!match[3] && !/simplif|fraction|terms/i.test(question))) return null;
  let a = BigInt(match[1]), b = BigInt(match[2]), c = BigInt(match[4] || '0'), d = BigInt(match[5] || '1');
  if (!b || !d || (match[3] === '÷' && !c)) return { limitation: true, text: 'Division by zero is undefined. Check the denominators and the divisor.' };
  if (b < 0) { a = -a; b = -b; }
  if (d < 0) { c = -c; d = -d; }
  const steps = [];
  const op = match[3];
  if (op === '+' || op === '-') {
    const common = (b / gcd(b, d)) * d;
    const left = a * (common / b), right = c * (common / d);
    a = op === '+' ? left + right : left - right;
    b = common;
    steps.push('Use a common denominator of ' + common + '. ' + left + '/' + common + ' ' + op + ' ' + right + '/' + common + ' = ' + a + '/' + b + '.');
  } else if (op) {
    if (op === '÷') {
      [c, d] = [d, c];
      steps.push('Multiply by the reciprocal of the second fraction.');
    }
    steps.push('Multiply across. ' + a + '/' + b + ' × ' + c + '/' + d + ' = ' + a * c + '/' + b * d + '.');
    a *= c;
    b *= d;
    if (b < 0) { a = -a; b = -b; }
  }
  const factor = gcd(a, b);
  const value = b === factor ? String(a / factor) : (a / factor) + '/' + (b / factor);
  steps.push(factor > 1n ? 'Divide numerator and denominator by ' + factor + ' to get ' + value + '.' : 'The fraction is already in lowest terms.');
  return { value, text: 'Answer: ' + value + '\n\n' + steps.map((s, i) => 'Step ' + (i + 1) + ' · ' + s).join('\n') };
}
