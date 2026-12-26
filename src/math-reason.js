import { instantPreview } from './instant.js';
import { arithmeticRequest } from './arithmetic.js';
import { elapsedTime, shapeMath, statistics } from './applied-math.js';
import { billMath } from './bill.js';
import { fractionAnswer } from './fractions.js';
import { solveMath } from './math-solver.js';

// Deeper deterministic math reasoning: word problems, statistics, number
// theory, fractions, quadratics, two-variable linear systems and time spans.
// Every result shows the steps that produced it and never evaluates user code.

const fmt = value => {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Number(value.toPrecision(12));
  return Object.is(rounded, -0) ? '0' : String(rounded);
};
const money = value => '$' + Number(value).toFixed(2);
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
const lcm = (a, b) => BigInt(a / gcd(a, b)) * BigInt(b);

function numberTheory(question) {
  let match = /\b(?:gcd|greatest common (?:divisor|factor))\s+of\s+(\d+)\s+and\s+(\d+)[?.!]*$/i.exec(question);
  if (match) {
    const a = Number(match[1]), b = Number(match[2]);
    if (!a || !b || a > 1e9 || b > 1e9) return null;
    const value = gcd(a, b);
    const steps = [];
    let left = Math.max(a, b), right = Math.min(a, b);
    while (right) {
      steps.push(left + ' = ' + Math.floor(left / right) + ' × ' + right + ' + ' + (left % right));
      [left, right] = [right, left % right];
    }
    steps.push('The last nonzero remainder or divisor is ' + value + '.');
    return { value: String(value), text: `GCD of ${a} and ${b} = ${value}\n\n${steps.join('\n')}` };
  }
  match = /\b(?:lcm|least common multiple)\s+of\s+(\d+)\s+and\s+(\d+)[?.!]*$/i.exec(question);
  if (match) {
    const a = Number(match[1]), b = Number(match[2]);
    if (!a || !b || a > 1e9 || b > 1e9) return null;
    const value = lcm(a, b);
    return { value: String(value), text: `LCM of ${a} and ${b} = ${value}\n\nStep 1: Find the greatest common divisor: GCD(${a}, ${b}) = ${gcd(a, b)}\nStep 2: Multiply and divide by the GCD: ${a} × ${b} ÷ ${gcd(a, b)} = ${value}` };
  }
  match = /^is\s+(\d+)\s+(?:a\s+)?prime(?:\s+number)?/i.exec(question);
  if (match) {
    const n = Number(match[1]);
    if (!Number.isSafeInteger(n) || n > 1e12) return { limitation: true, text: 'For a quick local primality check, use an integer up to 10¹².' };
    if (n < 2) return { value: 'no', text: `${n} is not a prime number.` };
    if (n < 4) return { value: 'yes', text: n + ' is a prime number. Its only positive divisors are 1 and itself.' };
    let prime = true;
    let divisor = 0;
    for (let i = 2; i * i <= n; i += 1) { if (n % i === 0) { prime = false; divisor = i; break; } }
    return { value: prime ? 'yes' : 'no', text: prime
      ? `${n} is a prime number.\n\nCheck: no whole number from 2 to ${Math.floor(Math.sqrt(n))} divides ${n} evenly.`
      : `${n} is not a prime number.\n\nCheck: ${n} ÷ ${divisor} = ${fmt(n / divisor)}, so ${divisor} is a factor.` };
  }
  match = /\b(?:prime (?:factors?|factori[zs]ation)|factorize|factorise)(?:\s+of)?\s+(\d+)[?.!]*$/i.exec(question);
  if (match) {
    let n = Number(match[1]);
    if (!Number.isInteger(n) || n < 2 || n > 1e12) return null;
    const factors = [];
    for (let d = 2; d * d <= n; d += 1) {
      while (n % d === 0) { factors.push(d); n /= d; }
    }
    if (n > 1) factors.push(n);
    return { value: factors.join(' × '), text: `Prime factors of ${match[1]}: ${factors.join(' × ')}\n\nStep 1: Divide by the smallest prime that works each time.\nStep 2: Stop when the remaining number is prime.\nCheck: ${factors.join(' × ')} = ${factors.reduce((total, value) => total * value, 1)}` };
  }
  return null;
}

function parsePolySide(text, variable) {
  const source = text.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-').replaceAll('²', '^2');
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (/\s/.test(char)) { i += 1; continue; }
    const num = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(source.slice(i));
    if (num) { tokens.push({ type: 'num', value: Number(num[0]) }); i += num[0].length; continue; }
    if (/[a-z]/i.test(char)) {
      if (char.toLowerCase() !== variable) throw new Error('Use one variable in the equation.');
      tokens.push({ type: 'var' }); i += 1; continue;
    }
    if ('+-*/^()'.includes(char)) { tokens.push({ type: char }); i += 1; continue; }
    throw new Error('Use numbers, a variable, parentheses and + - * / ^ in the equation.');
  }
  if (!tokens.length || tokens.length > 120) throw new Error('Enter a short equation, such as x^2 - 5x + 6 = 0.');
  let cursor = 0;
  const peek = () => tokens[cursor];
  const consume = type => (tokens[cursor]?.type === type ? tokens[cursor++] : null);
  const poly = (c = [0, 0, 0]) => c;
  const add = (a, b, sign = 1) => poly(a.map((value, index) => value + sign * b[index]));
  const mul = (a, b) => {
    const out = [0, 0, 0];
    for (let x = 0; x < 3; x += 1) for (let y = 0; y < 3; y += 1) {
      if (!a[x] || !b[y]) continue;
      if (x + y > 2) throw new Error('This solver handles equations up to x squared only.');
      out[x + y] += a[x] * b[y];
    }
    return out;
  };
  const div = (a, b) => {
    if (b[1] || b[2]) throw new Error('Divide only by a number.');
    if (!b[0]) throw new Error('Division by zero is not allowed.');
    return a.map(value => value / b[0]);
  };
  function unary() {
    if (consume('+')) return unary();
    if (consume('-')) return unary().map(value => -value);
    return power();
  }
  function power() {
    let base = primary();
    while (consume('^')) {
      const exponent = unary();
      if (exponent[1] || exponent[2] || !Number.isInteger(exponent[0]) || exponent[0] < 0 || exponent[0] > 2) throw new Error('Use powers up to 2 in this solver.');
      let result = poly();
      result[0] = 1;
      for (let n = 0; n < exponent[0]; n += 1) result = mul(result, base);
      base = result;
    }
    return base;
  }
  function product() {
    let result = unary();
    while (true) {
      if (consume('*')) result = mul(result, unary());
      else if (consume('/')) result = div(result, unary());
      else if (peek() && ['num', 'var', '('].includes(peek().type)) result = mul(result, unary());
      else break;
    }
    return result;
  }
  function sum() {
    let result = product();
    while (peek()?.type === '+' || peek()?.type === '-') {
      const op = tokens[cursor++].type;
      result = add(result, product(), op === '+' ? 1 : -1);
    }
    return result;
  }
  function primary() {
    if (peek()?.type === 'num') return poly([consume('num').value, 0, 0]);
    if (peek()?.type === 'var') { cursor += 1; return poly([0, 1, 0]); }
    if (consume('(')) {
      const result = sum();
      if (!consume(')')) throw new Error('A closing parenthesis is missing.');
      return result;
    }
    throw new Error('Check the equation. Each side needs numbers and one variable.');
  }
  const result = sum();
  if (cursor !== tokens.length) throw new Error('Check the equation for extra symbols or a missing operator.');
  return result;
}

export function solveQuadratic(input) {
  if (typeof input !== 'string' || input.length > 500) return null;
  const text = input.trim().replace(/^@?math\b\s*[:\-]?\s*/i, '').replace(/^please\s+/i, '')
    .replace(/^(?:solve|find|calculate)(?:\s+for\s+[a-z]\s*[:=]?)?\s*/i, '').replace(/[?.!]+$/, '');
  if (!text.includes('=') || !/(?:\^\s*2|²|x\s*\*\s*x)/i.test(text)) return null;
  const parts = text.split('=');
  if (parts.length !== 2) return null;
  const letters = new Set(text.toLowerCase().match(/[a-z]/g) || []);
  if (letters.size !== 1) return null;
  const [variable] = letters;
  try {
    const left = parsePolySide(parts[0], variable);
    const right = parsePolySide(parts[1], variable);
    const a = left[2] - right[2], b = left[1] - right[1], c = left[0] - right[0];
    if (a === 0) return null;
    if (![a, b, c].every(Number.isFinite)) throw new Error('Use smaller coefficients.');
    const original = text.replace(/\s+/g, ' ');
    const terms = [];
    if (a) terms.push((a === 1 ? '' : a === -1 ? '-' : fmt(a)) + variable + '²');
    if (b) terms.push((terms.length && b > 0 ? '+ ' : b < 0 ? '- ' : '') + (Math.abs(b) === 1 ? '' : fmt(Math.abs(b))) + variable);
    if (c) terms.push((terms.length && c > 0 ? '+ ' : c < 0 ? '- ' : '') + fmt(Math.abs(c)));
    const standard = terms.join(' ') + ' = 0';
    const discriminant = b * b - 4 * a * c;
    if (!Number.isFinite(discriminant)) throw new Error('The discriminant is too large to check reliably.');
    const tolerance = 8 * Number.EPSILON * Math.max(b * b, Math.abs(4 * a * c));
    const steps = [`Equation: ${original}`, `Write in standard form: ${standard}`, `Identify a = ${fmt(a)}, b = ${fmt(b)}, c = ${fmt(c)}`, `Discriminant: b² − 4ac = (${fmt(b)})² − 4(${fmt(a)})(${fmt(c)}) = ${fmt(discriminant)}`];
    if (discriminant < -tolerance) {
      return { value: null, text: ['No real solutions.', '', ...steps, 'The discriminant is negative, so the parabola has no real x-intercepts.'].join('\n') };
    }
    if (Math.abs(discriminant) <= tolerance) {
      const root = -b / (2 * a);
      steps.push(`One repeated root: ${variable} = −b / (2a) = ${fmt(-b)} / ${fmt(2 * a)} = ${fmt(root)}`);
      return { value: fmt(root), text: [`Solution: ${variable} = ${fmt(root)} (a repeated root)`, '', ...steps].join('\n') };
    }
    const sqrt = Math.sqrt(discriminant);
    const exact = Number.isInteger(sqrt);
    // Choose the sign that avoids catastrophic cancellation, then use
    // the product of roots to recover the smaller value.
    const q = -0.5 * (b + (b < 0 ? -sqrt : sqrt));
    const rootA = q / a;
    const rootB = c / q;
    if (![rootA, rootB].every(Number.isFinite)) throw new Error('I could not check both roots reliably.');
    const roots = [rootA, rootB].sort((x, y) => y - x);
    steps.push(`Quadratic formula: ${variable} = (−b ± √discriminant) / (2a) = (${fmt(-b)} ± ${exact ? fmt(sqrt) : '√' + fmt(discriminant)}) / ${fmt(2 * a)}`);
    steps.push(`${variable} = ${fmt(roots[0])} or ${variable} = ${fmt(roots[1])}`);
    const residual = roots.map(r => Math.abs((a * r + b) * r + c));
    if (residual.some((v, i) => !Number.isFinite(v) || v > 1e-12 * Math.max(Math.abs(a * roots[i] ** 2), Math.abs(b * roots[i]), Math.abs(c)))) {
      throw new Error('Rounding prevented a reliable check. Try smaller numbers.');
    }
    steps.push('Check · Substituting the roots gives absolute errors of ' + residual.map(fmt).join(' and ') + '.');
    return { value: `${fmt(roots[0])}, ${fmt(roots[1])}`, text: [`Solutions: ${variable} = ${fmt(roots[0])} or ${variable} = ${fmt(roots[1])}`, '', ...steps].join('\n') };
  } catch (error) {
    return { value: null, error: error.message, text: 'I couldn’t solve that equation: ' + error.message };
  }
}

function parseLinearTwo(text, variables) {
  const clean = text.replace(/\s+/g, '').replaceAll('×', '*').replaceAll('−', '-');
  if (!clean) return null;
  const terms = clean.replace(/-/g, '+-').split('+').filter(Boolean);
  const result = Object.fromEntries(variables.map(name => [name, 0]));
  let constant = 0;
  let termsSeen = 0;
  for (const term of terms) {
    if (/^-?\d+(?:\.\d+)?$/.test(term)) { constant += Number(term); termsSeen += 1; continue; }
    const match = /^(-?)(?:(\d+(?:\.\d+)?)\*?)?([a-z])$/.exec(term);
    if (!match || !variables.includes(match[3])) return null;
    const value = (match[2] === undefined ? 1 : Number(match[2])) * (match[1] ? -1 : 1);
    result[match[3]] += value;
    termsSeen += 1;
  }
  return termsSeen ? { ...result, constant } : null;
}

export function solveSystem(input) {
  if (typeof input !== 'string' || input.length > 500) return null;
  let text = input.trim().replace(/^@?math\b\s*[:\-]?\s*/i, '').replace(/^please\s+/i, '')
    .replace(/^solve(?:\s+the\s+system)?\s*[:=]?\s*/i, '').replace(/[?.!]+$/, '');
  const pieces = text.split(/\s+and\s+|\s*[,;]\s*/i).map(piece => piece.trim()).filter(Boolean);
  if (pieces.length !== 2 || !pieces.every(piece => piece.includes('='))) return null;
  const equations = pieces.map(piece => piece.split('='));
  if (equations.some(parts => parts.length !== 2)) return null;
  // Collect variables from equation sides only, so the word "and" does not count.
  const variables = [...new Set(equations.flatMap(parts => parts.join(' ').match(/[a-z]/gi) || []).map(letter => letter.toLowerCase()))];
  if (variables.length !== 2) return null;
  const [xVar, yVar] = variables;
  const parsed = equations.map(([left, right]) => {
    const l = parseLinearTwo(left, variables);
    const r = parseLinearTwo(right, variables);
    if (!l || !r) return null;
    return { x: l[xVar] - r[xVar], y: l[yVar] - r[yVar], c: r.constant - l.constant };
  });
  if (parsed.some(item => !item)) return null;
  const [one, two] = parsed;
  const det = one.x * two.y - two.x * one.y;
  if (!Number.isFinite(det)) return { limitation: true, text: 'Try smaller coefficients to avoid overflow.' };
  if (Math.abs(det) <= Number.EPSILON * 8 * Math.max(Math.abs(one.x * two.y), Math.abs(two.x * one.y))) {
    return { value: null, text: 'This system does not have one unique solution (the lines are parallel or the same line).' };
  }
  const x = (one.c * two.y - two.c * one.y) / det;
  const y = (one.x * two.c - two.x * one.c) / det;
  if (![x, y].every(Number.isFinite)) return { limitation: true, text: 'I could not verify both values. Try smaller coefficients.' };
  const checkOne = one.x * x + one.y * y;
  const checkTwo = two.x * x + two.y * y;
  if (![checkOne, checkTwo].every(Number.isFinite)) return { limitation: true, text: 'I could not verify the solution.' };
  const steps = [
    `Equations: ${pieces.join(' and ')}`,
    'Step 1: Write both equations in the form ax + by = c.',
    `Step 2: Use elimination. Multiply to match coefficients and subtract: (${fmt(one.x)})(${fmt(two.y)}) − (${fmt(two.x)})(${fmt(one.y)}) = ${fmt(det)}.`,
    `Step 3: Solve for ${xVar}: ${xVar} = ${fmt(x)}.`,
    `Step 4: Substitute into the first equation: ${fmt(one.x)}(${fmt(x)}) + ${fmt(one.y)}${yVar} = ${fmt(one.c)}, so ${yVar} = ${fmt(y)}.`,
    `Check: first equation gives ${fmt(checkOne)} (expected ${fmt(one.c)}), second gives ${fmt(checkTwo)} (expected ${fmt(two.c)}).`,
  ];
  return { value: `${xVar} = ${fmt(x)}, ${yVar} = ${fmt(y)}`, text: [`Solution: ${xVar} = ${fmt(x)}, ${yVar} = ${fmt(y)}`, '', ...steps].join('\n') };
}

function wordProblem(question) {
  const local = elapsedTime(question) || statistics(question) || shapeMath(question) || billMath(question) || fractionAnswer(question);
  if (local) return local;
  let match = /(?:if\s+)?(\d+)\s+([a-z]+)\s+costs?\s+\$?([\d,]+(?:\.\d+)?)[,.]?\s*(?:how much|what(?:'s| is) the (?:cost|price)|find the cost)[^?]*?\b(\d+)\s+([a-z]+)/i.exec(question);
  if (match) {
    const qty = Number(match[1]), cost = Number(match[3].replaceAll(',', '')), want = Number(match[4]);
    if (qty > 0 && want > 0 && [cost, qty, want].every(n => Number.isFinite(n) && n < 1e10) &&
      match[2].toLowerCase().replace(/s$/, '') === match[5].toLowerCase().replace(/s$/, '')) {
      const unit = cost / qty, total = cost * want / qty;
      const precision = Number(unit.toFixed(2)) === unit ? money(unit) : 'about $' + fmt(unit);
      return { value: money(total), text: 'Answer: ' + money(total) + '\n\nStep 1 · Unit price = ' + money(cost) +
        ' ÷ ' + qty + ' = ' + precision + '.\nStep 2 · Scale the full cost before rounding. ' +
        money(cost) + ' × ' + want + ' ÷ ' + qty + ' = ' + money(total) + '.\nCheck · ' +
        money(total) + ' ÷ ' + want + ' ≈ ' + money(total / want) + ' per item.' };
    }
  }
  match = /(?:travels?|goes?|runs?|covers?|moves?|flies?)\s+(\d+(?:\.\d+)?)\s*(km|kilomet(?:er|re)s?|miles?|m)\s+in\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|min)\b/i.exec(question);
  if (match && /speed/i.test(question)) {
    const distance = Number(match[1]);
    let hours = Number(match[3]);
    if (/min/i.test(match[4])) hours /= 60;
    if (!hours || !Number.isFinite(distance + hours)) return null;
    const speed = distance / hours;
    const unit = /miles?/i.test(match[2]) ? 'mph' : /^m$/i.test(match[2]) ? 'm/h' : 'km/h';
    return { value: `${fmt(speed)} ${unit}`, text: `Average speed: ${fmt(speed)} ${unit}\n\nStep 1: Use speed = distance ÷ time.\nStep 2: ${distance} ÷ ${fmt(hours)} = ${fmt(speed)} ${unit}${/min/i.test(match[4]) ? ` (${match[3]} minutes = ${fmt(hours)} hours)` : ''}.\nCheck: ${fmt(speed)} ${unit} × ${fmt(hours)} h = ${distance}.` };
  }
  match = /(?:goes?|travels?|drives?|covers?|runs?|flies?)\s+(\d+(?:\.\d+)?)\s*(km|kilomet(?:er|re)s?|miles?|m)\s+at\s+(\d+(?:\.\d+)?)\s*(km\/h|kmh|kph|mph|miles? per hour|mi\/h)/i.exec(question);
  if (match && /how long|how much time|trip take|time/i.test(question)) {
    const miles = /^mile/i.test(match[2]);
    if (miles !== /^m/i.test(match[4]) || /^m$/i.test(match[2])) return null;
    const distance = Number(match[1]), speed = Number(match[3]);
    if (!speed || !Number.isFinite(distance + speed)) return null;
    const hours = distance / speed;
    return { value: `${fmt(hours)} hours`, text: `Time: ${fmt(hours)} hours\n\nStep 1: Use time = distance ÷ speed.\nStep 2: ${distance} ÷ ${speed} = ${fmt(hours)} hours.\nCheck: ${speed} × ${fmt(hours)} = ${distance}.` };
  }
  match = /\bsimple interest(?:\s+on|\s+of|\s+for)?\s*\$?([\d,]+(?:\.\d+)?)\s*(?:at|@)\s*([\d.]+)\s*%\s*(?:per (?:year|annum))?\s*(?:for)?\s*([\d.]+)\s*(years?|months?)/i.exec(question);
  if (match) {
    const principal = Number(match[1].replaceAll(',', ''));
    const rate = Number(match[2]);
    const years = /month/i.test(match[4]) ? Number(match[3]) / 12 : Number(match[3]);
    const interest = principal * rate * years / 100;
    if (![interest, principal + interest].every(Number.isFinite)) return null;
    return { value: money(interest), text: `Simple interest: ${money(interest)}\n\nStep 1: Use I = P × r × t.\nStep 2: P = ${money(principal)}, r = ${fmt(rate / 100)}, t = ${fmt(years)} years.\nStep 3: ${money(principal)} × ${fmt(rate / 100)} × ${fmt(years)} = ${money(interest)}\nTotal amount: ${money(principal + interest)}` };
  }
  match = /(?:costs?|priced at|price is|cost is)\s*\$?([\d.]+)[^.!?]*?(?:reduced|discounted|decreased|marked down|sale)(?:\s+by)?\s*([\d.]+)\s*%/i.exec(question);
  if (!match) match = /([\d.]+)\s*%\s*off[^.!?]*?(?:costs?|priced at|price is)\s*\$?([\d.]+)/i.exec(question);
  if (match && /price|cost/i.test(question)) {
    let cost, rate;
    if (/%\s*off/i.test(match[0]) && /(?:costs?|priced at|price is)\s*\$?([\d.]+)/i.test(match[0])) {
      rate = Number(match[1]); cost = Number(match[2]);
      const reverse = /(?:costs?|priced at|price is)\s*\$?([\d.]+)[^]*?([\d.]+)\s*%/i.exec(match[0]);
      if (reverse && match.index === 0 && !/%\s*off[^]*?costs/i.test(match[0])) { cost = Number(reverse[1]); rate = Number(reverse[2]); }
    } else { cost = Number(match[1]); rate = Number(match[2]); }
    if (!Number.isFinite(cost) || !Number.isFinite(rate) || rate > 100 || rate < 0) return null;
    const discount = cost * rate / 100;
    const final = cost - discount;
    return { value: money(final), text: `New price: ${money(final)}\n\nStep 1: Find the discount: ${fmt(rate)}% of ${money(cost)} = ${money(discount)}\nStep 2: Subtract the discount: ${money(cost)} − ${money(discount)} = ${money(final)}` };
  }
  return numberTheory(question);
}

export function looksLikeMath(question) {
  const text = String(question || '').trim();
  if (!text || text.length > 400) return false;
  if (/\b(?:median|mean|mode|range|area|perimeter|circumference|radius|discount|sales tax|tip|[a-z]+\s+off|split|as a fraction|in lowest terms|elapsed time)\b/i.test(text) && /\d/.test(text)) return true;
  if (/\b(?:from|between)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+(?:and|to|until)\s+\d{1,2}/i.test(text)) return true;
  if (/^(?:@?math\b|solve\b|calculate\b|compute\b)/i.test(text) && /[=+\-*/^%\d]/i.test(text)) return true;
  if (/\b(?:solve|calculate|compute|work out)\b/i.test(text) && /[a-z]\s*=|=\s*[-\d]\d*\s*[+\-*/^]?\s*\d|\d\s*[+\-*/^]\s*\d/i.test(text)) return true;
  return /\b(?:quadratic|simultaneous|equation|gcd|greatest common (?:divisor|factor)|lcm|least common multiple|prime (?:factors?|factori[zs]ation)|factorize|factorise|simplify\s+(?:the fraction\s+)?\d+\s*\/\s*\d+|average of|mean of|median of|mode of|simple interest|prime number)\b/i.test(text)
    || /^is\s+\d+\s+(?:a\s+)?prime\b/i.test(text)
    || /\bif\s+\d+\s+[a-z]+\s+costs?\b/i.test(text)
    || /\b(?:travels?|goes?|drives?|covers?|runs?|flies?)\s+\d+(?:\.\d+)?\s*(?:km|miles?|m)\b/i.test(text)
    || /\b(?:costs?|priced at|price is)\b[^.!?]*?\b(?:reduced|discounted|decreased|off)\b[^.!?]*?\d+\s*%/i.test(text)
    || /\b(?:compound|simple)\s+interest\b/i.test(text)
    || /\bbetween\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+and\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?/i.test(text);
}

export function solveAdvancedMath(input) {
  if (typeof input !== 'string' || input.length > 600) return null;
  const text = input.trim().replace(/\s*(?:,|and)?\s+(?:show|explain) (?:me )?(?:the |all |your )?(?:steps|work|working|solution)[?.!]*$/i, '');
  const quadratic = solveQuadratic(text);
  if (quadratic) return quadratic;
  if (/^\s*(?:solve|find|calculate)\b/i.test(text)) {
    // Allow "solve 2x + y = 7 and x - y = 2".
    const system = solveSystem(text);
    if (system) return system;
  }
  return wordProblem(text);
}

// One decision for dashboard and standalone. No arbitrary reply text or
// workspace content is ever interpolated into the calculation.
export function mathReply(input, previous, force = false) {
  if (typeof input !== 'string' || input.length > 600) return null;
  const text = input.trim()
    .replace(/^(?:(?:please|pls)\s+)?(?:(?:can|could)\s+you\s+)?(?:help\s+me\s+)?/i, '')
    .replace(/^(?:i\s+(?:don'?t|do\s+not)\s+know\s+)?(?:how\s+(?:do\s+i|to|can\s+i)\s+)?(?=(?:solve|calculate|compute)\b)/i, '');
  if (/^(?:write|code|explain this code|debug|find in|search|look up|summari[sz]e)\b/i.test(text)) return null;
  // Existing fast cards are shared with search suggestions. Only intercept
  // more involved bills and percentage questions they do not understand.
  if (/%|percent|split|tip|off\b/i.test(text) &&
      ['percent', 'tip', 'split'].includes(instantPreview(text).answer?.kind)) return null;
  const answer = fractionAnswer(text) || arithmeticRequest(text, previous?.calculation) ||
    ((force || looksLikeMath(text)) ? solveAdvancedMath(text) || solveMath(text) : null);
  if (!answer) return null;
  const invalid = /(?:\bNaN\b|\bInfinity\b)/.test(answer.text);
  return {
    kind: 'local', agent: 'general', label: 'Math', heading: 'Math', private: true, sources: [],
    text: invalid ? 'The values are outside my calculator’s range. Try smaller numbers.' : answer.text,
    ...(answer.clarify ? { clarify: true } : {}),
    ...(answer.partial ? { partial: true } : {}),
    ...(answer.error || answer.limitation || invalid ? { limitation: true } : {}),
    ...(answer.calculation ? { calculation: answer.calculation, plain: answer.plain } : {}),
  };
}
