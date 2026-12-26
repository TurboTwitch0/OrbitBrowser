import { subjectStrength } from './passages.js';
import { fold } from './match.js';
import { validEvidence } from './claim-evidence.js';

// Compare like with like and keep the original units for display. A passage
// about a different landmark, year, serving or dimension is not a conflict.
const ignore = new Set(('how what was is are does do much many the a an in of for at on it its their ' +
  'tall high height long length wide width deep depth temperature average number population current people ' +
  'live has have and with as degrees boiling melting point hot cold about per typical from there caffeine ' +
  'find exactly size far distance between tell me cup cups contain contains price cost').split(' '));
const words = text => fold(text).match(/[\p{L}\p{N}]+/gu) || [];
const dimensions = [
  ['height', /\b(?:tall|high|height|elevation|altitude)\b/],
  ['width', /\b(?:width|wide|diameter|radius|across)\b/],
  ['depth', /\b(?:depth|deep)\b/],
  ['length', /\b(?:length|long)\b/],
  ['distance', /\b(?:distance|how far|away)\b/],
];
const lengthScale = new Map([
  ['mm', 0.001], ['millimeter', 0.001], ['millimetre', 0.001],
  ['cm', 0.01], ['centimeter', 0.01], ['centimetre', 0.01],
  ['m', 1], ['meter', 1], ['metre', 1], ['kilometer', 1000], ['kilometre', 1000], ['km', 1000],
  ['inch', 0.0254], ['foot', 0.3048], ['feet', 0.3048], ['ft', 0.3048], ['mile', 1609.344], ['mi', 1609.344],
]);
const unit = /(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(miles?|mi|feet|foot|ft|inch(?:es)?|(?:kilo|centi|milli)?met(?:er|re)s?|km|mm|cm|m|mg|milligrams?|grams?|g|(?:°\s*|degrees?\s*)(?:celsius|fahrenheit|c|f))\b/gi;
const people = /(\d[\d,]*(?:\.\d+)?)\s*(million|billion|thousand)?\s*(people|residents?|inhabitants?)?\b/gi;
const times = /\b(?:1[5-9]|20)\d\d\b/g;
const serving = /\b\d+(?:\.\d+)?\s*(?:ml|oz|cups?|litres?|liters?|ounces?)\b|\bper (?:serving|cup|litre|liter)\b/i;
const dimension = text => dimensions.find(([, pattern]) => pattern.test(text))?.[0];

function extract(sentence, asked) {
  if (/\b(?:not|never|under|over|more than|less than|at least|at most|from \d|between \d|expected|predicted)\b|\d\s*[–-]\s*\d/i.test(sentence)) return;
  if (/\b(?:population|people|residents|inhabitants)\b/.test(asked) &&
      /\b(?:population|people|residents?|inhabitants?)\b/.test(sentence)) {
    for (const m of sentence.matchAll(people)) {
      const prefix = sentence.slice(0, m.index);
      if (!m[3] && !/population(?: of [\p{L} ]{1,40})?(?: is| was| of| at| about| around| approximately| roughly|:)*\s*$/u.test(prefix)) continue;
      if (!m[3] && !m[2] && /\b(?:in|for|by|during|since)\s*$/.test(prefix)) continue;
      const value = Number(m[1].replaceAll(',', '')) * ({ million: 1e6, billion: 1e9, thousand: 1e3 }[m[2]] || 1);
      return { family: 'population', attribute: 'population', value, display: m[1] + (m[2] ? ' ' + m[2] : '') + ' people' };
    }
  }
  const wanted = dimension(asked);
  for (const match of sentence.matchAll(unit)) {
    const n = Number(match[1].replaceAll(',', ''));
    const label = match[2];
    const factor = lengthScale.get(label.replace(/inches$/, 'inch').replace(/s$/, ''));
    const before = sentence.slice(0, match.index);
    const after = sentence.slice(match.index + match[0].length);
    if (factor) {
      if (!wanted || /^\s*(?:per\b|\/|below sea level)/.test(after) || /\b(?:square|cubic)\s*$/.test(before)) continue;
      const suffix = after.replace(/^\s*\([^)]{1,35}\)/, '').split(/[,.;]|\band\b/)[0].slice(0, 25);
      const qualifier = dimension(suffix) || dimension(before.split(/[,;]|\band\b/).at(-1)) || dimension(sentence);
      if (qualifier && qualifier !== wanted) continue;
      if (!qualifier && wanted === 'width' && /\bdiameter\b/.test(asked)) continue;
      if (wanted === 'width' && /\bradius\b/.test(before.slice(-30) + ' ' + suffix)) {
        return { family: 'length', attribute: 'width', value: 2 * n * factor,
          display: (n * 2).toLocaleString('en-US', { maximumFractionDigits: 6 }) + ' ' + label + ' diameter (2 × radius)' };
      }
      if (!qualifier && /\b(?:altitude|elevation|sea level|above ground)\b/.test(sentence)) continue;
      return { family: 'length', attribute: wanted, value: n * factor, display: match[1] + ' ' + label };
    }
    if (/\b(?:temperature|hot|cold|boil(?:ing)?|melting|freeze|freezing)\b/.test(asked) && /^°|^degree/.test(label)) {
      const fahrenheit = /f/.test(label);
      return { family: 'temperature', attribute: 'temperature', value: fahrenheit ? (n - 32) * 5 / 9 : n,
        display: match[1] + (fahrenheit ? ' °F' : ' °C') };
    }
    if (/\bcaffeine\b/.test(asked) && /^(?:mg|g|(?:milli)?grams?)$/.test(label) && /\bcaffeine\b/.test(sentence)) {
      if (/\b(?:sugar|salt|protein)\b/.test(after.slice(0, 18))) continue;
      return { family: 'caffeine', attribute: 'caffeine content', value: n * (/^m/.test(label) ? 1 : 1000),
        display: match[1] + ' ' + label };
    }
  }
}

export function lengthFromPassage(quote, attribute) {
  const asked = { width: 'width', size: 'diameter', height: 'height', depth: 'depth', length: 'length', distance: 'distance' }[attribute];
  if (!asked) return null;
  const sentence = fold(quote);
  const found = extract(sentence, asked);
  if (!found || found.family !== 'length') return null;
  return { ...found, unit: 'm', score: dimension(sentence) ? 3 : 1 };
}

export function findContradictions(sources, question = '') {
  const available = validEvidence(sources);
  if (available.length < 2) return [];
  const asked = fold(question);
  const subject = words(asked).filter(word => !ignore.has(word) && !/^\d+$/.test(word));
  const groups = new Map();
  for (const source of available) {
    const text = fold(source.excerpt.slice(0, 16000)).replaceAll('−', '-');
    for (const [index, sentence] of text.split(/(?<=[.!?])\s+/).slice(0, 100).entries()) {
      const measurement = extract(sentence, asked);
      if (!measurement || !Number.isFinite(measurement.value)) continue;
      const terms = new Set(words(sentence));
      if (subject.length && !subject.every(word => terms.has(word))) {
        const title = new Set(words(source.title));
        if (!subject.every(word => title.has(word)) || !subjectStrength(source, sentence, index)) continue;
      }
      const years = sentence.match(times) || [];
      const period = years.filter(year => !measurement.display.startsWith(year + ' ')).join('-');
      if (asked.match(times)?.some(year => !years.includes(year))) continue;
      const size = measurement.family === 'caffeine' ? sentence.match(serving)?.[0] || '' : '';
      const scope = sentence.match(/\b(?:annual|daily|monthly|average|minimum|maximum|record|peak|surface|core|boiling|freezing|melting)\b/)?.[0] || '';
      const key = [measurement.family, measurement.attribute, period, size, scope].join('|');
      const rows = groups.get(key) || [];
      rows.push({ ...measurement, title: source.title || 'Source ' + (rows.length + 1), url: source.url });
      groups.set(key, rows);
      break;
    }
  }
  const conflicts = [];
  for (const group of groups.values()) {
    const values = [];
    for (const row of group) {
      // Allow minor rounding between imperial and metric displays.
      if (!values.some(existing => Math.abs(existing.value - row.value) <=
        Math.max(1e-8, row.family === 'length' ? Math.abs(row.value) * 0.001 : 0))) values.push(row);
    }
    if (values.length >= 2) conflicts.push({ family: values[0].family, attribute: values[0].attribute, values });
  }
  return conflicts;
}

export function contradictionNote(conflicts) {
  return (conflicts || []).map(conflict => 'Sources disagree about the ' + conflict.attribute + '. ' +
    conflict.values.map(row => row.title + ' reports ' + row.display).join('. ') +
    '. Compare the dates, units and conditions in the original sources.').join(' ');
}
