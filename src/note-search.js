import { loadAnswerNotes } from './notes.js';
import { fold } from './match.js';

// Answer questions about saved notes with real local text only. It ranks the
// saved notes on this device, shows the sentence that matches, and never
// invents a fact or a source.
const patterns = [
  /^what do (?:my|the) notes say(?: about| on)?\s*(.+?)?[?.!]*$/i,
  /^what does my note (?:say )?(?:about|on)\s*(.+?)[?.!]*$/i,
  /^(?:find|search|look) (?:in |through )?my notes(?: for| about)?\s*(.+?)?[?.!]*$/i,
  /^search my notes(?: for| about)?\s*(.+?)?[?.!]*$/i,
  /^what (?:have|did) i (?:writ(?:e|ten)|saved?|noted?|jot(?:ted)?)(?: down)? about\s*(.+?)[?.!]*$/i,
  /^(?:do|did) i (?:have|save|write) (?:any )?notes? (?:on|about)\s*(.+?)[?.!]*$/i,
  /^what(?:'s|’s| is) in my notes(?: about| on)?\s*(.+?)?[?.!]*$/i,
];

function cleanTopic(value) {
  return String(value ?? '').replace(/[?.!]+$/, '').replace(/^(?:my|the)\s+/i, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function noteSearchRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (match) return { topic: cleanTopic(match[1]) };
  }
  return null;
}

function topicWords(topic) {
  return fold(topic).split(/[^a-z0-9]+/).filter(word => word.length >= 3);
}

function bestSentence(text, topic, limit = 240) {
  const rows = String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).map(row => row.trim()).filter(row => row.length >= 12);
  if (!rows.length) return '';
  const wanted = topicWords(topic);
  if (!wanted.length) return rows[0].slice(0, limit);
  let best = null;
  for (const row of rows) {
    const corpus = fold(row);
    const hits = wanted.filter(word => corpus.includes(word)).length;
    if (!best || hits > best.hits || (hits === best.hits && row.length < best.row.length)) best = { row, hits };
  }
  return best.hits >= Math.min(2, wanted.length) || (wanted.length === 1 && best.hits === 1) ? best.row.slice(0, limit) : '';
}

function noteSentence(note) {
  return bestSentence(note.text, '', 200);
}

function scoreNote(note, words) {
  const title = fold(note.title || '');
  const folder = fold(note.folder || '');
  const text = fold(note.text || '');
  let score = 0;
  for (const word of words) {
    if (title.includes(word)) score += 3;
    if (folder.includes(word)) score += 2;
    if (text.includes(word)) score += 1;
  }
  return score;
}

function meta(note) {
  return [note.folder, note.tags?.length ? note.tags.slice(0, 2).join(', ') : ''].filter(Boolean).join(' · ');
}

function noteCount(count) {
  return count + (count === 1 ? ' saved note' : ' saved notes');
}

function noNotesAnswer() {
  return {
    kind: 'local', label: 'Notes', agent: 'study', private: true, sources: [], heading: 'No notes saved yet',
    noteSearch: { count: 0, topic: '' },
    text: 'No notes are saved on this device yet. Save an answer as a note in Ask Turbo AI, or write a note in a space. Then ask “What do my notes say about …” again.',
  };
}

function listAnswer(notes) {
  const lines = notes.slice(0, 5).map(note =>
    '• ' + note.title + (meta(note) ? ' (' + meta(note) + ')' : '') + '\n  “' + noteSentence(note) + '”');
  return {
    kind: 'local', label: 'Notes', agent: 'study', private: true, sources: [], heading: 'Your saved notes',
    noteSearch: { count: notes.length, topic: '' },
    text: [lines.join('\n'), '', 'You have ' + noteCount(notes.length) + ' on this device. Ask “What do my notes say about …” to search them, or “Quiz me on my notes” to practice.'].join('\n'),
  };
}

const lookupVerb = /^(?:please\s+)?(?:find|locate|show|list|search|open)\b/i;

export function noteSearchAnswer(text, { semantic = false } = {}) {
  const request = noteSearchRequest(text);
  if (!request) return null;
  // With search by meaning on, topic questions pass to the workspace ranker,
  // which reads saved notes and notebook pages together. Lookup verbs keep
  // the exact note search, because the workspace list handles them instead.
  if (semantic && request.topic && !lookupVerb.test(text.trim())) return null;
  const notes = loadAnswerNotes().filter(note => typeof note.text === 'string' && note.text.trim())
    .sort((a, b) => b.updatedAt - a.updatedAt);
  if (!notes.length) return noNotesAnswer();
  if (!request.topic) return listAnswer(notes);
  const words = topicWords(request.topic);
  const scored = notes.map(note => ({ note, score: scoreNote(note, words) }))
    .filter(row => row.score > 0).sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt);
  if (!scored.length) {
    return {
      kind: 'local', label: 'Notes', agent: 'study', private: true, sources: [], heading: 'No notes about “' + request.topic + '”',
      noteSearch: { count: 0, topic: request.topic },
      text: 'None of your ' + noteCount(notes.length) + ' mentions “' + request.topic + '”. Try fewer words, or ask “What do my notes say?” to see what is saved.',
    };
  }
  const picked = [];
  for (const row of scored.slice(0, 5)) {
    const sentence = bestSentence(row.note.text, request.topic);
    if (sentence) picked.push({ ...row, sentence });
    if (picked.length >= 3) break;
  }
  if (!picked.length) {
    return {
      kind: 'local', label: 'Notes', agent: 'study', private: true, sources: [], heading: 'No notes about “' + request.topic + '”',
      noteSearch: { count: 0, topic: request.topic },
      text: 'None of your notes has a sentence about “' + request.topic + '”. Ask “What do my notes say?” to see the titles instead.',
    };
  }
  const lines = picked.map(row => '• ' + row.note.title + (meta(row.note) ? ' (' + meta(row.note) + ')' : '') +
    '\n  “' + row.sentence + '”');
  return {
    kind: 'local', label: 'Notes', agent: 'study', private: true, sources: [], heading: 'From your notes: “' + request.topic + '”',
    noteSearch: { count: picked.length, topic: request.topic, titles: picked.map(row => row.note.title) },
    text: [lines.join('\n'), '', picked.length + (picked.length === 1 ? ' note matches' : ' notes match') +
      ' out of ' + noteCount(notes.length) + ' on this device. Ask “Quiz me on ' + request.topic + '” to practice this.'].join('\n'),
  };
}
