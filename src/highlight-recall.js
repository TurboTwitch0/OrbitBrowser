import { loadHighlights } from './highlights.js';
import { fold } from './match.js';

// On-device recall and quizzes over Reader highlights. Nothing leaves this browser.
const stop = new Set(['the', 'and', 'about', 'from', 'with', 'that', 'this', 'these', 'those', 'saved', 'reader', 'highlight', 'highlights', 'note', 'notes']);
const stem = word => word.length > 3 ? word.replace(/s$/, '') : word;

function cleanTopic(value) {
  return String(value ?? '').replace(/^[“"']+|[”"']+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function highlightRecallRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  if (/^what (?:have|did) i highlight(?:ed)?(?: so far)?[?.!]*$/i.test(value)) return { topic: '' };
  let match = /^(?:show|list|open) (?:me )?(?:my |all )?(?:saved )?(?:reader )?highlights(?: (?:about|on|from) (.+?))?[?.!]*$/i.exec(value);
  if (match) return { topic: cleanTopic(match[1]) };
  match = /^(?:find|search|show|list) (?:my )?(?:reader )?highlights? (?:about|on|for|mentioning|with) (.+?)[?.!]*$/i.exec(value);
  if (match) return { topic: cleanTopic(match[1]) };
  match = /^what (?:do|did) my (?:reader )?(?:highlights?|highlight notes?|saved highlights?) (?:say|mention|cover) about (.+?)[?.!]*$/i.exec(value);
  if (match) return { topic: cleanTopic(match[1]) };
  return null;
}

export function highlightQuizRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  let match = /^(?:quiz|test|practice) me(?: on| with| from)? (?:my )?(?:reader )?highlights?(?: (?:about|on|from|mentioning) (.+?))?[?.!]*$/i.exec(value);
  if (!match) match = /^(?:make|create|start|give me)(?: me)?(?: a| an)? (?:multiple[- ]choice |practice |mock )?(?:quiz|exam|test|flashcards?)(?: (?:from|on|about|using)) (?:my )?(?:reader )?highlights?(?: (?:about|on|from|mentioning) (.+?))?[?.!]*$/i.exec(value);
  if (!match) match = /^quiz me on what i highlight(?:ed)?(?: (?:about|on|from) (.+?))?[?.!]*$/i.exec(value);
  if (!match) return null;
  return { topic: cleanTopic(match[1]), multiple: /\b(?:multiple[- ]choice|mcq|exam|mock test|practice test)\b/i.test(value) };
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function matchHighlights(all, topic) {
  const keywords = (fold(topic).match(/[\p{L}\p{N}]{2,}/gu) || []).filter(word => !stop.has(word)).map(stem);
  if (!keywords.length) return all;
  return all.map(item => {
    const corpus = fold([item.title, item.quote, item.note].join(' '));
    const hits = keywords.filter(word => corpus.includes(word)).length;
    return { item, score: hits / keywords.length };
  }).filter(row => row.score >= 0.5).sort((a, b) => b.score - a.score || b.item.createdAt - a.item.createdAt).map(row => row.item);
}

export function highlightRecallAnswer(text) {
  const request = highlightRecallRequest(text);
  if (!request) return null;
  const all = loadHighlights();
  if (!all.length) {
    return { kind: 'local', label: 'Highlights', agent: 'study', private: true, sources: [], heading: 'No highlights yet',
      highlights: { count: 0, total: 0, topic: '' },
      text: 'No Reader highlights are saved on this device yet. Open Reader View, select text and choose Highlight to save one.' };
  }
  let chosen = all;
  if (request.topic) {
    chosen = matchHighlights(all, request.topic);
    if (!chosen.length) {
      return { kind: 'local', label: 'Highlights', agent: 'study', private: true, sources: [], heading: 'No highlights about “' + request.topic + '”',
        highlights: { count: 0, total: all.length, topic: request.topic },
        text: 'No saved highlight mentions “' + request.topic + '”. Try fewer words, or ask “Show my highlights” to see all ' + all.length + '.' };
    }
  }
  const shown = chosen.slice(0, 8);
  const intro = chosen.length + (chosen.length === 1 ? ' highlight' : ' highlights') +
    (request.topic ? ' about “' + request.topic + '”' : ' saved on this device') +
    (chosen.length > shown.length ? ' · showing the newest ' + shown.length : '') + '.';
  const lines = shown.map((item, index) => {
    const note = item.note ? ' — Note: ' + item.note.slice(0, 160) : '';
    return (index + 1) + '. “' + item.quote.slice(0, 180) + (item.quote.length > 180 ? '…' : '') + '”' + note +
      '\n   ' + item.title + (hostOf(item.url) ? ' · ' + hostOf(item.url) : '');
  });
  return { kind: 'local', label: 'Highlights', agent: 'study', private: true, sources: [],
    heading: request.topic ? 'Highlights about “' + request.topic + '”' : 'Your highlights',
    highlights: { count: chosen.length, total: all.length, topic: request.topic },
    text: intro + '\n\n' + lines.join('\n\n') };
}

function sentenceOf(quote) {
  const clean = quote.replace(/\s+/g, ' ').trim();
  const first = clean.split(/(?<=[.!?])\s+/)[0];
  if (first.length >= 30 && first.length <= 240) return first;
  if (clean.length <= 260) return clean;
  return clean.slice(0, 260).replace(/\s+\S*$/, '').trim();
}

function quizCard(item, source) {
  const sentence = sentenceOf(item.quote);
  const candidates = [...sentence.matchAll(/[A-Za-z][A-Za-z'’-]{3,}/g)]
    .map(match => ({ raw: match[0], index: match.index }))
    .filter(token => token.index > 0 && !stop.has(fold(token.raw)) && fold(token.raw).length >= 4);
  if (!candidates.length) return null;
  const pick = candidates.sort((a, b) => b.raw.length - a.raw.length || a.index - b.index)[0];
  const blanked = sentence.slice(0, pick.index) + '____' + sentence.slice(pick.index + pick.raw.length);
  return { question: 'Fill in the blank · ' + blanked, answer: sentence, sourceId: source.id };
}

export function highlightQuiz(text, options = {}) {
  const request = highlightQuizRequest(text);
  if (!request) return null;
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(12, options.limit)) : 8;
  const all = loadHighlights();
  const base = { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [] };
  if (!all.length) {
    return { ...base, heading: 'No highlights to quiz',
      highlightQuiz: { count: 0, topic: request.topic },
      text: 'No Reader highlights are saved on this device yet. Open Reader View, select text and choose Highlight, then ask “Quiz me on my highlights”.' };
  }
  const chosen = request.topic ? matchHighlights(all, request.topic) : all;
  if (!chosen.length) {
    return { ...base, heading: 'No highlights about “' + request.topic + '”',
      highlightQuiz: { count: 0, topic: request.topic },
      text: 'No saved highlight mentions “' + request.topic + '”, so there is nothing to quiz yet. Ask “Show my highlights” to see all ' + all.length + '.' };
  }
  const sourceByUrl = new Map();
  const sources = [];
  const questions = [];
  for (const item of chosen) {
    if (questions.length >= limit) break;
    let source = sourceByUrl.get(item.url);
    if (!source) {
      source = { id: 'highlight:' + item.id, title: item.title, url: item.url, excerpt: item.quote.slice(0, 280) };
      sourceByUrl.set(item.url, source);
      sources.push(source);
    }
    const card = quizCard(item, source);
    if (card) questions.push(card);
  }
  if (!questions.length) {
    return { ...base, heading: 'No highlights to quiz',
      highlightQuiz: { count: 0, topic: request.topic },
      text: 'Your saved highlights are too short to make a fill-in-the-blank question. Highlight a full sentence in Reader View, then ask again.' };
  }
  const topicLabel = request.topic ? request.topic[0].toUpperCase() + request.topic.slice(1) : '';
  const subject = topicLabel ? 'Highlights: ' + topicLabel : 'Your highlights';
  const count = questions.length;
  return { kind: 'study', label: 'Study', agent: 'study', private: true, quiet: true,
    heading: 'Highlight quiz', sources, highlightQuiz: { count, topic: request.topic },
    study: { subject, notes: [], questions, practice: true, ...(request.multiple ? { multiple: true } : {}) },
    text: 'Quiz from ' + count + ' saved highlight' + (count === 1 ? '' : 's') + (request.topic ? ' about “' + request.topic + '”' : '') +
      '. Fill in the missing word from each quote; wrong answers show the source quote.' };
}

/** Text-only version for the standalone Turbo AI chat, which has no quiz controls. */
export function highlightQuizChatAnswer(text, options = {}) {
  const result = highlightQuiz(text, options);
  if (!result) return null;
  if (result.kind !== 'study') return result;
  const lines = result.study.questions.slice(0, 6).map((item, index) =>
    (index + 1) + '. ' + item.question.replace(/^Fill in the blank · /, '') + ' · Answer: ' + item.answer);
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: result.heading,
    highlightQuiz: result.highlightQuiz,
    text: result.text + '\n\n' + lines.join('\n') + '\n\nOpen Ask Turbo AI and ask “' + text.trim() + '” to practice these as an interactive quiz.' };
}
