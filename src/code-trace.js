// Walk only a literal numeric array with a small set of side-effect-free
// transformations. Reject unknown variables, calls and trailing statements.
// Nothing from the input is evaluated as JavaScript.
const binary = new Map([
  ['+', (a, b) => a + b], ['-', (a, b) => a - b], ['*', (a, b) => a * b],
  ['/', (a, b) => a / b], ['%', (a, b) => a % b], ['**', (a, b) => a ** b],
]);
const compare = new Map([
  ['<', (a, b) => a < b], ['<=', (a, b) => a <= b], ['>', (a, b) => a > b],
  ['>=', (a, b) => a >= b], ['===', (a, b) => a === b], ['!==', (a, b) => a !== b],
]);
const display = values => '[' + values.join(', ') + ']';
const valid = number => Number.isFinite(number) && Math.abs(number) <= Number.MAX_SAFE_INTEGER && !Object.is(number, -0);

export function traceArray(code) {
  const input = code.trim().replace(/^```(?:javaScript|js)?\s*\n([\s\S]+)\n```$/i, '$1').trim();
  if (input.length > 800) return null;
  const array = /^(?:(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*)?\[([^\]]*)\]\s*((?:\s*\.[\s\S]+))$/.exec(input);
  if (!array) return null;
  const literal = array[2].trim();
  const items = literal ? literal.split(',').map(s => s.trim()) : [];
  if (items.length > 32 || items.some(item => !/^-?(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)$/.test(item))) return null;
  let values = items.map(Number);
  if (!values.every(valid)) return null;
  const original = display(values);
  const steps = [];
  let rest = array[3].trim().replace(/;$/, '').trim();
  let answer;
  while (rest) {
    if (steps.length === 5 || answer !== undefined) return null;
    const next = /^\.(map|filter)\(\s*(?:\(\s*([a-zA-Z_$][\w$]*)\s*\)|([a-zA-Z_$][\w$]*))\s*=>\s*([a-zA-Z_$][\w$]*)\s*(\*\*|!==|===|<=|>=|[+\-*/%<>])\s*([a-zA-Z_$][\w$]*|-?(?:0|[1-9]\d*)(?:\.\d+)?)\s*\)/.exec(rest);
    if (!next) {
      const reduce = /^\.reduce\(\s*\(\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\)\s*=>\s*\1\s*([+*])\s*\2\s*,\s*(-?(?:0|[1-9]\d*)(?:\.\d+)?)\s*\)$/.exec(rest);
      if (!reduce || reduce[1] === reduce[2] || !valid(Number(reduce[4]))) return null;
      const operation = binary.get(reduce[3]);
      let total = Number(reduce[4]);
      for (const n of values) {
        total = operation(total, n);
        if (!valid(total)) return null;
      }
      steps.push('`reduce` starts at ' + reduce[4] + ' and ' + (reduce[3] === '+' ? 'adds' : 'multiplies by') +
        ' each remaining value, giving ' + total + '.');
      answer = total;
      break;
    }
    const [, method, bracketed, single, parameter, op, rhs] = next;
    if ((bracketed || single) !== parameter || (rhs !== parameter && !valid(Number(rhs)))) return null;
    const action = (method === 'map' ? binary : compare).get(op);
    if (!action || (op === '**' && (rhs === parameter || Math.abs(Number(rhs)) > 10))) return null;
    const apply = n => action(n, rhs === parameter ? n : Number(rhs));
    values = method === 'map' ? values.map(apply) : values.filter(apply);
    if (!values.every(valid)) return null;
    const explanation = method === 'map' ? '`map` transforms each item with ' : '`filter` keeps items where ';
    steps.push(explanation + '`' + parameter + ' ' + op + ' ' + rhs + '` → ' + display(values) + '.');
    rest = rest.slice(next[0].length).trim();
  }
  if (!steps.length) return null;
  const result = answer ?? display(values);
  return ['Input: ' + original, ...steps.map((step, i) => (i + 1) + '. ' + step),
    (array[1] ? '`' + array[1] + '`' : 'Output') + ' = ' + result,
    'The original array stays unchanged. This is a static trace of the expressions shown.'].join('\n\n');
}

// Validate the grammar with JSON.parse, then preserve the original tokens.
// JSON.stringify would silently lose large integer digits and duplicate keys.
export function prettyJson(input) {
  const raw = input.trim();
  if (!raw) return { empty: true };
  if (raw.length > 6000) return { limited: true };
  try { JSON.parse(raw); }
  catch (error) {
    const offset = /position (\d+)/.exec(error.message)?.[1];
    const place = offset && raw.slice(0, Number(offset)).split('\n');
    return { error: true, at: place ? ' near line ' + place.length + ', column ' + (place.at(-1).length + 1) : '' };
  }
  const tokens = raw.match(/"(?:[^"\\]|\\.)*"|[^"[\]{}:,\s]+|[\[\]{}:,]/g);
  const lines = [];
  let line = '', depth = 0;
  const flush = () => { if (line) lines.push('  '.repeat(depth) + line); line = ''; };
  for (const [i, token] of tokens.entries()) {
    if (token === '[' || token === '{') {
      line += token;
      if (!/^[}\]]$/.test(tokens[i + 1])) { flush(); depth++; }
    } else if (token === ']' || token === '}') {
      if (!/^[{[]$/.test(tokens[i - 1])) { flush(); depth--; }
      line += token;
    } else if (token === ',') { line += token; flush(); }
    else line += token === ':' ? ': ' : token;
    if (depth > 40 || lines.length > 1200) return { limited: true };
  }
  flush();
  const result = lines.join('\n');
  return result.length <= 6500 ? { result } : { limited: true };
}
