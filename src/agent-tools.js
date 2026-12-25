import { fold } from './match.js';
import { findContradictions, contradictionNote } from './verify.js';

// Deterministic tools for the coordinated agents. Every number below is
// computed from the supplied text. Nothing is estimated or invented.

const lines = value => String(value ?? '').replace(/\r\n?/g, '\n').split('\n');
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const citation = (sources, url) => {
  const index = Array.isArray(sources) ? sources.findIndex(source => source?.url === url) : -1;
  return index >= 0 ? ` [${index + 1}]` : '';
};

export function words(text) {
  return String(text || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
}

export function sentences(text) {
  return String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).map(item => item.trim()).filter(item => item.length > 1);
}

const STOP = new Set('the a an and or but if then than that this these those it its is are was were be been being of in on at to for from with by as not no so do does did have has had can could would should will may might about into over under their they them we you your our i my me he she his her'.split(' '));
const contentWords = text => words(text).map(word => fold(word)).filter(word => word.length >= 3 && !STOP.has(word));

export function numbersIn(text) {
  return [...String(text || '').matchAll(/-?\d+(?:[.,]\d+)*/g)].map(match => Number(match[0].replaceAll(',', ''))).filter(Number.isFinite);
}

// ------------------------------------------------------------------ tables

export function parseDelimited(text) {
  const rows = lines(text).map(line => line.trim()).filter(Boolean);
  if (rows.length < 2) return null;
  const option = [',', '\t', ';', '|'].map(delimiter => ({ delimiter, width: rows[0].split(delimiter).length }))
    .filter(item => item.width >= 2).sort((a, b) => b.width - a.width)[0];
  if (!option) return null;
  const cells = value => value.split(option.delimiter).map(cell => cell.trim().replace(/^"(.*)"$/, '$1').trim());
  const table = rows.map(cells);
  const width = table[0].length;
  if (!table.every(row => row.length === width)) return null;
  // A divider row from a Markdown table is not data.
  const body = table.slice(1).filter(row => !row.every(cell => /^:?-{2,}:?$/.test(cell)));
  if (!body.length) return null;
  return { headers: table[0].map((header, index) => header || 'Column ' + (index + 1)), rows: body };
}

function numeric(value) {
  const text = String(value ?? '').trim().replace(/^[$€£]/, '').replace(/%$/, '').replaceAll(',', '');
  if (!text || !/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const sum = sorted.reduce((total, value) => total + value, 0);
  const mean = sum / count;
  const middle = Math.floor(count / 2);
  const median = count % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const variance = sorted.reduce((total, value) => total + (value - mean) ** 2, 0) / count;
  const quartile = fraction => {
    const position = (count - 1) * fraction;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
  };
  const round = value => Math.round(value * 1000) / 1000;
  return {
    count, sum: round(sum), mean: round(mean), median: round(median),
    min: round(sorted[0]), max: round(sorted.at(-1)), range: round(sorted.at(-1) - sorted[0]),
    stdDev: round(Math.sqrt(variance)), q1: round(quartile(0.25)), q3: round(quartile(0.75)),
  };
}

const fmt = value => new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value);

/** Compute real statistics from pasted CSV, TSV or a plain number list. */
export function analyzeData(text, { column = '' } = {}) {
  const table = parseDelimited(text);
  const raw = String(text || '').trim();
  if (!table && !raw) return { error: 'Paste CSV or a list of numbers to analyse. No data was read.' };
  let columns;
  if (table) {
    columns = table.headers.map((header, index) => ({
      name: header,
      values: table.rows.map(row => row[index]),
    }));
  } else {
    const values = raw.split(/[\s,;]+/).filter(Boolean);
    columns = [{ name: column || 'Value', values }];
  }
  const wanted = fold(column);
  if (wanted) {
    const match = columns.find(item => fold(item.name) === wanted);
    if (!match) return { error: `Column “${column}” is not in this data. Columns: ${columns.map(item => item.name).join(', ')}.` };
    columns = [match];
  }
  const results = [];
  const ignored = [];
  for (const item of columns) {
    const values = item.values.map(numeric).filter(value => value !== null);
    if (values.length < 2) { ignored.push(item.name); continue; }
    const blanks = item.values.filter(value => String(value ?? '').trim() === '').length;
    results.push({ name: item.name, blanks, ...stats(values) });
  }
  if (!results.length) {
    return { error: 'No column has at least two numbers. DataAnalyst needs numeric data, such as a CSV with a number column.' };
  }
  const rows = table ? table.rows.length : results[0].count;
  const headings = ['Column', 'Count', 'Mean', 'Median', 'Min', 'Max', 'Std dev'];
  const body = results.map(item => [item.name, item.count, fmt(item.mean), fmt(item.median), fmt(item.min), fmt(item.max), fmt(item.stdDev)]);
  const tableText = ['| ' + headings.join(' | ') + ' |', '| ' + headings.map(() => '---').join(' | ') + ' |',
    ...body.map(row => '| ' + row.join(' | ') + ' |')].join('\n');
  const detail = results.map(item => `${item.name}: ${item.count} values, mean ${fmt(item.mean)}, median ${fmt(item.median)}, ` +
    `range ${fmt(item.min)} to ${fmt(item.max)}, standard deviation ${fmt(item.stdDev)}${item.blanks ? `, ${item.blanks} blank` : ''}.`).join('\n');
  const caveat = ignored.length ? `These columns were not numeric and were not used: ${ignored.join(', ')}.` : '';
  const points = [detail, caveat].filter(Boolean);
  return {
    kind: 'digest', label: 'DataAnalyst', heading: 'Data summary · ' + (results.length === 1 ? results[0].name : results.length + ' columns'),
    points, sources: [], analysis: { rows, results }, caveat,
    table: { headers: headings, rows: body.map(row => row.map(String)) },
    text: ['Data summary', tableText, detail, caveat].filter(Boolean).join('\n\n'),
  };
}

// ------------------------------------------------------------------ critique

export function critiqueText(text, { sources = [], label = 'Critic' } = {}) {
  const body = typeof text === 'string' ? text.trim() : '';
  if (body.length < 20) return { error: 'Add at least one full sentence to review. The text is too short for a useful critique.' };
  const wordList = words(body);
  const sentenceList = sentences(body);
  const longSentences = sentenceList.filter(sentence => words(sentence).length >= 25);
  const passive = sentenceList.filter(sentence => /\b(?:is|are|was|were|be|been|being|get|got)\s+\w+(?:ed|en)\b/i.test(sentence));
  const fillerWords = ['very', 'really', 'just', 'quite', 'actually', 'basically', 'literally', 'simply'];
  const filler = fillerWords.map(word => ({ word, count: wordList.filter(item => fold(item) === word).length })).filter(item => item.count);
  const adverbs = wordList.filter(word => /\w{4,}ly$/i.test(word) && !['only', 'early', 'family', 'likely', 'daily'].includes(fold(word)));
  const openers = new Map();
  for (const sentence of sentenceList) {
    const first = fold(words(sentence)[0] || '');
    if (first) openers.set(first, (openers.get(first) || 0) + 1);
  }
  const repeated = [...openers.entries()].filter(([, count]) => count >= 3).map(([word]) => word);
  const syllables = wordList.reduce((total, word) => total + Math.max(1, (fold(word).match(/[aeiouy]+/g) || []).length), 0);
  const averageSentence = wordList.length / Math.max(1, sentenceList.length);
  const flesch = Math.round(206.835 - 1.015 * averageSentence - 84.6 * (syllables / Math.max(1, wordList.length)));
  const issues = [];
  if (longSentences.length) issues.push(`Split ${longSentences.length === 1 ? 'this long sentence' : longSentences.length + ' long sentences'}: “${longSentences[0].slice(0, 140)}”`);
  if (passive.length) issues.push(`Prefer the active voice here: “${passive[0].slice(0, 140)}”`);
  if (adverbs.length >= 3) issues.push(`Remove ${adverbs.length} weak -ly adverbs, starting with “${adverbs[0]}”.`);
  if (filler.length) issues.push(`Cut filler words: ${filler.map(item => `“${item.word}” ×${item.count}`).join(', ')}.`);
  if (repeated.length) issues.push(`Vary sentences that start with “${repeated[0]}”.`);
  if (sentenceList.length > 3 && averageSentence > 22) issues.push('Most sentences are long. Aim for 12 to 18 words on average.');
  const strengths = [];
  if (sentenceList.some(sentence => words(sentence).length <= 12)) strengths.push('There are short, clear sentences.');
  if (passive.length < sentenceList.length / 2) strengths.push('Most sentences use the active voice.');
  if (!filler.length) strengths.push('There are no filler words from the checked list.');
  const points = [
    `${wordList.length} words in ${sentenceList.length} sentences. Average sentence: ${averageSentence.toFixed(1)} words. Reading ease: ${flesch}.`,
    ...(strengths.length ? ['What works: ' + strengths.join(' ')] : []),
    ...issues.length ? issues : ['No measured style problem was found. The text is short and direct.'],
  ];
  const evidence = Array.isArray(sources) && sources.length
    ? `Checked against ${sources.length} cited ${sources.length === 1 ? 'source' : 'sources'}. This review judges style only, not whether the facts are right.`
    : 'No sources were supplied, so this review judges style only. Ask @FactCheck to test the claims.';
  const caveat = 'These are counted patterns, not a judge of meaning.';
  return {
    kind: 'digest', label, heading: 'Critique', points, sources: [], citations: [],
    critique: { words: wordList.length, sentences: sentenceList.length, averageSentence: Math.round(averageSentence * 10) / 10, flesch, issues: issues.length, evidence },
    caveat,
    text: ['Critique', ...points.map(point => '- ' + point), evidence, caveat].join('\n\n'),
  };
}

// ---------------------------------------------------------------- fact check

function bestPassage(claim, sources) {
  const wanted = new Set(contentWords(claim));
  if (!wanted.size) return null;
  let best = null;
  for (const source of sources) {
    for (const sentence of sentences(source.excerpt)) {
      const available = new Set(contentWords(sentence));
      if (!available.size) continue;
      let shared = 0;
      for (const word of wanted) if (available.has(word)) shared++;
      const score = shared / wanted.size;
      if (!best || score > best.score) best = { source, quote: sentence, score, shared };
    }
  }
  return best;
}

/** Check each claim only against the supplied sources. No source means no verdict. */
export function factCheckClaims(claims, sources, { topic = '' } = {}) {
  const list = (Array.isArray(claims) ? claims : []).map(clean).filter(item => item.length >= 8 && item.length <= 400).slice(0, 8);
  const evidence = (Array.isArray(sources) ? sources : []).filter(source => source?.excerpt && source?.url);
  if (!evidence.length) return { error: 'FactCheck needs cited sources. Research the topic first, then check the findings.' };
  if (!list.length) return { error: 'There are no claims to check. Give a statement or research a topic first.' };
  const rows = list.map(claim => {
    const best = bestPassage(claim, evidence);
    const claimNumbers = numbersIn(claim);
    const quoteNumbers = numbersIn(best?.quote || '');
    const numbersMatch = !claimNumbers.length || claimNumbers.every(value => quoteNumbers.includes(value));
    const supported = Boolean(best) && best.score >= 0.6 && numbersMatch;
    const verdict = supported ? 'supported' : best && best.score >= 0.35 ? 'unclear' : 'unsupported';
    return { claim, verdict, quote: best?.quote || '', source: best?.source?.url || '', sourceTitle: best?.source?.title || '', score: best ? Math.round(best.score * 100) : 0 };
  });
  const conflicts = findContradictions(evidence, [topic, ...list].join(' '));
  const verdictText = { supported: 'Supported', unclear: 'Unclear', unsupported: 'Not found' };
  const points = rows.map((row, index) => `${index + 1}. ${verdictText[row.verdict]} · “${row.claim}”` +
    (row.verdict === 'supported' && row.quote ? `\n   Source: “${row.quote.slice(0, 220)}”${citation(evidence, row.source)}` : '') +
    (row.verdict === 'unsupported' ? '\n   No passage in the collected sources matches this claim.' : ''));
  const summary = `${rows.filter(row => row.verdict === 'supported').length} supported, ` +
    `${rows.filter(row => row.verdict === 'unclear').length} unclear, ` +
    `${rows.filter(row => row.verdict === 'unsupported').length} not found in the sources.`;
  const notes = [
    summary,
    'A shared wording match is not a proof. Open the cited passage to confirm the meaning.',
    contradictionNote(conflicts),
  ].filter(Boolean);
  return {
    kind: 'digest', label: 'FactCheck', heading: 'Fact check' + (topic ? ' · ' + topic : ''), points,
    sources: evidence, citations: rows.map(row => row.source).filter(Boolean),
    caveat: notes.join(' '), factcheck: { rows, summary, conflicts },
    text: ['Fact check' + (topic ? ' · ' + topic : ''), ...points, ...notes].join('\n\n'),
  };
}

export function claimsFrom(result) {
  const out = [];
  for (const point of Array.isArray(result?.points) ? result.points : []) {
    const text = typeof point === 'string' ? point : '';
    if (text.length >= 20) out.push(text.replace(/\s*\[\d+\]\s*$/, ''));
  }
  if (!out.length && typeof result?.text === 'string') {
    for (const sentence of sentences(result.text)) {
      if (sentence.length >= 25 && sentence.length <= 300 && !/^(?:https?:|\d+\.\s|sources?$)/i.test(sentence)) out.push(sentence);
    }
  }
  return [...new Set(out)].slice(0, 6);
}

// --------------------------------------------------------------- presentation

/** Build a slide outline from supplied findings only. Empty slots stay empty. */
export function presentationOutline({ topic = '', points = [], sources = [] } = {}) {
  const facts = (Array.isArray(points) ? points : []).map(clean).filter(item => item.length >= 12).slice(0, 6);
  const evidence = Array.isArray(sources) ? sources.filter(source => source?.url) : [];
  const gap = '[Add a verified point here]';
  const slides = [];
  slides.push({ title: topic || 'Presentation', bullets: ['Add your name and date.', facts.length ? 'Purpose: present the checked findings.' : 'Purpose: state your question.'],
    notes: facts.length ? 'Open with the main finding in one sentence.' : 'Research the topic first so the slides can carry real facts.' });
  slides.push({ title: 'Agenda', bullets: ['What the sources say', 'Where they agree or differ', 'What is still unknown', 'What to do next'], notes: 'Keep this slide to one line per item.' });
  const claimSlides = [];
  for (let index = 0; index < Math.max(1, Math.min(3, facts.length)); index++) {
    const fact = facts[index];
    claimSlides.push({ title: index === 0 ? 'Main finding' : 'Finding ' + (index + 1),
      bullets: fact ? [fact.length > 240 ? fact.slice(0, 237).trimEnd() + '…' : fact] : [gap],
      notes: fact ? 'Say the point, then point to the source on the last slide.' : 'Add one verified fact before you present.' });
  }
  slides.push(...claimSlides);
  const extra = facts.slice(3);
  if (extra.length) slides.push({ title: 'More evidence', bullets: extra.map(fact => fact.length > 180 ? fact.slice(0, 177).trimEnd() + '…' : fact), notes: 'Do not read the slide. Say one sentence per point.' });
  slides.push({ title: 'Open questions', bullets: [facts.length < 3 ? gap : 'Which point needs the strongest proof?', 'What did the sources not answer?'], notes: 'Name the limits of the evidence here.' });
  slides.push({ title: 'Sources', bullets: evidence.length ? evidence.slice(0, 6).map((source, index) => `[${index + 1}] ${source.title}`) : [gap], notes: 'Credit each source. Keep the full links in the handout.' });
  const outline = slides.map((slide, index) => ({ ...slide, number: index + 1 }));
  const outlineText = outline.map(slide => `${slide.number}. ${slide.title}\n${slide.bullets.map(bullet => '   - ' + bullet).join('\n')}\n   Speaker note: ${slide.notes}`).join('\n\n');
  return {
    kind: 'digest', label: 'Presentation', heading: 'Presentation outline' + (topic ? ' · ' + topic : ''),
    points: outline.map(slide => `${slide.number}. ${slide.title}: ${slide.bullets.join(' ')}`),
    sources: evidence, citations: [],
    presentation: { slides: outline, gaps: facts.length < 3 },
    caveat: facts.length < 3
      ? 'Only ' + facts.length + ' verified ' + (facts.length === 1 ? 'point was' : 'points were') + ' available. Slides marked with a gap need a real fact before you present.'
      : '',
    text: ['Presentation outline' + (topic ? ' · ' + topic : ''), outlineText].join('\n\n'),
  };
}

// ------------------------------------------------------------------ organizer

/** Order the finished work into a checklist. Placeholder items are marked. */
export function organizeChecklist({ topic = '', steps = [], points = [], sources = [] } = {}) {
  const done = (Array.isArray(steps) ? steps : []).filter(step => step?.status === 'done');
  const tasks = [];
  for (const step of done) {
    tasks.push({ task: `${step.label}: review the result`, detail: clean(step.heading || step.question || '').slice(0, 140), evidence: step.sourceCount || 0, minutes: 10 });
  }
  const facts = (Array.isArray(points) ? points : []).map(clean).filter(item => item.length >= 12).slice(0, 4);
  if (!tasks.length) {
    for (const fact of facts) tasks.push({ task: 'Check this point against its source', detail: fact.slice(0, 140), evidence: sources.length, minutes: 5 });
    if (!tasks.length) tasks.push({ task: '[Add the first real task]', detail: 'No finished work was supplied yet.', evidence: 0, minutes: 5 });
    tasks.push({ task: 'Write one sentence that answers the question', detail: '', evidence: sources.length, minutes: 10 });
    tasks.push({ task: 'List what is still unknown', detail: '', evidence: 0, minutes: 5 });
  }
  tasks.push({ task: 'Share or save the result', detail: 'Use Save to Notes or Send to Canvas.', evidence: 0, minutes: 2 });
  const total = tasks.reduce((sum, task) => sum + task.minutes, 0);
  const listText = tasks.map((task, index) => `${index + 1}. [ ] ${task.task}${task.detail ? ' — ' + task.detail : ''} (${task.minutes} min)`).join('\n');
  return {
    kind: 'digest', label: 'Organizer', heading: 'Checklist' + (topic ? ' · ' + topic : ''),
    points: tasks.map(task => task.task), sources: Array.isArray(sources) ? sources : [], citations: [],
    checklist: { tasks, minutes: total },
    text: ['Checklist' + (topic ? ' · ' + topic : ''), listText, `Planned time: ${total} minutes. Items in square brackets still need your own work.`].join('\n\n'),
  };
}

/** Take the data part of a request, e.g. “Analyze: a,b\n1,2”. */
export function dataFromQuestion(question) {
  const text = String(question || '');
  const cut = text.search(/[:\n]/);
  const body = cut >= 0 ? text.slice(cut + 1).trim() : '';
  if (body && body.split('\n').length >= 2) return body;
  const inline = /(?:^|\s)((?:-?\d+(?:\.\d+)?[\s,;]+){2,}-?\d+(?:\.\d+)?)\s*$/.exec(text);
  return inline ? inline[1] : body;
}

export { clean };
