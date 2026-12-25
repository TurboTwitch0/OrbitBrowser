import { loadAnswerNotes } from './notes.js';
import { fold } from './match.js';

// Local quizzes built from saved Notebook notes. Nothing leaves this browser.
const stop = new Set(['the', 'and', 'about', 'from', 'with', 'that', 'this', 'these', 'those', 'saved', 'note', 'notes', 'study', 'revision', 'notebook']);
const stem = word => word.length > 3 ? word.replace(/s$/, '') : word;

function cleanTopic(value) {
  return String(value ?? '').replace(/^[“"']+|[”"']+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function noteQuizRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  let match = /^(?:quiz|test|practice) me(?: on| with| from)? (?:my )?(?:saved )?(?:(?:study|revision|notebook) )?notes?(?: (?:about|on|from|mentioning|covering) (.+?))?[?.!]*$/i.exec(value);
  if (!match) match = /^(?:make|create|start|give me)(?: me)?(?: a| an)? (?:multiple[- ]choice |practice |mock )?(?:quiz|exam|test|flashcards?)(?: (?:from|on|about|using)) (?:my )?(?:(?:study|revision|notebook) )?notes?(?: (?:about|on|from|mentioning|covering) (.+?))?[?.!]*$/i.exec(value);
  if (!match) match = /^quiz me on what i (?:wrote|noted)(?: down)?(?: (?:about|on|from) (.+?))?[?.!]*$/i.exec(value);
  if (!match) match = /^(?:start|make|create|build)(?: me)?(?: a| an)? (?:study )?session(?: (?:from|using|with))? (?:my )?(?:(?:study|revision|notebook) )?notes?(?: (?:about|on|from|covering) (.+?))?[?.!]*$/i.exec(value);
  if (!match) return null;
  return { topic: cleanTopic(match[1]), multiple: /\b(?:multiple[- ]choice|mcq|exam|mock test|practice test)\b/i.test(value) };
}

function loadNotes() {
  return loadAnswerNotes().filter(note => note.category !== 'canvas-card' && typeof note.text === 'string' && note.text.trim());
}

function matchNotes(all, topic) {
  const keywords = (fold(topic).match(/[\p{L}\p{N}]{2,}/gu) || []).filter(word => !stop.has(word)).map(stem);
  if (!keywords.length) return all;
  return all.map(item => {
    const corpus = fold([item.title, item.text, item.folder, (item.tags || []).join(' ')].join(' '));
    const hits = keywords.filter(word => corpus.includes(word)).length;
    return { item, score: hits / keywords.length };
  }).filter(row => row.score >= 0.5)
    .sort((a, b) => b.score - a.score || (b.item.updatedAt || 0) - (a.item.updatedAt || 0))
    .map(row => row.item);
}

function plainText(value) {
  return String(value ?? '')
    .replace(/```[\s\S]*?```/g, '\n')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[*_`~|]/g, ' ');
}

function sentences(text) {
  const rows = [];
  for (const line of plainText(text).split(/\n+/)) {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (clean.length < 30) continue;
    for (const part of clean.split(/(?<=[.!?])\s+/)) {
      const sentence = part.trim();
      if (sentence.length >= 30 && sentence.length <= 240) rows.push(sentence);
    }
  }
  return rows;
}

function quizCard(sentence, item) {
  const candidates = [...sentence.matchAll(/[A-Za-z][A-Za-z'’-]{3,}/g)]
    .map(match => ({ raw: match[0], index: match.index }))
    .filter(token => token.index > 0 && !stop.has(fold(token.raw)) && fold(token.raw).length >= 4);
  if (!candidates.length) return null;
  const pick = candidates.sort((a, b) => b.raw.length - a.raw.length || a.index - b.index)[0];
  const blanked = sentence.slice(0, pick.index) + '____' + sentence.slice(pick.index + pick.raw.length);
  return {
    question: 'Fill in the blank · ' + blanked, answer: sentence,
    target: { title: item.title, tabId: item.id, spaceId: item.spaceId },
  };
}

export function noteQuiz(text, options = {}) {
  const request = noteQuizRequest(text);
  if (!request) return null;
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(12, options.limit)) : 8;
  const all = loadNotes();
  const base = { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [] };
  if (!all.length) {
    return { ...base, heading: 'No notes to quiz',
      noteQuiz: { count: 0, topic: request.topic },
      text: 'No saved notes are on this device yet. Write a note in the Notebook, then ask “Quiz me on my notes”.' };
  }
  const chosen = request.topic ? matchNotes(all, request.topic) : all;
  if (!chosen.length) {
    return { ...base, heading: 'No notes about “' + request.topic + '”',
      noteQuiz: { count: 0, topic: request.topic },
      text: 'No saved note mentions “' + request.topic + '”, so there is nothing to quiz yet. Try fewer words, or ask “Quiz me on my notes” to use all ' + all.length + ' notes.' };
  }
  const seen = new Set();
  const questions = [];
  for (const item of chosen) {
    for (const sentence of sentences(item.text)) {
      if (questions.length >= limit) break;
      const key = fold(sentence);
      if (seen.has(key)) continue;
      const card = quizCard(sentence, item);
      if (!card) continue;
      seen.add(key);
      questions.push(card);
    }
    if (questions.length >= limit) break;
  }
  if (!questions.length) {
    return { ...base, heading: 'No notes to quiz',
      noteQuiz: { count: 0, topic: request.topic },
      text: 'Your saved notes are too short to make a fill-in-the-blank question. Write a full sentence in a note, then ask again.' };
  }
  const topicLabel = request.topic ? request.topic[0].toUpperCase() + request.topic.slice(1) : '';
  const subject = topicLabel ? 'Notes: ' + topicLabel : chosen.length === 1 ? 'Notes: ' + chosen[0].title.slice(0, 60) : 'Your notes';
  const count = questions.length;
  return { kind: 'study', label: 'Study', agent: 'study', private: true, quiet: true,
    heading: 'Notebook quiz', sources: [], noteQuiz: { count, topic: request.topic },
    study: { subject, notes: [], questions, practice: true, ...(request.multiple ? { multiple: true } : {}) },
    text: 'Quiz from ' + count + ' saved ' + (count === 1 ? 'note' : 'notes') + (request.topic ? ' about “' + request.topic + '”' : '') +
      '. Fill in the missing word from your note; wrong answers show the note text, and Read passage opens the note.' };
}

/** Text-only version for the standalone Turbo AI chat, which has no quiz controls. */
export function noteQuizChatAnswer(text, options = {}) {
  const result = noteQuiz(text, options);
  if (!result) return null;
  if (result.kind !== 'study') return result;
  const lines = result.study.questions.slice(0, 6).map((item, index) =>
    (index + 1) + '. ' + item.question.replace(/^Fill in the blank · /, '') + ' · Answer: ' + item.answer);
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: result.heading,
    noteQuiz: result.noteQuiz,
    text: result.text + '\n\n' + lines.join('\n') + '\n\nOpen Ask Turbo AI and ask “' + text.trim() + '” to practice these as an interactive quiz.' };
}
