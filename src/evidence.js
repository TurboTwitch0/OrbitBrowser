import { bestReferencePassage } from './turbo-search.js';
import { keySentences } from './workspace-answers.js';
import { fold } from './match.js';
import { keywords } from './passages.js';
import { verifyClaim, findContradictions, contradictionNote } from './verify.js';

export function comparisonTopics(query) {
  const pattern = /^(?:(?:compare |(?:what(?:'s| is| are) (?:the )?)?differences? between )(.+?) (?:and|to|with|vs\.?|versus) (.+)|(.+?) (?:vs\.?|versus) (.+))$/i;
  const found = pattern.exec(query.trim().replace(/^(?:(?:can|could|would) you )?(?:please )?/i, '').replace(/[?!.]+$/, ''));
  if (!found) return [];
  const pair = [found[1] || found[3], found[2] || found[4]].map(item => item.trim());
  return pair.every(item => item.length >= 2 && item.length <= 84) && fold(pair[0]) !== fold(pair[1]) ? pair : [];
}

const terms = text => new Set(fold(text).match(/[\p{L}\p{N}]{3,}/gu) || []);
function similar(left, right) {
  if (left === right) return true;
  if (String(left.match(/\d+(?:\.\d+)?/g)) !== String(right.match(/\d+(?:\.\d+)?/g))) return false;
  const a = terms(left);
  const b = terms(right);
  if (a.size < 5 || b.size < 5) return false;
  let overlap = 0;
  for (const token of a) if (b.has(token)) overlap++;
  return overlap / Math.max(a.size, b.size) >= .82;
}

export function digest(label, heading, points, sources, extra = {}) {
  const citations = extra.citations || points.map(point => sources.find(source => source.excerpt?.includes(point))?.url);
  const lines = points.map((point, i) => {
    const number = sources.findIndex(source => source.url === citations[i]) + 1;
    return (points.length > 1 ? '- ' : '') + point + (number ? ' [' + number + ']' : '');
  });
  const credits = sources.map((source, i) => '[' + (i + 1) + '] ' + source.title + ' · ' + source.url);
  return { kind: 'digest', label, heading, points, sources, citations,
    text: [heading, lines.join('\n'), extra.caveat, credits.join('\n')].filter(Boolean).join('\n\n'), ...extra };
}

const subject = value => fold(value).replace(/^(?:the|an?) /, '');
const sameName = (a, b) => a === b || a === b + 's' || a + 's' === b;
const sentenceBreaks = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;

// Select the article about the subject itself. A result mentioning the subject
// in passing cannot stand in for missing evidence about the other side.
export function comparisonSource(part, sources) {
  const name = subject(part);
  const articles = sources.filter(source => source.excerpt?.trim() && !/\(disambiguation\)$/i.test(source.title)
    && !/\b(?:may|can|could) (?:also )?refer to\s*:/i.test(source.excerpt));
  return articles.find(source => subject(source.title) === name)
    || articles.find(source => sameName(subject(source.title).replace(/ \([^()]*\)$/, ''), name))
    || articles.find(source => sameName(subject(source.title).replace(/[()]/g, ''), name.replace(/[()]/g, '')));
}

function comparisonAnswer(pair, articles, topic, label) {
  const sources = [];
  const points = [];
  const missing = [];
  for (const part of pair) {
    const source = comparisonSource(part, articles);
    if (!source || sources.some(item => item.url === source.url)) {
      missing.push(part);
      continue;
    }
    const hit = bestReferencePassage('What is ' + part + '?', part, [source]);
    let passage = hit?.quote;
    // Include a short, complete second fact when it immediately follows the
    // definition. Keep the passage verbatim, including its attribution.
    if (sentenceBreaks && (!passage || source.excerpt.startsWith(passage))) {
      const sentences = Array.from(sentenceBreaks.segment(source.excerpt), s => s.segment).slice(0, 2);
      const intro = sentences.join('').trim();
      if (intro.length <= 265 && /[.!?][”’"')\]]*$/.test(intro)) passage = intro;
    }
    if (!passage) {
      missing.push(part);
      continue;
    }
    sources.push(source);
    points.push(passage);
  }
  const pointTitles = sources.map(source => source.title);
  const heading = (missing.length ? pair : pointTitles).join(' vs. ');
  return digest(label, heading, points, sources, {
    query: topic, agent: 'browser', pointTitles, citations: sources.map(source => source.url),
    ...(missing.length ? { partial: true, caveat: 'I couldn’t verify a passage for ' + missing.join(' or ') + '. Try a more specific name.' } : {}),
  });
}

const common = new Set('about after again against along also among around because before being between called could first found known named often other these their there those through under which while where would world'.split(' '));

// A person's name, a company and a planet may all contain the search term.
// An exact article takes precedence for a topic lookup. Keep additional
// reference cards only if they share substantive language with that article.
function topicReferences(topic, articles) {
  const name = subject(topic).replace(/^(?:what (?:is|are)|who (?:is|was)|tell me about|define) (?:the |an? )?/, '').replace(/[?!.]+$/, '');
  const exact = articles.find(article => subject(article.title) === name && /^wikipedia:/.test(article.id));
  if (!exact) return articles;
  const omitted = terms(name);
  const concepts = text => [...terms(text)].filter(term => term.length >= 5 && !omitted.has(term) && !common.has(term));
  const context = new Set(concepts(exact.excerpt));
  const related = articles.filter(article => {
    if (article === exact || /\bdisambiguation\b/i.test(article.title) || /\bmay (?:also )?refer to\b/i.test(article.excerpt)) return false;
    const overlap = concepts(article.excerpt).filter(term => context.has(term));
    return overlap.length >= 2 || concepts(article.title).some(term => context.has(term));
  });
  return [exact, ...related];
}

// Rank evidence for each part of a question, then add distinct supporting
// sentences. A point always retains the URL of its original passage.
export function referenceAnswer(sources, topic, question, label) {
  const requested = comparisonTopics(question);
  const pair = requested.length ? requested : comparisonTopics(topic);
  if (pair.length) return comparisonAnswer(pair, sources, topic, label);
  sources = topicReferences(topic, sources);
  const verified = verifyClaim(question, sources, label, topic);
  if (verified) return verified;
  const best = bestReferencePassage(question, topic, sources);
  const lead = best?.source || sources[0];
  const points = [];
  const citations = [];
  const add = (source, text) => {
    if (!text || points.some(point => similar(point, text))) return;
    points.push(text);
    citations.push(source.url);
  };
  if (best) add(best.source, best.quote);
  const wanted = keywords(question).filter(word => word.length >= 3 && !['right', 'true', 'correct'].includes(word));
  const scored = (typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('en', { granularity: 'sentence' }).segment(lead.excerpt), part => part.segment.trim())
    : lead.excerpt.split(/(?<=[.!?])\s+/).map(item => item.trim()))
    .filter(sentence => sentence.length >= 8 && /[.!?][”’"')\]]*$/.test(sentence))
    .map((sentence, index) => {
      const lower = fold(sentence);
      const score = wanted.reduce((sum, word) => sum + (lower.includes(word) ? 2 : 0) + (new RegExp('\\b' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(lower) ? 1 : 0), 0);
      return { sentence, index, score };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const sentences = keySentences(lead.excerpt, 4);
  const rankedSentences = [...scored.map(item => item.sentence), ...sentences];
  if (!points.length) add(lead, rankedSentences[0]);
  for (const source of sources) {
    if (subject(lead.title) === subject(topic)) break;
    if (source === lead || points.length >= 3) continue;
    const support = bestReferencePassage(question, topic, [source]);
    if (support) add(source, support.quote);
  }
  for (const sentence of rankedSentences) {
    if (points.length >= 3) break;
    add(lead, sentence);
  }
  if (!points.length) points.push('Open a source below to read the article.');
  const conflicts = findContradictions(sources, question);
  const caveat = contradictionNote(conflicts);
  const answer = digest(label, lead.title, points, sources, { query: topic, agent: 'browser', citations,
    ...(caveat ? { caveat, contradictions: conflicts } : {}) });
  if (conflicts.length) answer.contradictions = conflicts;
  return answer;
}
