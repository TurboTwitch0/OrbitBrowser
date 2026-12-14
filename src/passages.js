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
  const query = keywords(question);
  const quoted = /["“]([^"”]{2,140})["”]/.exec(question)?.[1];
  const previous = new Set(seen.map(fold));
  const terms = new Map(query.map(word => [word, 0]));
  const rows = [];
  const numeric = /\b(?:how (?:much|many|old|tall|long|far|fast|high)|what (?:year|date|time)|when)\b/i.test(question);
  const why = /\b(?:why|causes?|reason)\b/i.test(question);
  let totalLength = 0;
  for (const doc of documents.slice(0, 100)) {
    const title = keywords(doc.title);
    const shared = query.filter(term => title.includes(term));
    const text = passages(doc.text);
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
    if (!overview && !literal && !hits.length && !approximate && !aboutTitle && !cueOnly) continue;
    let score = overview ? 0 : hits.reduce((sum, word) => {
      const idf = Math.log(1 + (rows.length - terms.get(word) + .5) / (terms.get(word) + .5));
      const count = counts.get(word);
      return sum + (idf + .7) * count * 2.3 / (count + 1.3 * (.3 + .7 * length / average));
    }, 0);
    if (!overview) {
      const matched = new Set([...hits, ...shared]);
      score += (literal ? 12 : 0) + (approximate ? 1.6 : 0) + 2 * matched.size / Math.max(1, query.length);
      if (numeric) score += amount ? 2.8 : -1.6;
      if (why) score += reason ? 1 : 0;
    }
    score += 1.15 / (1 + index) + (length >= 5 && length <= 42 ? .35 : 0);
    result.push({ doc, quote, index, score, matched: hits.length });
  }
  const ordered = result.sort((a, b) => b.score - a.score);
  const winners = [];
  const covered = new Set();
  const titles = new Set();
  const collect = (row, unique) => {
    const key = fold(row.quote);
    if (covered.has(key) || unique && titles.has(row.doc)) return;
    if (!overview && row.score < ordered[0].score * .42) return;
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
  const normalized = fold(sample);
  let index = normalized.indexOf(filter);
  let match = filter;
  const exact = index !== -1;
  if (!exact) {
    const tokens = words(filter).filter(token => token.length > 2 && !stop.has(token));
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
