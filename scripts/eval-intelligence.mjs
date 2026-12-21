// Run the Turbo AI intelligence evaluation suite and report accuracy, speed
// and usefulness. Sources are mocked deterministically; the app code path is real.
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { performance } from 'node:perf_hooks';
import { cases } from '../evals/questions.mjs';
import { runWorkflow, chooseWorkflow } from '../src/workflows.js';
import { memoryCommandAnswer } from '../src/memory.js';

const outArg = process.argv.indexOf('--out');
const outFile = outArg > -1 ? process.argv[outArg + 1] : 'evals/last.json';
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > -1 ? new Set(process.argv[onlyArg + 1].split(',')) : null;
const verbose = process.argv.includes('--verbose');

const Store = new Map();
globalThis.localStorage = {
  getItem: key => Store.get(key) ?? null,
  setItem: (key, value) => { Store.set(key, String(value)); },
  removeItem: key => { Store.delete(key); },
  clear: () => Store.clear(),
};

const workspace = {
  spaceId: 'home', tabId: 'today', pageState: {}, recent: { study: ['chemistry', 'board'] },
  spaces: [
    { id: 'home', label: 'Home', tabs: [{ id: 'today', title: 'Orbit Today', category: 'dashboard' }] },
    { id: 'study', label: 'Study', tabs: [
      { id: 'chemistry', title: 'Chemistry notes', category: 'notes',
        text: 'Particles must collide with enough energy to react. A catalyst provides a path with lower activation energy. Temperature controls how quickly particles move. Smaller pieces increase the exposed surface area.' },
      { id: 'board', title: 'Revision board', category: 'canvas-card', text: 'Revise chapter 2',
        tasks: [{ title: 'Revise chapter 2', done: false }, { title: 'Make flashcards', done: true }] },
    ] },
    { id: 'workshop', label: 'Workshop', tabs: [
      { id: 'checklist', title: 'Project checklist', category: 'checklist', text: 'Sketch the layout' },
    ] },
  ],
};

const sources = [
  { match: ['photosynthesis'], source: { id: 'wikipedia:101', title: 'Photosynthesis', url: 'https://en.wikipedia.org/?curid=101',
    excerpt: 'Photosynthesis is the process by which green plants use sunlight to make food from carbon dioxide and water. It releases oxygen and stores energy in glucose. Chlorophyll absorbs light energy in the chloroplasts. For example, a sunflower uses photosynthesis to grow. Plants need light, water and carbon dioxide for photosynthesis.' } },
  { match: ['earth'], source: { id: 'wikipedia:102', title: 'Earth', url: 'https://en.wikipedia.org/?curid=102',
    excerpt: 'Earth is the third planet from the Sun. Earth has one natural satellite, the Moon. Earth is about 4.54 billion years old and has a mean radius of 6,371 kilometres. Earth is the largest of the four rocky planets, but Jupiter is the largest planet in the Solar System.' } },
  { match: ['mars'], source: { id: 'wikipedia:103', title: 'Mars', url: 'https://en.wikipedia.org/?curid=103',
    excerpt: 'Mars is the fourth planet from the Sun. Mars has two moons named Phobos and Deimos. Mars is about 6,779 kilometres in diameter and is called the Red Planet. The average temperature on Mars is about -63 degrees Celsius.' } },
  { match: ['jupiter'], source: { id: 'wikipedia:104', title: 'Jupiter', url: 'https://en.wikipedia.org/?curid=104',
    excerpt: 'Jupiter is the fifth planet from the Sun. Jupiter is the largest planet in the Solar System. Jupiter has 95 known moons, including Io.' } },
  { match: ['moon'], source: { id: 'wikipedia:105', title: 'Moon', url: 'https://en.wikipedia.org/?curid=105',
    excerpt: "The Moon is Earth's only natural satellite. Its surface is made of rock and dust. It is about 384,400 kilometres from Earth. The Moon is not made of cheese." } },
  { match: ['eiffel'], source: { id: 'wikipedia:106', title: 'Eiffel Tower', url: 'https://en.wikipedia.org/?curid=106',
    excerpt: 'The Eiffel Tower is a wrought-iron lattice tower in Paris. It is 330 metres (1,083 ft) tall and 125 metres (410 ft) wide at the base. The tower was completed in 1889 for the World Fair. The tower is named after the engineer Gustave Eiffel.' } },
  { match: ['burj'], source: { id: 'wikipedia:107', title: 'Burj Khalifa', url: 'https://en.wikipedia.org/?curid=107',
    excerpt: 'The Burj Khalifa is a skyscraper in Dubai. With a height of 828 metres (2,717 ft), it is the tallest building in the world. It was completed in 2010.' } },
  { match: ['black hole', 'black holes'], source: { id: 'wikipedia:108', title: 'Black hole', url: 'https://en.wikipedia.org/?curid=108',
    excerpt: 'A black hole is a region of spacetime where gravity is so strong that nothing can escape. The boundary is called the event horizon. An object falling into a black hole would be stretched and squeezed, a process called spaghettification.' } },
  { match: ['neutron star'], source: { id: 'wikipedia:109', title: 'Neutron star', url: 'https://en.wikipedia.org/?curid=109',
    excerpt: 'A neutron star is the collapsed core of a massive star. Neutron stars are very dense and small. They can spin rapidly and emit beams of radiation.' } },
  { match: ['gravity'], source: { id: 'wikipedia:110', title: 'Gravity', url: 'https://en.wikipedia.org/?curid=110',
    excerpt: 'Gravity is the force that attracts two bodies toward each other. On Earth, gravity gives objects weight. Gravity keeps the Moon in orbit around Earth. Gravity is weaker on the Moon than on Earth.' } },
  { match: ['water cycle'], source: { id: 'wikipedia:111', title: 'Water cycle', url: 'https://en.wikipedia.org/?curid=111',
    excerpt: 'The water cycle is the movement of water through evaporation, condensation, precipitation and collection. Evaporation turns liquid water into water vapour. Condensation forms clouds. Precipitation falls as rain or snow.' } },
  { match: ['cells'], source: { id: 'wikipedia:112', title: 'Cell', url: 'https://en.wikipedia.org/?curid=112',
    excerpt: 'Cells are the basic building blocks of life. Plant cells have a cell wall and chloroplasts. Animal cells have a nucleus but no cell wall.' } },
  { match: ['sky blue', 'sky'], source: { id: 'wikipedia:113', title: 'Rayleigh scattering', url: 'https://en.wikipedia.org/?curid=113',
    excerpt: 'The sky looks blue because air scatters short blue wavelengths of sunlight more than longer red wavelengths. This is called Rayleigh scattering.' } },
  { match: ['capital of france', 'france'], source: { id: 'wikipedia:114', title: 'France', url: 'https://en.wikipedia.org/?curid=114',
    excerpt: 'Paris is the capital and largest city of France. France is a country in Western Europe.' } },
  { match: ['romeo'], source: { id: 'wikipedia:115', title: 'Romeo and Juliet', url: 'https://en.wikipedia.org/?curid=115',
    excerpt: 'Romeo and Juliet is a tragedy written by William Shakespeare. It was first performed around 1597.' } },
  { match: ['iron'], source: { id: 'wikipedia:116', title: 'Iron', url: 'https://en.wikipedia.org/?curid=116',
    excerpt: 'Iron is a chemical element with symbol Fe and atomic number 26. Iron melts at about 1,538 degrees Celsius and boils at about 2,862 degrees Celsius.' } },
  { match: ['ocean'], source: { id: 'wikipedia:117', title: 'Mariana Trench', url: 'https://en.wikipedia.org/?curid=117',
    excerpt: 'The Mariana Trench is the deepest known part of the ocean. Its deepest point, Challenger Deep, is about 10,935 metres below sea level.' } },
  { match: ['great wall'], source: { id: 'wikipedia:118', title: 'Great Wall of China', url: 'https://en.wikipedia.org/?curid=118',
    excerpt: 'The Great Wall of China is a series of fortifications. It is not visible from space with the naked eye, although it can be seen under certain conditions with aids.' } },
  { match: ['population of earth', 'population of the earth'], source: { id: 'wikipedia:119', title: 'World population', url: 'https://en.wikipedia.org/?curid=119',
    excerpt: "The world population is about 8 billion people. Earth's population has grown rapidly since the 20th century." } },
  { match: ['sun'], source: { id: 'wikipedia:120', title: 'Sun', url: 'https://en.wikipedia.org/?curid=120',
    excerpt: 'The Sun is a star at the center of the Solar System. The Sun is not a planet.' } },
  { match: ['coffee'], source: { id: 'wikipedia:201', title: 'Coffee (study A)', url: 'https://en.wikipedia.org/?curid=201',
    excerpt: 'A typical cup of coffee contains about 95 mg of caffeine.' } },
  { match: ['coffee'], source: { id: 'wikipedia:202', title: 'Coffee (study B)', url: 'https://en.wikipedia.org/?curid=202',
    excerpt: 'A cup of coffee contains about 150 mg of caffeine.' } },
  { match: ['big ben'], source: { id: 'wikipedia:203', title: 'Big Ben (survey A)', url: 'https://en.wikipedia.org/?curid=203',
    excerpt: 'Big Ben is 96 metres tall.' } },
  { match: ['big ben'], source: { id: 'wikipedia:204', title: 'Big Ben (survey B)', url: 'https://en.wikipedia.org/?curid=204',
    excerpt: 'Big Ben is 100 metres tall.' } },
  { match: ['malta'], source: { id: 'wikipedia:205', title: 'Malta (census A)', url: 'https://en.wikipedia.org/?curid=205',
    excerpt: 'Malta has a population of about 500,000 people.' } },
  { match: ['malta'], source: { id: 'wikipedia:206', title: 'Malta (census B)', url: 'https://en.wikipedia.org/?curid=206',
    excerpt: 'The population of Malta is about 520,000 people.' } },
  { match: ['venus'], source: { id: 'wikipedia:121', title: 'Venus', url: 'https://en.wikipedia.org/?curid=121',
    excerpt: 'Venus is the second planet from the Sun. Venus has no moons. Venus is about 460 degrees Celsius at its surface.' } },
  { match: ['telephone'], source: { id: 'wikipedia:122', title: 'Telephone', url: 'https://en.wikipedia.org/?curid=122',
    excerpt: 'Alexander Graham Bell is credited with inventing the first practical telephone.' } },
  { match: ['osmosis'], source: { id: 'wikipedia:123', title: 'Osmosis', url: 'https://en.wikipedia.org/?curid=123',
    excerpt: 'Osmosis is the movement of water across a partially permeable membrane from high water concentration to low water concentration.' } },
  { match: ['boiling point of water'], source: { id: 'wikipedia:124', title: 'Boiling point', url: 'https://en.wikipedia.org/?curid=124',
    excerpt: 'The boiling point of water is 100 degrees Celsius at standard atmospheric pressure.' } },
  { match: ['machine learning'], source: { id: 'wikipedia:125', title: 'Machine learning', url: 'https://en.wikipedia.org/?curid=125',
    excerpt: 'Machine learning is a field of artificial intelligence that builds models from data. Machine learning systems improve with experience.' } },
  { match: ['united states', 'us president', 'president of the united states'], source: { id: 'wikipedia:126', title: 'President of the United States', url: 'https://en.wikipedia.org/?curid=126',
    excerpt: 'The president of the United States is the head of state and government. Donald Trump became president in January 2025.' } },
  { match: ['react'], source: { id: 'wikipedia:127', title: 'React (software)', url: 'https://en.wikipedia.org/?curid=127',
    excerpt: 'React is a JavaScript library for building user interfaces. It was released in 2013.' } },
];

const codeSources = [
  { match: ['center', 'div'], source: { id: 'mdn:1', title: 'CSS box alignment', url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_box_alignment',
    excerpt: 'Use flexbox or grid to center an element. For example, display: flex; justify-content: center; align-items: center.' } },
  { match: ['array.map', 'map'], source: { id: 'mdn:2', title: 'Array.prototype.map()', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map',
    excerpt: 'The map() method creates a new array populated with the results of calling a provided function on every element in the calling array.' } },
  { match: ['closure'], source: { id: 'mdn:3', title: 'Closure', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Closures',
    excerpt: 'A closure is the combination of a function bundled together with references to its surrounding state.' } },
  { match: ['fetch'], source: { id: 'mdn:4', title: 'Using the Fetch API', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch',
    excerpt: 'The Fetch API provides a JavaScript interface for making HTTP requests. const response = await fetch(url); const data = await response.json();' } },
];

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

const webResults = query => {
  const text = query.toLowerCase();
  if (/mars/.test(text)) return [{ title: 'Mars exploration mission update', url: 'https://news.ycombinator.com/item?id=2', publisher: 'Hacker News', publishedAt: '2026-12-20T09:00:00Z' }];
  if (/\bai\b|news/.test(text)) return [{ title: 'Latest AI research update', url: 'https://news.ycombinator.com/item?id=1', publisher: 'Hacker News', publishedAt: '2026-12-20T10:00:00Z' }];
  return [];
};

globalThis.fetch = async (url, options = {}) => {
  const address = String(url);
  if (address.startsWith('/api/orbit-sources')) {
    const body = JSON.parse(options.body || '{}');
    const query = String(body.query || '').toLowerCase();
    const pool = body.kind === 'code' ? codeSources : sources;
    const found = pool.filter(item => item.match.some(word => query.includes(word))).map(item => item.source);
    const lines = [...found.map(source => ({ type: 'source', source })), { type: 'done', count: found.length }];
    return new Response(lines.map(line => JSON.stringify(line)).join('\n') + '\n', { headers: { 'content-type': 'application/x-ndjson' } });
  }
  if (address.startsWith('/api/orbit-web')) {
    const params = new URL(address, 'https://orbit.test').searchParams;
    return jsonResponse({ provider: 'Hacker News', results: webResults(params.get('q') || '') });
  }
  if (address.startsWith('/api/orbit-market')) {
    return jsonResponse({ symbol: 'AAPL', currency: 'USD', exchange: 'NASDAQ', timezone: 'America/New_York', asOf: '2026-12-18',
      rows: [{ date: '2026-12-18', open: 190, high: 192, low: 189, close: 191, volume: 1000 }],
      source: { label: 'Yahoo Finance', url: 'https://finance.yahoo.com/quote/AAPL/history/' }, contextLinks: [], headlines: [] });
  }
  if (address.startsWith('/api/orbit-instant')) {
    return jsonResponse({ definition: null }, 404);
  }
  return jsonResponse({ error: 'not mocked' }, 404);
};

function usefulness(result, question) {
  if (!result || typeof result.text !== 'string' || !result.text.trim()) return 0;
  const text = result.text;
  if (result.clarify) return 0.9;
  if (result.kind === 'unavailable') return /couldn.t|can.t|cannot|no .* found|need|choose|switch|try|ask|verify|live|current/i.test(text) ? 0.4 : 0.2;
  let score = 0.35;
  if (result.sources?.length) score += 0.25;
  if (result.heading || /^#|\n[-*]\s|\n\d+\.\s/m.test(text)) score += 0.2;
  if (result.kind === 'local' || result.kind === 'digest') score += 0.1;
  if (text.length <= 900) score += 0.1;
  return Math.min(1, Math.round(score * 100) / 100);
}

function freshState() {
  Store.clear();
}

async function ask(question, previous) {
  const remembered = memoryCommandAnswer(question);
  if (remembered) return remembered;
  return runWorkflow(question, {
    workflow: chooseWorkflow(question, 'auto', workspace),
    context: workspace, previous, browse: 'auto', signal: new AbortController().signal,
  });
}

const results = [];
for (const item of cases.filter(entry => !only || only.has(entry.id))) {
  freshState();
  const started = performance.now();
  let result = null;
  let error = '';
  try {
    if (item.mode === 'workflow') {
      result = { text: chooseWorkflow(item.question, 'auto', workspace), kind: 'workflow' };
    } else {
      let previous = null;
      for (const turn of [...(item.turns || []), item.question]) {
        const answer = item.question.trim() === '' ? await runWorkflow(turn, { workflow: 'auto', context: workspace, previous, browse: 'auto', signal: new AbortController().signal }) : await ask(turn, previous);
        previous = answer ? { question: turn, result: answer } : null;
        result = answer;
      }
    }
    const pass = Boolean(await item.check(result));
    if (verbose) console.log('\n=== ' + item.id + ' | ' + item.question + ' | pass=' + pass +
      '\n' + JSON.stringify({ kind: result?.kind, coordinator: result?.coordinator?.steps?.map(step => step.kind), confidence: result?.confidence?.level, verified: result?.verified }) +
      '\n' + String(result?.text || '').slice(0, 900));
    results.push({ id: item.id, category: item.category, question: item.question, pass, usefulness: usefulness(result, item.question),
      ms: Math.round((performance.now() - started) * 100) / 100, kind: result?.kind || '', error });
  } catch (caught) {
    error = caught?.message || String(caught);
    results.push({ id: item.id, category: item.category, question: item.question, pass: false, usefulness: 0,
      ms: Math.round((performance.now() - started) * 100) / 100, kind: '', error });
  }
}

const times = results.map(item => item.ms).sort((a, b) => a - b);
const summary = {
  total: results.length,
  passed: results.filter(item => item.pass).length,
  accuracy: 0,
  averageMs: Math.round((times.reduce((sum, value) => sum + value, 0) / Math.max(1, times.length)) * 100) / 100,
  p95Ms: times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] || 0,
  usefulness: Math.round((results.reduce((sum, item) => sum + item.usefulness, 0) / Math.max(1, results.length)) * 1000) / 1000,
  categories: {},
};
summary.accuracy = Math.round((summary.passed / Math.max(1, summary.total)) * 1000) / 1000;
for (const item of results) {
  const bucket = summary.categories[item.category] || (summary.categories[item.category] = { total: 0, pass: 0 });
  bucket.total += 1;
  if (item.pass) bucket.pass += 1;
}
const report = {
  generated: new Date().toISOString(),
  summary,
  failures: results.filter(item => !item.pass).map(item => ({ id: item.id, category: item.category, question: item.question, error: item.error })),
  results,
};
await mkdir(dirname(outFile), { recursive: true });
await writeFile(outFile, JSON.stringify(report, null, 2));
console.log(JSON.stringify(summary, null, 2));
console.log(`Wrote ${outFile}`);
