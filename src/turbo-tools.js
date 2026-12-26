// These tools run deterministic local code. They never call a model or a service.
export const TURBO_TOOLS = Object.freeze([
  Object.freeze({
    id: 'calculator', label: 'Calculator',
    description: 'Calculate with decimals, parentheses, + − × ÷, remainder (%), and powers (^).',
    example: '/calc (18 + 6) / 3',
  }),
  Object.freeze({
    id: 'focus', label: 'Focus plan',
    description: 'Split 1–240 minutes into balanced focus blocks and short breaks. Add an optional task.',
    example: '/focus 45 | Review reaction rates',
  }),
  Object.freeze({
    id: 'checklist', label: 'Notes to checklist',
    description: 'Make a checklist from your own lines of notes, keeping their wording.',
    example: '/checklist Gather references\nMake a first sketch\nAsk for feedback',
  }),
]);

const COMMANDS = Object.freeze({ calc: 'calculator', calculate: 'calculator', focus: 'focus', checklist: 'checklist' });

/** Only an explicit slash command selects a tool; ordinary chat is never inferred. */
export function detectTurboToolCommand(text) {
  if (typeof text !== 'string') return null;
  const match = /^\/(calc|calculate|focus|checklist)(?=$|\s)([\s\S]*)$/i.exec(text.trimStart());
  return match ? { id: COMMANDS[match[1].toLowerCase()], input: match[2].trim() } : null;
}

/** Answer an explicit numeric question while leaving other chat to the selected mode. */
export function answerTurboCalculation(text) {
  if (typeof text !== 'string') return null;
  const question = /^(?:please[ \t]+)?(?:what is|what's|calculate|compute|solve)[ \t]+([\d.()+*/%^×÷−\- \t]{1,512})[?!.]*$/i.exec(text.trim());
  if (!question || !/\d/.test(question[1]) || !/[+*/%^×÷−-]/.test(question[1].trim().slice(1)) || /%\s*$/.test(question[1])) return null;
  const expression = question[1].trim().replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-');
  try { return runTurboTool('calculator', expression).text; }
  catch { return null; }
}

function inputText(input, limit, emptyMessage) {
  if (typeof input !== 'string' || !input.trim()) throw new Error(emptyMessage);
  if (input.length > limit) throw new Error(`Keep this tool’s input to ${limit.toLocaleString('en-US')} characters or fewer.`);
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input)) throw new Error('Remove control characters and try again.');
  return input.trim();
}

export function calculate(input, onOperation) {
  const expression = inputText(input, 512, 'Enter an expression, such as (18 + 6) / 3.').replace(/\s+/g, ' ');
  const tokens = [];
  let position = 0;
  while (position < expression.length) {
    if (/\s/.test(expression[position])) { position += 1; continue; }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(expression.slice(position));
    if (number) {
      const value = Number(number[0]);
      if (value === 0 && /[1-9]/.test(number[0])) throw new Error('This number is too close to zero for this calculator.');
      tokens.push({ type: 'number', value, position });
      position += number[0].length;
    } else if ('+-*/%^()'.includes(expression[position])) {
      tokens.push({ type: expression[position], position });
      position += 1;
    } else {
      throw new Error(`Use decimal numbers, parentheses, and + - * / % ^ only. Check character ${position + 1}.`);
    }
    if (tokens.length > 200) throw new Error('This expression has too many parts. Try a smaller calculation.');
  }
  let cursor = 0;
  let operations = 0;
  const bounded = value => {
    if (!Number.isFinite(value)) throw new Error('This calculation does not have a finite real-number result.');
    if (Math.abs(value) > 1e100) throw new Error('This result is too large. Keep numbers within 10^100.');
    return value;
  };
  const useOperation = (left, operator, right, result) => {
    operations += 1;
    if (operations > 100) throw new Error('Use 100 operations or fewer in one calculation.');
    if (operator && onOperation) onOperation(left, operator, right, result);
  };
  const consume = type => tokens[cursor]?.type === type ? tokens[cursor++] : null;

  function sum(depth) {
    let result = product(depth);
    while (['+', '-'].includes(tokens[cursor]?.type)) {
      const operator = tokens[cursor++].type;
      const right = product(depth);
      const next = bounded(operator === '+' ? result + right : result - right);
      useOperation(result, operator, right, next);
      result = next;
    }
    return result;
  }

  function product(depth) {
    let result = unary(depth);
    while (['*', '/', '%'].includes(tokens[cursor]?.type)) {
      const operator = tokens[cursor++].type;
      const right = unary(depth);
      if (right === 0 && operator !== '*') throw new Error(operator === '/' ? 'Cannot divide by zero.' : 'A remainder needs a nonzero divisor.');
      const next = operator === '*' ? result * right : operator === '/' ? result / right : result % right;
      if (next === 0 && result !== 0 && right !== 0 && operator !== '%') throw new Error('This result is too close to zero for this calculator.');
      useOperation(result, operator, right, next);
      result = bounded(next);
    }
    return result;
  }

  function unary(depth) {
    if (depth > 32) throw new Error('This expression is nested too deeply. Use fewer parentheses, signs, or powers.');
    if (consume('+')) { useOperation(); return unary(depth + 1); }
    if (consume('-')) { useOperation(); return bounded(-unary(depth + 1)); }
    return power(depth);
  }

  function power(depth) {
    const left = primary(depth);
    if (!consume('^')) return left;
    const right = unary(depth + 1);
    if (Math.abs(right) > 100) throw new Error('Keep each exponent between -100 and 100.');
    if (left === 0 && right <= 0) throw new Error('Use a positive exponent when the base is zero.');
    const result = Math.pow(left, right);
    useOperation(left, '^', right, result);
    if (result === 0 && left !== 0) throw new Error('This result is too close to zero for this calculator.');
    return bounded(result);
  }

  function primary(depth) {
    const number = consume('number');
    if (number) return bounded(number.value);
    if (consume('(')) {
      const result = sum(depth + 1);
      if (!consume(')')) throw new Error('A closing parenthesis is missing.');
      return result;
    }
    const at = tokens[cursor]?.position;
    throw new Error(at === undefined ? 'Finish the expression with a number or a closing parenthesis.' : `Expected a number or an opening parenthesis at character ${at + 1}.`);
  }

  const result = sum(0);
  if (cursor !== tokens.length) throw new Error('Check the parentheses and put an operator between each pair of numbers. Use * for multiplication.');
  const normalized = Object.is(result, -0) ? 0 : result;
  const exactInteger = Number.isSafeInteger(normalized);
  const formatted = Number.isInteger(normalized) ? String(normalized) : String(Number(normalized.toPrecision(15)));
  return { value: formatted, text: `Result: ${formatted}\nExpression: ${expression}\n\nCalculated on this device.${exactInteger ? '' : ' Decimal and large-number results use floating-point precision.'}` };
}

function focusPlan(input) {
  const text = inputText(input, 400, 'Enter a number of minutes, such as 45 | Review reaction rates.');
  const match = /^(\d+)(?:\s*(?:minutes?|mins?|m)(?=$|[\s|:]))?([^\r\n]*)$/i.exec(text);
  if (!match || match[2] && !/^[\s|:]/.test(match[2])) throw new Error('Use whole minutes followed by an optional task, such as 45 | Review reaction rates.');
  const minutes = Number(match[1]);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) throw new Error('Choose a time budget from 1 to 240 whole minutes.');
  let task = match[2].trim();
  if (/^[|:]/.test(task)) {
    task = task.slice(1).trim();
    if (!task) throw new Error('Add a task after the separator, or enter just the number of minutes.');
  }
  if (task.length > 300) throw new Error('Keep the task description to 300 characters or fewer.');
  const blocks = Math.ceil(minutes / 30);
  const breakMinutes = (blocks - 1) * 5;
  const focusMinutes = minutes - breakMinutes;
  const base = Math.floor(focusMinutes / blocks);
  const extra = focusMinutes % blocks;
  let elapsed = 0;
  const timeline = [];
  for (let index = 0; index < blocks; index += 1) {
    const duration = base + (index < extra ? 1 : 0);
    timeline.push(`${elapsed}–${elapsed + duration} min · Focus`);
    elapsed += duration;
    if (index < blocks - 1) {
      timeline.push(`${elapsed}–${elapsed + 5} min · Break`);
      elapsed += 5;
    }
  }
  return { text: `Focus plan — ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}${task ? `\nTask: ${task}` : ''}\n\n${timeline.join('\n')}\n\nTotal: ${minutes} min · Focus: ${focusMinutes} min · Breaks: ${breakMinutes} min\n\nPlanned on this device from your time budget. This is a plan, not a running timer.` };
}

function checklist(input) {
  const text = inputText(input, 10000, 'Paste your notes on separate lines to make a checklist.');
  const items = [];
  const seen = new Set();
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (!line) continue;
    const withoutNumber = line.replace(/^\d+[.)]\s+/, '');
    const checked = /^(?:[-*+]\s+)?\[[xX]\]\s*/.test(withoutNumber);
    const content = withoutNumber.replace(/^(?:[-*+]\s+(?:\[[ xX]\]\s*)?|\[[ xX]\]\s*)/, '').trim();
    if (!content) continue;
    if (content.length > 500) throw new Error('Keep each note to 500 characters or fewer. Split longer notes into separate lines.');
    const key = `${checked ? 'x' : ' '}:${content}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(`- [${checked ? 'x' : ' '}] ${content}`);
    if (items.length > 80) throw new Error('Make a checklist with 80 items or fewer at a time.');
  }
  if (!items.length) throw new Error('Add at least one note with some text.');
  return { text: `Checklist from your notes\n\n${items.join('\n')}\n\n${items.length} ${items.length === 1 ? 'item' : 'items'} · Created on this device. Your wording and any checked items were kept; exact repeats were removed.` };
}

const RUNNERS = Object.freeze({ calculator: calculate, focus: focusPlan, checklist });

export function runTurboTool(id, input) {
  if (typeof id !== 'string' || !Object.hasOwn(RUNNERS, id)) throw new Error('Choose Calculator, Focus plan, or Notes to checklist.');
  return RUNNERS[id](input);
}
