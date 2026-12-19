// Additional fast, on-device answers for the search dropdown and Ask Turbo AI.
// All calculations are deterministic and never send the query anywhere.

const money = (symbol, value) => (symbol || '$') + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percentValue = text => {
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
};
const amountValue = text => {
  const value = Number(text);
  return Number.isFinite(value) && value > 0 && value <= 1e9 ? value : null;
};

function tip(text) {
  let match = /^(?:what(?:'s| is)\s+)?(?:a\s+)?(?:(\d{1,3}(?:\.\d+)?)\s*%\s*)?tip(?:\s+(?:of\s+)?(\d{1,3}(?:\.\d+)?)\s*%)?\s+(?:on|for)\s+([$£€]?)(\d+(?:\.\d+)?)$/.exec(text);
  if (!match) match = /^(?:(\d{1,3}(?:\.\d+)?)\s*%\s+tip)\s+(?:on|for|of)\s+([$£€]?)(\d+(?:\.\d+)?)$/.exec(text);
  if (!match) return null;
  let rateText, symbol, billText;
  if (match.length === 5) {
    rateText = match[1] || match[2];
    symbol = match[3]; billText = match[4];
  } else {
    rateText = match[1]; symbol = match[2]; billText = match[3];
  }
  const rate = percentValue(rateText);
  const bill = amountValue(billText);
  if (rate === null || bill === null) return null;
  const tipAmount = Math.round(bill * rate) / 100;
  const total = bill + tipAmount;
  return { kind: 'tip', label: 'Tip', value: money(symbol, tipAmount) + ' tip · ' + money(symbol, total) + ' total',
    detail: rate + '% on ' + money(symbol, bill) };
}

function split(text) {
  let match = /^split\s+(?:a\s+|the\s+)?(?:bill\s+)?(?:(?:of|for)\s+)?([$£€]?)(\d+(?:\.\d+)?)\s*(?:(?:between|among|by|with)\s+(\d+)(?:\s+(?:people|friends|persons|ways))?|\/\s*(\d+)(?:\s+ways?)?|(?:in|into)\s+(\d+)\s*(?:ways|parts)?)$/.exec(text);
  if (!match) return null;
  const symbol = match[1] || '$';
  const total = amountValue(match[2]);
  const people = Number(match[3] || match[4] || match[5]);
  if (total === null || !Number.isInteger(people) || people < 1 || people > 1000) return null;
  const each = total / people;
  const rounded = Math.round(each * 100) / 100;
  const note = Math.abs(each - rounded) < 1e-9 ? '' : ' · round to ' + money(symbol, rounded);
  return { kind: 'split', label: 'Split bill', value: money(symbol, each) + ' each' + note,
    detail: money(symbol, total) + ' split ' + people + (people === 1 ? ' way' : ' ways') };
}

function count(text) {
  let match = /^(?:how many\s+)?(words?|characters?|chars?|letters?|sentences?|lines?)\s+(?:are\s+)?(?:in|of|does)\s+(.+)$/.exec(text)
    || /^(words?|characters?|chars?|letters?|sentences?|lines?)\s+(?:in|of)\s+(.+)$/.exec(text)
    || /^(word|character|letter|sentence|line)\s+count\s*(?:of|for|in)?\s*[:=]?\s*(.+)$/.exec(text);
  if (!match) return null;
  let content = match[2].trim();
  if ((content.startsWith('"') && content.endsWith('"')) || (content.startsWith('“') && content.endsWith('”'))) content = content.slice(1, -1);
  if (!content || content.length > 4000) return null;
  const kind = match[1].replace(/s$/, '');
  const chars = [...content].length;
  const charsNoSpaces = [...content.replace(/\s/g, '')].length;
  const words = (content.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
  const sentences = (content.trim().match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) || []).filter(item => item.trim()).length;
  const lines = content.split(/\r?\n/).length;
  const all = {
    word: words + (words === 1 ? ' word' : ' words'),
    character: chars + (chars === 1 ? ' character' : ' characters') + ' (' + charsNoSpaces + ' without spaces)',
    char: chars + ' characters (' + charsNoSpaces + ' without spaces)',
    letter: charsNoSpaces + ' letters',
    sentence: sentences + (sentences === 1 ? ' sentence' : ' sentences'),
    line: lines + (lines === 1 ? ' line' : ' lines'),
  };
  const primary = kind === 'char' ? 'character' : kind;
  return { kind: 'count', label: 'Text count', value: all[primary] || all.word,
    detail: all.word + ' · ' + all.character + ' · ' + all.sentence + ' · ' + content.slice(0, 60) + (content.length > 60 ? '…' : '') };
}

function hexToRgb(hex) {
  let value = hex.replace('#', '');
  if (value.length === 3) value = value.split('').map(char => char + char).join('');
  if (!/^[0-9a-f]{6}$/i.test(value)) return null;
  return { r: parseInt(value.slice(0, 2), 16), g: parseInt(value.slice(2, 4), 16), b: parseInt(value.slice(4, 6), 16) };
}

function rgbToHsl({ r, g, b }) {
  const red = r / 255, green = g / 255, blue = b / 255;
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === red) h = ((green - blue) / d + (green < blue ? 6 : 0)) / 6;
    else if (max === green) h = ((blue - red) / d + 2) / 6;
    else h = ((red - green) / d + 4) / 6;
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function color(text) {
  const hexTo = /^#?([0-9a-f]{3}|[0-9a-f]{6})\s+(?:to|in|as|=)\s+(rgb|rgb\(\)|hsl|hsl\(\))$/i.exec(text);
  if (hexTo) {
    const rgb = hexToRgb(hexTo[1]);
    if (!rgb) return null;
    const hex = '#' + [rgb.r, rgb.g, rgb.b].map(value => value.toString(16).padStart(2, '0')).join('');
    const hsl = rgbToHsl(rgb);
    if (/hsl/i.test(hexTo[2])) return { kind: 'color', label: 'Color', value: 'hsl(' + hsl.h + ', ' + hsl.s + '%, ' + hsl.l + '%)', detail: hex + ' · rgb(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ')' };
    return { kind: 'color', label: 'Color', value: 'rgb(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ')', detail: hex.toUpperCase() + ' · hsl(' + hsl.h + ', ' + hsl.s + '%, ' + hsl.l + '%)' };
  }
  const rgbTo = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*[\d.]+)?\s*\)\s+(?:to|in|as|=)\s+(hex|hexadecimal|hsl|hsl\(\))$/i.exec(text);
  if (rgbTo) {
    const rgb = { r: Number(rgbTo[1]), g: Number(rgbTo[2]), b: Number(rgbTo[3]) };
    if ([rgb.r, rgb.g, rgb.b].some(value => value > 255)) return null;
    const hex = '#' + [rgb.r, rgb.g, rgb.b].map(value => value.toString(16).padStart(2, '0')).join('');
    const hsl = rgbToHsl(rgb);
    if (/hsl/i.test(rgbTo[4])) return { kind: 'color', label: 'Color', value: 'hsl(' + hsl.h + ', ' + hsl.s + '%, ' + hsl.l + '%)', detail: hex.toUpperCase() + ' · rgb(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ')' };
    return { kind: 'color', label: 'Color', value: hex.toUpperCase(), detail: 'rgb(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ') · hsl(' + hsl.h + ', ' + hsl.s + '%, ' + hsl.l + '%)' };
  }
  return null;
}

function rateText(value) {
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: 4 });
}

function termMonths(value, unit) {
  const number = Number(value);
  const months = /^y/i.test(unit) ? Math.round(number * 12) : Math.round(number);
  return Number.isInteger(months) && months >= 1 && months <= 720 ? months : null;
}

function loan(text) {
  const clean = text.replace(/,/g, '').replace(/\s+/g, ' ');
  if (!/\b(?:monthly\s+payment|payment|loan|mortgage|emi|borrow(?:ing)?|repayment|financ(?:e|ing))\b/i.test(clean)) return null;
  const principalMatch = /(?:monthly\s+payment|payment|loan|mortgage|emi|borrow(?:ing)?|repayment|financ(?:e|ing))\s*(?:of|for|on)?\s*([$£€]?)\s*(\d+(?:\.\d+)?)\s*(k|thousand)?/i.exec(clean);
  const rateMatch = /(\d+(?:\.\d+)?)\s*%/.exec(clean);
  const termMatch = /(\d+(?:\.\d+)?)[-\s]*(years?|yrs?|months?|mos?)\b/i.exec(clean);
  if (!principalMatch || !rateMatch || !termMatch) return null;
  const symbol = principalMatch[1] || '$';
  let principal = Number(principalMatch[2]);
  if (/^(?:k|thousand)$/i.test(principalMatch[3] || '')) principal *= 1000;
  const rate = Number(rateMatch[1]);
  const months = termMonths(termMatch[1], termMatch[2]);
  if (!Number.isFinite(principal) || principal <= 0 || principal > 1e12 || !Number.isFinite(rate) || rate < 0 || rate > 100 || !months) return null;
  const monthlyRate = rate / 1200;
  const payment = monthlyRate === 0 ? principal / months : principal * monthlyRate / (1 - Math.pow(1 + monthlyRate, -months));
  const total = payment * months;
  if (!Number.isFinite(payment) || payment > 1e15) return null;
  const term = months % 12 === 0 ? months / 12 + (months === 12 ? ' year' : ' years') : months + (months === 1 ? ' month' : ' months');
  return { kind: 'loan', label: 'Loan payment', value: money(symbol, Math.round(payment * 100) / 100) + ' / month',
    detail: money(symbol, principal) + ' at ' + rateText(rate) + '% for ' + term + ' · ' + money(symbol, Math.round((total - principal) * 100) / 100) + ' total interest · ' + money(symbol, Math.round(total * 100) / 100) + ' total paid' };
}

const compoundFrequencies = { annually: 1, yearly: 1, annual: 1, semiannually: 2, 'semi-annually': 2, quarterly: 4, monthly: 12, weekly: 52, daily: 365 };

function compound(text) {
  const clean = text.replace(/,/g, '').replace(/\s+/g, ' ');
  if (!/\b(?:compound(?:ed)?\s+interest|interest\s+compounded|compounded\s+(?:annually|yearly|quarterly|monthly|weekly|daily|semiannually|semi-annually)|investment|savings)\b/i.test(clean)) return null;
  if (/\b(?:loan|mortgage|monthly payment|emi)\b/i.test(clean) || !/%/.test(clean)) return null;
  const principalMatch = /(?:compound(?:ed)?\s+interest|interest\s+(?:on|of)|invest(?:ment|ing)?|savings|deposit(?:ed)?)\s*(?:of|on|for)?\s*([$£€]?)\s*(\d+(?:\.\d+)?)\s*(k|thousand)?/i.exec(clean)
    || /([$£€]?)\s*(\d+(?:\.\d+)?)\s*(k|thousand)?/.exec(clean);
  const rateMatch = /(\d+(?:\.\d+)?)\s*%/.exec(clean);
  const termMatch = /(\d+(?:\.\d+)?)[-\s]*(years?|yrs?|months?|mos?)\b/i.exec(clean);
  if (!principalMatch || !rateMatch || !termMatch) return null;
  const symbol = principalMatch[1] || '$';
  let principal = Number(principalMatch[2]);
  if (/^(?:k|thousand)$/i.test(principalMatch[3] || '')) principal *= 1000;
  const rate = Number(rateMatch[1]);
  const rawTerm = Number(termMatch[1]);
  const years = /^y/i.test(termMatch[2]) ? rawTerm : rawTerm / 12;
  if (!Number.isFinite(principal) || principal <= 0 || principal > 1e12 || !Number.isFinite(rate) || rate < 0 || rate > 100 || !Number.isFinite(years) || years <= 0 || years > 100) return null;
  const frequencyMatch = /\bcompounded\s+(annually|yearly|annual|semiannually|semi-annually|quarterly|monthly|weekly|daily)\b/i.exec(clean);
  const frequencyLabel = frequencyMatch ? frequencyMatch[1].toLowerCase() : 'annually';
  const periods = compoundFrequencies[frequencyLabel];
  const total = principal * Math.pow(1 + rate / 100 / periods, periods * years);
  if (!Number.isFinite(total) || total > 1e15) return null;
  const roundedTotal = Math.round(total * 100) / 100;
  const interest = Math.round((roundedTotal - principal) * 100) / 100;
  const term = /^y/i.test(termMatch[2]) ? rawTerm + (rawTerm === 1 ? ' year' : ' years') : rawTerm + (rawTerm === 1 ? ' month' : ' months');
  return { kind: 'compound', label: 'Compound interest', value: money(symbol, roundedTotal),
    detail: money(symbol, principal) + ' at ' + rateText(rate) + '% for ' + term + ' · ' + money(symbol, interest) + ' interest · compounded ' + frequencyLabel };
}

function change(text) {
  let match = /^(?:(\d+(?:\.\d+)?)\s*(?:%|percent)\s+(increase|decrease|more|less)\s+(?:of|on|from)?\s*([$£€]?)(\d+(?:\.\d+)?))$/.exec(text);
  let direction, rateRaw, symbol, baseRaw;
  if (match) [, rateRaw, direction, symbol, baseRaw] = match;
  else {
    match = /^(increase|decrease|reduce|raise|lower)\s+([$£€]?)(\d+(?:\.\d+)?)\s+by\s+(\d+(?:\.\d+)?)\s*(?:%|percent)$/.exec(text);
    if (match) [, direction, symbol, baseRaw, rateRaw] = match;
    else {
      match = /^([$£€]?)(\d+(?:\.\d+)?)\s+(increase[ds]?|decrease[ds]?|less|more|plus|minus)\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*(?:%|percent)$/.exec(text);
      if (!match) return null;
      [, symbol, baseRaw, direction, rateRaw] = match;
    }
  }
  const rate = Number(rateRaw), base = Number(baseRaw);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1e6 || !Number.isFinite(base) || base <= 0 || base > 1e12) return null;
  const up = /increase|raise|more|plus/i.test(direction);
  const delta = Math.round(base * rate) / 100;
  const result = up ? base + delta : base - delta;
  if (!Number.isFinite(result)) return null;
  const sign = up ? '+' : '−';
  return { kind: 'change', label: 'Percentage', value: money(symbol, result),
    detail: (baseRaw.includes('.') || symbol ? money(symbol, base) : format(base)) + ' ' + (up ? 'increased' : 'decreased') + ' by ' + rateText(rate) + '% · ' + sign + money(symbol, delta) };
}

function format(value) {
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: 4 });
}

const constants = [
  [/^(?:what is (?:the )?)?(?:speed of light|light speed)(?: in (?:a )?vacuum)?(?: in (km\/s|km\/h|mph|m\/s|mi\/s))?$/, (unit) => {
    const values = { 'km/s': 299792.458, 'km/h': 1079252848.8, mph: 670616629.384, 'm/s': 299792458, 'mi/s': 186282.397 };
    return { label: 'Constant', value: (values[unit] ?? values['m/s']).toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' ' + (unit || 'm/s'), detail: 'Exact speed of light in vacuum · c' };
  }],
  [/^(?:what is (?:the )?)?planck(?:'s|’s)? constant$/, () => ({ label: 'Constant', value: '6.62607015 × 10⁻³⁴ J·s', detail: 'Exact Planck constant · h' })],
  [/^(?:what is (?:the )?)?avogadro(?:'s|’s)? (?:constant|number)$/, () => ({ label: 'Constant', value: '6.02214076 × 10²³ mol⁻¹', detail: 'Exact Avogadro constant · N_A' })],
  [/^(?:what is (?:the )?)?(?:acceleration due to gravity|standard gravity|gravity on earth|earth gravity)$/, () => ({ label: 'Constant', value: '9.80665 m/s²', detail: 'Standard gravity · g₀' })],
  [/^(?:what is (?:the )?)?gravitational constant$/, () => ({ label: 'Constant', value: '6.67430 × 10⁻¹¹ m³·kg⁻¹·s⁻²', detail: 'Gravitational constant · G · CODATA' })],
  [/^(?:what is (?:the )?)?boltzmann(?:'s|’s)? constant$/, () => ({ label: 'Constant', value: '1.380649 × 10⁻²³ J/K', detail: 'Exact Boltzmann constant · k_B' })],
  [/^(?:what is (?:the )?)?(?:ideal )?gas constant$/, () => ({ label: 'Constant', value: '8.314462618 J/(mol·K)', detail: 'Exact molar gas constant · R' })],
  [/^(?:what is (?:the )?)?electron mass$/, () => ({ label: 'Constant', value: '9.1093837139 × 10⁻³¹ kg', detail: 'Electron rest mass · mₑ · CODATA' })],
];

function constant(text) {
  for (const [pattern, build] of constants) {
    const match = pattern.exec(text);
    if (match) return { kind: 'constant', ...build(match[1]) };
  }
  return null;
}

const baseNames = {
  binary: { base: 2, label: 'binary', prefix: '0b' },
  octal: { base: 8, label: 'octal', prefix: '0o' },
  decimal: { base: 10, label: 'decimal', prefix: '' },
  denary: { base: 10, label: 'decimal', prefix: '' },
  hex: { base: 16, label: 'hexadecimal', prefix: '0x' },
  hexadecimal: { base: 16, label: 'hexadecimal', prefix: '0x' },
};
const baseWords = 'binary|octal|decimal|denary|hex|hexadecimal';

function baseFormat(value, base) {
  if (base === 2) return '0b' + value.toString(2);
  if (base === 8) return '0o' + value.toString(8);
  if (base === 16) return '0x' + value.toString(16).toUpperCase();
  return value.toString(10);
}

function baseDigits(digits, base) {
  const text = digits.toLowerCase();
  if (!text || text.length > 64) return null;
  let value = 0n;
  for (const char of text) {
    const digit = parseInt(char, base);
    if (!Number.isInteger(digit) || digit < 0 || digit >= base || !Number.isFinite(digit)) return null;
    value = value * BigInt(base) + BigInt(digit);
  }
  return value <= 18446744073709551615n ? value : null;
}

function numberBase(text) {
  const clean = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const prefixed = /^(?:convert\s+)?(0b[01]+|0o[0-7]+|0x[0-9a-f]+)\s+(?:to|in|into|as)\s+(binary|octal|decimal|denary|hex|hexadecimal)$/.exec(clean);
  if (prefixed) {
    const source = prefixed[1].startsWith('0b') ? baseNames.binary : prefixed[1].startsWith('0o') ? baseNames.octal : baseNames.hex;
    const target = baseNames[prefixed[2]];
    const value = baseDigits(prefixed[1].slice(2), source.base);
    if (value === null) return null;
    const out = baseFormat(value, target.base);
    return { kind: 'base', label: 'Number base', value: out, detail: source.label + ' ' + prefixed[1] + ' → ' + target.label };
  }
  let match = new RegExp('^(?:convert\\s+)?([0-9a-f]+)\\s+(?:from\\s+)?(' + baseWords + ')\\s+(?:to|in|into|as)\\s+(' + baseWords + ')$').exec(clean);
  let digits, sourceName, targetName;
  if (match) [, digits, sourceName, targetName] = match;
  else {
    match = new RegExp('^(?:convert\\s+)?(' + baseWords + ')\\s+([0-9a-f]+)\\s+(?:to|in|into|as)\\s+(' + baseWords + ')$').exec(clean);
    if (match) [, sourceName, digits, targetName] = match;
    else {
      // A bare number is read as decimal, so "255 to hex" works.
      match = new RegExp('^(?:convert\\s+)?([0-9a-f]+)\\s+(?:to|in|into|as)\\s+(' + baseWords + ')$').exec(clean);
      if (!match) return null;
      [, digits, targetName] = match;
      sourceName = 'decimal';
    }
  }
  const source = baseNames[sourceName], target = baseNames[targetName];
  const value = baseDigits(digits, source.base);
  if (value === null) return null;
  const out = baseFormat(value, target.base);
  return { kind: 'base', label: 'Number base', value: out,
    detail: source.label + ' ' + digits.toUpperCase() + ' → ' + target.label };
}

const romanTable = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];

function toRoman(value) {
  if (!Number.isInteger(value) || value < 1 || value > 3999) return null;
  let left = value, out = '';
  for (const [amount, symbol] of romanTable) {
    while (left >= amount) { out += symbol; left -= amount; }
  }
  return out;
}

function fromRoman(value) {
  const roman = String(value ?? '').toUpperCase();
  if (!/^[IVXLCDM]{1,15}$/.test(roman)) return null;
  const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < roman.length; i += 1) {
    const current = values[roman[i]], next = values[roman[i + 1]] || 0;
    total += current < next ? -current : current;
  }
  return toRoman(total) === roman ? total : null;
}

function roman(text) {
  const clean = text.trim().toLowerCase().replace(/\s+/g, ' ');
  let match = /^(?:convert\s+)?(\d{1,4})\s+(?:to|in|into|as)\s+(?:a\s+)?roman(?:\s+numeral)?s?$/.exec(clean)
    || /^(?:convert\s+)?(?:the\s+)?roman(?:\s+numeral)?s?\s+(?:for|of)\s+(\d{1,4})$/.exec(clean);
  if (match) {
    const value = toRoman(Number(match[1]));
    if (!value) return null;
    return { kind: 'roman', label: 'Roman numerals', value, detail: Number(match[1]) + ' = ' + value };
  }
  match = /^(?:convert\s+)?(?:the\s+)?(?:roman(?:\s+numeral)?s?\s+)?([ivxlcdm]{1,15})\s+(?:(?:from|in)\s+)?roman(?:\s+numeral)?s?\s+(?:to|in|into|as)\s+(?:a\s+)?(?:number|numbers|decimal|digits?)$/.exec(clean)
    || /^(?:convert\s+)?([ivxlcdm]{1,15})\s+(?:to|in|into|as)\s+(?:a\s+)?(?:number|numbers|decimal|digits?)$/.exec(clean)
    || /^(?:convert\s+)?(?:the\s+)?roman(?:\s+numeral)?s?\s+([ivxlcdm]{1,15})$/i.exec(clean);
  if (!match) return null;
  const value = fromRoman(match[1]);
  if (value === null) return null;
  return { kind: 'roman', label: 'Roman numerals', value: String(value), detail: match[1].toUpperCase() + ' = ' + value };
}

const elements = [
  ['H', 'Hydrogen'], ['He', 'Helium'], ['Li', 'Lithium'], ['Be', 'Beryllium'], ['B', 'Boron'], ['C', 'Carbon'], ['N', 'Nitrogen'], ['O', 'Oxygen'],
  ['F', 'Fluorine'], ['Ne', 'Neon'], ['Na', 'Sodium'], ['Mg', 'Magnesium'], ['Al', 'Aluminium'], ['Si', 'Silicon'], ['P', 'Phosphorus'], ['S', 'Sulfur'],
  ['Cl', 'Chlorine'], ['Ar', 'Argon'], ['K', 'Potassium'], ['Ca', 'Calcium'], ['Sc', 'Scandium'], ['Ti', 'Titanium'], ['V', 'Vanadium'], ['Cr', 'Chromium'],
  ['Mn', 'Manganese'], ['Fe', 'Iron'], ['Co', 'Cobalt'], ['Ni', 'Nickel'], ['Cu', 'Copper'], ['Zn', 'Zinc'], ['Ga', 'Gallium'], ['Ge', 'Germanium'],
  ['As', 'Arsenic'], ['Se', 'Selenium'], ['Br', 'Bromine'], ['Kr', 'Krypton'], ['Rb', 'Rubidium'], ['Sr', 'Strontium'], ['Y', 'Yttrium'], ['Zr', 'Zirconium'],
  ['Nb', 'Niobium'], ['Mo', 'Molybdenum'], ['Tc', 'Technetium'], ['Ru', 'Ruthenium'], ['Rh', 'Rhodium'], ['Pd', 'Palladium'], ['Ag', 'Silver'], ['Cd', 'Cadmium'],
  ['In', 'Indium'], ['Sn', 'Tin'], ['Sb', 'Antimony'], ['Te', 'Tellurium'], ['I', 'Iodine'], ['Xe', 'Xenon'], ['Cs', 'Caesium'], ['Ba', 'Barium'],
  ['La', 'Lanthanum'], ['Ce', 'Cerium'], ['Pr', 'Praseodymium'], ['Nd', 'Neodymium'], ['Pm', 'Promethium'], ['Sm', 'Samarium'], ['Eu', 'Europium'], ['Gd', 'Gadolinium'],
  ['Tb', 'Terbium'], ['Dy', 'Dysprosium'], ['Ho', 'Holmium'], ['Er', 'Erbium'], ['Tm', 'Thulium'], ['Yb', 'Ytterbium'], ['Lu', 'Lutetium'], ['Hf', 'Hafnium'],
  ['Ta', 'Tantalum'], ['W', 'Tungsten'], ['Re', 'Rhenium'], ['Os', 'Osmium'], ['Ir', 'Iridium'], ['Pt', 'Platinum'], ['Au', 'Gold'], ['Hg', 'Mercury'],
  ['Tl', 'Thallium'], ['Pb', 'Lead'], ['Bi', 'Bismuth'], ['Po', 'Polonium'], ['At', 'Astatine'], ['Rn', 'Radon'], ['Fr', 'Francium'], ['Ra', 'Radium'],
  ['Ac', 'Actinium'], ['Th', 'Thorium'], ['Pa', 'Protactinium'], ['U', 'Uranium'], ['Np', 'Neptunium'], ['Pu', 'Plutonium'], ['Am', 'Americium'], ['Cm', 'Curium'],
  ['Bk', 'Berkelium'], ['Cf', 'Californium'], ['Es', 'Einsteinium'], ['Fm', 'Fermium'], ['Md', 'Mendelevium'], ['No', 'Nobelium'], ['Lr', 'Lawrencium'], ['Rf', 'Rutherfordium'],
  ['Db', 'Dubnium'], ['Sg', 'Seaborgium'], ['Bh', 'Bohrium'], ['Hs', 'Hassium'], ['Mt', 'Meitnerium'], ['Ds', 'Darmstadtium'], ['Rg', 'Roentgenium'], ['Cn', 'Copernicium'],
  ['Nh', 'Nihonium'], ['Fl', 'Flerovium'], ['Mc', 'Moscovium'], ['Lv', 'Livermorium'], ['Ts', 'Tennessine'], ['Og', 'Oganesson'],
];
const elementAliases = { aluminum: 'aluminium', cesium: 'caesium', sulphur: 'sulfur' };
const elementBySymbol = new Map(elements.map(([symbol, name], index) => [symbol.toLowerCase(), { symbol, name, number: index + 1 }]));
const elementByName = new Map(elements.flatMap(([symbol, name], index) => {
  const record = { symbol, name, number: index + 1 };
  const keys = [name.toLowerCase()];
  for (const [alias, canonical] of Object.entries(elementAliases)) if (canonical === name.toLowerCase()) keys.push(alias);
  return keys.map(key => [key, record]);
}));

function element(text) {
  const clean = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const byName = value => elementByName.get(elementAliases[value] || value);
  const byNumber = value => Number.isInteger(value) && value >= 1 && value <= elements.length ? elementBySymbol.get(elements[value - 1][0].toLowerCase()) : null;
  let match = /^(?:(?:what is )?(?:the )?)?atomic number (?:of|for) ([a-z]+)$/.exec(clean)
    || /^([a-z]+) atomic number$/.exec(clean);
  if (match) {
    const record = byName(match[1]);
    return record ? { kind: 'element', label: 'Element', value: String(record.number), detail: record.symbol + ' · ' + record.name } : null;
  }
  match = /^(?:(?:what is )?(?:the )?)?(?:chemical )?symbol (?:for|of) ([a-z]+)$/.exec(clean)
    || /^([a-z]+) (?:chemical )?symbol$/.exec(clean);
  if (match) {
    const record = byName(match[1]);
    return record ? { kind: 'element', label: 'Element', value: record.symbol, detail: record.name + ' · atomic number ' + record.number } : null;
  }
  match = /^(?:(?:what is )?(?:the )?)?(?:element )?(?:with )?atomic number (\d{1,3})$/.exec(clean)
    || /^(?:(?:what is )?(?:the )?)?element (\d{1,3})$/.exec(clean);
  if (match) {
    const record = byNumber(Number(match[1]));
    return record ? { kind: 'element', label: 'Element', value: record.name, detail: record.symbol + ' · atomic number ' + record.number } : null;
  }
  match = /^(?:(?:what is )?(?:the )?)?element (?:with )?(?:symbol )?([a-z]{1,2})$/.exec(clean)
    || /^(?:which |what )?element (?:is|has|uses) (?:the )?(?:chemical )?(?:symbol )?([a-z]{1,2})$/.exec(clean)
    || /^(?:what|which) element is ([a-z]{1,2})$/.exec(clean);
  if (match) {
    const record = elementBySymbol.get(match[1]);
    return record ? { kind: 'element', label: 'Element', value: record.name, detail: record.symbol + ' · atomic number ' + record.number } : null;
  }
  match = /^([a-z]+) element$/.exec(clean);
  if (match) {
    const named = byName(match[1]);
    if (named) return { kind: 'element', label: 'Element', value: named.symbol, detail: named.name + ' · atomic number ' + named.number };
    const symbolRecord = elementBySymbol.get(match[1]);
    if (symbolRecord) return { kind: 'element', label: 'Element', value: symbolRecord.name, detail: symbolRecord.symbol + ' · atomic number ' + symbolRecord.number };
  }
  return null;
}

export function extraInstant(text) {
  return tip(text) || split(text) || loan(text) || compound(text) || change(text) || constant(text) || numberBase(text) || roman(text) || element(text) || count(text) || color(text) || null;
}
