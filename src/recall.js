import { parseRecallCommand, retainedMessages, retainedTurn } from './private-input.js';
export { parseRecallCommand };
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

// Search reads saved chats on every keystroke. Reuse the parsed rows until the
// stored value changes in this tab or another tab.
let cachedWorkspace;
let cachedChat;
let cachedRows;
function storedJson(key) {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}
function parseStored(raw) {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

/** Saved question and answer pairs from the dashboard and the Turbo AI chat, newest first. */
export function pastExchanges() {
  const workspaceRaw = storedJson(DASHBOARD_KEY);
  const chatRaw = storedJson(CHAT_KEY);
  if (cachedRows && workspaceRaw === cachedWorkspace && chatRaw === cachedChat) return cachedRows;
  const rows = [];
  const workspace = parseStored(workspaceRaw);
  const turns = Array.isArray(workspace?.turns) ? workspace.turns.slice(-MAX_TURNS) : [];
  for (const turn of [...turns].reverse()) {
    if (!retainedTurn(turn) || turn.result.kind === 'unavailable' || !turn.result.text.trim()) continue;
    rows.push({ id: 'turn-' + (turn.id || rows.length), question: tidy(turn.question, 300),
      fullQuestion: turn.question, answer: turn.result.text, source: 'Ask Turbo AI', when: Number(turn.when) || 0 });
  }
  const chat = parseStored(chatRaw);
  const threads = Array.isArray(chat?.threads) ? [...chat.threads] : [];
  threads.sort((a, b) => (Number(b?.updated) || 0) - (Number(a?.updated) || 0));
  for (const thread of threads) {
    if (!Array.isArray(thread?.messages) || thread.private === true) continue;
    const messages = retainedMessages(thread.messages.slice(-MAX_TURNS));
    for (let i = messages.length - 2; i >= 0; i -= 1) {
      const question = messages[i], answer = messages[i + 1];
      if (question?.role !== 'user' || answer?.role !== 'assistant') continue;
      if (typeof question.text !== 'string' || typeof answer.text !== 'string' || !answer.text.trim()) continue;
      rows.push({ id: thread.id + '-' + i, question: tidy(question.text, 300), fullQuestion: question.text, answer: answer.text,
        source: 'Turbo AI chat', when: Number(answer.when || question.when) || 0 });
    }
  }
  // Stable sorting preserves dashboard and thread order for older untimed turns.
  const result = rows.sort((a, b) => b.when - a.when).slice(0, MAX_EXCHANGES);
  cachedWorkspace = workspaceRaw;
  cachedChat = chatRaw;
  cachedRows = result;
  return result;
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
