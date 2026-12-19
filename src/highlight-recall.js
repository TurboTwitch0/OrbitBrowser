import { loadHighlights } from './highlights.js';
import { fold } from './match.js';

// On-device recall over Reader highlights. Nothing leaves this browser.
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

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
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
    const keywords = (fold(request.topic).match(/[\p{L}\p{N}]{2,}/gu) || []).filter(word => !stop.has(word)).map(stem);
    if (!keywords.length) return highlightRecallAnswer('Show my highlights');
    chosen = all.map(item => {
      const corpus = fold([item.title, item.quote, item.note].join(' '));
      const hits = keywords.filter(word => corpus.includes(word)).length;
      return { item, score: hits / keywords.length };
    }).filter(row => row.score >= 0.5).sort((a, b) => b.score - a.score || b.item.createdAt - a.item.createdAt).map(row => row.item);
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
