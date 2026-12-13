import { bestReferencePassage } from './turbo-search.js';
import { keySentences } from './workspace-answers.js';
import { fold } from './match.js';

export function comparisonTopics(query) {
  const pattern = /^(?:(?:compare |(?:what(?:'s| is| are) (?:the )?)?differences? between )(.+?) (?:and|to|with|vs\.?|versus) (.+)|(.+?) (?:vs\.?|versus) (.+))$/i;
  const found = pattern.exec(query.trim().replace(/[?!.]+$/, ''));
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
    text: [heading, lines.join('\n'), credits.join('\n')].filter(Boolean).join('\n\n'), ...extra };
}

// Rank evidence for each part of a question, then add distinct supporting
// sentences. A point always retains the URL of its original passage.
export function referenceAnswer(sources, topic, question, label) {
  const pair = comparisonTopics(question);
  const best = bestReferencePassage(question, topic, sources);
  const lead = best?.source || sources[0];
  const points = [];
  const citations = [];
  const titles = [];
  const add = (source, text, title) => {
    if (!text || points.length >= 4 || points.some(point => point === text || !title && similar(point, text))) return;
    points.push(text);
    citations.push(source.url);
    titles.push(title);
  };
  if (pair.length) {
    for (const part of pair) {
      const exact = sources.filter(source => fold(source.title).split(' (')[0] === fold(part));
      const hit = bestReferencePassage('What is ' + part + '?', part, exact.length ? exact : sources);
      if (hit) add(hit.source, hit.quote, hit.source.title);
    }
  }
  if (!points.length && best) add(best.source, best.quote);
  if (!pair.length || points.length < 2) {
    const sentences = keySentences(lead.excerpt, 4);
    if (!points.length) add(lead, sentences[0]);
    for (const source of sources) {
      if (source === lead || points.length >= 3) continue;
      const support = bestReferencePassage(question, topic, [source]);
      if (support) add(source, support.quote);
    }
    for (const sentence of sentences) {
      if (points.length >= 3) break;
      add(lead, sentence);
    }
  }
  if (!points.length) points.push('Open a source below to read the article.');
  const comparison = pair.length && titles.filter(Boolean).length === 2;
  const heading = comparison ? titles.join(' vs. ') : lead.title;
  return digest(label, heading, points, sources, { query: topic, agent: 'browser', citations, pointTitles: titles,
    ...(pair.length && !comparison ? { caveat: 'Only one side of this comparison had a matching passage.' } : {}) });
}
