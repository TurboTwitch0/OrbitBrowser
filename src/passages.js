import { fold, matchScore } from './match.js';

const stop = new Set(('a an the at by with about what when why how who where whose which as are do does did is was were had have has be it its they this that these those on of or for and to in into from their some you your our me my i them there also said says say show tell give only just can could would should please find according using based any anyones mention mentions mentioned write wrote explain more details detail may if will has give example examples answer answers right here how many much tall long old far been happens happen really does else again all us page pages text article articles passage passages source sources note notes notebook tabs tab section sections document documents workspace space spaces browser open read reader selection selected extract excerpt active current first second third last previous earlier above compare versus between vs').split(' '));
const sentenceBreaks = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;
const words = value => fold(value).match(/[\p{L}\p{N}]+/gu) || [];

function root(token) {
  if (token.length <= 3 || /^\d+$/.test(token)) return token;
  if (/ies$/.test(token) && token.length > 4) return token.slice(0, -3) + 'y';
  return token.replace(/(ss|ch|sh|x|z)es$/, '$1').replace(/([^siu])s$/, '$1')
    .replace(/^(.{4,})ed$/, '$1')
    .replace(/^(.{4,})ing$/, '$1').replace(/([bdgmnprt])\1$/, '$1').replace(/^(.{4,})e$/, '$1');
}

const quantity = /^(?:\d+(?:\.\d+)?|no|none|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|hundred|thousand|million|billion)$/;
const measurements = [
  [/\bhow far\b/i, /\b(?:km|mi|miles?|kilomet(?:er|re)s?|au|light[ -]years?|distance|as far|astronomical units?)\b/i],
  [/\bhow (?:tall|high)\b/i, /\b(?:height|elevation|altitude)\b[^;.]{0,100}§|§ (?:tall|high|in height|above (?:mean )?sea level)\b/i, true],
  [/\bhow wide\b/i, /\b(?:diameter|width|breadth)\b[^;.]{0,70}§|§ (?:wide|across|in (?:diameter|width)|on (?:each|a) side)\b/i, true],
  [/\bhow deep\b/i, /\bdepth\b[^;.]{0,70}§|§ (?:deep|in depth|below (?:the )?(?:surface|sea level))\b/i, true],
  [/\bhow old\b/i, /\b(?:years? old|age of (?:about )?\d|(?:born|formed|built|constructed|founded|established|completed)\b[^;]{0,100}\b(?:\d{4}|years? ago))\b/i],
  [/\bhow long\b/i, /\blength\b[^;.]{0,70}§|§ (?:long|in length)\b|\b(?:lasts?|takes?|duration|runs? for)\b[^;]{0,70}\b(?:years?|months?|weeks?|days?|hours?|minutes?|seconds?|centuries)\b/i, true],
  [/\bhow fast\b/i, /\b(?:mph|kph|km\/h|k?m\/s|per (?:second|hour))\b/i],
  [/\b(?:how much|cost|price)\b/i, /[$€£¥₹]|\b(?:dollars?|euros?|pounds?|USD|EUR|GBP|costs?|price)\b/i],
  [/\b(?:when|what (?:year|date))\b/i, /\b(?:\d{4}|century|january|february|march|april|may|june|july|august|september|october|november|december)\b/i],
];

export const asksMeasurement = text => /\bhow many\b/i.test(text) || measurements.some(([pattern]) => pattern.test(text) && /^\s*(?:how|when|what (?:year|date))\b/i.test(text));

// Match the dimension next to a length, ignoring parenthesized conversions.
// An unrelated year or an adjective like "wide" by itself is not a length.
function lengths(quote) {
  return quote.replaceAll('§', '').replace(/\s*\(\d[^()]{0,60}\)/g, '')
    .replace(/\b\d[\d,.]*(?:\s+(?:million|billion|thousand))?[\s-]*(?:km|cm|mm|m|ft|mi|inches|feet|foot|miles?|(?:kilo|centi|milli)?met(?:er|re)s?)\b/gi, '§')
    .replace(/§[-–]/g, '§ ')
    .replace(/§ (?:longer|shorter|higher|taller|wider|narrower|deeper|lower|less|more)\b/gi, '');
}

// Questions like “How wide is it?” have no remaining topic words to score.
// Prefer the subject of the article or an introductory pronoun. Otherwise an
// unrelated feature or object mentioned much later can win on unit alone.
export function subjectStrength(doc, quote, index, speed = false) {
  const name = fold(doc.title).replace(/^the /, '').replace(/ - wikipedia$/, '').replace(/ \([^()]+\)$/, '');
  const line = fold(quote).replace(/^the /, '');
  if (!name) return 0;
  const begins = phrase => line.startsWith(phrase) && !/[\p{L}\p{N}]/u.test(line.charAt(phrase.length));
  const attribute = /^(?:\w+ ){0,2}(diameter|radius|width|height|depth|speed|velocity|elevation|length|age|altitude|mass|weight|population) of (?:the )?/.exec(line);
  if (attribute && begins(attribute[0] + name)) return speed && !/speed|velocity/.test(attribute[1]) ? 0 : 5;
  if (speed && !/\b(?:speed|velocity|moves?|orbits?|travels?|flies|runs?|rotates?|revolves?)\b/.test(line.slice(0, 80))) return 0;
  if (begins(name)) return 6;
  if (index >= 24) return 0;
  if (/^(?:with|at) (?:a |an )?(?:height|diameter|length|weight|altitude|width|depth|mass|radius) of [^;]{1,85}, (?:it|they) /.test(line)) return 4;
  if (/^(?:it|its|he|she|his|her|they|their) /.test(line)) return 4;
  const noun = name.split(' ').at(-1);
  return noun.length >= 4 && begins(noun) ? 3 : 0;
}

const countedNouns = text => text.replace(/\bnatural satellite(s?)\b/gi, 'moon$1');

function countTargets(question) {
  const part = /\bhow many (.+?)(?=\s+(?:are|were|does|do|did|is|has|have|in|on|of)\b|[?.!]|$)/i.exec(question)?.[1];
  return part ? keywords(countedNouns(part)) : [];
}

// "Three stores opened in 2010" contains two numbers. Look for a quantity
// modifying the requested noun, ignoring parenthetical asides and footnotes.
function countsSubject(quote, targets) {
  const line = words(countedNouns(quote).replace(/\([^()]{1,120}\)|\[\d+\]/g, ' '));
  return line.some((word, index) => targets.includes(root(word)) &&
    line.slice(Math.max(0, index - 5), index).some((token, i, before) => quantity.test(token) &&
      !/^(?:first|last|next|top|bottom|additional|another)$/.test(before[i - 1]) &&
      !before.slice(i + 1).some(part => /^(of|in|at|on|for|from|than|as|to|by|with|and|or|the)$/.test(part))));
}

export function keywords(text) {
  return [...new Set(words(text).filter(term => !stop.has(term) && (term.length > 1 || /\d/.test(term))).map(root))].slice(0, 18);
}

// Limit work on large imported pages. Keep original punctuation and sentence
// boundaries so every result can link back to the text the user actually read.
export function passages(value, limit = 150) {
  const output = [];
  const seen = new Set();
  const add = text => {
    const quote = text.trim();
    if (quote.length < 3 || seen.has(quote)) return;
    seen.add(quote);
    output.push(quote);
  };
  for (const line of String(value || '').slice(0, 48000).split(/\r?\n+/)) {
    if (output.length >= limit) break;
    const clean = line.trim();
    if (clean.length < 3) continue;
    const parts = sentenceBreaks ? sentenceBreaks.segment(clean) : clean.split(/(?<=[.!?])\s+/);
    for (const part of parts) {
      let quote = (part.segment || part).trim();
      while (quote.length > 420 && output.length < limit) {
        const boundary = quote.lastIndexOf(' ', 380);
        const end = boundary > 200 ? boundary : 380;
        add(quote.slice(0, end));
        quote = quote.slice(end).trimStart();
      }
      add(quote);
      if (output.length >= limit) break;
    }
  }
  return output.slice(0, limit);
}

// Score the passages in the selected documents, never the rest of the user's
// workspace. Terms repeated by almost every passage carry less information.
export function rankPassages(documents, question, { limit = 4, seen = [], overview = false } = {}) {
  const query = keywords(question.replace(/\bhow (?:high|fast|deep|wide)\b/i, ' '));
  const quoted = /["“]([^"”]{2,140})["”]/.exec(question)?.[1];
  const previous = new Set(seen.map(fold));
  const terms = new Map(query.map(word => [word, 0]));
  const rows = [];
  const numeric = /\b(?:how (?:much|many|old|tall|long|far|fast|high|deep|wide)|what (?:year|date|time)|when)\b/i.test(question);
  const targets = countTargets(question);
  const measurement = numeric && measurements.find(([pattern]) => pattern.test(question));
  const [, evidence, spatial] = measurement || [];
  const subjectOnly = !query.length && documents.length === 1 && /\bhow (?:tall|high|wide|deep|old|long|fast)\b/i.test(question);
  const speed = subjectOnly && /\bhow fast\b/i.test(question);
  const why = /\b(?:why|causes?|reason)\b/i.test(question);
  let totalLength = 0;
  for (const doc of documents.slice(0, 100)) {
    const title = keywords(doc.title);
    const shared = query.filter(term => title.includes(term));
    const text = passages(doc.text, documents.length === 1 ? 650 : 150);
    for (const [index, quote] of text.entries()) {
      if (previous.has(fold(quote)) || !quote || /^(?:https?:\/\/|\[\d+\] )/.test(quote)) continue;
      const counts = new Map();
      const tokens = words(quote).map(root);
      for (const word of tokens) counts.set(word, 1 + (counts.get(word) || 0));
      const hits = [];
      for (const term of query) {
        if (counts.has(term)) {
          hits.push(term);
          terms.set(term, terms.get(term) + 1);
        }
      }
      rows.push({ doc, quote, counts, hits, shared, index, length: tokens.length });
      totalLength += tokens.length;
      if (rows.length >= 1800) break;
    }
    if (rows.length >= 1800) break;
  }
  if (!rows.length) return [];
  const average = Math.max(1, totalLength / rows.length);
  const result = [];
  const exact = quoted && fold(quoted);
  const fuzzy = query.filter(word => word.length >= 5 && !terms.get(word)).slice(0, 3);
  for (const { doc, quote, counts, hits, shared, index, length } of rows) {
    const literal = exact && fold(quote).includes(exact);
    if (exact && !literal) continue;
    const approximate = !hits.length && !overview && fuzzy.some(term =>
      Array.from(counts.keys()).some(word => Math.abs(word.length - term.length) <= 1 && matchScore(word, term) >= 60));
    const amount = /\d|\b(?:none|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|hundred|thousand|million)\b/i.test(quote);
    const reason = /\b(?:because|causes?|due to|as a result|results? (?:from|in)|occurs? when|if|since|leads? to|allows?|by)\b/i.test(quote);
    const aboutTitle = shared.length > 0 && shared.length === query.length;
    const cueOnly = !query.length && (numeric && amount || why && reason);
    const counted = !overview && targets.length > 0 && countsSubject(quote, targets);
    if (!overview && !literal && !hits.length && !approximate && !aboutTitle && !cueOnly && !counted) continue;
    const measurementAt = !overview && amount && evidence ? (spatial ? lengths(quote) : quote).search(evidence) : -1;
    const subject = counted || measurementAt >= 0 ? subjectStrength(doc, quote, index, speed) : 0;
    const direct = counted || measurementAt >= 0 && (!subjectOnly || subject > 0);
    let score = overview ? 0 : hits.reduce((sum, word) => {
      const idf = Math.log(1 + (rows.length - terms.get(word) + .5) / (terms.get(word) + .5));
      const count = counts.get(word);
      return sum + (idf + .7) * count * 2.3 / (count + 1.3 * (.3 + .7 * length / average));
    }, 0);
    if (!overview) {
      const matched = new Set([...hits, ...shared]);
      score += (literal ? 12 : 0) + (approximate ? 1.6 : 0) + 2 * matched.size / Math.max(1, query.length);
      if (numeric) score += amount ? 2.8 : -1.6;
      if (direct) {
        score += 5 + 10 / (1 + index / 5);
        score += subject;
        if (spatial && measurementAt >= 100) score -= 3;
        if (targets.length && /\b(?:has|have|contains?|comprises?|consist(?:s|ing) of|includes?|there are)\b/i.test(quote)) score += 4;
        if (/\bhow far\b/i.test(question) && /\b(?:distance|as far|away|separat(?:ed|ion))\b/i.test(quote)) score += 5;
        if (/\bhow far\b/i.test(question) && /\b(?:average|mean) distance\b/i.test(quote)) score += 4;
        if (/\bhow (?:tall|high)\b/i.test(question) && /\b(?:tall|height|elevation)\b/i.test(quote)) score += 5;
        if (/\b(?:is|are|measures?|spans?|extends?|reaches?) (?:about |roughly |around |approximately |an average of )?\d/i.test(quote)) score += 5;
        if (/\b(?:height|distance|width|length|speed|age|depth)\b/i.test(quote) && /\d[\d,.]*\s+(?:km|mi|m|ft|metres?|meters?|miles?|feet|years?)\b/i.test(quote)) score += 2;
        if (!/\b(?:will|would|could|may|might|predicted)\b/i.test(question) &&
          /\b(?:will|would|could|may|might|predicted|projected|formerly|previously)\b/i.test(quote)) score -= 5;
      }
      if (why) score += reason ? 1 : 0;
    }
    score += 1.15 / (1 + index) + (length >= 5 && length <= 42 ? .35 : 0);
    result.push({ doc, quote, index, score, direct, matched: hits.length });
  }
  const requireDirect = result.some(row => row.direct);
  const ordered = (requireDirect ? result.filter(row => row.direct) : result).sort((a, b) => b.score - a.score);
  const winners = [];
  const covered = new Set();
  const titles = new Set();
  const collect = (row, unique) => {
    const key = fold(row.quote);
    if (covered.has(key) || unique && titles.has(row.doc)) return;
    if (!overview && row.score < ordered[0].score * (requireDirect ? .74 : .42)) return;
    covered.add(key);
    titles.add(row.doc);
    winners.push(row);
  };
  for (const unique of [true, false]) {
    for (const row of ordered) {
      collect(row, unique);
      if (winners.length >= limit) return winners;
    }
  }
  return winners;
}

// A compact substring preview for the search menu. It is deliberately cheaper
// than ranking a full workspace on every keystroke.
export function textMatch(text, filter) {
  if (!text || filter.length < 3 || filter.length > 120) return;
  const sample = text.slice(0, 48000).replace(/\s+/g, ' ').trim();
  return matchNormalizedText(sample, fold(sample), filter);
}

// Offline readings reuse the folded form of each paragraph for every keypress.
export function matchNormalizedText(sample, normalized, filter, terms) {
  if (!sample || filter.length < 3 || filter.length > 120) return;
  let index = normalized.indexOf(filter);
  let match = filter;
  const exact = index !== -1;
  if (!exact) {
    const tokens = terms ?? matchTerms(filter);
    if (tokens.length < 2 || tokens.length > 6) return;
    index = normalized.indexOf(tokens[0]);
    if (index === -1) return;
    const window = normalized.slice(Math.max(0, index - 85), index + 85);
    if (!tokens.every(term => window.includes(term))) return;
    match = tokens[0];
  }
  // Folding can expand ligatures and strip combining marks. Translate the
  // offsets only for those hits, keeping ASCII lookups cheap on every key.
  let end = index + match.length;
  if (normalized.length !== sample.length) {
    const from = index;
    let position = 0;
    let original = 0;
    for (const symbol of sample) {
      const width = symbol === ' ' ? 1 : fold(symbol).length;
      if (position <= from && position + width > from) index = original;
      position += width;
      original += symbol.length;
      if (position >= end) {
        end = original + (sample.slice(original).match(/^\p{M}+/u)?.[0].length || 0);
        break;
      }
    }
  }
  const window = Math.max(0, index - 34);
  const start = Math.max(window - 14, sample.lastIndexOf(' ', window) + 1, 0);
  const finish = Math.min(sample.length, Math.max(start + 100, end));
  const stopAt = finish === sample.length ? finish : Math.max(end, sample.lastIndexOf(' ', finish), finish - 14);
  return {
    match: sample.slice(index, end),
    snippet: (start ? '…' : '') + sample.slice(start, stopAt).trim() + (stopAt < sample.length ? '…' : ''),
    exact,
  };
}

export function matchTerms(filter) {
  return words(filter).filter(token => token.length > 2 && !stop.has(token));
}
