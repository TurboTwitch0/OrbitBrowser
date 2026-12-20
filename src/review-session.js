import { isWeakItem, loadStudyProgress } from './study-progress.js';
import { publicAddress } from './state.js';
import { fold } from './match.js';

// Start a quiz directly from saved quiz progress. This makes the study coach's
// review plan actionable without another network search.

const ACTION = /^(?:please\s+)?(?:can you\s+|could you\s+|will you\s+)?(?:let['’]s\s+)?(?:quiz|review|practice|retry|redo|do|start|make|create|give me|test|run)\b/i;
const DUE = /\b(?:due|scheduled|upcoming)\b/i;
const MISSED = /\b(?:missed|wrong|incorrect|weak|tricky|hard)\b/i;
const QUIZ_WORD = /\b(?:questions?|cards?|quiz|exam|test|practice)\b/i;
const MULTIPLE = /\b(?:multiple[- ]choice|mcq|exam|practice test|mock test)\b/i;
const SUBJECT = /^(?:please\s+)?(?:practice|review|retry|quiz me on)\s+(?:my\s+|the\s+)?(.{2,60}?)\s+(?:saved\s+)?(?:questions?|cards?|quiz)[?.!]*$/i;

export function parseReviewRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  if (!ACTION.test(value) || !QUIZ_WORD.test(value)) return null;
  const multiple = MULTIPLE.test(value);
  if (DUE.test(value)) return { kind: 'due', multiple };
  if (MISSED.test(value)) return { kind: 'missed', multiple };
  const subject = SUBJECT.exec(value);
  if (subject) return { kind: 'subject', subject: subject[1].trim(), multiple };
  return null;
}

function savedRows() {
  const state = loadStudyProgress();
  return Object.values(state.subjects).flatMap(bucket => Object.values(bucket.questions)
    .map(item => ({ ...item, subject: bucket.subject })));
}

export function toQuestion(item) {
  const match = /^Fill in the blank · ([\s\S]*?)____([\s\S]*)$/.exec(item.question || '');
  const missing = String(item.answer ?? '').trim();
  if (!match || !missing || missing.length > 50) return null;
  const [before, after] = [match[1], match[2]];
  const source = item.source && publicAddress(item.source.url) ? item.source : null;
  return {
    question: item.question,
    answer: before + missing + after,
    ...(source ? { sourceId: source.id } : item.target ? { target: item.target } : {}),
    subject: item.subject,
    ...(source ? { source } : {}),
  };
}

function uniqueSources(questions) {
  const seen = new Set();
  return questions.flatMap(question => {
    const source = question.source;
    if (!source || seen.has(source.url)) return [];
    seen.add(source.url);
    return [{ id: source.id, title: source.title, url: source.url, excerpt: source.excerpt }];
  });
}

function emptyAnswer(kind) {
  return {
    kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: kind === 'due' ? 'Nothing due' : 'No missed questions',
    text: kind === 'due'
      ? 'Nothing is due for review right now. Ask “Quiz me on …” to practice something new.'
      : 'No missed questions are saved on this device yet. Finish a quiz round, then ask again to retry what you missed.',
  };
}

function emptySubjectAnswer(subject) {
  return {
    kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: 'No saved questions for ' + subject,
    text: 'No practice questions for “' + subject + '” are saved on this device yet. Ask “Quiz me on ' + subject + '” to start a new quiz.',
  };
}

export function reviewSession(text, { now = new Date(), limit = 12 } = {}) {
  const request = parseReviewRequest(text);
  if (!request) return null;
  const time = (now instanceof Date ? now : new Date(now)).getTime();
  const rows = savedRows();
  let chosen;
  if (request.kind === 'subject') {
    const wanted = fold(String(request.subject || ''));
    chosen = rows.filter(item => {
      const name = fold(String(item.subject || ''));
      return name === wanted || name.includes(wanted) || wanted.includes(name);
    }).sort((a, b) => Number(b.due <= time) - Number(a.due <= time) || Number(isWeakItem(b)) - Number(isWeakItem(a)) ||
      b.wrong - a.wrong || b.lastSeen - a.lastSeen);
  } else if (request.kind === 'due') {
    chosen = rows.filter(item => item.attempts > 0 && item.due <= time)
      .sort((a, b) => a.due - b.due || b.wrong - a.wrong || a.lastSeen - b.lastSeen);
  } else {
    chosen = rows.filter(isWeakItem)
      .sort((a, b) => b.wrong - a.wrong || b.lastSeen - a.lastSeen);
  }
  const questions = chosen.slice(0, limit).map(toQuestion).filter(Boolean);
  if (!questions.length) return request.kind === 'subject' ? emptySubjectAnswer(request.subject) : emptyAnswer(request.kind);
  const subjects = [...new Set(questions.map(question => question.subject).filter(Boolean))];
  const subject = subjects.length === 1 ? subjects[0] : request.kind === 'due' ? 'Due review' : request.kind === 'subject' ? request.subject : 'Missed questions';
  const sources = uniqueSources(questions);
  const label = request.kind === 'due' ? 'due for review' : request.kind === 'subject' ? 'to practice' : 'missed earlier';
  return {
    kind: 'study', agent: 'study', label: 'Study', private: true, quiet: true,
    heading: 'Review session', sources, review: { kind: request.kind, count: questions.length },
    study: { subject, notes: [], questions, practice: true, ...(request.multiple ? { multiple: true } : {}) },
    text: `Review session · ${questions.length} ${questions.length === 1 ? 'question' : 'questions'} ${label}${subjects.length === 1 ? ' in ' + subject : ''}.`,
  };
}

/** Text-only version for the standalone Turbo AI chat, which has no quiz controls. */
export function reviewChatAnswer(text, options = {}) {
  const result = reviewSession(text, options);
  if (!result) return null;
  if (result.kind !== 'study') return result;
  const lines = result.study.questions.slice(0, 6).map((question, index) =>
    `${index + 1}. ${question.question} · Answer: ${String(question.answer ?? '').replace(/^Fill in the blank · /, '')}`);
  return {
    kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: 'Review session',
    text: `${result.text}\n\n${lines.join('\n')}\n\nOpen Ask Turbo AI and ask “${text.trim()}” to practice these as an interactive quiz.`,
  };
}
