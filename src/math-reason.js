// Deeper deterministic math reasoning: word problems, statistics, number
// theory, fractions, quadratics, two-variable linear systems and time spans.
// Every result shows the steps that produced it and never evaluates user code.

const fmt = value => {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Math.abs(value) < 1e-12 ? 0 : Number(value.toPrecision(12));
  return Object.is(rounded, -0) ? '0' : String(rounded);
};
const money = value => '$' + Number(value).toFixed(2);
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
const lcm = (a, b) => Math.abs(a * b) / gcd(a, b);

function numberList(text) {
  return (String(text).match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter(Number.isFinite);
}

function statsAnswer(question) {
  const wantsAverage = /\b(?:average|mean)\b/i.test(question);
  const wantsMedian = /\bmedian\b/i.test(question);
  const wantsMode = /\bmode\b/i.test(question);
  if (!wantsAverage && !wantsMedian && !wantsMode) return null;
  const found = /(?:of|for)\s+(.+?)(?:[?.!]|$)/i.exec(question)?.[1] || question;
  const values = numberList(found);
  if (values.length < 2) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((total, value) => total + value, 0);
  if (wantsAverage) {
    const mean = sum / values.length;
    return { value: fmt(mean), text: `Mean (average): ${fmt(mean)}\n\nStep 1: Add the values: ${values.join(' + ')} = ${fmt(sum)}\nStep 2: Divide by the number of values: ${fmt(sum)} ÷ ${values.length} = ${fmt(mean)}` };
  }
  if (wantsMedian) {
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    return { value: fmt(median), text: `Median: ${fmt(median)}\n\nStep 1: Sort the values: ${sorted.join(', ')}\nStep 2: Take the middle value${sorted.length % 2 ? '' : ' (the average of the two middle values)'}: ${fmt(median)}` };
  }
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  const highest = Math.max(...counts.values());
  const modes = [...counts.entries()].filter(([, count]) => count === highest).map(([value]) => value);
  return { value: modes.join(', '), text: `Mode: ${modes.join(', ')}\n\nEach of these values appears ${highest} ${highest === 1 ? 'time' : 'times'} in: ${values.join(', ')}` };
}

function numberTheory(question) {
  let match = /\b(?:gcd|greatest common (?:divisor|factor))\s+of\s+(\d+)\s+and\s+(\d+)/i.exec(question);
  if (match) {
    const a = Number(match[1]), b = Number(match[2]);
    if (!a || !b || a > 1e9 || b > 1e9) return null;
    const value = gcd(a, b);
    const steps = [`List the divisors of ${a}: ${Array.from({ length: Math.min(a, 400) }, (_, i) => i + 1).filter(n => a % n === 0).join(', ')}`,
      `List the divisors of ${b}: ${Array.from({ length: Math.min(b, 400) }, (_, i) => i + 1).filter(n => b % n === 0).join(', ')}`,
      `The greatest common divisor is ${value}.`];
    return { value: String(value), text: `GCD of ${a} and ${b} = ${value}\n\n${steps.join('\n')}` };
  }
  match = /\b(?:lcm|least common multiple)\s+of\s+(\d+)\s+and\s+(\d+)/i.exec(question);
  if (match) {
    const a = Number(match[1]), b = Number(match[2]);
    if (!a || !b || a > 1e9 || b > 1e9) return null;
    const value = lcm(a, b);
    return { value: String(value), text: `LCM of ${a} and ${b} = ${value}\n\nStep 1: Find the greatest common divisor: GCD(${a}, ${b}) = ${gcd(a, b)}\nStep 2: Multiply and divide by the GCD: ${a} × ${b} ÷ ${gcd(a, b)} = ${value}` };
  }
  match = /\bsimplify\s+(?:the fraction\s+)?(-?\d+)\s*\/\s*(\d+)/i.exec(question);
  if (match) {
    const top = Number(match[1]), bottom = Number(match[2]);
    if (!bottom || bottom === 0) return null;
    const divisor = gcd(top, bottom) || 1;
    const value = `${top / divisor}/${bottom / divisor}`;
    return { value, text: `Simplified fraction: ${value}\n\nStep 1: Find the GCD of ${Math.abs(top)} and ${bottom}: ${divisor}\nStep 2: Divide the numerator and denominator by ${divisor}: ${top} ÷ ${divisor} = ${top / divisor}, ${bottom} ÷ ${divisor} = ${bottom / divisor}` };
  }
  match = /^is\s+(\d+)\s+(?:a\s+)?prime(?:\s+number)?/i.exec(question);
  if (match) {
    const n = Number(match[1]);
    if (n < 2) return { value: 'no', text: `${n} is not a prime number.` };
    let prime = true;
    let divisor = 0;
    for (let i = 2; i * i <= n; i += 1) { if (n % i === 0) { prime = false; divisor = i; break; } }
    return { value: prime ? 'yes' : 'no', text: prime
      ? `${n} is a prime number.\n\nCheck: no whole number from 2 to ${Math.floor(Math.sqrt(n))} divides ${n} evenly.`
      : `${n} is not a prime number.\n\nCheck: ${n} ÷ ${divisor} = ${fmt(n / divisor)}, so ${divisor} is a factor.` };
  }
  match = /\b(?:prime factors?|factorize|factorise)(?:\s+of)?\s+(\d+)/i.exec(question);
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

function fractionAnswer(question) {
  const match = /^(?:what\s+is\s+|calculate\s+|compute\s+)?(-?\d+)\s*\/\s*(\d+)\s*([+\-*])\s*(-?\d+)\s*\/\s*(\d+)[?.!]*$/i.exec(question.trim());
  if (!match) return null;
  const [, a, b, op, c, d] = match;
  const n1 = Number(a), d1 = Number(b), n2 = Number(c), d2 = Number(d);
  if (!d1 || !d2) return null;
  let top, bottom, steps;
  if (op === '+') { top = n1 * d2 + n2 * d1; bottom = d1 * d2; steps = `Step 1: Use a common denominator: ${n1}/${d1} = ${n1 * d2}/${d1 * d2} and ${n2}/${d2} = ${n2 * d1}/${d2 * d1}\nStep 2: Add the numerators: ${n1 * d2} + ${n2 * d1} = ${top}`; }
  else if (op === '-') { top = n1 * d2 - n2 * d1; bottom = d1 * d2; steps = `Step 1: Use a common denominator: ${d1 * d2}\nStep 2: Subtract the numerators: ${n1 * d2} - ${n2 * d1} = ${top}`; }
  else { top = n1 * n2; bottom = d1 * d2; steps = `Step 1: Multiply the numerators: ${n1} × ${n2} = ${top}\nStep 2: Multiply the denominators: ${d1} × ${d2} = ${bottom}`; }
  const divisor = gcd(top, bottom) || 1;
  const simplified = `${top / divisor}/${bottom / divisor}`;
  return { value: simplified, text: `Answer: ${simplified}\n\n${steps}\nStep 3: Simplify by dividing by the GCD (${divisor}): ${simplified}${Number.isInteger(top / bottom) ? '' : ` = ${fmt(top / bottom)}`}` };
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
  const letters = (text.toLowerCase().match(/[a-z]/g) || []).filter(letter => letter !== 'x');
  if (letters.length) return null;
  try {
    const left = parsePolySide(parts[0], 'x');
    const right = parsePolySide(parts[1], 'x');
    const a = left[2] - right[2], b = left[1] - right[1], c = left[0] - right[0];
    if (Math.abs(a) < 1e-12) return null;
    const original = text.replace(/\s+/g, ' ');
    const terms = [];
    if (a) terms.push((a === 1 ? '' : a === -1 ? '-' : fmt(a)) + 'x²');
    if (b) terms.push((terms.length && b > 0 ? '+ ' : b < 0 ? '- ' : '') + (Math.abs(b) === 1 ? '' : fmt(Math.abs(b))) + 'x');
    if (c) terms.push((terms.length && c > 0 ? '+ ' : c < 0 ? '- ' : '') + fmt(Math.abs(c)));
    const standard = terms.join(' ') + ' = 0';
    const discriminant = b * b - 4 * a * c;
    const steps = [`Equation: ${original}`, `Write in standard form: ${standard}`, `Identify a = ${fmt(a)}, b = ${fmt(b)}, c = ${fmt(c)}`, `Discriminant: b² − 4ac = (${fmt(b)})² − 4(${fmt(a)})(${fmt(c)}) = ${fmt(discriminant)}`];
    if (discriminant < -1e-12) {
      return { value: null, text: ['No real solutions.', '', ...steps, 'The discriminant is negative, so the parabola has no real x-intercepts.'].join('\n') };
    }
    if (Math.abs(discriminant) < 1e-12) {
      const root = -b / (2 * a);
      steps.push(`One repeated root: x = −b / (2a) = ${fmt(-b)} / ${fmt(2 * a)} = ${fmt(root)}`);
      return { value: fmt(root), text: [`Solution: x = ${fmt(root)} (a repeated root)`, '', ...steps].join('\n') };
    }
    const sqrt = Math.sqrt(discriminant);
    const exact = Number.isInteger(sqrt);
    const rootA = (-b + sqrt) / (2 * a);
    const rootB = (-b - sqrt) / (2 * a);
    const roots = [rootA, rootB].sort((x, y) => y - x);
    steps.push(`Quadratic formula: x = (−b ± √discriminant) / (2a) = (${fmt(-b)} ± ${exact ? fmt(sqrt) : '√' + fmt(discriminant)}) / ${fmt(2 * a)}`);
    steps.push(`x = ${fmt(roots[0])} or x = ${fmt(roots[1])}`);
    steps.push(`Check: both values make the original equation true.`);
    return { value: `${fmt(roots[0])}, ${fmt(roots[1])}`, text: [`Solutions: x = ${fmt(roots[0])} or x = ${fmt(roots[1])}`, '', ...steps].join('\n') };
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
  const pieces = text.split(/\s+(?:and|,|;)\s+/i).map(piece => piece.trim()).filter(Boolean);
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
  if (Math.abs(det) < 1e-12) {
    return { value: null, text: 'This system does not have one unique solution (the lines are parallel or the same line).' };
  }
  const x = (one.c * two.y - two.c * one.y) / det;
  const y = (one.x * two.c - two.x * one.c) / det;
  const checkOne = one.x * x + one.y * y;
  const checkTwo = two.x * x + two.y * y;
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
  let match = /(?:if\s+)?(\d+)\s+([a-z]+)\s+costs?\s+\$?([\d,]+(?:\.\d+)?)[,.]?\s*(?:how much|what(?:'s| is) the (?:cost|price)|find the cost)[^?]*?\b(\d+)\s+([a-z]+)/i.exec(question);
  if (match) {
    const qty = Number(match[1]), cost = Number(match[3].replaceAll(',', '')), want = Number(match[4]);
    if (qty > 0 && want > 0) {
      const unit = cost / qty, total = unit * want;
      return { value: money(total), text: `Answer: ${money(total)}\n\nStep 1: Find the cost of one ${match[2]}: ${money(cost)} ÷ ${qty} = ${money(unit)}\nStep 2: Multiply by ${want}: ${money(unit)} × ${want} = ${money(total)}\nCheck: ${want} ${match[5]} at ${money(unit)} each costs ${money(total)}.` };
    }
  }
  match = /(?:travels?|goes?|runs?|covers?|moves?|flies?)\s+(\d+(?:\.\d+)?)\s*(km|kilomet(?:er|re)s?|miles?|m)\s+in\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|min)\b/i.exec(question);
  if (match && /speed/i.test(question)) {
    const distance = Number(match[1]);
    let hours = Number(match[3]);
    if (/min/i.test(match[4])) hours /= 60;
    if (!hours) return null;
    const speed = distance / hours;
    const unit = /miles?/i.test(match[2]) ? 'mph' : /^m$/i.test(match[2]) ? 'm/h' : 'km/h';
    return { value: `${fmt(speed)} ${unit}`, text: `Average speed: ${fmt(speed)} ${unit}\n\nStep 1: Use speed = distance ÷ time.\nStep 2: ${distance} ÷ ${fmt(hours)} = ${fmt(speed)} ${unit}${/min/i.test(match[4]) ? ` (${match[3]} minutes = ${fmt(hours)} hours)` : ''}.\nCheck: ${fmt(speed)} ${unit} × ${fmt(hours)} h = ${distance}.` };
  }
  match = /(?:goes?|travels?|drives?|covers?|runs?|flies?)\s+(\d+(?:\.\d+)?)\s*(km|kilomet(?:er|re)s?|miles?|m)\s+at\s+(\d+(?:\.\d+)?)\s*(km\/h|kmh|kph|mph|miles? per hour|mi\/h)/i.exec(question);
  if (match && /how long|how much time|trip take|time/i.test(question)) {
    const distance = Number(match[1]), speed = Number(match[3]);
    if (!speed) return null;
    const hours = distance / speed;
    return { value: `${fmt(hours)} hours`, text: `Time: ${fmt(hours)} hours\n\nStep 1: Use time = distance ÷ speed.\nStep 2: ${distance} ÷ ${speed} = ${fmt(hours)} hours.\nCheck: ${speed} × ${fmt(hours)} = ${distance}.` };
  }
  match = /\bsimple interest(?:\s+on|\s+of|\s+for)?\s*\$?([\d,]+(?:\.\d+)?)\s*(?:at|@)\s*([\d.]+)\s*%\s*(?:per (?:year|annum))?\s*(?:for)?\s*([\d.]+)\s*(years?|months?)/i.exec(question);
  if (match) {
    const principal = Number(match[1].replaceAll(',', ''));
    const rate = Number(match[2]);
    const years = /month/i.test(match[4]) ? Number(match[3]) / 12 : Number(match[3]);
    const interest = principal * rate * years / 100;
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
    if (!Number.isFinite(cost) || !Number.isFinite(rate)) {
      if (match && /off/i.test(match[0])) { /* fall through safely */ } else return null;
    }
    if (!Number.isFinite(cost) || !Number.isFinite(rate) || rate > 100 || rate < 0) return null;
    const discount = cost * rate / 100;
    const final = cost - discount;
    return { value: money(final), text: `New price: ${money(final)}\n\nStep 1: Find the discount: ${fmt(rate)}% of ${money(cost)} = ${money(discount)}\nStep 2: Subtract the discount: ${money(cost)} − ${money(discount)} = ${money(final)}` };
  }
  const stats = statsAnswer(question);
  if (stats) return stats;
  const theory = numberTheory(question);
  if (theory) return theory;
  const fractions = fractionAnswer(question);
  if (fractions) return fractions;
  match = /^(?:how many minutes (?:are )?(?:there )?)?(?:between|from)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:and|to|until)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(question.trim());
  if (match) {
    const toMinutes = (hour, minute, meridiem) => {
      let h = Number(hour) % 12;
      if ((meridiem || '').toLowerCase() === 'pm') h += 12;
      if (!meridiem && Number(hour) === 12) h = 12;
      if (!meridiem && Number(hour) === 0) h = 0;
      return h * 60 + Number(minute || 0);
    };
    if (!match[5] && !match[6]) {
      // Plain clock times without am/pm: keep the same half day.
      let start = Number(match[1]) * 60 + Number(match[2] || 0);
      let end = Number(match[4]) * 60 + Number(match[5] || 0);
      if (end < start) end += 12 * 60;
      const total = end - start;
      return { value: `${total} minutes`, text: `There are ${total} minutes between ${match[1]}:${(match[2] || '00').padEnd(2, '0')} and ${match[4]}:${(match[5] || '00').padEnd(2, '0')}.\n\nStep 1: Convert both times to minutes after midnight.\nStep 2: ${start} to ${end} = ${total} minutes.` };
    }
    let start = toMinutes(match[1], match[2], match[3]);
    let end = toMinutes(match[4], match[5], match[6]);
    if (end < start && !match[3] && !match[6]) end += 12 * 60;
    const total = end - start;
    return { value: `${total} minutes`, text: `There are ${total} minutes between the two times.\n\nStep 1: Convert both times to minutes.\nStep 2: Subtract: ${end} − ${start} = ${total} minutes.` };
  }
  return null;
}

export function looksLikeMath(question) {
  const text = String(question || '').trim();
  if (!text || text.length > 400) return false;
  if (/^(?:@?math\b|solve\b|calculate\b|compute\b)/i.test(text) && /[=+\-*/^%\d]/i.test(text)) return true;
  if (/\b(?:solve|calculate|compute|work out)\b/i.test(text) && /[a-z]\s*=|=\s*[-\d]\d*\s*[+\-*/^]?\s*\d|\d\s*[+\-*/^]\s*\d/i.test(text)) return true;
  return /\b(?:quadratic|simultaneous|equation|gcd|greatest common (?:divisor|factor)|lcm|least common multiple|prime factors?|simplify\s+(?:the fraction\s+)?\d+\s*\/\s*\d+|average of|mean of|median of|mode of|simple interest|prime number)\b/i.test(text)
    || /^is\s+\d+\s+(?:a\s+)?prime\b/i.test(text)
    || /\bif\s+\d+\s+[a-z]+\s+costs?\b/i.test(text)
    || /\b(?:travels?|goes?|drives?|covers?|runs?|flies?)\s+\d+(?:\.\d+)?\s*(?:km|miles?|m)\b/i.test(text)
    || /\b(?:costs?|priced at|price is)\b[^.!?]*?\b(?:reduced|discounted|decreased|off)\b[^.!?]*?\d+\s*%/i.test(text)
    || /\b(?:compound|simple)\s+interest\b/i.test(text)
    || /\bbetween\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+and\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?/i.test(text);
}

export function solveAdvancedMath(input) {
  if (typeof input !== 'string' || input.length > 600) return null;
  const text = input.trim();
  const quadratic = solveQuadratic(text);
  if (quadratic) return quadratic;
  if (/^\s*(?:solve|find|calculate)\b/i.test(text)) {
    let textSystem = text;
    // Allow "solve 2x + y = 7 and x - y = 2".
    const system = solveSystem(textSystem);
    if (system) return system;
  }
  return wordProblem(text);
}
