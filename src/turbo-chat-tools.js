import { fold } from './match.js';

// Helpers for the TurboAgents chat: safe Markdown rendering, prompt style
// directives and searchable local chat history. Pure and testable.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeChatHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ESCAPES[char]);

function inline(text) {
  return escapeChatHtml(text)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]{1,160})\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');
}

const tableDivider = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const cellsOf = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());

/** Render a subset of Markdown to safe HTML. Raw HTML is always escaped. */
export function renderMarkdown(raw, { limit = 14000 } = {}) {
  const source = String(raw ?? '').slice(0, limit).replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  const html = [];
  let paragraph = [];
  let list = null; // { ordered, items }
  let index = 0;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push('<p>' + paragraph.map(inline).join('<br>') + '</p>');
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const tag = list.ordered ? 'ol' : 'ul';
    html.push(`<${tag}>` + list.items.map(item => '<li>' + inline(item) + '</li>').join('') + `</${tag}>`);
    list = null;
  };
  const flush = () => { flushParagraph(); flushList(); };

  while (index < lines.length) {
    const line = lines[index];
    const fence = /^\s*```([\w+-]{0,20})\s*$/.exec(line);
    if (fence) {
      flush();
      index += 1;
      const code = [];
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) { code.push(lines[index]); index += 1; }
      index += 1; // skip closing fence
      html.push('<pre class="turbo-md-code"' + (fence[1] ? ` data-lang="${escapeChatHtml(fence[1])}"` : '') + '><code>' + escapeChatHtml(code.join('\n')) + '</code></pre>');
      continue;
    }
    if (!line.trim()) { flush(); index += 1; continue; }
    const heading = /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length + 1; // # -> h2 inside the chat heading hierarchy
      html.push(`<h${level}>` + inline(heading[2]) + `</h${level}>`);
      index += 1;
      continue;
    }
    if (line.includes('|') && tableDivider.test(lines[index + 1] || '')) {
      flush();
      const header = cellsOf(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].trim() && lines[index].includes('|')) { rows.push(cellsOf(lines[index])); index += 1; }
      html.push('<div class="turbo-md-table-wrap" tabindex="0" role="region" aria-label="Table"><table><thead><tr>'
        + header.map(cell => '<th>' + inline(cell) + '</th>').join('') + '</tr></thead><tbody>'
        + rows.map(row => '<tr>' + header.map((_, cellIndex) => '<td>' + inline(row[cellIndex] ?? '') + '</td>').join('') + '</tr>').join('')
        + '</tbody></table></div>');
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      const parts = [quote[1]];
      index += 1;
      while (index < lines.length && /^>\s?/.test(lines[index])) { parts.push(lines[index].replace(/^>\s?/, '')); index += 1; }
      html.push('<blockquote>' + parts.map(inline).join('<br>') + '</blockquote>');
      continue;
    }
    const unordered = /^\s*[-*+]\s+(.+)$/.exec(line);
    const ordered = /^\s*(\d{1,2})[.)]\s+(.+)$/.exec(line);
    if (unordered || ordered) {
      flushParagraph();
      const isOrdered = Boolean(ordered);
      if (!list || list.ordered !== isOrdered) { flushList(); list = { ordered: isOrdered, items: [] }; }
      list.items.push(isOrdered ? ordered[2] : unordered[1]);
      index += 1;
      continue;
    }
    flushList();
    paragraph.push(line);
    index += 1;
  }
  flush();
  return '<div class="turbo-md">' + html.join('') + '</div>';
}

const languages = ['Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Arabic', 'Hindi', 'Chinese', 'Mandarin', 'Japanese', 'Korean', 'Russian', 'Turkish', 'Dutch', 'Polish', 'Swedish'];
const languagePattern = new RegExp(
  String.raw`(?:\btranslate\b[\s\S]{0,220}?\b(?:to|into)\s+(${languages.join('|')})\b|\b(?:reply|respond|answer|write|explain|tell me|say)\b[\s\S]{0,80}?\bin\s+(${languages.join('|')})\b)`,
  'i',
);

/**
 * Turn natural style requests ("explain like I'm five", "in Spanish",
 * "in 3 bullet points", "briefly") into model instructions without
 * changing the visible message stored in history.
 */
export function parseAnswerStyle(text) {
  const original = String(text ?? '').trim();
  const result = { prompt: original, directives: [], language: null, style: [] };
  if (!original || original.length > 6000) return result;
  const metaQuestion = /^(?:what|who|define|meaning|define)\b[^?]{0,80}\b(?:eli5|like i'?m five|bullet points?)\b/i.test(original);
  const lower = original.toLowerCase();

  const lang = languagePattern.exec(original);
  const language = lang ? (lang[1] || lang[2]) : null;
  if (language) {
    result.language = language[0].toUpperCase() + language.slice(1);
    result.directives.push(`Write the entire reply in ${result.language}.`);
    result.style.push('language');
  }
  if (!metaQuestion) {
    if (/\beli5\b|explain like (?:i['’]?m|i am) (?:five|5)|\blike i['’]?m (?:five|5)\b|\bfive[- ]year[- ]old\b/i.test(original)) {
      result.directives.push('Explain it in very simple words for a 10-year-old, with one short everyday analogy and no jargon.');
      result.style.push('eli5');
    } else if (/\b(?:in simple (?:words|terms)|simply put|plain english|beginner[- ]friendly)\b/i.test(original)) {
      result.directives.push('Use plain language and define any technical terms.');
      result.style.push('simple');
    }
    if (/\b(?:in one sentence|one[- ]line|briefly|short answer|keep it short|tl;?dr|in a nutshell|concise)\b/i.test(original)) {
      result.directives.push('Keep the answer concise: 1–3 short sentences unless steps are strictly needed.');
      result.style.push('concise');
    } else if (/\b(?:in detail|detailed|step[- ]by[- ]step|thorough|long answer|go deep)\b/i.test(original)) {
      result.directives.push('Give a thorough, well-structured answer with concrete steps or examples.');
      result.style.push('detailed');
    }
    if (/\bbullet points?\b|\b(?:as|in) (?:a )?(?:list|bullets)\b/i.test(original) && !/\b(?:no|without|avoid) bullet/i.test(original)) {
      result.directives.push('Use short bullet points where they make the answer clearer.');
      result.style.push('bullets');
    }
  }
  if (result.directives.length) result.prompt = original + '\n\nResponse instructions: ' + result.directives.join(' ');
  return result;
}

/** Filter saved chats by title and message text, case and accent insensitive. */
export function searchThreads(threads, query, titleOf = () => '') {
  const list = Array.isArray(threads) ? threads : [];
  const tokens = fold(String(query ?? '')).match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!tokens.length) return list;
  return list.filter(thread => {
    const haystack = fold(titleOf(thread) + ' ' + (thread.messages || []).filter(message => !message.local).map(message => message.text || '').join(' '));
    return tokens.every(token => haystack.includes(token));
  });
}
