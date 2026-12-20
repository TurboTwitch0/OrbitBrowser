import { isWeakItem, loadStudyProgress } from './study-progress.js';
import { loadAnswerNotes } from './notes.js';
import { fold } from './match.js';
import { toQuestion } from './review-session.js';

// Explain saved wrong answers from real local data only: the stored question,
// the correct answer, the saved passage sentence or note that grounds it, and
// a retry card. No model and no network call.
const stop = new Set(['the', 'and', 'about', 'from', 'with', 'that', 'this', 'these', 'those', 'have', 'into', 'your', 'when', 'what', 'which', 'then', 'than', 'they', 'their', 'there', 'will', 'would', 'could', 'should', 'been', 'were', 'was', 'are', 'for', 'not', 'you']);

const explainCommands = [
  /^(?:why|how) (?:did|do) i (?:get|got) (?:that|this|it|these|them) wrong(?: (?:about|on|in) (.+?))?[?.!]*$/i,
  /^explain (?:my|that|this|the) (?:mistake|missed question|wrong answer)(?: (?:about|on|in) (.+?))?[?.!]*$/i,
  /^why was i wrong(?: (?:about|on|in) (.+?))?[?.!]*$/i,
  /^explain (?:the )?question i (?:missed|got wrong)(?: (?:about|on|in) (.+?))?[?.!]*$/i,
  /^help me understand (?:what i missed|my mistake|my mistakes|why i got it wrong)(?: (?:about|on|in) (.+?))?[?.!]*$/i,
];
const listCommands = [
  /^(?:what|which) (?:did|do) i (?:get|got) wrong(?: (?:about|on|in) (.+?))?[?.!]*$/i,
  /^(?:show|list|tell me) (?:me )?(?:my )?(?:mistakes|missed questions|wrong answers)(?: (?:about|on|in) (.+?))?[?.!]*$/i,
  /^(?:what|which) questions? (?:did|do) i (?:miss|missed|get wrong)(?: (?:about|on|in) (.+?))?[?.!]*$/i,
];

function cleanTopic(value) {
  return String(value ?? '').replace(/[?.!]+$/, '').replace(/^(?:my|the)\s+/i, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function mistakeRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  for (const pattern of explainCommands) {
    const match = pattern.exec(value);
    if (match) return { mode: 'explain', topic: cleanTopic(match[1]) };
  }
  for (const pattern of listCommands) {
    const match = pattern.exec(value);
    if (match) return { mode: 'list', topic: cleanTopic(match[1]) };
  }
  return null;
}

function missedRows() {
  const state = loadStudyProgress();
  return Object.values(state.subjects).flatMap(bucket => Object.values(bucket.questions)
    .map(item => ({ ...item, subject: bucket.subject })));
}

function matchesTopic(row, topic) {
  if (!topic) return true;
  const wanted = fold(topic).split(/[^a-z0-9]+/).filter(word => word.length >= 3);
  if (!wanted.length) return true;
  const corpus = fold([row.subject, row.question, row.answer].join(' '));
  return wanted.every(word => corpus.includes(word));
}

function stripStem(question) {
  return String(question || '').replace(/^Fill in the blank · /, '').replace(/\s+/g, ' ').trim();
}

function keywords(text) {
  return [...new Set((fold(text).match(/[\p{L}\p{N}]{4,}/gu) || []).filter(word => !stop.has(word)))];
}

/** Pick the saved sentence that best supports a saved answer. */
export function groundingSentence(text, question, limit = 400) {
  if (typeof text !== 'string' || !text.trim()) return '';
  const wanted = keywords(stripStem(question));
  if (!wanted.length) return '';
  const sentences = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/)
    .map(sentence => sentence.trim())
    .filter(sentence => sentence.length >= 24);
  let best = null;
  for (const sentence of sentences) {
    const corpus = fold(sentence);
    const hits = wanted.filter(word => corpus.includes(word)).length;
    const score = hits / wanted.length;
    if (!best || score > best.score || (score === best.score && sentence.length < best.sentence.length)) best = { sentence, score };
  }
  if (!best || best.score < 0.4) return '';
  return best.sentence.slice(0, limit);
}

function noteTextById(id) {
  if (!id) return '';
  const note = loadAnswerNotes().find(item => item.id === id && typeof item.text === 'string');
  return note ? note.text : '';
}

function groundFor(row) {
  const source = row.source && typeof row.source.excerpt === 'string' ? row.source : null;
  const text = source ? source.excerpt : noteTextById(row.target?.tabId);
  const sentence = groundingSentence(text, row.question);
  if (!sentence) return null;
  return { from: source ? source.title : row.target?.title || 'your note', sentence, source };
}

function pickRow(rows, topic) {
  return rows.filter(row => matchesTopic(row, topic))
    .sort((a, b) => b.wrong - a.wrong || b.lastSeen - a.lastSeen)[0] || null;
}

function emptyAnswer(topic) {
  return {
    kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'No mistake to explain',
    text: topic
      ? 'No missed question about “' + topic + '” is saved on this device. Try fewer words, or ask “What did I get wrong?”.'
      : 'No missed questions are saved on this device yet. Finish a quiz round, then ask again to explain what you missed.',
  };
}

export function explainMistake(text, { limit = 3 } = {}) {
  const request = mistakeRequest(text);
  if (!request) return null;
  const rows = missedRows().filter(isWeakItem);
  if (!request.topic && !rows.length) return emptyAnswer('');
  const chosen = rows.filter(row => matchesTopic(row, request.topic));
  if (!chosen.length) return emptyAnswer(request.topic);

  if (request.mode === 'list') {
    const picked = chosen.sort((a, b) => b.wrong - a.wrong || b.lastSeen - a.lastSeen).slice(0, limit);
    const lines = picked.map((row, index) =>
      (index + 1) + '. ' + stripStem(row.question).slice(0, 140) + '\n   Answer: ' + String(row.answer || '').slice(0, 200) +
      ' · missed ' + row.wrong + (row.wrong === 1 ? ' time' : ' times') + ' · ' + row.subject);
    return {
      kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Your missed questions',
      mistake: { count: chosen.length, topic: request.topic },
      text: lines.join('\n\n') + '\n\nAsk “Explain my mistake” to see the passage sentence for one of them, or “Review my missed questions” to practice all of them.',
    };
  }

  const row = pickRow(chosen, request.topic);
  if (!row) return emptyAnswer(request.topic);
  const card = toQuestion(row);
  const ground = groundFor(row);
  const sources = ground?.source ? [{ id: ground.source.id, title: ground.source.title, url: ground.source.url, excerpt: ground.source.excerpt }] : [];
  const lines = [
    'Why you missed this · ' + row.subject,
    'Question: ' + stripStem(row.question).slice(0, 220),
    'Correct answer: ' + String(row.answer || '').slice(0, 220),
    'Why this one: you missed it ' + row.wrong + (row.wrong === 1 ? ' time' : ' times') + ' in ' + row.subject +
      (row.attempts > 1 ? ' across ' + row.attempts + ' answers' : '') + '.',
    ground ? 'From ' + ground.from + ': “' + ground.sentence + '”' : 'No saved passage or note is attached to this question, so the correct answer above is the only saved record.',
  ];
  return {
    kind: 'study', label: 'Study', agent: 'study', private: true, quiet: true,
    heading: 'Why you missed this', sources, mistake: { subject: row.subject, wrong: row.wrong, topic: request.topic },
    study: { subject: row.subject, notes: [], questions: card ? [card] : [] },
    text: lines.join('\n') + (card ? '\n\nStart the quiz below to try the same question again. A correct answer moves the next review later.' : ''),
  };
}

/** Text-only version for the standalone Turbo AI chat, which has no quiz controls. */
export function explainMistakeChatAnswer(text, options = {}) {
  const result = explainMistake(text, options);
  if (!result) return null;
  if (result.kind !== 'study') return result;
  return {
    kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: result.heading,
    mistake: result.mistake,
    text: result.text + '\n\nOpen Ask Turbo AI and ask “' + text.trim() + '” to retry it as an interactive question.',
  };
}
