// Search benchmark on a large, deterministic synthetic workspace.
// It measures the real local search engine with no network calls.
import { performance } from 'node:perf_hooks';
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { searchWorkspace, findPassage, autocomplete, loadSavedSearches, saveSearch, parseSearchQuery } from '../src/search-engine.js';
import { suggestions } from '../src/intent.js';
import { BOARD_STORE, createNode, createTask, emptyBoard } from '../src/board-system.js';
import { clearBoardSearch } from '../src/board-search.js';

const spacesList = ['home', 'study', 'workshop'];
const topics = [
  'photosynthesis', 'chlorophyll', 'reaction rates', 'activation energy', 'collision theory', 'mitochondria',
  'osmosis', 'algebra', 'geometry', 'probability', 'world history', 'plate tectonics', 'climate change',
  'binary search', 'hash table', 'machine learning', 'linear algebra', 'organic chemistry', 'cell biology',
  'essay structure', 'research methods', 'statistics', 'calculus', 'electricity', 'magnetism', 'thermodynamics',
];
const fillers = [
  'Light energy is absorbed and converted into chemical energy.',
  'The rate increases when temperature or concentration rises.',
  'A catalyst lowers the activation energy of the reaction.',
  'Small steps and clear notes help with revision and recall.',
  'The evidence comes from a careful reading and comparison of sources.',
  'This saved document explains the main idea in simple words.',
  'A short summary is useful when you return to a topic later.',
  'The diagram shows how the parts connect and depend on each other.',
  'The cell nucleus holds DNA and the membrane controls what enters the cell.',
];

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeText(random, title, sentences = 26) {
  const lines = [title + '.'];
  for (let i = 0; i < sentences; i += 1) lines.push(fillers[Math.floor(random() * fillers.length)]);
  return lines.join(' ');
}

export function buildSyntheticWorkspace() {
  const random = rng(20261221);
  const spaces = spacesList.map((id, index) => ({ id, label: id[0].toUpperCase() + id.slice(1), color: '', tabs: [] }));
  for (let i = 0; i < 900; i += 1) {
    const space = spaces[i % spaces.length];
    const topic = topics[Math.floor(random() * topics.length)];
    const kindRoll = i % 10;
    const category = kindRoll < 4 ? (i % 3 === 0 ? 'notes' : 'document') : kindRoll < 6 ? 'bookmark' : kindRoll < 8 ? 'web' : 'canvas-card';
    const title = kindRoll < 4
      ? `${topic.split(' ').map(word => word[0].toUpperCase() + word.slice(1)).join(' ')} notes ${i % 7 === 0 ? 'revised' : ''} ${i}`.trim()
      : kindRoll < 6
        ? `${topic} bookmark ${i}`
        : `${topic} article ${i}`;
    const updatedAt = Date.now() - Math.floor(random() * 400) * 86400000;
    const tags = [];
    if (i % 3 === 0) tags.push('revision');
    if (category === 'bookmark' || i % 4 === 0) tags.push('reference');
    if (topic.includes('chemistry') || topic.includes('reaction') || i % 5 === 0) tags.push('chemistry');
    space.tabs.push({
      id: 'tab-' + i, title, category, folder: topic, tags, updatedAt,
      url: category === 'bookmark' ? `https://example${i % 17}.org/${encodeURIComponent(topic)}-${i}` :
        category === 'web' ? `https://docs.example${i % 9}.org/${i}` : `orbit://${space.id}/tab-${i}`,
      searchText: kindRoll < 4 || kindRoll >= 8 ? makeText(random, title) : '', excerpt: makeText(random, title, 3),
    });
  }
  const notes = Array.from({ length: 320 }, (_, i) => {
    const topic = topics[Math.floor(random() * topics.length)];
    const title = `${topic} study note ${i}`;
    return {
      id: 'note-' + i, spaceId: spacesList[i % 3], spaceLabel: spacesList[i % 3], type: 'tab', tabId: 'note-' + i,
      title, category: 'answer-note', tags: i % 2 ? ['revision'] : ['chemistry'], folder: topic,
      updatedAt: Date.now() - Math.floor(random() * 200) * 86400000, url: 'orbit://note-' + i,
      text: makeText(random, title, 18), searchText: makeText(random, title, 18),
    };
  });
  // Add the answer notes as local spaces so benchmark content is realistic.
  notes.slice(0, 80).forEach((note, i) => spaces[i % 3].tabs.push(note));
  return { spaces, notes };
}

function seedStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  const readings = Array.from({ length: 12 }, (_, i) => ({
    url: `https://reading${i}.example.org/article-${i}`, title: `Saved reading ${i} on ${topics[i]}`,
    paragraphs: [makeText(rng(100 + i), `Saved reading ${i}`, 20)],
    savedAt: Date.now() - i * 86400000,
  }));
  store.set('orbit.saved-readings.v1', JSON.stringify(readings));
  const highlights = Array.from({ length: 240 }, (_, i) => ({
    id: 'hl-bench-' + i, url: `https://reading${i % 12}.example.org/article-${i % 12}`,
    title: `Saved reading ${i % 12} highlight ${i}`,
    quote: `${topics[i % topics.length]} matters because activation energy and reaction rates explain the change.`,
    note: i % 7 === 0 ? 'exam revision and catalyst example' : '',
    createdAt: Date.now() - (i % 60) * 86400000,
  }));
  store.set('orbit.reader-highlights.v1', JSON.stringify(highlights));
  store.set('orbit.search-frequency.v1', JSON.stringify({
    'study:tab-0': { count: 7, at: Date.now() },
    'reading:https://reading0.example.org/article-0': { count: 3, at: Date.now() },
  }));
  const exchanges = Array.from({ length: 60 }, (_, i) => ({
    id: 'chat-' + i, question: `How does ${topics[i % topics.length]} work?`,
    answer: makeText(rng(500 + i), `Chat about ${topics[i % topics.length]}`, 10), source: 'Ask Turbo AI', when: Date.now() - i * 600000,
  }));
  // Saved chats are read from the dashboard workspace turns key.
  store.set('orbit.agent-workspace.v1', JSON.stringify({
    turns: exchanges.map((item, i) => ({
      id: item.id, question: item.question, when: item.when,
      result: { kind: 'local', text: item.answer, private: false, sources: [] },
    })),
  }));
  return store;
}

const QUERIES = [
  'reaction rates', 'reaciton rates', 'photosynthsis', 'activation energy',
  'in:study is:note chemistry', 'is:bookmark reference', 'tag:revision in:workshop',
  'in:study tag:chemistry after:2026-06-01', 'before:2026-06-01 notes', 'year:2025 bookmark',
  'search my notes for activation energy from 2026', 'search my bookmarks tagged reference',
  'search saved articles about photosynthesis', 'search conversations about catalysts',
  'is:reading photosynthesis', 'is:chat mitochondria', 'site:example3.org geometry',
  'collision theory catalyst', 'osmois', 'mitochondira', 'cell nucleus membrane',
  'algebra notes revised', 'hash table', 'machine learnng', 'linear algebra',
  'organic chemistry reference', 'plate tectonic', 'thermodynamics article',
  'reaction speed', 'how quickly do reactions happen', 'leaf energy process',
  'is:highlight activation energy', 'search my highlights for catalyst',
  'quantum unicorn banana', 'in:home note energy', 'search notes about probability last year',
];

const { spaces, notes } = buildSyntheticWorkspace();
const store = seedStorage();
saveSearch('reaction rates', 'auto');
const totalTabs = spaces.reduce((sum, space) => sum + space.tabs.length, 0);
const totalChars = spaces.reduce((sum, space) => sum + space.tabs.reduce((n, tab) => n + String(tab.searchText || tab.excerpt || '').length, 0), 0);

const timings = [];
const misses = [];
const coldStart = performance.now();
const first = searchWorkspace(QUERIES[0], spaces, { limit: 10, recent: { study: ['tab-0', 'tab-3'] } });
timings.push({ query: QUERIES[0], ms: performance.now() - coldStart, results: first.results.length, cold: true });
for (const query of QUERIES) {
  const start = performance.now();
  const parsed = parseSearchQuery(query, { spaces, nl: /^search\b/i.test(query) });
  const result = searchWorkspace(query, spaces, { limit: 10, parsed, recent: { study: ['tab-0', 'tab-3'] } });
  const ms = performance.now() - start;
  timings.push({ query, ms, results: result.results.length, cold: false });
  if (!result.results.length && !/unicorn|quantum/.test(query)) misses.push(query);
}
// Exercise suggestions (the interactive search bar path) and autocomplete too.
const suggestionTimings = [];
for (const query of ['reac', 'reaction', 'in:study is:note chemistry', 'saved searches', 'search my notes for activation energy']) {
  const start = performance.now();
  suggestions(query, spaces, [{ query: 'reaction rates', workflow: 'auto' }], undefined, 'duckduckgo');
  suggestionTimings.push({ query, ms: performance.now() - start });
}
// Measure several realistic typing sequences, including the cold and warm keys.
const typingTimings = [];
for (const full of ['reaction rates', 'photosynthesis', 'in:study is:note chem']) {
  for (let length = 3; length <= full.length; length += 1) {
    const query = full.slice(0, length);
    const start = performance.now();
    suggestions(query, spaces, [{ query: 'reaction rates', workflow: 'auto' }], undefined, 'duckduckgo');
    typingTimings.push({ query, ms: performance.now() - start });
  }
}
const autoStart = performance.now();
const completed = autocomplete('reac', spaces, [{ query: 'reaction rates', workflow: 'auto' }], loadSavedSearches(), { study: ['tab-0'] });
const autocompleteMs = performance.now() - autoStart;
const passageStart = performance.now();
const passage = findPassage(spaces[1].tabs[0].searchText || spaces[1].tabs[0].excerpt, 'activation energy');
const passageMs = performance.now() - passageStart;

// Exercise the same queries with and without reusing the parsed records.
// Alternate order and check each result so time cannot improve by dropping hits.
function canvasTyping() {
  const board = emptyBoard({ title: 'Summer reading research' });
  board.nodes = Array.from({ length: 600 }, (_, i) => createNode(i % 4 ? 'sticky' : 'task', {
    title: 'Daily meeting ' + i,
    text: 'New chapter on gardens and water conservation patterns, with supporting references in the appendix. '.repeat(15) + i,
    tasks: i % 4 ? [] : Array.from({ length: 8 }, (_, j) => createTask({ title: 'Write a summary of chapter ' + i + ' on page ' + (i * 8 + j) })),
  }));
  const raw = JSON.stringify({ version: 1, activeId: board.id, boards: [board] });
  store.set(BOARD_STORE, raw);
  const report = { cards: board.nodes.length, bytes: Buffer.byteLength(raw) };
  for (const [kind, term] of [['card', 'conservation'], ['task', 'summary']]) {
    const times = { reparse: [], reuse: [] };
    const expected = new Map();
    for (let trial = 0; trial < 4; trial++) {
      for (const mode of trial % 2 ? ['reuse', 'reparse'] : ['reparse', 'reuse']) {
        clearBoardSearch();
        for (let i = 0; i <= term.length; i++) {
          const query = 'is:' + kind + ' ' + term.slice(0, i);
          if (mode === 'reparse') clearBoardSearch();
          const start = performance.now();
          const matches = suggestions(query, [], []).groups.flatMap(group => group.items);
          times[mode].push(performance.now() - start);
          const ids = matches.map(item => item.taskId || item.nodeId).join(',');
          if (!ids || (expected.has(query) && ids !== expected.get(query))) misses.push(query);
          expected.set(query, ids);
        }
      }
    }
    report[kind] = Object.fromEntries(Object.entries(times).map(([mode, rows]) => {
      rows.sort((a, b) => a - b);
      const p = fraction => Number(rows[Math.floor(rows.length * fraction)].toFixed(2));
      return [mode, { samples: rows.length, medianMs: p(.5), p95Ms: p(.95) }];
    }));
  }
  clearBoardSearch();
  store.delete(BOARD_STORE);
  return report;
}

const warm = timings.filter(item => !item.cold).map(item => item.ms).sort((a, b) => a - b);
const summary = {
  canvas: canvasTyping(),
  workspace: {
    spaces: spaces.length, tabs: totalTabs, notesInInput: notes.length,
    savedReadings: 12, savedChats: 60, highlights: 240, textCharacters: totalChars,
  },
  queries: QUERIES.length,
  coldFirstQueryMs: Number(timings[0].ms.toFixed(2)),
  averageMs: Number((warm.reduce((sum, value) => sum + value, 0) / warm.length).toFixed(2)),
  medianMs: Number(warm[Math.floor(warm.length / 2)].toFixed(2)),
  p95Ms: Number(warm[Math.min(warm.length - 1, Math.floor(warm.length * 0.95))].toFixed(2)),
  slowestMs: Number(warm.at(-1).toFixed(2)),
  suggestionAverageMs: Number((suggestionTimings.reduce((sum, item) => sum + item.ms, 0) / suggestionTimings.length).toFixed(2)),
  suggestionP95Ms: Number(suggestionTimings.map(item => item.ms).sort((a, b) => a - b).at(-1).toFixed(2)),
  typingAverageMs: Number((typingTimings.reduce((sum, item) => sum + item.ms, 0) / typingTimings.length).toFixed(2)),
  typingP95Ms: Number(typingTimings.map(item => item.ms).sort((a, b) => a - b)[Math.min(typingTimings.length - 1, Math.floor(typingTimings.length * 0.95))].toFixed(2)),
  typingSlowestMs: Number(Math.max(...typingTimings.map(item => item.ms)).toFixed(2)),
  autocompleteMs: Number(autocompleteMs.toFixed(2)),
  passageMs: Number(passageMs.toFixed(2)),
  misses,
  checks: { firstResult: first.results[0]?.title || '', completed: completed.map(item => item.title), passageQuote: passage?.quote || '' },
  timings: timings.map(item => ({ query: item.query, ms: Number(item.ms.toFixed(2)), results: item.results })),
  suggestionTimings: suggestionTimings.map(item => ({ query: item.query, ms: Number(item.ms.toFixed(2)) })),
  typingTimings: typingTimings.map(item => ({ query: item.query, ms: Number(item.ms.toFixed(2)) })),
  generatedAt: new Date().toISOString(),
};

if (misses.length) {
  console.error('Unexpected misses:', misses);
  process.exitCode = 1;
}
const out = process.argv.indexOf('--out');
const output = resolve(out < 0 ? 'evals/search-benchmark.json' : process.argv[out + 1]);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ ...summary, timings: undefined, suggestionTimings: undefined }, null, 2));
