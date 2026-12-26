import { calculate } from './turbo-tools.js';

// Deterministic linear-equation solver with visible algebraic steps.
// It never evaluates arbitrary JavaScript and only accepts one variable.

const format = value => {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Number(value.toPrecision(12));
  return Object.is(rounded, -0) ? '0' : String(rounded);
};
const term = (a, b, variable) => {
  const parts = [];
  if (a) parts.push((a === 1 ? '' : a === -1 ? '−' : format(a)) + variable);
  if (parts.length && b < 0) parts.push('− ' + format(Math.abs(b)));
  else if (b || !parts.length) parts.push((parts.length ? '+ ' : '') + format(b));
  return parts.join(' ');
};

function parseExpression(text, variable) {
  const tokens = [];
  let position = 0;
  while (position < text.length) {
    const char = text[position];
    if (/\s/.test(char)) { position += 1; continue; }
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(text.slice(position));
    if (number) {
      tokens.push({ type: 'number', value: Number(number[0]) });
      position += number[0].length;
      continue;
    }
    if (/[a-z]/i.test(char)) {
      if (char.toLowerCase() !== variable) throw new Error('Use one variable in the equation.');
      tokens.push({ type: 'variable' });
      position += 1;
      continue;
    }
    if ('+-*/()'.includes(char)) {
      tokens.push({ type: char });
      position += 1;
      continue;
    }
    throw new Error('Use numbers, one variable, parentheses and + − × ÷ in the equation.');
  }
  if (!tokens.length || tokens.length > 120) throw new Error('Enter a short linear equation, such as 2x + 3 = 11.');
  let cursor = 0;
  const peek = () => tokens[cursor];
  const consume = type => (tokens[cursor]?.type === type ? tokens[cursor++] : null);
  const add = (left, right, sign) => ({ a: left.a + sign * right.a, b: left.b + sign * right.b });
  const multiply = (left, right) => {
    if (left.a && right.a) throw new Error('This solver handles linear equations only (no x × x).');
    return { a: left.a * right.b + right.a * left.b, b: left.b * right.b };
  };
  const divide = (left, right) => {
    if (right.a) throw new Error('Divide only by a number in a linear equation.');
    if (right.b === 0) throw new Error('Division by zero is not allowed.');
    return { a: left.a / right.b, b: left.b / right.b };
  };
  function unary() {
    if (consume('+')) return unary();
    if (consume('-')) {
      const next = unary();
      return { a: -next.a, b: -next.b };
    }
    return primary();
  }
  function product() {
    let result = unary();
    while (true) {
      if (consume('*')) result = multiply(result, unary());
      else if (consume('/')) result = divide(result, unary());
      else if (peek() && ['variable', '('].includes(peek().type)) result = multiply(result, unary());
      else break;
    }
    return result;
  }
  function sum() {
    let result = product();
    while (peek()?.type === '+' || peek()?.type === '-') {
      const operator = tokens[cursor++].type;
      result = add(result, product(), operator === '+' ? 1 : -1);
    }
    return result;
  }
  function primary() {
    const number = consume('number');
    if (number) return { a: 0, b: number.value };
    if (consume('variable')) return { a: 1, b: 0 };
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

export function solveMath(input) {
  if (typeof input !== 'string' || input.length > 600) return null;
  const prompt = input.trim().replaceAll('−', '-').replace(/\s*(?:,|and)?\s+(?:show|explain) (?:me )?(?:the |all |your )?(?:steps|work|working|solution)[?.!]*$/i, '');
  const text = prompt.replace(/^@?math\b\s*[:\-]?\s*/i, '').replace(/^please\s+/i, '')
    .replace(/^solve\s+(?:for\s+([a-z])\s*[:=]?\s*)?/i, '')
    .replace(/^(?:find|calculate)\s+([a-z])\s*[:=]\s*/i, '').trim();
  const explicitVariable = prompt.match(/solve\s+for\s+([a-z])\b/i)?.[1]?.toLowerCase();
  const equationMatch = /^([0-9a-z()+\-*/.×÷\s]+=[0-9a-z()+\-*/.×÷\s]+)[?.!]*$/i.exec(text.replace(/[?.!]+$/, ''));
  const rawEquation = equationMatch?.[1]?.trim();
  const looksLikeEquation = rawEquation && rawEquation.includes('=') && /[a-z]/i.test(rawEquation) && !/[a-z]{2,}/i.test(rawEquation.replace(/^solve\b/i, ''));
  if (!looksLikeEquation) {
    // Fall back to arithmetic when the user asks the Math agent for a plain calculation.
    if (/^(?:@?math\b)?\s*[-+*/^().\d\s×÷−]+$/i.test(prompt.replace(/^math\s*[:]?/i, '').trim()) && /\d/.test(prompt) && /[+\-*/^×÷−]/.test(prompt)) {
      try {
        const result = calculate(prompt.replace(/^math\s*[:]?/i, '').trim().replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-'));
        return { value: result.value, text: `${result.text}\n\nStep check: evaluate inside parentheses first, then powers, then × and ÷, then + and −.` };
      } catch { return null; }
    }
    if (/[a-z]\s*\^\s*\d/i.test(prompt) && prompt.includes('=')) {
      return { value: null, error: 'This solver handles linear equations only (no x × x).',
        text: 'I couldn’t solve that equation: This solver handles linear equations only (no x × x). Try a linear equation such as 2x + 3 = 11.' };
    }
    return null;
  }
  const [leftText, rightText] = rawEquation.split('=');
  const letters = (rawEquation.toLowerCase().match(/[a-z]/g) || []);
  const variable = explicitVariable || letters[0];
  if (!variable || letters.some(letter => letter !== variable)) return null;
  try {
    const left = parseExpression(leftText.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-'), variable);
    const right = parseExpression(rightText.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-'), variable);
    const coefficient = left.a - right.a;
    const rhs = right.b - left.b;
    const original = rawEquation.replace(/\s+/g, ' ').trim();
    if (![coefficient, rhs].every(Number.isFinite)) throw new Error('Use smaller numbers to avoid overflow.');
    const close = (a, b) => Math.abs(a - b) <= 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
    if (close(left.a, right.a)) {
      const textOut = close(left.b, right.b)
        ? `Every value of ${variable} works.\n\n${original}\nBoth sides are equal for all ${variable}. This is an identity.`
        : `There is no solution.\n\n${original}\nSimplifying gives 0 = ${format(rhs)}, which is never true.`;
      return { value: null, text: textOut };
    }
    const answer = rhs / coefficient;
    const checkLeft = left.a * answer + left.b;
    const checkRight = right.a * answer + right.b;
    if (![answer, checkLeft, checkRight].every(Number.isFinite) || Math.abs(checkLeft - checkRight) >
        16 * Number.EPSILON * Math.max(Math.abs(left.a * answer), Math.abs(right.a * answer), Math.abs(left.b), Math.abs(right.b))) {
      throw new Error('Rounding prevented a reliable check. Try smaller numbers.');
    }
    const steps = [
      `Equation: ${original}`,
      `Simplify each side: ${term(left.a, left.b, variable)} = ${term(right.a, right.b, variable)}`,
      `Move the ${variable} terms to one side and numbers to the other: ${format(coefficient)}${variable} = ${format(rhs)}`,
      `Divide both sides by ${format(coefficient)}: ${variable} = ${format(rhs)} ÷ ${format(coefficient)} = ${format(answer)}`,
      `Check: left side = ${format(checkLeft)}, right side = ${format(checkRight)}. Both match.`,
    ];
    return { value: format(answer), text: [`Solution: ${variable} = ${format(answer)}`, '', ...steps].join('\n') };
  } catch (error) {
    return { value: null, error: error.message, text: 'I couldn’t solve that equation: ' + error.message };
  }
}
