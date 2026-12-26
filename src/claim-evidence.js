import { fold } from './match.js';
import { publicAddress } from './state.js';

// Conservative lexical checks for short factual propositions. An overlap is
// useful for finding a quote, but it does not by itself justify a verdict.
const articles = new Set('a an the is are be been being was were do does did has have had can could will would may might shall should must not no never none cannot it its their they'.split(' '));
const counts = new Map('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ').map((word, i) => [word, String(i)]));
const aliases = new Map(Object.entries({
  biggest: 'largest', tallest: 'highest', larger: 'bigger', flies: 'fly', flew: 'fly',
  ran: 'run', run: 'run', opened: 'open', closed: 'open', closes: 'close',
  allowed: 'allow', permits: 'allow', permitted: 'allow', forbidden: 'allow',
  banned: 'allow', made: 'make', met: 'meet', people: 'person', children: 'child',
  produces: 'produce', uses: 'use', loses: 'lose', costs: 'cost', built: 'build',
}));
const numeric = /^-?\d+(?:\.\d+)?$/;
const extreme = /^(?:largest|highest|longest|oldest|fastest|smallest|hottest|coldest|deepest)$/;
const hedge = /\b(?:may|might|could|possibly|probably|allegedly|reportedly|seems?|appears?|expected|proposed|plans? to|rumou?red|unclear|if|unless|claims? that|myth|false that|no evidence|not only|no longer|yet to|used to|whether)\b/;
const exclusive = /\b(?:all|every|always|each|only|all of|everyone)\b/;
const negation = /\b(?:no|not|never|none|neither|cannot|without|forbidden|banned)\b|\b(?:is|are|was|were|remain|remains)\s+closed\b|^(?:is|are|was|were)\b.*\bclosed\b/;
const auxiliaries = /^(?:do|does|did|can|could|would|will|is|are|was|were|has|have|had)\b/;
const tag = /,\s*(?:right|correct|true|isn't it|aren't they|don't they)\s*$/;

export function isClaimQuestion(question) {
  const value = fold(question).replaceAll('’', "'");
  if (value.length > 260 || !value.endsWith('?') || /^(?:can|could|will|would|do) (?:you|i|we)\b/.test(value)) return false;
  return auxiliaries.test(value) || tag.test(value.slice(0, -1));
}

function lemma(raw) {
  if (counts.has(raw)) return counts.get(raw);
  if (aliases.has(raw)) return aliases.get(raw);
  if (/^[\d,-]/.test(raw)) return raw.replaceAll(',', '');
  // Keep names and words ending in -ss or -us intact.
  if (raw.length > 4 && raw.endsWith('ies')) return raw.slice(0, -3) + 'y';
  if (raw.length >= 4 && !/(?:ss|us|is|as|ous|news|mars)$/.test(raw)) return raw.replace(/s$/, '');
  return raw;
}

function proposition(text) {
  const cleaned = fold(text).replaceAll('’', "'").replace(/[?!.]+$/, '').replace(tag, '')
    .replace(/^is it true that\s+|^does the (?:article|source|text) say (?:that )?/, '')
    .replace(/\b(?:is|are|was|were|does|do|did|has|have|had|could|would|will|should)n['’]t\b/g, 'not')
    .replace(/\b(?:can't|won't)\b/g, 'not').replace(/\bnatural satellites?\b/g, 'moon')
    .replace(/\bnot closed\b/g, 'open').replace(/'s\b/g, '').replace(/(?<=\d),(?=\d{3}\b)/g, '');
  const split = cleaned.match(/-?\d+(?:\.\d+)?|[\p{L}]+|[%°]/gu) || [];
  const tokens = split.filter(word => !articles.has(word)).map(lemma);
  return {
    tokens, core: tokens.filter(word => !numeric.test(word)), negative: negation.test(cleaned),
    tentative: hedge.test(cleaned), universal: exclusive.test(cleaned), raw: cleaned,
    quantity: tokens.flatMap((word, i) => numeric.test(word) ? [{ word, next: tokens[i + 1], prior: tokens[i - 1] }] : []),
  };
}

function inOrder(required, found) {
  let i = 0;
  for (const word of found) if (word === required[i]) i++;
  return i === required.length;
}

function comparison(claim, passage, source) {
  const { core, tokens, quantity } = claim;
  let available = passage.core;
  if (/^(?:it|they|its|their)\b/.test(passage.raw)) {
    const title = proposition(source.title?.split('(')[0] || '').core;
    if (title.length && title.every((word, i) => word === core[i])) available = [...title, ...available];
  }
  const unique = [...new Set(core)];
  const matched = unique.filter(word => available.includes(word)).length;
  const score = matched / Math.max(1, unique.length);
  const unknown = { score, stance: 'unknown' };
  if (core.length < 2 || tokens.length > 55 || passage.tentative || claim.tentative ||
      (claim.universal && !passage.universal) || /\b(?:approximately|at least|at most|over|under|more than|less than|up to|between)\b/.test(passage.raw) && quantity.length) return unknown;
  if (!inOrder(core, available)) {
    // A different named record holder is evidence only for the same record
    // and category. "One of the largest" does not identify a single holder.
    const index = core.findIndex(word => extreme.test(word));
    const at = available.indexOf(core[index]);
    if (index > 0 && at > 0 && !claim.negative && !passage.negative &&
        !/\b(?:one of|among|second|third|fourth|possibly)\b/.test(passage.raw) &&
        /\b(?:is|was) the\b/.test(passage.raw) && core.length > index + 1 &&
        core.slice(index).join(' ') === available.slice(at).join(' ') &&
        !available.slice(0, at).some(word => core.slice(0, index).includes(word))) {
      return { score, stance: 'opposes' };
    }
    return unknown;
  }
  // A qualifying clause, a changed subject or reversed actor/object order
  // is not a match. Never infer a negative solely from a missing word.
  if (core[0] !== available[0] && !/^(?:some|most|many|all|every|only|typical|usually|generally)$/.test(available[0])) return unknown;
  if (/^(?:some|most|many)$/.test(available[0]) && !core.includes(available[0])) return unknown;
  if (/^(?:was|were|did)\b/.test(claim.raw) !== /\b(?:was|were|did|opened|built|won|founded)\b/.test(passage.raw)
    && !quantity.length && !/\b(?:allow|allowed|permitted)\b/.test(passage.raw)) return unknown;
  if (!claim.negative && !passage.negative && /\b(?:another|different|only when|except|rarely|sometimes)\b/.test(passage.raw)
      && !/\b(?:another|different|only when|except|rarely|sometimes)\b/.test(claim.raw)) return unknown;
  if (claim.negative && passage.negative && /\b(?:no|not|never)\b.*\b(?:no|not|never|forbidden|banned)\b/.test(passage.raw)) return unknown;
  if (quantity.length) {
    if (!passage.quantity.length) return unknown;
    const aligned = quantity.map(asked => passage.quantity.filter(found =>
      asked.next ? found.next === asked.next : found.prior === asked.prior));
    if (aligned.some(hits => hits.length !== 1)) return unknown;
    if (aligned.some(([hit], i) => Number(hit.word) !== Number(quantity[i].word))) {
      if (passage.negative || claim.negative) return unknown;
      return { score, stance: 'opposes' };
    }
  }
  return { score, stance: passage.negative === claim.negative ? 'supports' : 'opposes' };
}

export function validEvidence(sources) {
  const urls = new Set();
  return (Array.isArray(sources) ? sources : []).filter(source => {
    if (typeof source?.excerpt !== 'string' || !source.excerpt.trim() || typeof source.url !== 'string') return false;
    const url = publicAddress(source.url);
    if (!url) return false;
    url.hash = '';
    if (urls.has(url.href)) return false;
    urls.add(url.href);
    return true;
  }).slice(0, 20);
}

export function checkPassages(claim, sources) {
  const asked = proposition(claim);
  let supports, opposes, nearest;
  for (const source of sources) {
    for (const quote of source.excerpt.slice(0, 16000).split(/(?<=[.!?])\s+|\n+/).slice(0, 120)) {
      if (quote.length < 5 || quote.length > 740 || /\?\s*$/.test(quote)) continue;
      for (const clause of quote.split(/\s+and\s+(?=(?:no|not|never|does not|cannot|has no|the |a |an )\b)|;\s+|,\s+(?:but|while|whereas|although|however)\s+|\s+(?:but|whereas)\s+/i)) {
        const match = comparison(asked, proposition(clause), source);
        const row = { ...match, source, quote: quote.trim() };
        if (match.score && (!nearest || match.score > nearest.score)) nearest = row;
        if (match.stance === 'supports' && !supports) supports = row;
        if (match.stance === 'opposes' && !opposes) opposes = row;
      }
    }
  }
  const verdict = supports && opposes ? 'mixed' : supports ? 'yes' : opposes ? 'no' : 'uncertain';
  return { verdict, matches: [supports, opposes].filter(Boolean), nearest };
}
