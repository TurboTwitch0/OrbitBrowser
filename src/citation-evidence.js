import { publicAddress } from './state.js';
import { digest, pointCitation } from './evidence-digest.js';

// Use one ordering for the source tray, inline citations and numbered questions.
export function sourceList(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const sources = [];
  for (const item of input) {
    const url = publicAddress(item?.url)?.href;
    if (!url || seen.has(url) || typeof item.title !== 'string' || !item.title.trim()) continue;
    seen.add(url);
    sources.push({ id: typeof item.id === 'string' ? item.id : url, url,
      title: item.title.trim(), excerpt: typeof item.excerpt === 'string' ? item.excerpt : '' });
  }
  return sources;
}

export function pointEvidence(result, index, sources) {
  const rows = result.factcheck?.rows;
  const row = Array.isArray(rows) ? rows[index] : null;
  if (Array.isArray(rows) && (!row || row.verdict === 'unsupported')) return { hits: [], missing: false };
  const explicit = row?.quote || result.citationQuotes?.[index];
  const claims = Array.isArray(row?.passages) && row.passages.length ? row.passages : [{
    url: pointCitation(result, index), quote: explicit || (!row && result.points?.[index]),
  }];
  const hits = [];
  let missing = false;
  for (const hit of claims) {
    const url = publicAddress(hit?.url)?.href;
    const source = sources.find(item => item.url === url);
    const quote = typeof hit?.quote === 'string' ? hit.quote.trim() : '';
    const exact = Boolean(quote && source?.excerpt.includes(quote));
    // A paraphrase can link to its named source. An explicit quotation must
    // occur in that very excerpt, even when an imported turn says otherwise.
    if (!source || (!exact && (row || explicit))) {
      if (row || hit?.url || explicit) missing = true;
      continue;
    }
    if (!hits.some(item => item.source === source && item.quote === quote)) {
      hits.push({ source, quote: exact ? quote : '', stance: hit.stance });
    }
  }
  return { hits, missing };
}

const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const cardinals = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const number = '(?:#?\\s*\\d{1,3}(?:st|nd|rd|th)?|last|' + [...ordinals, ...cardinals].join('|') + ')';
const target = new RegExp('^(?:the )?(?:(' + number + ') (claim|point|statement|fact|source|reference|citation|article)|' +
  '(claim|point|statement|fact|source|reference|citation|article) (?:number )?(' + number + '))$');
const askPoint = /^(?:(?:show|give|find|quote|list)(?: me)? )?(?:(?:(?:what is|what's|which is) )?(?:the |your )?(?:exact )?(?:sources?|citations?|quotes?|passages?|evidence|support) (?:of|for|behind)|both sides of|what (?:backs|supports|contradicts)|(?:which|what) (?:sources?|passages?|citations?|evidence) (?:backs?|supports?|contradicts?)|why do (?:the )?sources disagree (?:on|about)|cite) (.+)$/;
const askSource = /^(?:(?:show|give|quote|cite)(?: me)?(?: from)? (.+)|what (?:does|did) (.+) say)$/;

// Recognize explicit requests, never an arbitrary topic containing a number.
export function evidenceRequest(question) {
  if (typeof question !== 'string' || question.length > 150) return null;
  const text = question.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[?!.]+$/, '')
    .replace(/^(?:and |please |(?:can|could|would) you (?:please )?)/, '');
  const point = askPoint.exec(text)?.[1] || /^where did (.+) come from$/.exec(text)?.[1];
  const source = askSource.exec(text);
  const subject = point || source?.[1] || source?.[2];
  if (!subject) return null;
  if (point && /^(?:that|this|it)(?: (?:claim|point|statement))?$/.test(point)) return { type: 'point', number: null };
  const match = target.exec(subject.replace(/(claim|point|source|reference|citation)#/, '$1 #'));
  if (!match) return null;
  const type = /^(?:source|reference|citation|article)$/.test(match[2] || match[3]) ? 'source' : 'point';
  if (!point && type !== 'source') return null;
  const token = match[1] || match[4];
  const value = token === 'last' ? -1 : parseInt(token.replace('#', '').trim(), 10);
  return { type, number: Number.isInteger(value) ? value : Math.max(ordinals.indexOf(token), cardinals.indexOf(token)) + 1 };
}

function excerpt(source) {
  const text = source.excerpt.trim();
  if (text.length <= 550) return text;
  const start = text.slice(0, 550);
  return start.slice(0, Math.max(start.lastIndexOf('. ') + 1, start.lastIndexOf(' '), 450)).trimEnd();
}

export function evidenceAnswer(question, result) {
  const request = evidenceRequest(question);
  if (!request) return null;
  const meta = { label: 'Evidence', agent: 'browser', quiet: true, evidenceReply: true,
    private: Boolean(result?.private), query: question };
  const limited = (text, clarify = false) => ({
    ...meta, kind: 'digest', text, points: [text], sources: [], limitation: !clarify, clarify,
  });
  if (!result || result.partial || result.error || result.fallback || result.limitation || result.clarify ||
    result.kind === 'unavailable' || result.coordinator?.failed || (result.private && !result.publicEvidence)) {
    return limited('There is no complete answer with public passages to check here. Choose a sourced answer first.');
  }
  const sources = sourceList(result.sources);
  const bySource = request.type === 'source';
  const count = bySource ? sources.length : (Array.isArray(result.points) ? result.points.length : 0);
  const noun = bySource ? 'source' : result.factcheck ? 'claim' : 'point';
  if (!count) return limited('The previous answer has no numbered ' + noun + 's to check. Choose a sourced answer first.');
  if (request.number === null && count > 1) {
    return limited('Which ' + noun + ' do you mean? Choose 1 to ' + count + ', for example “Show evidence for ' + noun + ' 2”.', true);
  }
  const n = request.number === -1 ? count : request.number ?? 1;
  if (n < 1 || n > count) {
    return limited('The previous answer has ' + count + ' ' + noun + (count === 1 ? '' : 's') + '. Choose a number from 1 to ' + count + '.');
  }
  const evidence = bySource
    ? { hits: [{ source: sources[n - 1], quote: excerpt(sources[n - 1]) }] }
    : pointEvidence(result, n - 1, sources);
  const hits = evidence.hits.filter(hit => hit.quote);
  if (!hits.length) {
    const linked = evidence.hits[0]?.source;
    if (linked) return digest(meta.label, 'Cited source', ['The saved link points to ' + linked.title +
      '. No exact quotation is available for this ' + noun + '.'], [linked], {
      ...meta, limitation: true, citations: [linked.url], sourceNumbers: [sources.indexOf(linked) + 1],
    });
    return limited('No matching passage is saved for ' + noun + ' ' + n + '. Open the original sources to check the wording.');
  }
  const mixed = result.factcheck?.rows?.[n - 1]?.verdict === 'mixed';
  const incomplete = Boolean(evidence.missing || (!bySource && mixed && hits.length < 2));
  const points = hits.map(({ quote }) => '“' + quote + '”');
  const pointTitles = hits.map(({ source, stance }) => stance === 'supports' ? source.title + ' · For'
    : stance === 'opposes' ? source.title + ' · Against' : source.title);
  const heading = bySource ? 'From ' + hits[0].source.title : 'Evidence for ' + noun + ' ' + n;
  const used = [...new Set(hits.map(hit => hit.source))];
  return digest(meta.label, heading, points, used, {
    sourceNumbers: used.map(source => sources.indexOf(source) + 1), pointTitles: bySource ? undefined : pointTitles,
    ...meta, limitation: incomplete, citations: hits.map(hit => hit.source.url), citationQuotes: hits.map(hit => hit.quote),
    caveat: incomplete ? 'Some cited text is missing from the saved excerpts. This evidence is incomplete.'
      : !bySource && mixed ? 'The saved passages disagree. Check the dates and scope of each source.' : undefined,
  });
}

const verdicts = { supported: 'Supported', contradicted: 'Contradicted', mixed: 'Conflicting evidence',
  unclear: 'Unclear', unsupported: 'Not found', incomplete: 'Incomplete evidence' };

// Rebuild the displayed and copied version of old claim checks from their
// rows. Legacy free text can include a weak quote even for "Not found".
export function reviewedClaims(result, sources) {
  if (!Array.isArray(result?.factcheck?.rows) || !Array.isArray(result.points)) return null;
  const claims = result.points.map((point, index) => {
    const row = result.factcheck.rows[index];
    const { hits, missing } = pointEvidence(result, index, sources);
    const complete = hits.length && !missing && (row?.verdict !== 'mixed' || hits.length > 1);
    const verdict = row?.verdict === 'unsupported' ? 'unsupported'
      : complete && Object.hasOwn(verdicts, row?.verdict) ? row.verdict : 'incomplete';
    const fallback = String(point).split('\n')[0].replace(/^\s*(?:\d+\.\s*)?[^·]+·\s*/, '');
    const claim = typeof row?.claim === 'string' && row.claim.trim() ? row.claim : fallback;
    const notice = verdict === 'unsupported' ? 'No matching passage in the collected sources.'
      : verdict === 'incomplete' ? 'Some cited text is missing from the saved excerpts.' : '';
    return { claim, verdict, label: verdicts[verdict], hits, notice };
  });
  if (!claims.length) return null;
  const caveat = claims.some(item => item.verdict === 'incomplete')
    ? 'Check the original sources before relying on an incomplete result.' : result.caveat;
  const lines = claims.map(({ claim, label, hits, notice }, index) => [
    (index + 1) + '. ' + label + ' · ' + claim,
    ...hits.map(hit => '“' + hit.quote + '” [' + (sources.indexOf(hit.source) + 1) + ']'),
    notice,
  ].filter(Boolean).join('\n'));
  const used = new Set(claims.flatMap(claim => claim.hits.map(hit => hit.source)));
  const credits = sources.flatMap((source, index) => used.has(source)
    ? ['[' + (index + 1) + '] ' + source.title + ' · ' + source.url] : []);
  return { claims, caveat, text: [result.heading, ...lines, caveat, credits.join('\n')].filter(Boolean).join('\n\n') };
}

export function reviewedText(result) {
  return result?.factcheck ? reviewedClaims(result, sourceList(result.sources))?.text || result.text : result?.text;
}
