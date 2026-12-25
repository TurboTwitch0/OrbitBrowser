import { bestReferencePassage, searchReferences } from './turbo-search.js';
import { addressIntent, publicAddress } from './state.js';
import { keySentences } from './workspace-answers.js';
import { referenceIssue } from './reference-issue.js';

const LABELS = { stocks: 'TurboStocks', study: 'OrbitStudy', browser: 'TurboBrowser' };
const KNOWN_SYMBOLS = new Set('AAPL MSFT GOOGL GOOG AMZN META NVDA TSLA AMD INTC NFLX AVGO ORCL IBM ADBE CRM UBER PLTR SHOP SPOT COIN PYPL DIS NKE KO PEP JPM BAC V MA SPY QQQ DIA IWM VOO VTI ARKK BRK.B BRK-B'.split(' '));
const ORDINARY = new Set('AI US USA UK EU USD EUR IT IS IN ON SO ALL ARE FOR THE AND OR AS AT BE TO DO GO NO YES CAN API CPU GPU NEW DAY ETF'.split(' '));
const FINANCE = /\b(?:stocks?|shares?|tickers?|finance|financial|investing|investments?|dividends?|earnings|portfolio|trading|market cap|stock market|etfs?)\b/i;
const STUDY = /\b(?:study|studying|learn|learning|teach|explain|exam|exams|revision|revise|homework|lesson|lessons|quiz|flashcards?|active recall|practice questions)\b/i;
const ANAPHOR = /^(?:and\s+)?(?:tell me more|why does that happen|what about (?:its|their) .+|(?:how|why|where|when|what) (?:does|did|is|was|are|were) (?:it|that|this|they)\b.*)[?!.]*$/i;
const COMPANY_TICKERS = [
  [/\bapple\b/i, 'AAPL'], [/\bmicrosoft\b/i, 'MSFT'], [/\b(?:google|alphabet)\b/i, 'GOOGL'],
  [/\bamazon\b/i, 'AMZN'], [/\b(?:meta platforms|facebook)\b/i, 'META'], [/\bnvidia\b/i, 'NVDA'],
  [/\btesla\b/i, 'TSLA'], [/\bnetflix\b/i, 'NFLX'], [/\bberkshire hathaway\b/i, 'BRK-B'],
];
const INDEX_SYMBOLS = new Set(['^GSPC', '^DJI', '^IXIC', '^RUT', '^FTSE', '^N225', '^HSI']);
const tickerShape = value => typeof value === 'string' && (/^[A-Z][A-Z0-9]{0,4}(?:[.-][A-Z])?$/.test(value) || INDEX_SYMBOLS.has(value));
const clean = value => typeof value === 'string' ? value.normalize('NFC').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
const terms = value => new Set((clean(value).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(word => !['what','which','where','when','does','that','this','with','about','study','notes','learn','explain','please','from','have','their','there'].includes(word)).map(word => word.replace(/s$/, '')));

function publicURL(value) {
  return typeof value === 'string' && /^https:\/\//i.test(value) ? publicAddress(value)?.href ?? null : null;
}

function contextSnapshot(context) {
  if (!context || typeof context !== 'object' || context.private || ['screen','file'].includes(context.source)) return { subject: '', references: [] };
  const subject = clean(context.subject || context.query);
  return { subject: subject.length <= 140 ? subject : '', references: references(context.references || context.sources) };
}

function references(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  return input.slice(0, 20).flatMap(source => {
    const url = publicURL(source?.url);
    const trustedTechnology = typeof source?.id === 'string' && /^technology:[\w:.-]{1,120}$/.test(source.id);
    if (!url || !trustedTechnology && !['en.wikipedia.org', 'news.ycombinator.com', 'doi.org', 'api.crossref.org'].includes(new URL(url).hostname) || typeof source?.excerpt !== 'string') return [];
    const title = clean(source.title);
    const excerpt = clean(source.excerpt);
    const id = typeof source.id === 'string' ? source.id : url;
    if (!title || title.length > 300 || !excerpt || seen.has(id)) return [];
    seen.add(id);
    return [{ id, title, url, excerpt: excerpt.slice(0, 1800) }];
  }).slice(0, 5);
}

function extractTickers(prompt) {
  const explicit = [...prompt.matchAll(/\$([a-z][a-z0-9]{0,4}(?:[.-][a-z])?)(?![a-z0-9.-])/gi),
    ...prompt.matchAll(/\b(?:NASDAQ|NYSE|AMEX|NYSEARCA):\s*([a-z][a-z0-9]{0,4}(?:[.-][a-z])?)\b/gi)]
    .map(match => match[1].toUpperCase()).filter(tickerShape);
  explicit.push(...[...prompt.matchAll(/\^(GSPC|DJI|IXIC|RUT|FTSE|N225|HSI)\b/gi)].map(match => `^${match[1].toUpperCase()}`));
  if (explicit.length) return [...new Set(explicit)];
  const financial = FINANCE.test(prompt) || /\b(?:price|quote|chart|performance)\b/i.test(prompt);
  const candidates = prompt.match(/\b[A-Z][A-Z0-9]{0,4}(?:[.-][A-Z])?\b/g) || [];
  const symbols = candidates.filter(symbol => !ORDINARY.has(symbol) && tickerShape(symbol) &&
    (KNOWN_SYMBOLS.has(symbol) && (symbol.length >= 3 || financial || clean(prompt) === symbol) || financial && symbol.length >= 2));
  if (!symbols.length && FINANCE.test(prompt)) symbols.push(...COMPANY_TICKERS.filter(([name]) => name.test(prompt)).map(([, symbol]) => symbol));
  return [...new Set(symbols)];
}

export function routeOrbitPrompt(prompt, { browse = 'auto', context, workflow } = {}) {
  if (typeof prompt !== 'string' || prompt.length > 1200) throw new TypeError('Enter a question with 1,200 characters or fewer.');
  const text = clean(prompt);
  const browsing = browse === 'auto';
  const snapshot = contextSnapshot(context);
  const destination = addressIntent(prompt);
  const address = destination.url?.href ?? null;
  const symbols = extractTickers(text);
  const marketProxy = !symbols.length && /(?:\b(?:U\.?S\.?|United States)\s+(?:stock\s+)?market\b.*\b(?:daily|update|today)\b|\bS(?:&| and )P\s*500\b)/i.test(text);
  if (marketProxy) symbols.push('SPY');
  const followup = text.length <= 140 && ANAPHOR.test(text);
  const previousTicker = followup && !context?.private ? clean(context?.ticker || context?.market?.symbol).toUpperCase() : '';
  const ticker = symbols.length === 1 ? symbols[0] : !symbols.length && tickerShape(previousTicker) ? previousTicker : null;
  const finance = FINANCE.test(text) || symbols.length > 0 || Boolean(ticker);
  const learning = STUDY.test(text) || followup && context?.agent === 'study';
  const agent = address ? 'browser' : workflow === 'study' ? 'study' : workflow === 'research' ? 'browser'
    : finance ? 'stocks' : learning ? 'study' : 'browser';
  const multipleExam = /\b(?:multiple[- ]choice|practice exam|mock exam|mcq)\b/i.test(text);
  let query = text.replace(/^(?:search(?: for| about)?|look up|(?:make|create)(?: me)?(?: some)? study notes(?: on| about)?|help me (?:study|learn)(?: about)?|teach me(?: about)?|explain(?: to me)?|quiz me(?: on| about)?|study(?: notes)?(?: on| about)?)\b\s*:?\s*/i, '').trim();
  if (multipleExam) {
    query = query.replace(/^(?:(?:make|create|give me|build|start|do)\s+)?(?:me\s+)?(?:an?\s+|some\s+)?(?:multiple[- ]choice|practice|mock)\s+(?:quiz|exam|test)(?:\s+(?:on|about|covering|for|from))?\s*/i, '')
      .replace(/\s+(?:as\s+|in\s+)?(?:a\s+)?(?:multiple[- ]choice|mcq)(?:\s+(?:quiz|exam|test|questions?))?\s*$/i, '')
      .replace(/^(?:quiz|test|exam)\s+(?:on|about|covering)\s+/i, '').trim();
  }
  if (workflow === 'research') query = query.replace(/^research\s+(?!papers?\b)/i, '');
  if (workflow === 'study') query = query.replace(/\s+for (?:an? |my )?(?:exam|quiz|test)[.!?]*$/i, '');
  if ((!query || followup) && snapshot.subject) query = !query || /^(?:and\s+)?tell me more[?!.]*$/i.test(query) ? snapshot.subject : `${snapshot.subject} ${query}`;
  return { agent, label: LABELS[agent], query, ticker, browse: browsing, address,
    ...(destination.invalid ? { addressBlocked: true } : {}), ...(followup ? { followup: true } : {}),
    ...(marketProxy ? { marketProxy: true } : {}), ...(multipleExam ? { multipleExam: true } : {}),
    ...(symbols.length > 1 ? { tickers: symbols } : {}) };
}

function aborted(signal) {
  if (signal?.aborted) throw new DOMException('Orbit request canceled.', 'AbortError');
}

function unavailable(route, text, code = 'unavailable') {
  return { ...route, kind: 'unavailable', address: null, text, sources: [], error: { code, message: text } };
}

function relevant(input, topic) {
  const wanted = terms(topic);
  return input.filter(source => {
    const available = terms(`${source.title} ${source.excerpt}`);
    return wanted.size && [...wanted].some(term => available.has(term));
  });
}

export function recallQuestion(note, title) {
  const words = [...note.matchAll(/[\p{L}\p{N}]+(?:[.-][\p{L}\p{N}]+)*/gu)];
  const subject = new Set(title.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const counts = new Map();
  for (const [word] of words) counts.set(word.toLowerCase(), 1 + (counts.get(word.toLowerCase()) || 0));
  const candidates = words.filter(([word]) => !subject.has(word.toLowerCase()) && counts.get(word.toLowerCase()) === 1 &&
    !/^(?:there|through|these|their|those|including|known|between|called|which|often|usually|because|about|where|whose|while|could|would|should|being|without|during|using|before|after|another|other|something|sometimes|always|might|going|still|every|around|really)$/i.test(word));
  const fact = candidates.find(([word]) => /^(?:\d[\d.]*|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)$/i.test(word))
    || candidates.filter(([word]) => word.length >= 5).sort((a, b) => b[0].length - a[0].length)[0];
  if (!fact || note.length > 280 || /(?:…|\.\.\.)$/.test(note)) return 'How would you describe ' + title + ' in your own words?';
  return 'Fill in the blank · ' + note.slice(0, fact.index) + '____' + note.slice(fact.index + fact[0].length);
}

export function studyResult(route, sources) {
  const notes = sources.slice(0, 3).map(source => {
    const selected = bestReferencePassage(`What is ${source.title}?`, source.title, [source]);
    return { text: selected?.quote || source.excerpt, sourceId: source.id };
  });
  if (sources.length === 1 && notes[0].text !== sources[0].excerpt) {
    for (const text of keySentences(sources[0].excerpt, 3)) {
      if (notes.length < 3 && text !== notes[0].text && text.length <= 280 && /[.!?]$/.test(text)
        && sources[0].excerpt.includes(text)) notes.push({ text, sourceId: sources[0].id });
    }
  }
  const questions = notes.map(note => ({
    question: recallQuestion(note.text, sources.find(source => source.id === note.sourceId).title),
    answer: note.text, sourceId: note.sourceId,
  }));
  const subject = sources[0].title;
  return { ...route, kind: 'study', address: null, sources,
    study: { subject, notes, questions, ...(route.multipleExam ? { practice: true, multiple: true } : {}) },
    text: `Study notes from cited Wikipedia excerpts\n\n${notes.map((note, index) => `${index + 1}. ${note.text}`).join('\n\n')}\n\nActive recall: hide the notes, explain each point in your own words, then check the cited excerpt.` };
}

function marketResult(route, input) {
  if (!input || input.symbol !== route.ticker || !Array.isArray(input.rows) || !input.rows.length || input.rows.length > 400) return null;
  const rows = input.rows.filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row?.date) && ['open','high','low','close'].every(field => Number.isFinite(row[field]) && row[field] >= 0) &&
    (row.volume === null || Number.isFinite(row.volume) && row.volume >= 0))
    .map(row => ({ date: row.date, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume })).sort((a,b) => a.date.localeCompare(b.date));
  if (rows.length !== input.rows.length) return null;
  const sourceURL = publicURL(input.source?.url);
  if (!sourceURL) return null;
  const yahoo = ['finance.yahoo.com', 'query1.finance.yahoo.com', 'query2.finance.yahoo.com'].includes(new URL(sourceURL).hostname);
  const source = { label: yahoo ? 'Yahoo Finance' : clean(input.source.label).slice(0, 120) || 'Market data source',
    url: yahoo ? `https://finance.yahoo.com/quote/${encodeURIComponent(route.ticker)}/history/` : sourceURL };
  const contextLinks = Array.isArray(input.contextLinks) ? input.contextLinks.slice(0, 5).flatMap(link => {
    const url = publicURL(link?.url); return url ? [{ label: clean(link.label).slice(0, 120) || 'Market reference', url }] : [];
  }) : [];
  const headlines = Array.isArray(input.headlines) ? input.headlines.slice(0, 4).flatMap(item => {
    const url = publicURL(item?.url);
    const title = clean(item?.title).slice(0, 220);
    if (!url || !title || typeof item.publishedAt !== 'string' || !Number.isFinite(Date.parse(item.publishedAt))) return [];
    return [{ title, url, publisher: clean(item.publisher).slice(0, 80), publishedAt: item.publishedAt.slice(0, 30) }];
  }) : [];
  const market = { symbol: route.ticker, currency: clean(input.currency).slice(0, 8), exchange: clean(input.exchange).slice(0, 40), timezone: clean(input.timezone).slice(0, 80), asOf: clean(input.asOf).slice(0, 80), rows, source, contextLinks, headlines };
  const latest = rows.at(-1);
  return { ...route, kind: 'market', address: null, market, sources: [{ id: `market:${route.ticker}`, title: source.label, url: source.url, excerpt: `${route.ticker} closed at ${latest.close}${market.currency ? ` ${market.currency}` : ''} on ${latest.date}. This is a source-reported daily closing observation, not a live quote.` }],
    text: `${route.ticker} daily market history · ${rows.length} recorded sessions\nLast recorded date: ${rows.at(-1).date}. These are source-reported daily observations, not a live quote.${route.marketProxy ? '\nSPY is shown as an ETF proxy for the US equity market, not an index-level quote.' : ''}` };
}

/** Orchestrate only the supplied market adapter, trusted Wikipedia search, and optional local responder. */
export async function dispatchOrbitPrompt(prompt, { browse = 'auto', context, signal, fetchMarket, search = searchReferences, answerLocal, workflow } = {}) {
  const route = routeOrbitPrompt(prompt, { browse, context, workflow });
  aborted(signal);
  if (!route.query) return unavailable(route, 'Enter a question or a single stock ticker.', 'empty');
  const snapshot = contextSnapshot(context);
  if (!route.browse) {
    if (typeof answerLocal !== 'function') return unavailable(route, 'Browsing is Off. Enable an on-device responder to answer this question locally.', 'local-unavailable');
    try {
      const answer = await answerLocal(prompt, { signal, agent: route.agent, context: snapshot });
      aborted(signal);
      const text = typeof answer === 'string' ? answer : typeof answer?.text === 'string' ? answer.text : '';
      if (text.trim()) return { ...route, kind: 'local', address: null, text, sources: [] };
      return unavailable(route, 'The local responder did not return an answer. Browsing remains Off.', 'local-empty');
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw new DOMException('Orbit request canceled.', 'AbortError');
      return unavailable(route, 'The local responder could not finish. Browsing remains Off.', 'local-unavailable');
    }
  }
  if (route.addressBlocked) return unavailable(route, 'Only public HTTPS addresses can be prepared for the browser.', 'blocked-address');
  if (route.address) {
    return route.browse ? { ...route, kind: 'address', text: `Open ${new URL(route.address).hostname} using the address link. No page content has been fetched.`, sources: [],
      reader: { title: new URL(route.address).hostname, url: route.address, kind: 'external' } }
      : unavailable(route, 'Browsing is Off. Switch to Auto before opening an external address.', 'browsing-off');
  }
  if (route.agent === 'stocks' && route.ticker) {
    if (!route.browse) return unavailable(route, 'Browsing is Off, so no market data was retrieved. Switch to Auto to request current source data.', 'browsing-off');
    if (typeof fetchMarket !== 'function') return unavailable(route, 'The market data connection is not available right now.', 'market-unavailable');
    try {
      const market = await fetchMarket(route.ticker, { signal });
      aborted(signal);
      return marketResult(route, market) || unavailable(route, 'The market source did not return usable daily data for that ticker.', 'invalid-market');
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw new DOMException('Orbit request canceled.', 'AbortError');
      return unavailable(route, 'The market data request could not finish. Check the ticker and try again.', 'market-unavailable');
    }
  }
  if (route.agent === 'stocks' && route.tickers?.length > 1) return unavailable(route, 'Choose one stock ticker at a time to request its market history.', 'multiple-tickers');
  let sources = route.followup ? relevant(snapshot.references, route.query) : [];
  let issue;
  if (route.agent === 'study') sources = sources.filter(source => new URL(source.url).hostname === 'en.wikipedia.org');
  if (!sources.length && route.browse) {
    if (route.query.length > 200) return unavailable(route, 'Use a shorter search topic of 200 characters or fewer.', 'query-too-long');
    try {
      const rows = await search(route.query, { signal, agent: route.agent });
      sources = references(rows);
      if (!Array.isArray(rows) || rows.length && !sources.length) issue = referenceIssue({ code: 'invalid-response' });
      if (route.agent === 'study') sources = sources.filter(source => new URL(source.url).hostname === 'en.wikipedia.org');
      aborted(signal);
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError' || error?.code === 'aborted') throw new DOMException('Orbit request canceled.', 'AbortError');
      issue = referenceIssue(error);
    }
  }
  if (sources.length) {
    if (route.agent === 'study') return studyResult(route, sources);
    const selected = bestReferencePassage(prompt, route.query, sources);
    return { ...route, kind: 'reference', address: null, sources, answer: selected ? { quote: selected.quote, sourceId: selected.source.id } : null,
      text: selected ? `${selected.quote}\n\nSource: ${selected.source.title}` : 'Here are public sources for this question. Open a source to read more.' };
  }
  if (route.agent === 'study') return issue ? unavailable(route, issue.message, issue.code)
    : unavailable(route, 'No usable reference facts were found. Try a more specific study topic.', 'no-study-facts');
  // A generated response cannot fulfill an explicit request for evidence.
  if (typeof answerLocal === 'function' && workflow !== 'research' && route.agent === 'browser'
      && !/\b(?:sources?|references?|verify|cite|citations?|news|today|latest|current|peer.reviewed)\b/i.test(prompt)) {
    try {
      const answer = await answerLocal(prompt, { signal, agent: route.agent, context: snapshot });
      aborted(signal);
      const text = typeof answer === 'string' ? answer : typeof answer?.text === 'string' ? answer.text : '';
      if (text.trim()) return { ...route, kind: 'local', address: null, text, sources: [], private: true,
        label: 'On-device AI', fallback: true, sourceIssue: issue || { code: 'no-results', message: 'No matching references were found.' } };
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw new DOMException('Orbit request canceled.', 'AbortError');
    }
  }
  return issue ? unavailable(route, issue.message, issue.code)
    : unavailable(route, 'No matching public reference was found. Try a more specific topic.', 'no-results');
}
