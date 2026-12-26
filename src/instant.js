import { calculate } from './turbo-tools.js';
import { glossary, snippetFor, isProgrammingTerm } from './instant-library.js';
import { getInstantData } from './web-request.js';
import { read, save } from './state.js';
import { timeAnswer } from './time-answers.js';
import { extraInstant } from './instant-extra.js';
import { fixSpelling } from './query-fix.js';
import { scientificPreview } from './scientific.js';
import { normalizeQuestion } from './language.js';
import snapshot from './ecb-rates.json' with { type: 'json' };

// Multipliers convert to a common base within each dimension. Temperatures
// also need an offset. Deliberately avoid evaluating user-provided code.
const units = new Map();
function add(kind, entries) {
  for (const [names, scale, offset = 0] of entries) {
    const [symbol, ...aliases] = names.split(' ');
    for (const name of [symbol, ...aliases]) units.set(name.toLowerCase(), { kind, symbol, scale, offset });
  }
}
add('distance', [
  ['mm millimeter millimeters millimetre millimetres', .001], ['cm centimeter centimeters centimetre centimetres', .01],
  ['m meter meters metre metres', 1], ['km kilometer kilometers kilometre kilometres', 1000],
  ['in inch inches "', .0254], ["ft foot feet '", .3048], ['yd yard yards', .9144], ['mi mile miles', 1609.344],
]);
add('mass', [
  ['mg milligram milligrams', .001], ['g gram grams', 1], ['kg kilogram kilograms kilo kilos', 1000],
  ['oz ounce ounces', 28.349523125], ['lb lbs pound pounds', 453.59237], ['st stone stones', 6350.29318],
]);
add('time', [
  ['ms millisecond milliseconds', .001], ['s sec secs second seconds', 1], ['min mins minute minutes', 60],
  ['h hr hrs hour hours', 3600], ['d day days', 86400], ['wk week weeks', 604800],
]);
add('temperature', [['°C c celsius', 1, 273.15], ['°F f fahrenheit', 5 / 9, 459.67], ['K kelvin', 1]]);
add('speed', [['km/h kph kmh', 1], ['mph mi/h', 1.609344], ['m/s mps', 3.6]]);
add('volume', [
  ['mL milliliter milliliters millilitre millilitres', .001], ['L liter liters litre litres', 1],
  ['gal gallon gallons', 3.785411784], ['qt quart quarts', .946352946], ['pt pint pints', .473176473],
  ['cups cup', .2365882365], ['tbsp tablespoon tablespoons', .01478676478125], ['tsp teaspoon teaspoons', .00492892159375],
]);
add('storage', [
  ['B byte bytes', 1], ['kB kilobyte kilobytes', 1e3], ['MB megabyte megabytes', 1e6],
  ['GB gigabyte gigabytes', 1e9], ['TB terabyte terabytes', 1e12], ['KiB', 1024], ['MiB', 1024 ** 2], ['GiB', 1024 ** 3],
]);
const currencyNames = new Map(Object.entries({
  '$': 'USD', dollar: 'USD', dollars: 'USD', 'us dollar': 'USD', 'us dollars': 'USD', '€': 'EUR',
  euro: 'EUR', euros: 'EUR', '£': 'GBP', sterling: 'GBP', '¥': 'JPY', yen: 'JPY', '₹': 'INR',
  rupee: 'INR', rupees: 'INR', yuan: 'CNY', 'canadian dollars': 'CAD', 'british pounds': 'GBP',
}));
const currencyCode = token => currencyNames.get(token) || token.toUpperCase();
const rateKey = 'orbit.ecb.v1';
const ecbUrl = 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html';
const definitions = new Map();
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
const format = n => n && Math.abs(n) < 1e-6 ? String(Number(n.toPrecision(6))) : decimal.format(n);
const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Date.parse(date) <= Date.now() + 86400000;
const validRate = rate => Number.isFinite(rate) && rate > 0 && rate < 1e9;
const validFeed = data => validDate(data?.date) && data?.rates?.EUR === 1 && validRate(data.rates.USD);

// The dated ECB snapshot provides a first result on slow connections and offline.
let rates = read(rateKey, null);
if (!validFeed(rates) || rates.date < snapshot.date) rates = snapshot;
let retryRates = 0;
const conversion = /^(?:convert\s+)?(?:([$€£¥₹])\s*)?([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?)\s*([a-z°/'"€$£¥₹]{1,16}(?:\s+[a-z]{3,9})?)?\s+(?:in|to|into|as|=|→)\s+([a-z°/'"€$£¥₹]{1,16}(?:\s+[a-z]{3,9})?)$/i;
function convert(term) {
  const match = conversion.exec(term);
  if (!match) return null;
  const [, symbol, amount, unit, target] = match;
  if ((!symbol && !unit) || (symbol && unit) || !amount && !unit) return null;
  const n = amount ? Number(amount.replaceAll(',', '')) : 1;
  if (!Number.isFinite(n) || Math.abs(n) > 1e15) return null;
  const from = units.get(unit);
  const to = units.get(target);
  if (from && to && from.kind === to.kind && amount) {
    const base = (n + from.offset) * from.scale;
    if (from.kind === 'temperature' && base < -1e-10) return null;
    const value = base / to.scale - to.offset;
    const customary = from.kind === 'volume' && [from, to].some(item => !['mL', 'L'].includes(item.symbol));
    return { answer: {
      kind: 'unit', label: 'Conversion', value: format(Math.abs(value) < 1e-12 && from.kind === 'temperature' ? 0 : value) + ' ' + to.symbol,
      detail: format(n) + ' ' + from.symbol + (customary ? ' · US measures' : ''), reverse: format(value) + ' ' + to.symbol + ' to ' + from.symbol,
    } };
  }
  const src = currencyCode(symbol || unit);
  const dst = currencyCode(target);
  if (![src, dst].every(code => /^[A-Z]{3}$/.test(code) && validRate(rates.rates[code]))) return null;
  const value = (n / rates.rates[src]) * rates.rates[dst];
  const digits = dst === 'JPY' || dst === 'KRW' ? 0 : 2;
  const display = Math.abs(value) < 1 && value ? format(value) : value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const fresh = Number.isFinite(rates.checked) && rates.checked <= Date.now() && Date.now() - rates.checked < 3600000;
  return {
    answer: { kind: 'currency', label: 'Currency', value: display + ' ' + dst,
      detail: format(n) + ' ' + src + ' · ECB · ' + rates.date, url: ecbUrl, reverse: format(n) + ' ' + dst + ' to ' + src },
    request: !fresh && Date.now() >= retryRates ? { kind: 'rates' } : undefined,
  };
}

function math(term) {
  const formula = term.replace(/^(?:\/?calc(?:ulate)?|compute|solve)\s+/, '').replace(/\s*=$/, '')
    .replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-').replaceAll('**', '^').replace(/(?<=[\d)])\s*x\s*(?=[\d(])/g, '*');
  const percentage = /^([+-]?\d+(?:\.\d+)?)\s*%\s+of\s+([+-]?\d+(?:\.\d+)?)$/.exec(formula);
  const input = percentage ? percentage[1] + ' / 100 * ' + percentage[2] : formula;
  if (!/^[\d(). +*/%^-]+$/.test(input) || !/[+*/%^-]/.test(input.slice(1)) || !/\d/.test(input)) return null;
  try {
    const result = calculate(input);
    return { kind: 'math', label: 'Calculator', value: result.value, detail: formula };
  } catch { return null; }
}

function percentage(text) {
  if (!/%|\bpercent(?:age)?\b/.test(text)) return;
  const discount = /^(\d{1,3}(?:\.\d+)?)\s*(?:%|percent) (?:off|discount on) ([$£€]?)(\d+(?:\.\d+)?)$/.exec(text);
  if (discount && Number(discount[1]) <= 100) {
    const [, rate, symbol, amount] = discount;
    const cost = Number(amount);
    if (!Number.isFinite(cost)) return;
    const value = cost * (1 - Number(rate) / 100);
    const show = n => symbol ? symbol + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : format(n);
    return { kind: 'percent', label: 'Discount', value: show(value), detail: 'Save ' + show(cost - value) + ' · ' + rate + '% off ' + show(cost) };
  }
  const ratio = /^(?:what (?:percent(?:age)?|%) (?:is )?)?(\d+(?:\.\d+)?) (?:as (?:a )?percent(?:age)? of|out of|is what percent(?:age)? of|of) (\d+(?:\.\d+)?)$/.exec(text);
  if (ratio && Number(ratio[2])) return { kind: 'percent', label: 'Percentage',
    value: format(Number(ratio[1]) / Number(ratio[2]) * 100) + '%', detail: format(Number(ratio[1])) + ' out of ' + format(Number(ratio[2])) };
  const delta = /^(?:%|percent(?:age)?) change (?:from )?(\d+(?:\.\d+)?) to (\d+(?:\.\d+)?)$/.exec(text);
  if (delta && Number(delta[1])) {
    const difference = Number(delta[2]) - Number(delta[1]);
    return { kind: 'percent', label: 'Percentage change', value: (difference > 0 ? '+' : '') + format(100 * difference / Number(delta[1])) + '%',
      detail: format(Number(delta[1])) + ' → ' + format(Number(delta[2])) };
  }
}

export function instantPreview(input) {
  const prepared = typeof input === 'string' ? normalizeQuestion(input) : '';
  const query = prepared.trim().replace(/\s+/g, ' ').toLowerCase().replace(/[‘’]/g, "'");
  if (query.length < 2 || query.length > 256 || /[\r\n]/.test(prepared)) return {};
  const rawTerm = query.replace(/^(?:what(?:'s| is)|how much is)\s+/, '').replace(/[?？]$/, '').trim();
  const term = rawTerm.replace(/^(?:how\s+(?:do i|can i|to)\s+)?convert\s+(?=\d)/, '').replace(/^(?:current\s+)?exchange rate\s+/, '').replace(/^current\s+/, '').trim();
  const plain = query.replace(/[?？]+$/, '').trim();
  const parse = value => timeAnswer(value) || percentage(value) || scientificPreview(value) || math(value) || snippetFor(value) || extraInstant(value);
  // Date and clock questions need their leading words, such as “what's today's date”.
  let answer = timeAnswer(plain) || parse(term);
  if (!answer) {
    // Retry with common spelling fixes so "calcluate 3*7" still works locally.
    const fixed = fixSpelling(term);
    if (fixed) answer = parse(fixed);
  }
  if (answer) return { answer };
  const fixedTerm = fixSpelling(term);
  const converted = (fixedTerm && convert(fixedTerm)) || convert(term);
  if (converted) return converted;
  const match = /^(?:(?:define[: ]+|(?:what is (?:the )?)?(?:definition|meaning) of )([a-z]{2,32})|what does ([a-z]{2,32}) mean|([a-z]{2,32}) (?:definition|meaning))[?.!]?$/.exec(query);
  const explain = /^(?:explain|tell me about)\s+(?:a\s+|an\s+|the\s+)?([a-z]{2,32})(?:\s+(?:in|for)\s+(?:simple terms|programming|computer science|javascript|python))?[?.!]?$/.exec(query);
  const basic = /^what is (?:a|an)\s+([a-z]{2,32})[?.!]?$/.exec(query);
  let rawWord = match?.slice(1).find(Boolean) || explain?.[1];
  const basicWord = basic?.[1] && isProgrammingTerm(basic[1]) ? basic[1] : '';
  if (!rawWord && basicWord) rawWord = basicWord;
  if (!rawWord) return {};
  const word = fixSpelling(rawWord) || rawWord;
  if (glossary.has(word)) return { answer: { kind: 'definition', label: 'Definition', value: word, detail: glossary.get(word) } };
  if ((explain || basicWord) && !definitions.has(word)) return {};
  if (definitions.has(word)) return { answer: definitions.get(word) };
  if (/^(?:my|our|this|secret|password|key|token|private|notes?|canvas|workspace|tabs?|space|journal|home|study|workshop)$/.test(word)) return {};
  return { request: { kind: 'definition', word } };
}

export async function refreshInstant(request, signal) {
  if (!request || signal?.aborted) return;
  try {
    const data = await getInstantData(request, signal);
    signal?.throwIfAborted();
    if (request.kind === 'rates') {
      if (validFeed(data) && data.date >= rates.date) {
        rates = { date: data.date, rates: data.rates, checked: Date.now() };
        save(rateKey, rates);
      }
      retryRates = Date.now() + 60000;
    } else {
      const word = request.word;
      const { text, part } = data?.definition || {};
      const answer = typeof text === 'string' && text.trim() && text.length <= 350 ? {
        kind: 'definition', label: 'Definition', value: word, detail: text,
        attribution: [typeof part === 'string' ? part.slice(0, 25) : '', 'Wiktionary · CC BY-SA 3.0'].filter(Boolean).join(' · '),
        url: 'https://en.wiktionary.org/wiki/' + word + '#English',
      } : null;
      if (definitions.size >= 64) definitions.delete(definitions.keys().next().value);
      definitions.set(word, answer);
    }
  } catch {
    signal?.throwIfAborted();
    if (request.kind === 'rates') retryRates = Date.now() + 60000;
  }
}

export function resetInstantWords() {
  definitions.clear();
}
