import { loadAnswerNotes } from './notes.js';
import {
  boardFromNotes, boardFromSources, boardFromTabs, boardToMarkdown, saveNewBoard,
} from './board-system.js';

// Local Canvas commands for Ask Turbo AI. They never call a model: every card
// copies a saved note, an open tab or a source that already exists.
const clean = (value, limit = 100) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
const tidy = value => clean(value, 90).replace(/[?.!]+$/, '').trim();

const patterns = [
  { mode: 'notes', regex: /^(?:make|create|build|draw|map|turn)\s+(?:me\s+)?(?:a\s+)?(?:mind\s?map|diagram|visual\s+plan|knowledge\s+map|concept\s+map)\s+(?:from|using|of|with)\s+(?:my|the selected|these)\s+(?:saved\s+)?notes?(?:\s+(?:about|on|for|covering)\s+(.+?))?[?.!]*$/i },
  { mode: 'notes', regex: /^(?:make|create|build)\s+(?:me\s+)?(?:a\s+)?(?:visual\s+plan|diagram|mind\s?map)\s+(?:about|on)\s+(.+?)[?.!]*$/i },
  { mode: 'notes', regex: /^(?:map|visualize|organi[sz]e)\s+my\s+(?:saved\s+)?notes?(?:\s+(?:about|on)\s+(.+?))?[?.!]*$/i },
  { mode: 'tabs', regex: /^(?:make|create|build|map|draw)\s+(?:me\s+)?(?:a\s+)?(?:mind\s?map|diagram|visual\s+plan|board|canvas)\s+(?:from|of|using|with)\s+(?:my|the|these)\s+(?:open\s+)?(?:tabs?|browsing\s+session|workspace|spaces?)[?.!]*$/i },
  { mode: 'tabs', regex: /^(?:map|visualize|organi[sz]e)\s+my\s+(?:open\s+)?(?:tabs?|browsing\s+session)[?.!]*$/i },
  { mode: 'results', regex: /^(?:turn|make|create|build|draw)\s+(?:that|these|this|the (?:answer|results?|research))\s+(?:into|as)\s+(?:a\s+)?(?:diagram|mind\s?map|visual\s+plan|board|canvas)[?.!]*$/i },
  { mode: 'results', regex: /^(?:make|create|build)\s+(?:me\s+)?(?:a\s+)?(?:visual\s+plan|diagram|mind\s?map)\s+(?:from|of)\s+(?:that|these|the (?:answer|results?|research))[?.!]*$/i },
];

export function boardAiRequest(text) {
  if (typeof text !== 'string' || text.length > 240) return null;
  const value = text.trim();
  if (!value) return null;
  for (const pattern of patterns) {
    const match = pattern.regex.exec(value);
    if (match) return { mode: pattern.mode, topic: tidy(match[1]) };
  }
  return null;
}

export function parseBoardAi(text) {
  return Boolean(boardAiRequest(text));
}

function planSteps(turn) {
  const result = turn?.result;
  if (!result) return [];
  if (Array.isArray(result.plan)) return result.plan.map(step => step?.task ?? step?.title ?? step).filter(Boolean);
  if (Array.isArray(result.steps)) return result.steps.map(step => typeof step === 'string' ? step : step?.text).filter(Boolean);
  if (Array.isArray(result.answer?.plan)) return result.answer.plan.map(step => step?.task ?? step).filter(Boolean);
  return String(result.text || '').split(/\r?\n/).filter(line => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line))
    .map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean).slice(0, 12);
}

function savedBoard(board, extra) {
  const saved = saveNewBoard(board);
  if (!saved) return {
    kind: 'unavailable', label: 'Canvas', agent: 'tabs', private: true, sources: [],
    heading: 'Board not saved', text: 'Orbit could not save the new board. Check site storage and private session settings, then try again.',
  };
  const nodes = board.nodes.length;
  const edges = board.edges.length;
  return {
    kind: 'local', label: 'Canvas', agent: 'tabs', private: true, sources: [],
    boardId: board.id, heading: 'Board · ' + board.title,
    text: [
      'Created “' + board.title + '” with ' + nodes + ' ' + (nodes === 1 ? 'card' : 'cards') +
        ' and ' + edges + ' ' + (edges === 1 ? 'connection' : 'connections') + '.',
      'Every card is editable on the Canvas. Use Tidy to reduce overlap, or connect cards with the arrow tool.',
      ...extra,
    ].join('\n'),
    ...(board.nodes.length <= 30 ? { boardMarkdown: boardToMarkdown(board) } : {}),
  };
}

export function boardAiAnswer(text, { previousSources = [], previousTurn = null, spaces = [] } = {}) {
  const request = boardAiRequest(text);
  if (!request) return null;
  if (request.mode === 'notes') {
    const notes = loadAnswerNotes();
    if (!notes.length) return { kind: 'local', label: 'Canvas', agent: 'tabs', private: true, sources: [],
      heading: 'No notes to map', text: 'No notes are saved on this device yet. Write a note in Notes, then ask again.' };
    const board = boardFromNotes(notes, { topic: request.topic });
    if (!board.nodes.length) return { kind: 'local', label: 'Canvas', agent: 'tabs', private: true, sources: [],
      heading: 'No notes about “' + request.topic + '”', text: 'No saved note matches that topic. Nothing was invented.' };
    return savedBoard(board, [request.topic ? 'Only notes that mention “' + request.topic + '” were used.' : 'All saved notes were used.']);
  }
  if (request.mode === 'tabs') {
    const board = boardFromTabs(spaces, { max: 36 });
    if (!board.nodes.length) return { kind: 'local', label: 'Canvas', agent: 'tabs', private: true, sources: [],
      heading: 'No open tabs to map', text: 'Open a tab or save a note, then ask again.' };
    return savedBoard(board, ['Each Space becomes a frame. Drag cards to arrange them.']);
  }
  const result = previousTurn?.result;
  const sources = previousSources?.length ? previousSources : result?.sources || [];
  const topic = clean(result?.heading || previousTurn?.question || 'Research', 90).replace(/^(?:Research|Answer|Summary)\s*·?\s*/i, '');
  if (!sources.length && !planSteps(previousTurn).length) {
    return { kind: 'local', label: 'Canvas', agent: 'tabs', private: true, sources: [],
      heading: 'Nothing to turn into a diagram', text: 'Ask for research or a plan first, then say “Turn that into a diagram”.' };
  }
  const board = boardFromSources(sources, { topic, plan: planSteps(previousTurn) });
  return savedBoard(board, ['The board uses the sources and steps from the previous answer.']);
}
