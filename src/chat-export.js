import { publicAddress } from './state.js';

// Build a portable Markdown copy of the dashboard conversation. Only public
// HTTPS source links are included, and empty conversations produce no file.
const oneLine = (value, limit) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '');

export function chatDate(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
}

export function chatFileName(now = new Date()) {
  return 'orbit-chat-' + chatDate(now) + '.md';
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
    const seen = new Set();
    const links = (Array.isArray(turn.result.sources) ? turn.result.sources : []).flatMap(source => {
      const url = publicAddress(source?.url);
      const title = oneLine(source?.title, 160).replace(/[[\]]/g, '');
      if (!url || !title || seen.has(url.href)) return [];
      seen.add(url.href);
      return [`- [${title}](${url.href.replace(/\)/g, '%29')})`];
    });
    if (links.length) lines.push('**Sources**', '', ...links, '');
  });
  return lines.join('\n').trimEnd() + '\n';
}
