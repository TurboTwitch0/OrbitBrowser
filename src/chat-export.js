import { publicAddress } from './state.js';

// Build a portable Markdown copy of a conversation. Only public HTTPS source
// links are included, and empty conversations produce no file.
const oneLine = (value, limit) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '');

export function chatDate(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
}

export function chatFileName(now = new Date()) {
  return 'orbit-chat-' + chatDate(now) + '.md';
}

export function threadFileName(now = new Date()) {
  return 'turbo-chat-' + chatDate(now) + '.md';
}

function sourceLinks(sources) {
  const seen = new Set();
  return (Array.isArray(sources) ? sources : []).flatMap(source => {
    const url = publicAddress(source?.url);
    const title = oneLine(source?.title, 160).replace(/[[\]]/g, '');
    if (!url || !title || seen.has(url.href)) return [];
    seen.add(url.href);
    return [`- [${title}](${url.href.replace(/\)/g, '%29')})`];
  });
}

export function chatTranscript(turns, { now = new Date() } = {}) {
  const rows = Array.isArray(turns) ? turns.filter(turn =>
    typeof turn?.question === 'string' && typeof turn?.result?.text === 'string') : [];
  if (!rows.length) return '';
  const date = chatDate(now);
  const lines = ['# Orbit chat', '', `_Exported ${date} · ${rows.length} ${rows.length === 1 ? 'question' : 'questions'}_`, ''];
  rows.forEach((turn, index) => {
    const question = oneLine(turn.question, 400);
    const text = turn.result.text.trim().slice(0, 20000);
    lines.push(`## ${index + 1}. ${question}`, '');
    if (text) lines.push(text, '');
    const links = sourceLinks(turn.result.sources);
    if (links.length) lines.push('**Sources**', '', ...links, '');
  });
  return lines.join('\n').trimEnd() + '\n';
}

/** Export one standalone Turbo AI thread with its source links. */
export function threadTranscript(thread, { now = new Date() } = {}) {
  if (!thread || !Array.isArray(thread.messages)) return '';
  const messages = thread.messages.filter(message =>
    (message?.role === 'user' || message?.role === 'assistant') && typeof message?.text === 'string' && message.text.trim());
  if (!messages.length) return '';
  const title = oneLine(messages.find(message => message.role === 'user')?.text, 100) || 'Turbo AI chat';
  const date = chatDate(now);
  const lines = ['# ' + title, '', `_Exported ${date} · ${messages.length} ${messages.length === 1 ? 'message' : 'messages'}_`, ''];
  messages.forEach(message => {
    const text = message.text.trim().slice(0, 20000);
    lines.push(message.role === 'user' ? '## You' : '## Orbit', '', text, '');
    if (message.role === 'assistant') {
      const links = sourceLinks(message.references);
      if (links.length) lines.push('**Sources**', '', ...links, '');
    }
  });
  return lines.join('\n').trimEnd() + '\n';
}
