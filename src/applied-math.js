// Time, price and shape questions with explicit quantities and units.
// Unknown inputs or mixed tasks fall through instead of guessing.
const fmt = n => String(Number(n.toPrecision(12)));
const limited = text => ({ limitation: true, text });

export function elapsedTime(input) {
  const text = input.trim().toLowerCase().replace(/[.?!]+$/, '');
  const match = /^(?:(?:how (?:many (?:minutes|hours)(?: are)?(?: there)?|long(?: is (?:it|there))?)|(?:calculate |find )?(?:the )?(?:time difference|elapsed time|time)) )?(?:from|between) (\d{1,2})(?::(\d{2}))?\s*(am|pm)? (?:to|and|until|till|through) (\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text);
  if (!match || (!match[2] && !match[3] && !match[5] && !match[6] && !/\b(?:minutes|hours|time)\b/.test(text))) return null;
  const minutes = (hours, parts, ampm) => {
    const h = Number(hours), m = Number(parts || 0);
    if (m >= 60 || (ampm ? h < 1 || h > 12 : h > 23)) return NaN;
    return (ampm ? h % 12 + (ampm === 'pm' ? 12 : 0) : h) * 60 + m;
  };
  if (Boolean(match[3]) !== Boolean(match[6])) return { clarify: true,
    text: 'Is each time AM or PM? Specify both, or use a 24-hour clock.' };
  const start = minutes(...match.slice(1, 4)), end = minutes(...match.slice(4, 7));
  if (!Number.isFinite(start + end)) return limited('Check both times. Use hours from 0 to 23 and minutes from 00 to 59, or include AM or PM.');
  const across = end < start;
  const total = (across ? 1440 : 0) + end - start;
  const hours = Math.floor(total / 60);
  const duration = hours ? hours + ' hour' + (hours === 1 ? '' : 's') + ' ' + (total % 60) + ' min' : '';
  return { value: total + ' minutes', text: total + ' minutes' + (duration ? ' (' + duration + ')' : '') +
    '.\n\nStep 1 · Convert the times to minutes after midnight, ' + start + ' and ' + end + '.\nStep 2 · ' +
    (across ? 'The end is the next day. Add 1,440 minutes.\n1,440 + ' : '') + end + ' − ' + start + ' = ' + total + ' minutes.' };
}

export function statistics(input) {
  const match = /^(?:what(?:'s| is| are) |calculate |find |compute |give me )?(?:the )?((?:(?:average|mean|median|mode|range)\b[ ,]*(?:and )?){1,5})(?:of |for |: ?)(.+)$/i.exec(input.trim().replace(/[.?!]+$/, ''));
  if (!match) return null;
  const list = match[2].replace(/,?\s+and\s+/gi, ', ').replace(/\s*,\s*/g, ',').trim();
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:(?:,| )-?(?:\d+(?:\.\d+)?|\.\d+))*$/.test(list)) return null;
  const sorted = list.split(/[, ]/).map(Number).sort((a, b) => a - b);
  if (sorted.length > 128 || sorted.some(n => !Number.isFinite(n) || Math.abs(n) > 1e12)) return limited('Use up to 128 values between −10¹² and 10¹².');
  const n = sorted.length, mid = Math.floor(n / 2);
  const results = [], steps = [], summary = [];
  const wanted = new Set(match[1].toLowerCase().match(/average|mean|median|mode|range/g));
  const record = (label, value, calculation) => {
    summary.push(label + ': ' + value);
    results.push(value);
    steps.push(calculation);
  };
  if (wanted.has('mean') || wanted.has('average')) {
    const sum = sorted.reduce((s, v) => s + v, 0);
    record(wanted.size > 1 ? 'Mean' : 'Mean (average)', fmt(sum / n),
      'Add all ' + n + ' values and divide the sum by ' + n + '. ' + fmt(sum) + ' ÷ ' + n + ' = ' + fmt(sum / n) + '.');
  }
  if (wanted.has('median') || wanted.has('range')) steps.push('Sort the values. ' + sorted.join(', ') + '.');
  if (wanted.has('median')) {
    const value = n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    record('Median', fmt(value), n % 2 ? 'The middle value is ' + fmt(value) + '.' :
      'Average the two middle values. (' + sorted[mid - 1] + ' + ' + sorted[mid] + ') ÷ 2 = ' + fmt(value) + '.');
  }
  if (wanted.has('mode')) {
    const counts = new Map();
    for (const value of sorted) counts.set(value, (counts.get(value) || 0) + 1);
    const highest = Math.max(...counts.values());
    const modes = [...counts].filter(([, count]) => count === highest).map(([v]) => v);
    record('Mode', highest === 1 ? 'none repeated' : modes.join(', '), highest === 1 ? 'Every value appears once.' :
      (modes.length > 1 ? 'The most frequent values each appear ' : 'The most frequent value appears ') + highest + ' times.');
  }
  if (wanted.has('range')) {
    const value = fmt(sorted.at(-1) - sorted[0]);
    record('Range', value, 'Subtract the smallest from the largest. ' + sorted.at(-1) + ' − ' + sorted[0] + ' = ' + value + '.');
  }
  return { value: results.join(', '), text: summary.join('\n') + '\n\n' +
    steps.map((s, i) => 'Step ' + (i + 1) + ' · ' + s).join('\n') };
}

const units = new Map([['mm', 0.001], ['cm', 0.01], ['m', 1], ['km', 1000], ['ft', 0.3048], ['in', 0.0254]]);
const shortUnits = { inches: 'in', inch: 'in', feet: 'ft', foot: 'ft', meters: 'm', meter: 'm', metres: 'm', metre: 'm' };

export function shapeMath(input) {
  const text = input.toLowerCase().replace(/\s+/g, ' ').trim();
  const shape = /\b(rectangle|square|circle|triangle)\b/.exec(text)?.[1];
  if (!shape || !/\b(?:area|perimeter|circumference)\b/.test(text) || /(?:[-−$]|\b(?:surface area|volume|ratio|scale|sector|semicircle|trapez|minus|plus|cut|combined|framed|border|surround|inside|outside)\b)/.test(text)) return null;
  const pairs = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(mm|cm|m|km|ft|in|inch(?:es)?|feet|foot|met(?:er|re)s?)\b/g)];
  const quantities = text.match(/\d+(?:\.\d+)?/g) || [];
  if (quantities.length !== (shape === 'circle' || shape === 'square' ? 1 : 2)) return null;
  const accepted = pairs.length === quantities.length || (pairs.length === 1 && /\d\s*(?:by|×|x)\s*\d/.test(text));
  if (!accepted || quantities.some(v => Number(v) <= 0 || Number(v) > 1e9)) return null;
  const names = pairs.map(([, , unit]) => shortUnits[unit] || unit);
  const unit = names[0], label = ' ' + unit;
  const a = Number(quantities[0]);
  const b = shape === 'square' ? a : Number(quantities[1]) * (units.get(names[1] || unit) / units.get(unit));
  const lines = [];
  if (names.length === 2 && names[0] !== names[1]) lines.push(quantities[1] + ' ' + names[1] + ' = ' + fmt(b) + label + '.');
  const area = /\barea\b/.test(text), perimeter = /\bperimeter|circumference\b/.test(text);
  if (shape === 'circle') {
    if (!/\b(?:radius|diameter)\b/.test(text)) return { clarify: true, text: 'Is the given length the radius or diameter of the circle?' };
    const radius = /\bdiameter\b/.test(text) ? a / 2 : a;
    const r = fmt(radius);
    if (radius !== a) lines.push('Radius = ' + a + ' ÷ 2 = ' + r + label + '.');
    if (area) lines.push('Area = π × ' + r + '² ≈ ' + fmt(Math.PI * radius ** 2) + label + '².');
    if (perimeter) lines.push('Circumference = 2 × π × ' + r + ' ≈ ' + fmt(Math.PI * 2 * radius) + label + '.');
  } else if (shape === 'triangle') {
    if (!/\bbase\b/.test(text) || !/\b(?:height|tall|high)\b/.test(text)) return null;
    if (area) lines.push('Area = base × height ÷ 2 = ' + a + ' × ' + fmt(b) + ' ÷ 2 = ' + fmt(a * b / 2) + label + '².');
    if (perimeter) return { partial: area, clarify: !area,
      text: [...lines, 'What are the three side lengths? Base and height alone do not determine the perimeter.'].join('\n') };
  } else {
    if (/\b(?:diagonal|circumference)\b/.test(text)) return null;
    if (area) lines.push('Area = length × width = ' + a + ' × ' + fmt(b) + ' = ' + fmt(a * b) + label + '².');
    if (perimeter) lines.push('Perimeter = 2 × (' + a + ' + ' + fmt(b) + ') = ' + fmt(2 * (a + b)) + label + '.');
  }
  return { text: lines.join('\n') };
}
