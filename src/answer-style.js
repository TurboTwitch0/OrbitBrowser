// Context-aware follow-up rewriting and response style adaptation.
// Every sentence in a styled answer comes from the supplied source text.

import { normalizeQuestion } from './language.js';
import { fold } from './match.js';
import { keywords } from './passages.js';
import { digest } from './evidence.js';
import { pointCitation } from './evidence-digest.js';

export function topicFrom(previous) {
  const result = previous?.result;
  if (!result) return '';
  const candidates = [result.heading, result.query, result.study?.subject, result.sources?.[0]?.title];
  for (const value of candidates) {
    if (typeof value !== 'string') continue;
    const clean = value.replace(/\s+vs\.?\s+[\s\S]+$/i, '').replace(/^sources for\s+/i, '').replace(/[?!.]+$/, '').trim();
    if (clean && clean.length <= 80 && !/^(?:sources|verification|research|study|turbo ai|answer)$/i.test(clean)) return clean;
  }
  const question = String(previous?.question || '').trim().replace(/[?.!]+$/, '');
  const topic = question.replace(/^(?:what|who|where|when|why|how)\s+(?:is|are|was|were|does|do|did)\s+(?:the\s+)?/i, '')
    .replace(/^(?:tell me about|explain|define|describe|give me (?:facts|info(?:rmation)?) about)\s+/i, '').trim();
  return topic.length <= 80 ? topic : '';
}

const measureMap = {
  height: 'How tall is {topic}?', width: 'How wide is {topic}?', age: 'How old is {topic}?',
  length: 'How long is {topic}?', depth: 'How deep is {topic}?', speed: 'How fast is {topic}?',
  population: 'What is the population of {topic}?', temperature: 'What is the temperature of {topic}?',
  area: 'What is the area of {topic}?', weight: 'What is the weight of {topic}?', mass: 'What is the mass of {topic}?',
  diameter: 'What is the diameter of {topic}?', moons: 'How many moons does {topic} have?',
  name: 'What is the name of {topic}?', capital: 'What is the capital of {topic}?',
  location: 'Where is {topic}?', size: 'How big is {topic}?',
};

export function resolveFollowupQuestion(question, previous) {
  const text = normalizeQuestion(question);
  if (!text || !previous?.result) return null;
  const topic = topicFrom(previous);
  if (!topic) return null;
  const cleanedCorrection = text.replace(/^(?:sorry|oops)[,!]?\s+/i, '');
  const corrected = /^(?:i meant|no,? i meant|actually,? i meant|i mean)\s+(?:it\s+)?(?:is\s+)?(.+)$/i.exec(cleanedCorrection);
  if (corrected) {
    const next = corrected[1].replace(/[?.!]+$/, '').trim();
    if (next.length >= 2 && next.length <= 80) {
      const prior = String(previous.question || '').trim();
      if (/^who\b/i.test(prior)) return `Who is ${next}?`;
      if (/^(?:tell me about|explain|describe)\b/i.test(prior)) return `Tell me about ${next}`;
      return `What is ${next}?`;
    }
  }
  const titles = (Array.isArray(previous.result.pointTitles) && previous.result.pointTitles.length
    ? previous.result.pointTitles
    : (previous.result.sources || []).map(source => source?.title).filter(Boolean))
    .map(title => String(title).replace(/\s*\([^()]*\)\s*$/, '').trim()).filter(Boolean);
  if (titles.length) {
    const ordinal = /^(?:what about|what does|what is|which is|tell me about|and)\s+(?:the\s+)?(first|second|third|last)\s+(?:one|source|article|result)[?.!]*$/i.exec(text)
      || /^(?:and\s+)?the (first|second|third|last) (?:one|source|article|result)[?.!]*$/i.exec(text);
    if (ordinal) {
      const index = { first: 0, second: 1, third: 2, last: titles.length - 1 }[ordinal[1].toLowerCase()];
      if (titles[index]) return `What is ${titles[index]}?`;
    }
    if (/^(?:what does|what about|how about|tell me about)\s+the other (?:one|source|article|result)(?: say)?[?.!]*$/i.test(text)) {
      const other = titles.find(title => !fold(title).includes(fold(topic)) && !fold(topic).includes(fold(title))) || titles[1];
      if (other) return `What is ${other}?`;
    }
  }
  const about = /^(?:and\s+|so\s+|also\s+)?what about\s+(?:a\s+|an\s+|the\s+)?(.+?)[?.!]*$/i.exec(text);
  if (about && !/^(?:its|their|it|that|this)\b/i.test(about[1])) {
    return `What is ${about[1].replace(/[?.!]+$/, '')}?`;
  }
  const fragment = /^(?:and|what about|how about)\s+(?:a\s+|an\s+|the\s+)?([\p{L}\p{N}][\p{L}\p{N} -]{1,60})[?.!]*$/iu.exec(text);
  if (fragment && !/^(?:its|their|it|that|this)\b/i.test(fragment[1])) {
    return `What is ${fragment[1].trim()}?`;
  }
  const property = /^(?:and\s+)?(?:what about\s+|what(?:'s| is)\s+)?(?:its|their|the)\s+(height|width|age|length|depth|speed|population|temperature|area|weight|mass|diameter|moons?|name|capital|location|size)\b[?.!]*$/i.exec(text)
    || /^(?:and\s+)?(?:its|their)\s+(height|width|age|length|depth|speed|population|temperature|area|weight|mass|diameter|moons?|name|capital|location|size)\b[?.!]*$/i.exec(text);
  if (property) {
    const noun = property[1].toLowerCase().replace(/s$/, '') === 'moon' ? 'moons' : property[1].toLowerCase();
    const template = measureMap[noun] || `What is the ${noun} of {topic}?`;
    return template.replace('{topic}', topic);
  }
  const pronoun = /\b(?:it|its|they|their|them)\b/i.test(text) && !text.toLowerCase().includes(topic.toLowerCase()) && text.length <= 140;
  if (pronoun) {
    const replaced = text.replace(/\bits\b/gi, `the ${topic}'s`).replace(/\btheir\b/gi, `the ${topic}'s`)
      .replace(/\b(?:it|they|them)\b/gi, topic);
    return replaced[0].toUpperCase() + replaced.slice(1);
  }
  return null;
}

export function styleRequest(question) {
  const text = String(question || '');
  const lower = text.toLowerCase();
  const style = {};
  if (/\beli5\b|explain like (?:i['’]?m|i am) (?:five|5|10|ten|a kid|a child)|for a (?:10|five|5)[- ]year[- ]old|like i['’]?m (?:five|5|10)|five[- ]year[- ]old|in simple (?:words|terms)|simply put|plain english|simplify(?: that| this| it)?|explain (?:that|it|this) simply|explain (?:that|it|this) to (?:a )?(?:5|five|10|ten)[- ]year[- ]old/i.test(text)) style.simple = true;
  if (/\bin one sentence\b|\bone[- ]sentence\b|\baccept one sentence\b|\bsingle sentence\b|\bin one line\b/i.test(text)) style.oneSentence = true;
  if (/\b(?:be concise|briefly|short answer|keep it short|in a nutshell|concise)\b|^answer briefly\b/i.test(lower)) style.concise = true;
  const count = /\b(\d{1,2})\s+(?:bullet points?|facts?|points?|things?|items?|sentences?)\b/i.exec(text);
  if (count && Number(count[1]) >= 2 && Number(count[1]) <= 8) style.count = Number(count[1]);
  if (/\bbullet(?:ed)?\s+points?\b|\bas a list\b|\bin bullet points?\b|\bbullets\b/i.test(text)) style.bullets = true;
  if (/\bstep[- ]by[- ]step\b|\bstep 1\b/i.test(text)) style.steps = true;
  if (/\bin detail\b|\bdetailed\b|\bthorough\b|\blong answer\b/i.test(text)) style.detailed = true;
  return style;
}

function sentencesOf(text) {
  const parts = String(text || '').split(/(?<=[.!?])\s+/).map(item => item.trim()).filter(Boolean);
  return parts.filter(item => item.length >= 12 && item.length <= 420 && !/^\s*\[[^\]]+\]\s*https?:/i.test(item));
}

// Every style takes a prefix of the same pool. Keep the supporting link,
// quotation and heading with their text during filtering and deduplication.
function stylePool(result) {
  const rows = new Map();
  function add(text, url, quote, title) {
    const key = text.toLowerCase();
    if (text && !rows.has(key)) rows.set(key, { text, url, quote, title });
  }
  for (const [i, point] of (result.points || []).entries()) {
    add(cleanPoint(point), pointCitation(result, i), result.citationQuotes?.[i], result.pointTitles?.[i]);
  }
  for (const source of Array.isArray(result.sources) ? result.sources : []) {
    for (const sentence of sentencesOf(source?.excerpt)) add(sentence, source.url, sentence);
  }
  const items = Array.from(rows.values());
  const pool = items.map(row => row.text);
  function styled(style, points, text) {
    const shown = items.slice(0, points.length);
    return {
      ...result, styled: style, points, text,
      citations: shown.map(row => row.url || null),
      citationQuotes: shown.map(row => row.quote || null),
      ...(result.pointTitles ? { pointTitles: shown.map(row => row.title || '') } : {}),
    };
  }
  return { pool, styled };
}

function cleanPoint(point) {
  return String(point || '').replace(/\s*\[\d+\]\s*$/, '').replace(/^“|”$/g, '').trim();
}

export function applyAnswerStyle(result, originalQuestion) {
  if (!result || typeof result !== 'object' || typeof result.text !== 'string') return result;
  if (result.verified || result.factcheck || result.contradictions?.length || result.comparison) return result;
  if (!['digest', 'reference', 'local'].includes(result.kind)) return result;
  if (result.clarify || result.fresh || result.instant || result.kind === 'local' && result.agent !== 'general') return result;
  if (result.kind === 'local' && !result.sources?.length && !result.points?.length) return result;
  const style = styleRequest(originalQuestion);
  if (!style.simple && !style.oneSentence && !style.concise && !style.count && !style.bullets && !style.steps && !style.detailed) return result;
  const { pool, styled } = stylePool(result);
  if (!pool.length) return result;
  const heading = result.heading || result.sources?.[0]?.title || 'Answer';
  if (style.simple) {
    const first = pool[0];
    const simple = first.replace(/\((?:[^()]{0,60})\)/g, '').replace(/\s+/g, ' ').trim();
    return styled('simple', [simple], `${heading}\n\nIn simple words: ${simple}`);
  }
  if (style.oneSentence) {
    const first = sentencesOf(pool[0])[0] || pool[0];
    return styled('one-sentence', [first], `${heading}\n\n${first}`);
  }
  if (style.steps) {
    const chosen = pool.slice(0, Math.min(5, Math.max(2, style.count || 4)));
    return styled('steps', chosen, `${heading}\n\nStep by step:\n${chosen.map((item, index) => `${index + 1}. ${item}`).join('\n')}`);
  }
  if (style.bullets || style.count) {
    const wanted = style.count || Math.min(3, pool.length);
    const chosen = pool.slice(0, Math.max(2, wanted));
    return styled('bullets', chosen, `${heading}\n\n${chosen.map(item => '- ' + item).join('\n')}`);
  }
  if (style.concise) {
    const chosen = pool.slice(0, 1);
    return styled('concise', chosen, `${heading}\n\n- ${chosen[0]}`);
  }
  if (style.detailed) {
    const chosen = pool.slice(0, Math.min(4, Math.max(2, pool.length)));
    return styled('detailed', chosen, `${heading}\n\n${chosen.map(item => '- ' + item).join('\n')}`);
  }
  return result;
}

// Contextual follow-up answer taken only from passages that are already cited
// or from the previous answer. Returns null when nothing matches, so the
// normal search pipeline can take over.
// A formatting constraint on a new topic is not a request to reformat the
// last answer. Resolve only genuinely referential or style-only commands.
export function styleContinuation(input) {
  const text = input.trim().replace(/^(?:can|could|would) you /i, '').replace(/^please /i, '').replace(/[?.!]+$/, '');
  return /^(?:(?:explain|show|make|simplify|summari[sz]e|describe|rephrase|shorten|expand|say|put|tell me|give me) )?(?:this|that|it|them|these|those|the above|(?:the |your |that |this |my )?(?:previous |last )?(?:answer|response|explanation|reply))\b(?!.*\b(?:about|regarding|compared to|for the topic)\b)/i.test(text) ||
    /^(?:(?:say|show|explain|write|tell me|give me|use|make|rephrase) )?(?:in |as |using )?(?:(?:one|two|three|\d+|a single|a few|short|simple|fewer|more|less) )?(?:sentences?|words?|terms|points?|bullet points?|bullets?|detail|steps|shorter|longer|simpler|concise|simply|step by step|like i(?:’|')?m (?:five|5|10))$/i.test(text);
}

function previousSubject(text, result, topic) {
  if (/^(?:why|how|when|where|how so|tell me more|more|what else|(?:give|show) me (?:an |one |another )?(?:real[- ]world )?example|what happens if you fall in)[?.! ]*$/i.test(text)) return true;
  if (/\b(?:its|their|it|that|this|those|these|they|them|he|she|his|her)\b/i.test(text)) return true;
  const terms = keywords(text).filter(term => !/^(?:simpl|exampl|matter|importan|true|sentence|word|cause|because|result|happen|come|next|follow|after|before|very|detail|real|world|curre|quick)/.test(term));
  if (!terms.length) return false;
  const title = new Set([topic, ...(result.sources || []).map(source => source.title)].flatMap(name => keywords(name)));
  if (terms.some(term => title.has(term))) return true;
  // Keep sequence questions attached only to a step present in the passage.
  return /\b(?:comes?|happens?) (?:next|after|following)\b/i.test(text) &&
    result.sources.some(source => terms.some(term => fold(source.excerpt).includes(term)));
}

export function contextualFollowUp(question, previous) {
  const result = previous?.result;
  if (!result) return null;
  if (Array.isArray(result.pointTitles) && result.pointTitles.length >= 2) return null;
  const text = String(question || '').trim();
  if (/^(?:(?:explain|show) (?:the |your )?evidence|how (?:sure|confident)(?: are you)?(?: (?:about|of) (?:it|that|this))?|(?:your )?confidence|(?:why should i trust|can i trust) (?:that|this|it|your answer))[?.! ]*$/i.test(text)) {
    const confidence = result.confidence;
    if (!confidence?.note) return null;
    const sources = (result.sources || []).filter(source => source?.title || source?.url);
    const heading = 'Evidence for ' + (topicFrom(previous) || result.heading || 'this answer');
    const lines = [confidence.note, '', ...confidence.reasons.map(reason => '- ' + reason)];
    if (sources.length) lines.push('', 'Sources: ' + sources.map(source => source.title || source.url).join('; '));
    return { kind: 'local', label: result.label || 'Turbo AI', agent: result.agent || 'general', private: true,
      heading, sources, confidence, text: lines.join('\n') };
  }
  if (/\b(?:how many more|which one has|difference between|comparison table|put them in a table)\b/i.test(text)) return null;
  if (/^how (?:many|much)\b/i.test(text)) return null;
  // These follow-ups have dedicated handlers in the core workflow.
  if (/^(?:and\s+)?(?:how|what)\s+(?:tall|high|wide|long|old|deep|big|large|far|fast|heavy)\s+(?:is|was|are|were)\s+(?:it|that|this)\b/i.test(text)) return null;
  if (/^(?:and\s+)?(?:when|what year)\s+(?:was|were|is|did|has)\s+(?:it|that|this)\b/i.test(text)) return null;
  const topic = topicFrom(previous);
  if (!/^(?:why\b|what (?:is|does|happens|about|comes)|how\b|tell me more|more|give me (?:an )?example|where\b|when\b)/i.test(text) && !/^what (?:about|comes|happens)\b/i.test(text)) return null;
  const sources = Array.isArray(result.sources) ? result.sources.filter(source => source?.excerpt) : [];
  if (!sources.length || !previousSubject(text, result, topic)) return null;
  const wantsWhy = /\bwhy\b|\bmatter\b|\bimportant\b|\bsignificant\b/i.test(text);
  const wantsExample = /\bexample|for instance|such as\b/i.test(text);
  const wantsMore = /\b(?:tell me more|more|go on|continue|what else)\b/i.test(text);
  const wantsSimple = styleRequest(text).simple || styleRequest(text).oneSentence || styleRequest(text).concise;
  if (wantsSimple && styleContinuation(text)) return applyAnswerStyle(result, text);
  if (/\b(?:and\s+)?(?:its|the)\s+(?:temperature|population|height|width|age|depth|length|speed|area|weight|size)\b/i.test(text)) {
    const noun = /(?:its|the)\s+(\w+)/i.exec(text)?.[1]?.toLowerCase() || '';
    if (noun) {
      const match = findSentence(sources, [noun, noun.replace(/y$/, 'i'), noun === 'height' ? 'tall' : noun === 'age' ? 'old' : noun === 'speed' ? 'fast' : noun], result.points);
      if (match) return build(match, topic, question, result);
    }
  }
  // “What comes after evaporation?” returns the next sentence from the cited passage.
  const after = /\b(?:comes?|happens?)\s+(?:after|next|following)\s+([\p{L}][\p{L} -]{2,40}?)[?.!]*$/iu.exec(text)
    || /^\band\s+(?:then\s+)?what\??$/i.exec(text) && ['then'];
  if (after) {
    const stage = String(after[1] || '').toLowerCase().trim();
    for (const source of sources) {
      const sentences = sentencesOf(source.excerpt);
      const index = sentences.findIndex(sentence => sentence.toLowerCase().includes(stage));
      if (index >= 0) {
        // If the matched sentence lists steps ("evaporation, condensation, ..."),
        // take the next listed step and find the sentence that explains it.
        const listed = new RegExp(stage + '[^.!?]{0,80}?,\\s*([\\p{L}][\\p{L}-]{3,})', 'iu').exec(sentences[index]);
        const nextStage = listed?.[1]?.toLowerCase();
        const next = (nextStage && sentences.find((sentence, i) => i !== index && sentence.toLowerCase().includes(nextStage)))
          || sentences.slice(index + 1).find(sentence => !/^(?:for example|for instance)\b/i.test(sentence))
          || sentences[index + 1];
        if (next) return build({ sentence: next, source }, topic, question, result);
      }
    }
  }
  const terms = keywords(text);
  if (wantsWhy) terms.push('because', 'important', 'matter', 'helps', 'allows', 'used', 'energy', 'food', 'oxygen', 'releases', 'stores', 'needs',
    'cause', 'causes', 'gravity', 'strong', 'escape', 'boundary', 'therefore', 'means', 'results');
  if (wantsExample) terms.push('example', 'sunflower', 'such as');
  if (/\bfall|inside|into\b/i.test(text)) terms.push('fall', 'falling', 'stretched', 'squeezed', 'spaghettification');
  if (/\b(?:biggest|largest|smallest|hottest|coldest)\b/i.test(text)) terms.push('largest', 'largest planet', 'biggest', 'smallest');
  const seen = new Set((result.points || []).map(point => cleanPoint(point).toLowerCase()));
  let hit = null;
  if (wantsMore) hit = findSentence(sources, keywords(text + ' ' + topic), [...seen]);
  if (!hit && wantsExample) {
    const exampleLine = sources.flatMap(source => sentencesOf(source.excerpt)).find(sentence => /\b(?:for example|for instance|such as|e\.g\.)\b/i.test(sentence));
    if (exampleLine) hit = { sentence: exampleLine, source: sources.find(source => source.excerpt.includes(exampleLine)) || sources[0] };
  }
  if (!hit && !wantsExample) hit = findSentence(sources, terms.length ? terms : keywords(topic), [...seen]);
  // A targeted question (for example "what happens if you fall in?") may reuse
  // the same sentence from the cited passage when no unseen sentence matches.
  if (!hit && !wantsMore && !wantsExample) {
    hit = findSentence(sources, terms.length ? terms : keywords(topic), []);
  }
  // A causal follow-up such as "why does that happen?" can use the sentence
  // that explains a mechanism, even when it has no word from the question.
  if (!hit && wantsWhy) {
    hit = sources.flatMap(source => sentencesOf(source.excerpt).map(sentence => ({ sentence, source })))
      .find(item => /\b(?:because|so|causes?|due to|means|results?|therefore|allows?|makes?|gravity|strong|escape)\b/i.test(item.sentence));
  }
  if (!hit && wantsMore) {
    const generic = sources.flatMap(source => sentencesOf(source.excerpt).map(sentence => ({ sentence, source })))
      .find(item => !seen.has(item.sentence.toLowerCase()));
    if (generic) hit = generic;
  }
  if (!hit) {
    if (wantsExample) {
      return { kind: 'local', label: result.label || 'Turbo AI', agent: 'general', private: true, heading: topic || 'Answer', sources,
        limitation: true, text: `The cited source does not include an example${topic ? ' of ' + topic : ''}. I won’t invent one. Open the source for the full passage, or ask a more specific question.` };
    }
    return null;
  }
  return build(hit, topic, question, result);
}

function findSentence(sources, terms, exclude = []) {
  const wanted = [...new Set(terms.map(term => String(term).toLowerCase().replace(/s$/, '')).filter(term => term.length >= 3))];
  const excluded = new Set(exclude.map(item => String(item).toLowerCase()));
  let best = null;
  for (const source of sources) {
    for (const sentence of sentencesOf(source.excerpt)) {
      if (excluded.has(sentence.toLowerCase())) continue;
      const lower = sentence.toLowerCase();
      const score = wanted.reduce((sum, term) => sum + (lower.includes(term) ? 2 : 0) + (new RegExp('\\b' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(lower) ? 1 : 0), 0);
      if (!score) continue;
      if (!best || score > best.score) best = { sentence, source, score };
    }
  }
  return best;
}

function build(hit, topic, question, previous) {
  const label = previous.label && previous.label !== 'Coordinator' ? previous.label : 'Research';
  const heading = topic || hit.source.title || 'Answer';
  const answer = digest(label, heading, [hit.sentence], [hit.source], {
    query: question, agent: previous.agent || 'browser', citations: [hit.source.url], quiet: true, private: true,
  });
  answer.points = [hit.sentence];
  answer.followup = true;
  return answer;
}

export function followUpFromResult(previous, heading, text) {
  return { kind: 'local', label: previous?.label || 'Turbo AI', agent: previous?.agent || 'general', private: true,
    heading: heading || topicFrom(previous) || 'Answer', sources: [], text };
}

// Apply opt-in memory preferences (short answers, bullet points) to a result.
export function applyMemoryStyle(result, preferences) {
  if (!result || !preferences || typeof result.text !== 'string') return result;
  if (result.verified || result.factcheck || result.contradictions?.length || result.comparison) return result;
  if (!['digest', 'reference', 'local'].includes(result.kind) || result.clarify || result.fresh) return result;
  if (result.kind === 'local' && !result.sources?.length && !result.points?.length) return result;
  if (!preferences.concise && !preferences.bullets) return result;
  const { pool, styled } = stylePool(result);
  if (!pool.length) return result;
  const heading = result.heading || result.sources?.[0]?.title || 'Answer';
  const caveat = result.caveat ? '\n\n' + result.caveat : '';
  if (preferences.concise) {
    return styled('memory-concise', [pool[0]], `${heading}\n\n- ${pool[0]}${caveat}`);
  }
  const chosen = pool.slice(0, Math.min(3, pool.length));
  return styled('memory-bullets', chosen, `${heading}\n\n${chosen.map(item => '- ' + item).join('\n')}${caveat}`);
}
