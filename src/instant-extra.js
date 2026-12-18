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

export function extraInstant(text) {
  return tip(text) || split(text) || count(text) || color(text) || null;
}
