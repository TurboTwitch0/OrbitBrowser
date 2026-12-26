import { lengthFromPassage } from './measurement-evidence.js';
import { fold, matchScore } from './match.js';
import { keywords, rankPassages, subjectStrength } from './passages.js';
import { comparisonSource, digest } from './evidence.js';

// Follow-up reasoning over cited public sources. Every statement comes from a
// passage that was already retrieved, so the answer stays verifiable.

const numberWords = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, thousand: 1000, million: 1e6, billion: 1e9,
};
const quantityPattern = new RegExp(
  String.raw`(-?\d[\d,]*(?:\.\d+)?(?:\s*(?:thousand|million|billion))?|\b(?:${Object.keys(numberWords).join('|')})\b)`,
  'gi',
);
const dimensions = [
  [/\b(?:tall|taller|tallest|shorter|high|higher|highest|height)\b/i, 'height'],
  [/\b(?:wide|wider|widest|width|broad|broader|breadth|diameter)\b/i, 'width'],
  [/\b(?:old|older|oldest|younger|age)\b/i, 'age'],
  [/\b(?:long|longer|longest|length)\b/i, 'length'],
  [/\b(?:deep|deeper|deepest|depth)\b/i, 'depth'],
  [/\b(?:fast|faster|fastest|speed|quick|quicker)\b/i, 'speed'],
  [/\b(?:big|bigger|biggest|large|larger|largest|smaller|size)\b/i, 'size'],
  [/\b(?:mass|massive|heavy|heavier|heaviest|lighter|weight)\b/i, 'mass'],
  [/\b(?:far|farther|further|furthest|distance)\b/i, 'distance'],
];
const dimensionFor = attribute => dimensions.find(([pattern]) => pattern.test(attribute))?.[1];
const focusFor = attribute => {
  const found = dimensions.find(([pattern]) => pattern.test(attribute))?.[1];
  switch (found) {
    case 'height': return 'How tall is it?';
    case 'width': return 'How wide is it?';
    case 'age': return 'How old is it?';
    case 'length': return 'How long is it?';
    case 'depth': return 'How deep is it?';
    case 'speed': return 'How fast is it?';
    case 'distance': return 'How far is it?';
    case 'size': return 'What is its diameter?';
    case 'mass': return 'How heavy is it?';
    default: return null;
  }
};

// Convert common units to a common scale so numbers with different units
// can still be compared without inventing a conversion.
function numberFrom(token) {
  if (!token) return NaN;
  const clean = token.toLowerCase().trim();
  if (/^-?\d/.test(clean)) {
    const parts = clean.split(/\s+/);
    const base = Number(parts[0].replaceAll(',', ''));
    const scale = numberWords[parts[1]] ?? 1;
    return base * scale;
  }
  return numberWords[clean] ?? NaN;
}

function firstQuantity(quote, targets) {
  const text = String(quote || '');
  const matches = [...text.matchAll(quantityPattern)]
    .map(match => ({ token: match[0], value: numberFrom(match[0]), index: match.index }));
  const valid = matches.filter(match => Number.isFinite(match.value));
  if (!valid.length) return null;
  if (!targets?.length) return valid[0];
  // Require the actual count noun, never an unrelated year or population.
  for (const match of valid) {
    const after = text.slice(match.index + match.token.length, match.index + match.token.length + 52)
      .split(/[,;.!?]|\band\b|\d/)[0];
    const nouns = keywords(after.replace(/\bnatural satellites?\b/ig, 'moons'));
    if (targets.some(word => nouns.includes(word))) return match;
  }
  return null;
}

const standardUnits = [
  ['age', /^years?\b|^yrs?\b/i, 1, 'years'], ['age', /^centur(?:y|ies)\b/i, 100, 'years'],
  ['speed', /^(?:km\/h|kph|kilomet(?:er|re)s? per hour)\b/i, 1, 'km/h'],
  ['speed', /^(?:mi\/h|mph|miles? per hour)\b/i, 1.609344, 'km/h'],
  ['speed', /^(?:m\/s|met(?:er|re)s? per second)\b/i, 3.6, 'km/h'],
  ['mass', /^(?:kg|kilograms?)\b/i, 1, 'kg'], ['mass', /^(?:g|grams?)\b/i, 0.001, 'kg'],
  ['mass', /^(?:lb|lbs|pounds?)\b/i, 0.45359237, 'kg'],
];

function measurementValue(quote, attribute) {
  const text = String(quote || '').replaceAll('§', '');
  const dimension = dimensionFor(attribute);
  const length = lengthFromPassage(text, dimension);
  if (length) return length;
  for (const amount of text.matchAll(quantityPattern)) {
    const raw = numberFrom(amount[0]);
    if (!Number.isFinite(raw)) continue;
    const after = text.slice(amount.index + amount[0].length).trimStart();
    const unit = standardUnits.find(([family, pattern]) => dimension === family && pattern.test(after));
    if (unit) return { value: raw * unit[2], unit: unit[3], display: amount[0] + ' ' + after.match(unit[1])[0], score: 3 };
  }
  return null;
}

export function comparisonState(result) {
  if (!result || !Array.isArray(result.sources)) return null;
  if (result.comparison?.entries?.length >= 2) {
    const entries = result.comparison.entries;
    const matching = entries.map(row => result.sources.find(item => item.url === row.url));
    if (matching.every(item => item?.excerpt)) return { titles: entries.map(row => row.title), sources: matching };
  }
  if (!Array.isArray(result.pointTitles)) return null;
  const { pointTitles, sources } = result;
  if (pointTitles.length < 2 || pointTitles.length !== sources.length) return null;
  if (sources.some(source => !source?.url || typeof source.excerpt !== 'string')) return null;
  return { titles: pointTitles, sources };
}

function sourceDoc(title, source) {
  return { title, text: source.excerpt || '', source };
}

async function evidenceFor(state, attribute, { readMore }) {
  const focus = focusFor(attribute) || ('What is the ' + attribute.replace(/[?.!]+$/, '') + ' of it?');
  const countQuestion = !focusFor(attribute);
  const targets = countQuestion ? keywords(attribute) : [];
  const rows = [];
  for (let index = 0; index < state.titles.length; index++) {
    const title = state.titles[index];
    let source = state.sources[index];
    const find = candidate => {
      const question = countQuestion ? `How many ${attribute.replace(/[?.!]+$/, '')} does it have?` : focus;
      const document = sourceDoc(title, candidate);
      // The same subject check applies to fallback measurements. Units and
      // dimensions alone can match a completely different object on the page.
      const rows = rankPassages([document], question)
        .filter(row => subjectStrength(document, row.quote, row.index, dimensionFor(attribute) === 'speed'))
        .filter(row => /[.!?][”’"')\]]*$/.test(row.quote));
      const direct = rows.filter(row => row.direct);
      const measuredDirect = direct.find(row => countQuestion ? firstQuantity(row.quote, targets) : measurementValue(row.quote, attribute));
      if (measuredDirect) return measuredDirect;
      const measured = rows.find(row => {
        if (countQuestion) return firstQuantity(row.quote, targets);
        const value = measurementValue(row.quote, attribute);
        return value && value.score >= 2;
      });
      if (measured) return measured;
      if (dimensionFor(attribute) === 'size') {
        const quote = String(candidate.excerpt || '').split(/(?<=[.!?])\s+/).find((text, index) =>
          subjectStrength(document, text, index) && /\b(?:radius|diameter)\b/i.test(text) && /[.!?]$/.test(text) && measurementValue(text, attribute));
        if (quote) return { quote };
      }
      return null;
    };
    let row = find(source);
    if (!row && readMore && !source.expanded) {
      try {
        const expanded = await readMore(source);
        if (expanded) {
          source = expanded;
          row = find(expanded);
        }
      } catch { /* Keep the original source if expansion fails. */ }
    }
    if (!row) {
      rows.push({ title, source, missing: true });
      continue;
    }
    const quantity = countQuestion
      ? firstQuantity(row.quote, targets)
      : measurementValue(row.quote, attribute);
    rows.push({
      title, source, quote: row.quote, unit: quantity?.unit || '', display: quantity?.display || '',
      value: quantity?.value, missing: !quantity || !Number.isFinite(quantity.value),
    });
  }
  return { attribute, focus, countQuestion, rows };
}

function numeric(value) {
  if (!Number.isFinite(value)) return null;
  return value;
}

function describe(entry) {
  return entry.quote ? '“' + entry.quote + '”' : 'No verified passage';
}

// Normalizing e.g. 12 in and 0.3048 m can introduce a floating-point rounding error.
const equivalent = (a, b) => Math.abs(a - b) <= Number.EPSILON * 4 * Math.max(Math.abs(a), Math.abs(b));

function compareEvidence(evidence, question, label) {
  const { attribute, rows } = evidence;
  const dim = dimensionFor(attribute);
  const noun = dim === 'size' ? 'diameter' : dim || attribute.replace(/[?.!]+$/, '').trim();
  const lower = /\b(?:smaller|shorter|younger|lighter|closer|fewer|less|fewest)\b/i.test(question);
  const found = rows.filter(row => !row.missing);
  if (found.length < 2) {
    const missing = rows.filter(row => row.missing).map(row => row.title);
    const sources = rows.filter(row => !row.missing).map(row => row.source);
    return {
      ...digest(label, 'Comparing ' + noun, found.map(row => describe(row)), sources, {
        query: question, agent: 'browser', citations: found.map(row => row.source.url),
        caveat: found.length
          ? 'I couldn’t verify the ' + noun + ' for ' + missing.join(' and ') + ' from the available passages. Open the sources to check.'
          : 'I couldn’t verify the ' + noun + ' from these sources. Open an article to check.',
      }),
    };
  }
  const sorted = [...found].sort((a, b) => (lower ? -1 : 1) * (numeric(b.value) - numeric(a.value)));
  const best = sorted[0];
  const tied = sorted.filter(row => equivalent(row.value, best.value));
  const units = isCountNoun(noun);
  const singular = word => word.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
  const displayFor = row => {
    if (row.display) return row.display;
    if (!units) return String(row.value);
    return row.value + ' ' + (Math.abs(row.value) === 1 ? singular(noun) : noun);
  };
  let summary;
  if (tied.length > 1) {
    summary = `${tied.map(row => row.title).join(' and ')} have the same ${noun}`
      + (units ? ` (${displayFor(best)} each).` : '.');
  } else {
    const runner = sorted[1];
    summary = units
      ? `${best.title} has ${lower ? 'fewer' : 'more'} ${noun}: ${displayFor(best)}, compared with ${displayFor(runner)} for ${runner.title}.`
      : `${best.title} has the ${lower ? 'smaller' : 'larger'} ${noun}: ${displayFor(best)}, compared with ${displayFor(runner)} for ${runner.title}.`;
  }
  const sources = sorted.map(row => row.source);
  const points = [
    summary,
    ...sorted.map(row => `${row.title}: ${describe(row)}`),
  ];
  // Each source follows its own quotation, even when rows are reordered.
  const citations = [best.source.url, ...sorted.map(row => row.source.url)];
  const result = digest(label, units ? 'Which has ' + (lower ? 'fewer ' : 'more ') + noun + '?' : 'Comparing ' + noun, points, sources, {
    query: question, agent: 'browser', citations, citationQuotes: [null, ...sorted.map(row => row.quote)],
    comparison: {
      attribute: noun, entries: sorted.map(row => ({
        title: row.title, value: row.value, display: displayFor(row), unit: row.unit, url: row.source.url, quote: row.quote,
      })),
    },
  });
  result.points = points;
  result.summary = summary;
  // Keep the source order aligned for later "Show your sources" and table requests.
  result.sources = sorted.map(row => row.source);
  result.comparison.titles = sorted.map(row => row.title);
  return result;
}

function isCountNoun(noun) {
  return !focusFor(noun) && !/\b(?:km|mi|m|ft|kg|lb|year|metre|meter|mile|foot|feet|degree|second|minute|hour|dollar|euro|percent|population|area|volume)\b/i.test(noun);
}

function differenceAnswer(last, question, label) {
  const comparison = last.comparison;
  if (!comparison?.entries || comparison.entries.length < 2) return null;
  const sorted = [...comparison.entries].filter(entry => Number.isFinite(entry.value)).sort((a, b) => b.value - a.value);
  if (sorted.length < 2) return null;
  const [best, runner] = sorted;
  if (best.unit !== runner.unit) return null;
  const gap = equivalent(best.value, runner.value) ? 0 : best.value - runner.value;
  const gapDisplay = Number.isInteger(gap) ? String(gap) : String(Number(gap.toPrecision(6)));
  if (gap === 0) {
    return digest(label, 'Difference', [`${best.title} and ${runner.title} have the same ${comparison.attribute}.`],
      last.sources?.filter(source => source.url === best.url || source.url === runner.url) || [], {
        query: question, agent: 'browser', citations: [best.url], comparison,
      });
  }
  if (best.unit) {
    const sources = [best, runner].map(entry => last.sources?.find(item => item.url === entry.url)).filter(Boolean);
    const difference = best.unit === 'm' && gap >= 1000
      ? (gap / 1000).toLocaleString('en-US', { maximumFractionDigits: 6 }) + ' km'
      : gapDisplay + ' ' + best.unit;
    return digest(label, 'Difference in ' + comparison.attribute, [
      best.title + ' and ' + runner.title + ' differ by ' + difference + '.',
      best.display + ' − ' + runner.display + ' = ' + difference + '.',
    ], sources, { query: question, agent: 'browser', citations: [best.url, runner.url], comparison });
  }
  const noun = Math.abs(gap) === 1 ? comparison.attribute.replace(/ies$/, 'y').replace(/([^s])s$/, '$1') : comparison.attribute;
  const text = `${best.title} has ${gapDisplay} more ${noun} than ${runner.title} (${best.display} vs. ${runner.display}).`;
  const sources = (last.sources || []).filter(source => source.url === best.url || source.url === runner.url);
  const ordered = [best, runner].map(entry => sources.find(source => source.url === entry.url)).filter(Boolean);
  // If the original excerpt is the only available source for that URL, keep it.
  const evidenceSources = ordered.length ? ordered : sources;
  const result = digest(label, 'How many more?', [text, `Difference: ${best.display} − ${runner.display} = ${gapDisplay} ${comparison.attribute}.`],
    evidenceSources, { query: question, agent: 'browser', citations: [best.url, runner.url], comparison });
  result.points = [text, `Difference: ${best.display} − ${runner.display} = ${gapDisplay} ${comparison.attribute}.`];
  result.summary = text;
  return result;
}

export function buildTable(state, label, query, heading) {
  const headers = ['Topic', 'Key facts', 'Source'];
  const rows = [];
  if (Array.isArray(state.entries)) {
    for (const entry of state.entries) {
      rows.push([entry.title, entry.display || entry.quote || '', entry.url]);
    }
  } else {
    for (let index = 0; index < state.titles.length; index++) {
      const source = state.sources[index];
      const sentences = (source.excerpt || '').trim();
      const first = sentences.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ').slice(0, 240);
      rows.push([state.titles[index], first || source.title, source.url]);
    }
  }
  const width = Math.max(1, ...rows.map(row => row[1].length));
  return { headers, rows, width };
}

export function tableText(table) {
  return [table.headers.join(' | '), table.headers.map(() => '---').join(' | '), ...table.rows.map(row => row.join(' | '))].join('\n');
}

function tableAnswer(state, last, question, label) {
  const sources = state.sources;
  const table = buildTable(state, label, question);
  const heading = state.titles.join(' vs. ');
  const text = heading + '\n\n' + tableText(table) + '\n\n' + sources.map((source, i) => `[${i + 1}] ${source.title} · ${source.url}`).join('\n');
  const result = {
    kind: 'digest', label, heading, points: [], sources, citations: sources.map(source => source.url),
    table, query: question, agent: 'browser', text,
    pointTitles: state.titles,
  };
  return result;
}

function multiCompare(titles, sources, question, label, extra = {}) {
  const points = [];
  const pointTitles = [];
  const chosen = [];
  for (let index = 0; index < titles.length; index++) {
    const source = sources[index];
    if (!source) continue;
    const intro = source.excerpt.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ').trim().slice(0, 280);
    pointTitles.push(titles[index]);
    chosen.push(source);
    points.push(intro || source.excerpt.slice(0, 280) || source.title);
  }
  if (!chosen.length) return null;
  const table = buildTable({ titles: pointTitles, sources: chosen }, label, question);
  const heading = pointTitles.join(' vs. ');
  const text = [heading, ...points.map((point, i) => `- ${point} [${i + 1}]`),
    tableText(table), ...chosen.map((source, i) => `[${i + 1}] ${source.title} · ${source.url}`)].join('\n\n');
  return {
    kind: 'digest', label, heading, points, pointTitles, sources: chosen,
    citations: chosen.map(source => source.url), table, query: question, agent: 'browser', text, ...extra,
  };
}

const sourcesRequest = /^(?:please\s+)?(?:show|list|give me|display|what are)\s+(?:me\s+)?(?:your\s+|the\s+|all\s+)?(?:sources?|citations?|references?|links?)(?:\s+(?:used|again|please))?[?.!]*$/i;
const measureRequest = /^(?:and\s+)?(?:how|what)\s+(tall|high|wide|long|old|deep|big|large|far|fast|heavy)\s+(?:is|was|are|were)\s+(?:it|that|this|the [\w\s-]{1,50})[?.!]*$/i;
const timeRequest = /^(?:and\s+)?(?:when|what year)\s+(?:was|were|is|did|has)\s+(?:it|that|this|the [\w\s-]{1,50})\s+(?:first\s+|originally\s+)?(?:built|made|constructed|created|founded|established|opened|completed|finished|written|published|released|invented|discovered|born)[?.!]*$/i;
const sentenceWith = (text, pattern) => String(text || '').split(/(?<=[.!?])\s+/).find(sentence => pattern.test(sentence)) || '';
const tableRequest = /\b(?:comparison|compare)\s+table\b|\b(?:put|make|turn|create|give|show)\b.*\btable\b|\btable\b.*\b(?:all three|them|these|those|them all)\b/i;
const moreOfRequest = /^(?:and\s+)?which\s+(?:one|of them|of the (?:two|three|four))?\s*(?:has|have|had|contains?|holds?)\s+(more|the most|fewer|less|the fewest)\s+(.+?)[?.!]*$/i;
const dimensionRequest = /^(?:and\s+)?which\s+(?:one|of them|of the (?:two|three|four))?\s*(?:is|was|are|were)\s+(taller|higher|bigger|larger|smaller|older|younger|longer|shorter|wider|deeper|faster|heavier|lighter|closer|farther|further)(?:\s+(.+?))?[?.!]*$/i;
const differenceRequest = /^by how much[?.!]*$|^(?:and\s+)?(?:how many|how much)\s+more(?:\s+(.+?))?[?.!]*$|^(?:what(?:'s| is) the )?difference(?:\s+between them)?[?.!]*$/i;
const moreCountRequest = /^how many more\s+(.+?)\s+(?:does|do|has|have)\s+(.+?)\s+have(?:\s+than\s+(.+?))?[?.!]*$/i;
const aboutRequest = /^(?:and\s+)?what about\s+(?:the\s+)?(.+?)[?.!]*$/i;
const comparative = /^(?:and )?is (?:it|this|that|the first one) (bigger|larger|smaller|taller|higher|wider|longer|deeper|heavier|lighter|faster|older|younger|shorter) than (?:the )?([\p{L}\p{N}][\p{L}\p{N} ’'()-]{1,78})[?.!]*$/iu;
const compareAttributeRequest = /^compare\s+(?:its|it'?s|the|that)\s+(height|width|age|length|depth|speed|size|mass|weight|population|area|distance)\s+(?:with|to|and)\s+(.+?)[?.!]*$/i;

export async function followUpAnswer(question, { last, browse = 'auto', signal, onStep = () => {}, lookUp, readMore } = {}) {
  if (!last || typeof question !== 'string') return null;
  const label = last.label || 'Research';
  if (sourcesRequest.test(question.trim())) {
    const sources = Array.isArray(last.sources) ? last.sources.filter(source => source?.url) : [];
    if (!sources.length) {
      return { kind: 'unavailable', label, private: true, text: 'This answer does not use external sources. It comes from your workspace or a local calculation.', sources: [] };
    }
    onStep?.('Listing the cited sources');
    const points = sources.map(source => `${source.title} — ${(source.excerpt || '').slice(0, 180)}`);
    const result = digest(label, 'Sources for ' + (last.heading || 'this answer'), points, sources, {
      query: question, agent: last.agent || 'browser', citations: sources.map(source => source.url), quiet: true,
    });
    result.points = points;
    return result;
  }

  const state = comparisonState(last);
  const trimmed = question.trim();

  const request = compareAttributeRequest.exec(trimmed) || comparative.exec(trimmed);
  if (request && last.sources?.length && (!last.private || last.publicEvidence)) {
    const [, attribute, other] = request;
    if (last.pointTitles?.length >= 2 && !/the first one/i.test(trimmed)) return null;
    const first = last.sources.find(item => item.url === last.citations?.[0]) || last.sources[0];
    const saved = comparisonSource(other, last.sources);
    if (!saved && !lookUp) return { kind: 'unavailable', label, sources: [],
      text: 'I only have a passage about ' + first.title + '. Add a source for ' + other + ' to compare them.' };
    onStep?.(saved ? 'Using the cited measurements' : 'Looking up the other measurement');
    try {
      const others = saved ? [saved] : await lookUp(other);
      signal?.throwIfAborted();
      const second = comparisonSource(other, others);
      if (!second || second.url === first.url) {
        return { kind: 'unavailable', label, agent: 'browser', query: other, sources: [],
          text: 'I couldn’t verify a matching article for ' + other + '. Try a more specific name.' };
      }
      const newState = { titles: [first.title, second.title], sources: [first, second] };
      onStep?.('Checking both measurements');
      const evidence = await evidenceFor(newState, attribute, { readMore });
      signal?.throwIfAborted();
      if (evidence.rows.some(row => !row.missing)) {
        const result = compareEvidence(evidence, question, label);
        if (evidence.rows.some(row => row.missing)) return { ...result, partial: true };
        const entries = result.comparison.entries;
        const table = buildTable({ titles: entries.map(row => row.title), sources: result.sources, entries }, label, question);
        result.table = table;
        result.text += '\n\n' + tableText(table);
        return result;
      }
      // Fall back to a general comparison when the requested dimension is absent.
      const general = multiCompare([first.title, second.title], [first, second], question, label);
      if (!general) return null;
      const caveat = 'I could not find comparable measurements for ' + first.title + ' and ' + second.title + '.';
      return { ...general, partial: true, caveat, text: caveat + '\n\n' + general.text };
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      return { kind: 'unavailable', label, agent: 'browser', query: other, sources: [],
        text: 'I couldn’t look up that comparison right now. Try again in a moment.' };
    }
  }

  if (!state && last.sources?.length && measureRequest.test(trimmed)) {
    const word = measureRequest.exec(trimmed)[1].toLowerCase();
    const attribute = dimensions.find(([pattern]) => pattern.test(word))?.[1] || word;
    const source = last.sources.find(item => item?.url === last.citations?.[0]) || last.sources[0];
    if (source?.url && source.excerpt) {
      onStep?.('Checking the cited measurement');
      const evidence = await evidenceFor({ titles: [source.title || last.heading || 'Source'], sources: [source] }, attribute, { readMore });
      signal?.throwIfAborted();
      const row = evidence.rows[0];
      if (row && !row.missing) {
        const result = digest(label, row.title, [row.quote], [row.source], {
          query: question, agent: last.agent || 'browser', citations: [row.source.url], quiet: true,
        });
        result.points = [row.quote];
        result.heading = row.title;
        result.text = `${row.title}\n\n“${row.quote}”\n\n[1] ${row.source.title} · ${row.source.url}`;
        return result;
      }
    }
  }

  if (!state && last.sources?.length && timeRequest.test(trimmed)) {
    const source = last.sources.find(item => item?.url === last.citations?.[0]) || last.sources[0];
    if (source?.url && source.excerpt) {
      onStep?.('Checking the cited source for a date');
      let active = source;
      let sentence = sentenceWith(active.excerpt, /\b(?:1[0-9]{3}|20[0-2][0-9])\b/);
      if (!sentence && readMore) {
        try {
          const expanded = await readMore(active);
          signal?.throwIfAborted();
          if (expanded) {
            active = expanded;
            sentence = sentenceWith(expanded.excerpt, /\b(?:1[0-9]{3}|20[0-2][0-9])\b/);
          }
        } catch (error) { if (signal?.aborted || error?.name === 'AbortError') throw error; }
      }
      if (sentence) {
        const result = digest(label, active.title || last.heading || 'Source', [sentence], [active], {
          query: question, agent: last.agent || 'browser', citations: [active.url], quiet: true,
        });
        result.points = [sentence];
        result.heading = active.title || last.heading || 'Source';
        result.text = `${result.heading}\n\n“${sentence}”\n\n[1] ${active.title} · ${active.url}`;
        return result;
      }
      return { kind: 'unavailable', label, agent: 'browser', sources: [], references: [],
        text: 'I couldn’t verify that date from the cited source. Open the source to check.' };
    }
  }

  if (state && moreCountRequest.test(trimmed)) {
    const attribute = moreCountRequest.exec(trimmed)[1].replace(/[?.!]+$/, '');
    onStep?.('Comparing the cited counts');
    const evidence = await evidenceFor(state, attribute, { readMore });
    signal?.throwIfAborted();
    const result = compareEvidence(evidence, question, label);
    if (result.comparison?.entries?.length >= 2) return differenceAnswer(result, question, label) || result;
    return result;
  }

  if (differenceRequest.test(trimmed)) {
    if (last.comparison?.entries?.length >= 2) {
      onStep?.('Checking the recorded measurements');
      return differenceAnswer(last, question, label);
    }
    if (state) {
      const noun = differenceRequest.exec(trimmed)?.[1] || last.comparison?.attribute || last.query || '';
      if (noun && keywords(noun).length) {
        onStep?.('Checking the recorded measurements');
        const evidence = await evidenceFor(state, noun, { readMore });
        signal?.throwIfAborted();
        const result = compareEvidence(evidence, question, label);
        return result;
      }
    }
    return null;
  }

  if (state && (moreOfRequest.test(trimmed) || dimensionRequest.test(trimmed))) {
    const more = moreOfRequest.exec(trimmed);
    const dimension = dimensionRequest.exec(trimmed);
    const attribute = (more ? more[2] : dimension[1]).replace(/[?.!]+$/, '');
    onStep?.('Comparing the cited sources');
    const evidence = await evidenceFor(state, attribute, { readMore });
    signal?.throwIfAborted();
    onStep?.('Checking the evidence');
    return compareEvidence(evidence, question, label);
  }

  if (state && tableRequest.test(trimmed)) {
    onStep?.('Building a comparison table');
    const table = buildTable({ titles: state.titles, sources: state.sources }, label, question);
    const result = tableAnswer(state, last, question, label);
    result.comparison = last.comparison;
    result.pointTitles = state.titles;
    return result;
  }

  if (state && aboutRequest.test(trimmed) && lookUp) {
    const other = aboutRequest.exec(trimmed)[1].trim();
    if (!other || other.length > 90 || /[{}]|\b(?:my|our|private|password|token|secret)\b/i.test(other)) return null;
    if (state.titles.some(title => fold(title) === fold(other))) {
      return null;
    }
    onStep?.('Looking up ' + other);
    try {
      const found = await lookUp(other);
      signal?.throwIfAborted();
      const source = comparisonSource(other, found);
      if (!source) {
        return { kind: 'unavailable', label, agent: 'browser', query: other, sources: [],
          text: 'I couldn’t find a reliable article about ' + other + ' to add to the comparison. Try a more specific name.' };
      }
      const titles = [...state.titles, source.title || other];
      const sources = [...state.sources, source];
      const result = multiCompare(titles, sources, question, label, { quiet: true });
      if (!result) return null;
      result.pointTitles = titles;
      if (last.comparison) result.comparison = last.comparison;
      return result;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      return { kind: 'unavailable', label, agent: 'browser', query: other, sources: [],
        text: 'I couldn’t look up ' + other + ' right now. Try again in a moment.' };
    }
  }

  // A table request after a comparison follow-up with stored entries.
  if (last.comparison?.entries?.length >= 2 && tableRequest.test(trimmed)) {
    const entries = last.comparison.entries;
    const sources = entries.map(entry => last.sources?.find(source => source.url === entry.url) || { title: entry.title, url: entry.url, excerpt: entry.quote || '' });
    const table = buildTable({ titles: entries.map(entry => entry.title), sources, entries }, label, question);
    const heading = entries.map(entry => entry.title).join(' vs. ');
    return {
      kind: 'digest', label, heading, points: [], table, query: question, agent: 'browser',
      sources, citations: sources.map(source => source.url),
      text: [heading, tableText(table), ...sources.map((source, i) => `[${i + 1}] ${source.title} · ${source.url}`)].join('\n\n'),
    };
  }

  return null;
}

export function sourceMatchesTopic(topic, source) {
  return matchScore(source?.title || '', fold(topic)) > 0;
}
