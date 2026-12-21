import { fold } from './match.js';
import { rankPassages, keywords } from './passages.js';

// Claim checks and cross-source conflict detection. Everything here is built
// only from supplied source text; nothing is inferred without a citation.
function digest(label, heading, points, sources, extra = {}) {
  const citations = extra.citations || points.map(point => sources.find(source => source.excerpt?.includes(point))?.url);
  const lines = points.map((point, i) => {
    const number = sources.findIndex(source => source.url === citations[i]) + 1;
    return (points.length > 1 ? '- ' : '') + point + (number ? ' [' + number + ']' : '');
  });
  const credits = sources.map((source, i) => '[' + (i + 1) + '] ' + source.title + ' · ' + source.url);
  return { kind: 'digest', label, heading, points, sources, citations,
    text: [heading, lines.join('\n'), extra.caveat, credits.join('\n')].filter(Boolean).join('\n\n'), ...extra };
}

const numberWords = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const temporal = /\b(?:today|now|current|currently|latest|this (?:year|week|month))\b/i;

export function isClaimQuestion(question) {
  const text = String(question || '').trim();
  if (!text || text.length > 220) return false;
  if (!/\?$/.test(text)) return false;
  if (/^(?:how|when|where|which|who|what|why)\b/i.test(text) && !/\b(?:right|correct|true)\b/i.test(text)) return false;
  return /^(?:is|are|was|were|does|do|did|has|have|can|could|will|would)\b/i.test(text) ||
    /,\s*(?:right|correct|true|isn't it|aren't they|don't they)\??$/i.test(text);
}

function numbersIn(text) {
  const found = [];
  for (const match of fold(text).matchAll(/\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\b/g)) found.push(Number(match[1].replaceAll(',', '')));
  for (const [word, value] of Object.entries(numberWords)) {
    if (new RegExp(`\\b${word}\\b`).test(fold(text))) found.push(value);
  }
  return found;
}

function sentenceList(text) {
  return String(text || '').split(/(?<=[.!?])\s+/).map(item => item.trim()).filter(Boolean);
}

function bestSentence(question, sources) {
  const docs = sources.map(source => ({ title: source.title, text: source.excerpt || '' }));
  const ranked = rankPassages(docs, question, { limit: 4 });
  if (ranked.length) return { quote: ranked[0].quote, index: ranked[0].doc };
  for (const source of sources) {
    const sentences = sentenceList(source.excerpt);
    if (!sentences.length) continue;
    const words = keywords(question);
    const hit = sentences.find(sentence => words.some(word => fold(sentence).includes(word)));
    if (hit) return { quote: hit, source };
  }
  if (sources[0]?.excerpt) return { quote: sentenceList(sources[0].excerpt)[0], source: sources[0] };
  return null;
}

function claimedSubject(asked) {
  const cut = asked.replace(/^(?:is|are|was|were|does|do|did|has|have|can|could|will|would)\s+/i, '')
    .replace(/\s+(?:the\s+)?(?:biggest|largest|tallest|longest|oldest|fastest|smallest|hottest|coldest)\b[\s\S]*$/i, '')
    .replace(/\s+has\s+[\s\S]*$/i, '').replace(/,\s*right$/i, '').trim();
  return cut.split(/\s+/).slice(0, 3).join(' ');
}

function sourceFor(hit, sources) {
  if (hit?.source) return hit.source;
  const idx = typeof hit?.index === 'number' ? hit.index : 0;
  return sources[idx] || sources[0];
}

export function verifyClaim(question, sources, label = 'Research', topic = '') {
  if (!isClaimQuestion(question) || !Array.isArray(sources) || !sources.length) return null;
  const asked = question.trim().replace(/[?.!]+$/, '');
  const negative = /\b(?:not|never|no|isn't|aren't|doesn't|don't|didn't|cannot|can't|won't)\b/i.test(asked);
  const hit = bestSentence(question, sources);
  if (!hit?.quote) return null;
  const source = sourceFor(hit, sources);
  let quote = hit.quote;
  let verdict = 'yes';
  // Prefer the source sentence that overlaps most with the claim itself.
  const numberStems = new Set(Object.keys(numberWords).flatMap(word => [word, word.slice(0, -1)]));
  const claimWords = keywords(asked).filter(word => !['right', 'correct', 'true', 'article', 'source', 'say', ...numberStems].includes(word));
  if (claimWords.length) {
    const sentences = sentenceList(source.excerpt);
    const negated = sentences.find(sentence => /\b(?:not|never|no|none|without)\b/i.test(sentence)
      && claimWords.some(word => word.length >= 4 && fold(sentence).includes(word)));
    let best = { sentence: '', score: 0 };
    for (const sentence of sentences) {
      const lower = fold(sentence);
      const score = claimWords.reduce((count, word) => count + (lower.includes(word) || lower.includes(word.replace(/s$/, '')) ? 1 : 0), 0);
      if (score > best.score) best = { sentence, score };
    }
    if (negated) quote = negated;
    else if (best.sentence) quote = best.sentence;
  }
  const askedNumbers = numbersIn(asked.replace(/\b(?:20\d\d|19\d\d)\b/, ''));
  const quoteNumbers = numbersIn(quote);
  const quoteNegative = /\b(?:not|never|no|none|neither|without)\b/i.test(quote) || /\bno\s+\w+s\b/i.test(quote);
  const mismatch = askedNumbers.length && quoteNumbers.length && !askedNumbers.some(value => quoteNumbers.includes(value));
  if (quoteNegative) verdict = 'no';
  if (negative) verdict = verdict === 'yes' ? 'no' : 'yes';
  if (mismatch) verdict = 'no';
  // A claim with an absent keyword (for example "flat") is not supported.
  const numberWordsList = Object.keys(numberWords);
  const synonyms = { biggest: 'largest', bigger: 'larger', tallest: 'highest', fastest: 'quickest' };
  const claimTerms = keywords(asked).filter(word => !['right', 'correct', 'true', 'article', 'source', 'say', ...numberWordsList, ...numberStems].includes(word));
  const hasWord = (text, word) => {
    const lower = fold(text);
    return lower.includes(word) || lower.includes(word.replace(/s$/, '')) || lower.includes(synonyms[word] || '\u0000');
  };
  const missingTerms = claimTerms.filter(word => !hasWord(quote, word) && !hasWord(source.excerpt || '', word));
  const superlative = /\b(?:biggest|largest|tallest|longest|oldest|fastest|smallest|hottest|coldest)\b/i.test(asked);
  if (superlative) {
    const supSentence = sentenceList(source.excerpt).find(item => /\b(?:largest|biggest|tallest|longest|oldest|fastest|smallest|hottest|coldest)\b/i.test(item));
    if (supSentence) quote = supSentence;
  }
  if (!quoteNegative && missingTerms.length && !superlative) {
    verdict = 'no';
    const relevant = sentenceList(source.excerpt).find(item => /\b(?:not|never|no)\b/i.test(item) && claimTerms.some(word => fold(item).includes(word)))
      || sentenceList(source.excerpt).find(item => claimTerms.some(word => fold(item).includes(word)))
      || sentenceList(source.excerpt)[0];
    if (relevant) quote = relevant;
  }
  if (superlative) {
    const askedSubject = claimedSubject(asked);
    const other = /\bbut\s+([A-Z][\w-]*(?:\s+[A-Z][\w-]*){0,2})\s+is the (?:largest|biggest|tallest|longest|oldest|fastest|smallest|hottest|coldest)\b/.exec(quote)
      || /\b([A-Z][\w-]*(?:\s+[A-Z][\w-]*){0,2})\s+is the (?:largest|biggest|tallest|longest|oldest|fastest|smallest|hottest|coldest)\b/.exec(quote);
    if (other && askedSubject && !fold(other[1]).includes(fold(askedSubject)) && !fold(askedSubject).includes(fold(other[1]))) verdict = 'no';
  }
  // A negative finding should quote the sentence that actually answers it.
  if (verdict === 'no' && /^(?:yes\b|no\b)/i.test(quote)) {
    const better = sentenceList(source.excerpt).find(item => /\b(?:not|never|no)\b/i.test(item))
      || sentenceList(source.excerpt).find(item => claimTerms.some(word => fold(item).includes(word)));
    if (better) quote = better;
  }
  const sentence = quote;
  const prefix = verdict === 'no' ? 'No.' : 'Yes.';
  const points = [`${prefix} “${sentence}”`];
  const result = digest(label, source.title || topic || 'Verification', points, [source], {
    query: topic || asked, agent: 'browser', citations: [source.url], verified: verdict,
    caveat: verdict === 'no' ? 'The cited passage does not support the claim as stated.' : undefined,
  });
  result.points = points;
  return result;
}

const unitFamilies = [
  ['caffeine', /\b(\d[\d,]*(?:\.\d+)?)\s*(mg|milligrams?|g|grams?)\b/i, 'mg', value => /mg|milligram/i.test(value) ? 1 : 1000, 'caffeine'],
  ['length', /\b(\d[\d,]*(?:\.\d+)?)\s*(metres?|meters?|km|kilometres?|kilometers?|ft|feet|miles?)\b/i, 'metres', value => {
    if (/km|kilomet/i.test(value)) return 1000;
    if (/ft|feet/i.test(value)) return 0.3048;
    if (/miles?/i.test(value)) return 1609.344;
    return 1;
  }, 'height'],
  ['population', /(?:population|has|is|about|of)\D{0,24}?(\d[\d,]*(?:\.\d+)?)\s*(million|billion|thousand)?\s*(?:people|residents|inhabitants)?/i, 'people', (value, scale) => {
    const base = { million: 1e6, billion: 1e9, thousand: 1e3 }[(scale || '').toLowerCase()] || 1;
    return base;
  }, 'population'],
  ['temperature', /(-?\d[\d,]*(?:\.\d+)?)\s*(?:°\s*[CF]|degrees?\s*(?:Celsius|Fahrenheit|C|F))\b/i, '°C', () => 1, 'temperature'],
];

export function findContradictions(sources, question = '') {
  if (!Array.isArray(sources) || sources.length < 2) return [];
  const asked = fold(question);
  const wantsNumber = /\b(?:how much|how many|how tall|how high|how old|how big|how deep|how far|how fast|population|height|price|temperature|number of)\b/i.test(question) || /population|tall|height/.test(asked);
  if (!wantsNumber) return [];
  const rows = [];
  for (const source of sources) {
    const text = String(source?.excerpt || '');
    if (!text) continue;
    let best = null;
    for (const [family, pattern, unit, scale, attribute] of unitFamilies) {
      if (family === 'population' && !/population|people|residents|inhabitants/.test(asked)) continue;
      if (family === 'caffeine' && !/caffeine/.test(asked)) continue;
      if (family === 'temperature' && !/temperature|hot|cold/.test(asked)) continue;
      if (family === 'length' && !/tall|high|big|height|long|wide|deep|length|how far|how big/.test(asked)) continue;
      const match = pattern.exec(text);
      if (!match) continue;
      const raw = Number(match[1].replaceAll(',', ''));
      if (!Number.isFinite(raw)) continue;
      const value = raw * scale(match[2], match[3] || match[2]);
      const unitText = match[2] && unit === 'metres' ? (match[2].match(/metres?|meters?|km|kilomet|ft|feet|miles?/i)?.[0] || 'metres') : unit === 'mg' ? 'mg' : unit;
      const display = family === 'population'
        ? raw.toLocaleString('en-US') + (match[2] ? ' ' + match[2] : '') + ' people'
        : `${match[1]} ${family === 'length' ? (match[2].match(/metres?|meters?|km|kilometres?|kilometers?|ft|feet|miles?/i)?.[0] || 'metres') : unitText}`;
      best = { family, attribute, value, display, title: source.title || 'Source ' + (rows.length + 1), url: source.url };
      break;
    }
    if (best) rows.push(best);
  }
  const conflicts = [];
  const families = [...new Set(rows.map(row => row.family))];
  for (const family of families) {
    const group = rows.filter(row => row.family === family);
    if (group.length < 2) continue;
    const unique = new Map();
    for (const row of group) unique.set(row.value, row);
    if (unique.size < 2) continue;
    conflicts.push({ family, attribute: group[0].attribute, values: [...unique.values()] });
  }
  return conflicts;
}

export function contradictionNote(conflicts) {
  if (!conflicts?.length) return '';
  return conflicts.map(conflict => 'Sources disagree about the ' + conflict.attribute + ': ' +
    conflict.values.map(row => `${row.title} says ${row.display}`).join('; ') +
    '. Check both sources before relying on this number.').join(' ');
}
