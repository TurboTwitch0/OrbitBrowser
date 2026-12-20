import { read } from './state.js';
import { fold } from './match.js';

// Persistent recall reads chats saved on this device. It never leaves the device,
// and answers marked private are not kept or searched.
const DASHBOARD_KEY = 'orbit.agent-workspace.v1';
const CHAT_KEY = 'orbit.turbo.conversations.v1';
const MAX_EXCHANGES = 80;
const MAX_TURNS = 400;

const fillers = new Set(('the and for with that this from have has had are was were will would could should about into your our their them they there here what when where which who how why than then also just very really some any can does did not but you your i my me we us it its a an of to in on at by or is be as if do so please tell show find search look through check past previous saved older old asked ask question questions answer answers chat chats conversation conversations history remind said say').split(' '));

function tidy(value, max = 240) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text;
}

export function recallTokens(text) {
  return [...new Set(fold(String(text ?? '')).match(/[\p{L}\p{N}]{2,}/gu) || [])]
    .filter(word => !fillers.has(word));
}

function contains(haystack, token) {
  if (haystack.includes(token)) return true;
  if (token.length < 5) return false;
  const stem = token.replace(/(?:ies|es|s)$/, '');
  if (stem.length >= 4 && haystack.includes(stem)) return true;
  return token.length >= 6 && haystack.includes(token.slice(0, -2));
}

/** Saved question and answer pairs from the dashboard and the Turbo AI chat, newest first. */
export function pastExchanges() {
  const rows = [];
  const workspace = read(DASHBOARD_KEY, null);
  const turns = Array.isArray(workspace?.turns) ? workspace.turns.slice(-MAX_TURNS) : [];
  for (const turn of [...turns].reverse()) {
    if (typeof turn?.question !== 'string' || typeof turn?.result?.text !== 'string') continue;
    if (turn.result.private || turn.result.kind === 'unavailable' || !turn.result.text.trim()) continue;
    rows.push({ id: 'turn-' + (turn.id || rows.length), question: tidy(turn.question, 300),
      answer: turn.result.text, source: 'Ask Turbo AI', when: 0 });
  }
  const chat = read(CHAT_KEY, null);
  const threads = Array.isArray(chat?.threads) ? [...chat.threads] : [];
  threads.sort((a, b) => (Number(b?.updated) || 0) - (Number(a?.updated) || 0));
  for (const thread of threads) {
    if (!Array.isArray(thread?.messages) || thread.private === true) continue;
    for (let i = 0; i < thread.messages.length - 1; i += 1) {
      const question = thread.messages[i], answer = thread.messages[i + 1];
      if (question?.role !== 'user' || answer?.role !== 'assistant') continue;
      if (question.local === true || answer.local === true) continue;
      if (typeof question.text !== 'string' || typeof answer.text !== 'string' || !answer.text.trim()) continue;
      rows.push({ id: thread.id + '-' + i, question: tidy(question.text, 300), answer: answer.text,
        source: 'Turbo AI chat', when: Number(thread.updated) || 0 });
    }
  }
  return rows.slice(0, MAX_EXCHANGES);
}

const lastPattern = /^(?:what (?:were|was) (?:we|i) (?:talking|discussing|chatting) about|what (?:did|have) we (?:talk|talked|discuss|discussed) about|where did we leave off|remind me where we left off|continue (?:our|the|my) (?:conversation|chat|discussion)|what was my last question|(?:what|which) did i ask (?:you )?(?:last time|before|earlier|last))[?.!\s]*$/i;

const searchPatterns = [
  /^(?:what|where|when) did i (?:ask|type) (?:you )?about\s+(.{2,120}?)[?.!\s]*$/i,
  /^what did you (?:tell|say to) me about\s+(.{2,120}?)[?.!\s]*$/i,
  /^(?:show|find|list|search|look through|check)\s+(?:me\s+)?(?:my\s+)?(?:past|previous|saved|older|old)\s+(?:questions?|answers?|chats?|conversations?|history)\s+(?:about|for|on)\s+(.{2,120}?)[?.!\s]*$/i,
  /^(?:search|look through|check)\s+(?:my|our)\s+(?:past\s+|saved\s+|previous\s+)?(?:chats?|conversations?|history|answers?)\s+(?:for|about)\s+(.{2,120}?)[?.!\s]*$/i,
  /^remind me what (?:you (?:said|told me)|i asked|we said) about\s+(.{2,120}?)[?.!\s]*$/i,
  /^(?:have|did) i (?:ever )?ask(?:ed)? (?:you )?about\s+(.{2,120}?)(?: before)?[?.!\s]*$/i,
];

/** Detect a question that asks to recall saved chats, not a new topic. */
export function parseRecallCommand(text) {
  if (typeof text !== 'string' || text.length > 220) return null;
  const trimmed = text.trim();
  if (lastPattern.test(trimmed)) return { action: 'last' };
  for (const pattern of searchPatterns) {
    const match = pattern.exec(trimmed);
    const query = match?.[1]?.trim().replace(/[?.!]+$/, '').replace(/^(?:the|a|an)\s+/i, '').trim();
    if (query && query.length >= 2) return { action: 'search', query };
  }
  return null;
}

/** Answer a recall command from saved local chats, or return null for other questions. */
export function recallAnswer(text, { limit = 4 } = {}) {
  const command = parseRecallCommand(text);
  if (!command) return null;
  const exchanges = pastExchanges();
  const base = { kind: 'local', label: 'Recall', agent: 'general', private: true, sources: [] };
  const noChats = () => ({ ...base, heading: 'Saved chats', recall: { action: command.action },
    text: 'There are no saved chats on this device yet. Ask something in Turbo AI first, then come back to recall it.' });
  if (command.action === 'last') {
    if (!exchanges.length) return noChats();
    const last = exchanges[0];
    return { ...base, heading: 'Where you left off', recall: { action: 'last', source: last.source },
      text: `Last saved question (${last.source}):\n“${last.question}”\n\n${tidy(last.answer, 360)}\n\nSaved on this device. Ask a follow-up to continue from here.` };
  }
  const tokens = recallTokens(command.query);
  if (!tokens.length) {
    return { ...base, heading: 'Saved chats', recall: { action: 'search' },
      text: 'Add a topic after “about”, for example “What did I ask about photosynthesis?”.' };
  }
  if (!exchanges.length) return noChats();
  const phrase = fold(command.query).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const scored = exchanges.map((exchange, index) => {
    const question = fold(exchange.question);
    const haystack = question + ' ' + fold(exchange.answer);
    let score = 0;
    for (const token of tokens) {
      const inQuestion = contains(question, token);
      const inAnswer = contains(haystack, token);
      if (!inQuestion && !inAnswer) return { exchange, index, score: 0 };
      score += inQuestion ? 4 : 1;
    }
    if (phrase.length >= 4 && question.includes(phrase)) score += 5;
    if (exchange.source === 'Ask Turbo AI') score += 0.5;
    return { exchange, index, score };
  }).filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit);
  if (!scored.length) {
    return { ...base, heading: 'No saved match', recall: { action: 'search', query: command.query, count: 0 },
      text: `I couldn’t find “${tidy(command.query, 80)}” in your saved chats on this device. Try a shorter topic, or ask it in Turbo AI so it can be recalled later.` };
  }
  const body = scored.map((row, i) => `${i + 1}. You asked: “${row.exchange.question}”\n   ${row.exchange.source}: ${tidy(row.exchange.answer, 260)}`).join('\n\n');
  return { ...base, heading: 'From your saved chats', recall: { action: 'search', query: command.query, count: scored.length },
    text: `Matches for “${tidy(command.query, 80)}” in chats saved on this device:\n\n${body}\n\nPrivate answers are never saved or searched.` };
}
