// Safe scientific calculator for the search instant answer. It reads a small
// expression grammar instead of evaluating user text as code.

const constants = { pi: Math.PI, π: Math.PI, e: Math.E, tau: Math.TAU, φ: (1 + Math.sqrt(5)) / 2 };
const functions = {
  sqrt: value => Math.sqrt(value),
  cbrt: value => Math.cbrt(value),
  abs: value => Math.abs(value),
  exp: value => Math.exp(value),
  ln: value => Math.log(value),
  log: value => Math.log10(value),
  log10: value => Math.log10(value),
  log2: value => Math.log2(value),
  sin: value => Math.sin(value),
  cos: value => Math.cos(value),
  tan: value => Math.tan(value),
  asin: value => Math.asin(value),
  acos: value => Math.acos(value),
  atan: value => Math.atan(value),
  sinh: value => Math.sinh(value),
  cosh: value => Math.cosh(value),
  tanh: value => Math.tanh(value),
  floor: value => Math.floor(value),
  ceil: value => Math.ceil(value),
  round: value => Math.round(value),
  sign: value => Math.sign(value),
};

const formatted = value => {
  if (!Number.isFinite(value)) return null;
  if (Math.abs(value) >= 1e12 || (Math.abs(value) > 0 && Math.abs(value) < 1e-6)) {
    return value.toExponential(6).replace(/\.?0+e/, 'e');
  }
  return String(Number(value.toPrecision(12)));
};

function factorial(value) {
  if (!Number.isInteger(value) || value < 0 || value > 170) return null;
  let total = 1;
  for (let i = 2; i <= value; i += 1) total *= i;
  return total;
}

function tokenize(source) {
  const list = [];
  let at = 0;
  while (at < source.length) {
    const rest = source.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) { at += space[0].length; continue; }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(rest);
    if (number) { list.push({ kind: 'number', value: Number(number[0]) }); at += number[0].length; continue; }
    const name = /^[a-zπφ]+/i.exec(rest);
    if (name) {
      const raw = name[0].toLowerCase();
      if (raw === 'deg' || raw === 'degrees') { list.push({ kind: 'deg' }); at += name[0].length; continue; }
      if (raw in constants) { list.push({ kind: 'number', value: constants[raw] }); at += name[0].length; continue; }
      if (raw in functions) { list.push({ kind: 'function', value: raw }); at += name[0].length; continue; }
      return null;
    }
    const char = rest[0];
    if ('+-*/^()!%π'.includes(char)) { list.push({ kind: char === 'π' ? 'number' : char, value: char === 'π' ? Math.PI : undefined }); at += 1; continue; }
    return null;
  }
  return list;
}

// Recursive descent with the usual precedence: factorial > power > unary >
// multiply/divide > add/subtract. Degree suffixes convert only directly after
// a number or grouped value; trig functions use radians otherwise.
export function calculateScientific(expression) {
  if (typeof expression !== 'string' || expression.length > 240) return null;
  const clean = expression.toLowerCase().replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-').replaceAll('π', 'pi');
  const list = tokenize(clean);
  if (!list || !list.length) return null;
  let at = 0;
  let degree = false;
  const peek = () => list[at];
  const take = kind => peek()?.kind === kind ? list[at++] : null;
  const parsePrimary = () => {
    const token = peek();
    if (!token) return null;
    if (token.kind === 'number') { at += 1; if (take('deg')) degree = true; return token.value; }
    if (token.kind === '(') {
      at += 1;
      const value = parseAdd();
      if (!take(')')) return null;
      if (take('deg')) degree = true;
      return value;
    }
    if (token.kind === 'function') {
      at += 1;
      let value;
      if (take('(')) {
        value = parseAdd();
        if (!take(')')) return null;
      } else value = parsePrimary();
      if (value === null) return null;
      if (degree && ['sin', 'cos', 'tan'].includes(token.value)) {
        value = value * Math.PI / 180;
        degree = false;
      }
      const result = functions[token.value](value);
      return Number.isFinite(result) ? result : null;
    }
    return null;
  };
  const parsePostfix = () => {
    let value = parsePrimary();
    if (value === null) return null;
    while (peek()?.kind === '!') {
      at += 1;
      value = factorial(value);
      if (value === null) return null;
    }
    if (peek()?.kind === '%') {
      // A trailing percent after a number means percent of 1 (50% = 0.5).
      const next = list[at + 1];
      if (!next || ['+', '-', '*', '/', ')', '^'].includes(next.kind)) {
        at += 1;
        value /= 100;
      }
    }
    return value;
  };
  const parsePower = () => {
    const base = parsePostfix();
    if (base === null) return null;
    if (take('^')) {
      const exponent = parseUnary();
      if (exponent === null) return null;
      const result = Math.pow(base, exponent);
      return Number.isFinite(result) ? result : null;
    }
    return base;
  };
  const parseUnary = () => {
    if (take('-')) { const value = parseUnary(); return value === null ? null : -value; }
    if (take('+')) return parseUnary();
    return parsePower();
  };
  const parseProduct = () => {
    let value = parseUnary();
    if (value === null) return null;
    while (peek() && ['*', '/', 'function', 'number', '(', 'deg'].includes(peek().kind)) {
      if (take('*')) {
        const right = parseUnary();
        if (right === null) return null;
        value *= right;
      } else if (take('/')) {
        const right = parseUnary();
        if (right === null || right === 0) return null;
        value /= right;
      } else {
        // Implicit multiplication: 2pi, 3(4+1), 2sin(30deg).
        const right = parseUnary();
        if (right === null) return null;
        value *= right;
      }
    }
    return value;
  };
  const parseAdd = () => {
    let value = parseProduct();
    if (value === null) return null;
    while (peek()?.kind === '+' || peek()?.kind === '-') {
      const sign = take(peek().kind).kind;
      const right = parseProduct();
      if (right === null) return null;
      value = sign === '+' ? value + right : value - right;
    }
    return value;
  };
  const value = parseAdd();
  if (value === null || at !== list.length || !Number.isFinite(value)) return null;
  return { value, display: formatted(value) };
}

export function scientificPreview(text) {
  const cleaned = String(text || '').trim().toLowerCase()
    .replace(/^(?:what(?:'s| is)|calculate|calc|compute|solve|evaluate)\s+/, '')
    .replace(/\s*=$/, '').trim();
  if (!/\b(?:sqrt|cbrt|sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|log|log10|log2|ln|abs|exp|floor|ceil|round|sign)\s*\(|[π]|\b(?:pi|tau|phi)\b|!|\b(?:e|tau)\b|\de[+-]?\d/.test(cleaned)) return null;
  if (/[a-z]{2,}\s+[a-z]{2,}/.test(cleaned.replace(/\b(?:sqrt|cbrt|sinh|cosh|tanh|asin|acos|atan|log10|log2|floor|ceil|round|sign|exp|abs|log|ln|sin|cos|tan|deg|degrees|pi|tau|phi)\b/g, ''))) return null;
  const result = calculateScientific(cleaned);
  if (!result) return null;
  return { kind: 'math', label: 'Scientific calculator', value: result.display, detail: cleaned };
}
