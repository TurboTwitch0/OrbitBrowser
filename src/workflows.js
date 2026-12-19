import { getReaderPage, streamSources } from './online.js';
import { addressIntent, publicAddress } from './state.js';
import { dispatchOrbitPrompt, routeOrbitPrompt, studyResult } from './router.js';
import { activeTabText, keySentences, scanWorkspace, workspaceAnswer, workspaceRequest } from './workspace-answers.js';
import { answerTurboCalculation, detectTurboToolCommand, runTurboTool } from './turbo-tools.js';
import { comparisonSource, comparisonTopics, digest, referenceAnswer } from './evidence.js';
import { instantPreview, refreshInstant } from './instant.js';
import { agentById, summaryCommand } from './intent.js';
export { chooseWorkflow } from './intent.js';
export { followUps } from './follow-ups.js';
import { answerInContext } from './conversation.js';
import { rankPassages } from './passages.js';
import { followUpAnswer } from './reasoning.js';
import { solveMath } from './math-solver.js';
import { writeAnswer } from './writer.js';

const localResult = (text, heading = 'Answer') => ({ kind: 'local', agent: 'general', label: 'Turbo AI', heading, text, sources: [] });
const failure = (text, label) => ({ kind: 'unavailable', label, text, sources: [] });
const privateMaterial = /[\n\r]|[{}]|(?:\w+@[\w.-]+\.\w+)|\b(?:my|our|private|password|token|secret)\b/i;
const wikiArticle = item => /^wikipedia:\d+$/.test(item?.id) && item.excerpt && publicAddress(item.url)?.hostname === 'en.wikipedia.org';

// Never use a workspace title, Reader selection or assistant-generated text
// to construct an online query. Look up only a missing, user-entered topic.
async function continueComparison(question, articles, { signal, browse, onStep }) {
  if (!articles.length || privateMaterial.test(question)) return;
  const pair = comparisonTopics(question);
  if (!pair.length && articles.length >= 2 && /^(?:compare (?:those|them|both|these)(?: two)?|how do they (?:differ|compare))[?!. ]*$/i.test(question)) {
    pair.push(articles[0].title, articles[1].title);
  }
  if (!pair.length) return;
  const matches = pair.map(part => {
    if (/^(?:it|that|this|the first (?:one|source))$/i.test(part)) return articles[0];
    if (/^the second (?:one|source)$/i.test(part)) return articles[1];
    return comparisonSource(part, articles);
  });
  const missing = matches.findIndex(item => !item);
  if (!matches.some(Boolean)) return;
  onStep('Reusing cited sources');
  if (missing !== -1 && browse === 'auto' && !/^(?:it|that|this|the (?:first|second) (?:one|source))$/i.test(pair[missing])) {
    onStep('Looking up the other topic');
    try {
      const sources = await streamSources(pair[missing], { signal, onStep });
      matches[missing] = comparisonSource(pair[missing], sources);
    } catch { signal.throwIfAborted(); }
  }
  if (matches[0] && matches[0].url === matches[1]?.url) return failure('Choose two different topics to compare.', 'Research');
  const topic = matches.map((source, i) => source?.title || pair[i]).join(' vs. ');
  const answer = referenceAnswer(matches.filter(Boolean), topic, topic, 'Research');
  return { ...answer, quiet: true, private: true, publicEvidence: true };
}

async function readCitedArticle(source, signal, onStep) {
  onStep('Reading the full cited article');
  try {
    const page = await getReaderPage(source.url, signal, { citation: true });
    if (publicAddress(page.url)?.hostname !== 'en.wikipedia.org' || !page.paragraphs.length) return;
    return { ...source, expanded: true, excerpt: page.paragraphs.join('\n').slice(0, 48000) };
  } catch { signal.throwIfAborted(); }
}

// Search for the subject, then test its text against the actual measurement.
// The first full-text search hit for the entire question can be unrelated.
export function factTopic(question) {
  const text = question.trim().replace(/[?!.]+$/, '');
  if (text.length > 175 || privateMaterial.test(text)) return;
  const patterns = [
    /^how many .{1,36}? (?:does|do|did) (.{2,80}?) (?:have|contain|include|hold|support)$/i,
    /^how many .{1,36}? are (?:there )?(?:in|on) (.{2,80})$/i,
    /^how far is (.{2,80}?) from .+$/i,
    /^how (?:tall|high|deep|wide|old|long|fast) is (.{2,80})$/i,
    /^when was (.{2,80}?) (?:born|built|founded|released|established|invented|created|completed|discovered|formed)$/i,
  ];
  for (const pattern of patterns) {
    const subject = pattern.exec(text)?.[1];
    if (!subject || !/^[\p{L}\p{N}][\p{L}\p{N} ’'()-]*$/u.test(subject) ||
        /\b(?:i|you|we|me|yours?|our|my|mine|them|they|it|its|his|her|she|he|that|this|these|there|those|today|now|here)\b/i.test(subject)) continue;
    return { subject, focus: text.replace(subject, 'it') };
  }
}

async function measurementAnswer(fact, { signal, onStep, previous, label }) {
  let source = comparisonSource(fact.subject, previous);
  if (!source) {
    onStep('Finding the source article');
    try {
      const articles = await streamSources(fact.subject, { signal, onStep });
      source = comparisonSource(fact.subject, articles);
    } catch { signal.throwIfAborted(); }
  }
  if (!source) return;
  onStep('Checking the requested quantity');
  const matches = article => rankPassages([{ title: article.title, text: article.excerpt }], fact.focus)
    .filter(row => row.direct && /[.!?][”’"')\]]*$/.test(row.quote));
  let rows = matches(source);
  if (!rows.length && !source.expanded) {
    const expanded = await readCitedArticle(source, signal, onStep);
    if (expanded) rows = matches(expanded);
  }
  // A measurement question asks for a single fact. Avoid appending a
  // runner-up about a different time period or a neighboring landmark.
  const points = rows.slice(0, 1).map(row => row.quote);
  const citation = points.length ? { ...source, excerpt: points.join(' '), expanded: false } : source;
  onStep('Linking evidence');
  return digest(label, source.title, points, [citation], {
    agent: 'browser', query: source.title, citations: points.map(() => source.url),
    ...(!points.length ? { caveat: 'I couldn’t verify that measurement from this article. Open the source to check it directly.' } : {}),
  });
}

async function fetchMarket(ticker, { signal }) {
  const response = await fetch('/api/orbit-market?' + new URLSearchParams({ symbol: ticker }),
    { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
  if (!response.ok) throw new Error('The market data source is unavailable.');
  return response.json();
}

async function searchPublic(query, { signal, agent, onSources, onStep }) {
  const source = /\b(?:journal articles?|peer.reviewed|scientific papers?|research papers?|scholarly)\b/i.test(query) ? 'research'
    : /\b(?:latest|today|recent|news|updates?)\b/i.test(query) && /\b(?:technology|tech|software|ai|internet|open source)\b/i.test(query) ? 'technology' : null;
  if (agent !== 'study' && source) {
    onStep(source === 'research' ? 'Searching Crossref' : 'Checking technology headlines');
    try {
      const topic = query.replace(/\b(?:show|find|me|the|latest|today(?:’s|'s)?|recent|updates?|news|academic|scholarly|research papers?|scientific papers?|peer.reviewed|journal articles?|about|on)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      const response = await fetch('/api/orbit-web?' + new URLSearchParams({ q: topic || query, source }), {
        signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
      });
      if (response.ok) {
        const payload = await response.json();
        if (Array.isArray(payload.results) && payload.results.length) return payload.results.map((item, index) => ({
          id: source + ':' + index, title: item.title, url: item.url,
          excerpt: [item.publisher || payload.provider, item.publishedAt?.slice(0, 10)].filter(Boolean).join(' · '),
        }));
      }
    } catch { signal.throwIfAborted(); }
  }
  const parts = comparisonTopics(query);
  if (!parts.length) return streamSources(query, { signal, onSources, onStep });
  onStep('Looking up both topics');
  const evidence = [];
  const combined = () => evidence.filter(Boolean);
  const tasks = parts.map((part, i) => streamSources(part, { signal, onSources: items => {
    const article = comparisonSource(part, items);
    if (!article || evidence[i]?.url === article.url) return;
    evidence[i] = article;
    onSources(combined());
  } }));
  const completed = await Promise.allSettled(tasks);
  signal.throwIfAborted();
  if (completed.every(item => item.status === 'rejected')) throw completed[0].reason;
  return combined();
}

function instantResult(answer) {
  const definition = answer.kind === 'definition';
  const heading = definition ? answer.value : answer.label;
  const sourceTitle = answer.kind === 'currency' ? 'European Central Bank · Euro reference rates' :
    definition ? 'Wiktionary · ' + answer.value + ' · CC BY-SA 3.0' : answer.detail;
  const sources = answer.url ? [{ url: answer.url, title: sourceTitle, excerpt: answer.detail }] : [];
  const value = definition ? answer.detail : answer.value + '\n' + answer.detail;
  return digest('Turbo AI', heading, [value], sources, {
    instant: answer.kind, reverse: answer.reverse, citations: [answer.url], quiet: true,
  });
}

// Yield between CPU stages so the user can stop the request or see the current
// operation. No simulated progress or artificial network delay.
async function yieldWork(signal) {
  if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
  else await Promise.resolve();
  signal.throwIfAborted();
}

async function summarize(question, { source, context, previous, browse, signal, onStep }) {
  const text = question.replace(summaryCommand, '').trim();
  const pageRequest = /^(?:(?:this|the|my|current|active|open)\s+)*(?:page|article|site|tab|website|source)[.!?]*$/i.test(text);
  const last = previous?.result;
  const previousRequest = /^(?:(?:this|that|these|the|your|last|previous)\s+)*(?:answer|results?|sources?|reply)[.!?]*$/i.test(text);
  let item = source;
  let content = '';
  let title = 'Key points';
  let sources = [];
  if (!item && previousRequest && last) {
    title = last.heading || 'Highlights';
    content = last.sources?.map(entry => entry.excerpt).filter(Boolean).join(' ') || last.text;
    sources = last.sources || [];
  } else if (!item && (!text || pageRequest || /^(?:it|this|that)$/i.test(text))) {
    item = context.page;
    if (!item) {
      const tab = activeTabText(context);
      if (tab) { title = tab.title; content = tab.text; }
    }
  } else if (!item) {
    const { url, invalid } = addressIntent(text);
    if (url) item = { url: url.href, title: url.hostname };
    else if (invalid) return failure('Use a public HTTPS address or paste the passage you want to summarize.', 'Summarize');
    else content = text;
  }
  if (item) {
    title = item.title;
    content = item.paragraphs?.join(' ') || item.excerpt || '';
    if (!content && browse === 'auto') {
      onStep('Reading the public page');
      try {
        const document = await getReaderPage(item.url, signal);
        content = document.paragraphs.join(' ');
        title = document.title || title;
      } catch { signal.throwIfAborted(); }
    }
    sources = [{ url: item.url, title, excerpt: content.slice(0, 480) }];
  }
  signal.throwIfAborted();
  if (!content) return { ...failure('There’s no readable text here yet. Paste a passage into @Summarize or try a public article.', 'Summarize'), private: true, sources };
  onStep('Selecting key sentences');
  const points = keySentences(content);
  return digest('Summarize', title, points, sources, { private: true,
    citations: points.map(point => sources.find(entry => entry.excerpt?.includes(point))?.url || (item ? item.url : undefined)),
  });
}

function documentationTopic(question) {
  return question.replace(/^(?:how (?:do i|can i|to)|show me|explain|what (?:is|are)|help me (?:with )?|write (?:a )?(?:function|code) (?:to )?)\s+/i, '')
    .replace(/\b(?:in|using|with) (?:java\s?script|js)\b/i, ' JavaScript').replace(/[?.!]+$/, '').trim();
}

async function codeAnswer(question, { signal, onStep, onSources, answerLocal, browse, localReady }) {
  const useLocal = browse === 'off' || privateMaterial.test(question) || localReady;
  if (useLocal) {
    onStep('Working through the code on this device');
    const text = await answerLocal(question, { signal, agent: 'build' });
    return { ...localResult(text, 'Code'), label: 'Code', private: true };
  }
  const topic = documentationTopic(question);
  if (!topic || topic.length > 200) return failure('Use a shorter documentation topic, or load the local model for a longer code question.', 'Code');
  const docs = await streamSources(topic, { kind: 'code', signal, onSources, onStep });
  if (docs.length) return referenceAnswer(docs, topic, question, 'Code');
  return failure('No matching MDN documentation was found. Try a web API or JavaScript method name, or load the local model.', 'Code');
}

export async function runWorkflow(question, {
  workflow = 'auto', context, previous, source, browse = 'auto', signal,
  localReady, answerLocal, pageScope, semantic, onStep = () => {}, onPartial = () => {},
}) {
  signal.throwIfAborted();
  const name = agentById(workflow)?.name || 'Turbo AI';
  const preview = !source && !pageScope && !['tabs', 'code', 'study', 'summarize'].includes(workflow) ? instantPreview(question) : {};
  if (['clock', 'calendar', 'percent'].includes(preview.answer?.kind)) {
    onStep(preview.answer.label + ' on this device');
    return { ...instantResult(preview.answer), private: browse === 'off' };
  }
  const last = previous?.result;
  const publicSources = !pageScope && (!last?.private || last.publicEvidence) ? last?.sources?.filter(wikiArticle) || [] : [];
  if (!source) {
    if (publicSources.length && !['tabs', 'code'].includes(workflow) && !workspaceRequest(question, context)) {
      const lead = publicSources.find(item => item.url === last.citations?.[0]);
      const articles = lead ? [lead, ...publicSources.filter(item => item !== lead)] : publicSources;
      const comparison = await continueComparison(question, articles, { signal, browse, onStep });
      if (comparison) return comparison;
    }
    const readMore = browse === 'auto' && !privateMaterial.test(question) && publicSources.length
      ? item => publicSources.some(source => source.url === item.url) && readCitedArticle(item, signal, onStep) : undefined;
    if (last && !['tabs', 'code', 'write', 'math'].includes(workflow)) {
      const reasoning = await followUpAnswer(question, {
        last, browse, signal, onStep, readMore,
        lookUp: browse === 'auto' && !privateMaterial.test(question)
          ? topic => streamSources(topic, { signal, onStep }) : undefined,
      });
      signal.throwIfAborted();
      if (reasoning) return reasoning;
    }
    const answer = await answerInContext(question, { context, previous, pageScope, signal, onStep, semantic, readMore });
    signal.throwIfAborted();
    if (answer) return answer;
  }
  if (workflow === 'math') {
    onStep('Working through the math steps');
    const solved = solveMath(question);
    if (solved) return { ...localResult(solved.text, 'Math'), label: 'Math', private: true };
  }
  if (workflow === 'write') {
    onStep('Revising your writing on this device');
    const answer = writeAnswer(question, { context, previous, source });
    return { ...localResult(answer.text, 'Writer'), label: 'Writer', private: true };
  }
  if (workflow === 'tabs') {
    onStep('Scanning open tabs');
    await yieldWork(signal);
    const index = scanWorkspace(context);
    onStep('Checking notes and Canvas');
    await yieldWork(signal);
    const answer = workspaceAnswer(question, context, index);
    onStep(answer.plan ? 'Building a Canvas plan' : 'Grouping matches by space');
    return answer;
  }
  if (workflow === 'summarize') return summarize(question, { source, context, previous, browse, signal, onStep });
  if (workflow !== 'study' && workflow !== 'code') {
    let { answer, request } = preview;
    if (browse === 'auto' && request && (request.kind === 'rates' || workflow !== 'research' && !answer)) {
      if (answer) onPartial(instantResult(answer));
      onStep(request.kind === 'rates' ? 'Checking the ECB reference date' : 'Checking the dictionary');
      await refreshInstant(request, signal);
      answer = instantPreview(question).answer || answer;
    }
    if (answer && (workflow !== 'research' || ['unit', 'currency', 'math', 'tip', 'split', 'count', 'color', 'base', 'roman', 'element'].includes(answer.kind))) {
      onStep(answer.label + ' on this device');
      return { ...instantResult(answer), private: browse === 'off' };
    }
  }
  const solved = workflow === 'math' || /^(?:solve|find x|calculate x)\b/i.test(question.trim()) && question.includes('=') ? solveMath(question) : null;
  if (solved) {
    onStep('Working through the math steps');
    return { ...localResult(solved.text, 'Math'), label: 'Math', private: true };
  }
  const tool = detectTurboToolCommand(question);
  const calculation = answerTurboCalculation(question) ?? answerTurboCalculation('calculate ' + question);
  if (tool || calculation) {
    onStep('Calculating on this device');
    return { ...localResult(calculation || runTurboTool(tool.id, tool.input).text, tool ? 'Quick tool' : 'Calculation'),
      private: Boolean(tool) || browse === 'off' };
  }
  const prior = last && !last.private ? { agent: last.agent, ticker: last.market?.symbol, query: last.query, references: last.sources } : undefined;
  const route = routeOrbitPrompt(question, { context: prior, workflow, browse });
  const onSources = sources => {
    if (!sources.length || signal.aborted) return;
    onStep('Reading ' + sources.length + (sources.length === 1 ? ' source' : ' sources'));
    onPartial(referenceAnswer(sources, route.query, question, name));
  };
  if (workflow === 'code') {
    const answer = await codeAnswer(question, { signal, onStep, onSources, answerLocal, browse, localReady });
    onStep(answer.sources.length ? 'Linking documentation' : 'Formatting the answer');
    return answer;
  }
  const asksCitedTopic = /^(?:quiz me (?:on|about) |(?:make|create|give me|start|do)\s+(?:me\s+)?(?:a\s+|an\s+|some\s+)?(?:multiple[- ]choice\s+|practice\s+|mock\s+)?(?:quiz|exam|test|study notes?)\s+(?:on|about|covering)\s+)/i.test(question);
  const cited = route.agent === 'study' && asksCitedTopic
    && publicSources.find(item => item.title?.toLowerCase() === route.query.toLowerCase());
  if (cited) {
    onStep('Reviewing the cited article');
    onStep('Building active recall questions');
    return { ...studyResult(route, [cited]), label: 'Study', private: browse === 'off' || Boolean(last.private), quiet: browse === 'off' };
  }
  if (browse === 'off' || !route.address && (workflow === 'ask' && localReady || privateMaterial.test(question))) {
    onStep('Answering on this device');
    const answer = await answerLocal(question, { signal, agent: route.agent });
    return { ...localResult(answer), label: name, private: true };
  }
  const fact = workflow !== 'study' && !route.address && !route.addressBlocked && factTopic(question);
  if (fact) {
    const answer = await measurementAnswer(fact, { signal, onStep, previous: publicSources, label: name });
    signal.throwIfAborted();
    if (answer) return answer;
  }
  onStep(route.agent === 'stocks' ? 'Checking daily market data' : 'Looking up the topic');
  const result = await dispatchOrbitPrompt(question, {
    workflow, browse, signal, context: prior, fetchMarket,
    search: (query, options) => searchPublic(query, { ...options, onStep, onSources }),
    answerLocal: localReady ? answerLocal : undefined,
  });
  signal.throwIfAborted();
  if (result.kind === 'reference') {
    onStep('Matching passages to the question');
    await yieldWork(signal);
    if (result.sources.some(item => /^(?:research|technology):/.test(item.id))) {
      return { ...result, label: name, text: 'Relevant publications and articles' };
    }
    const answer = referenceAnswer(result.sources, result.query, question, name);
    onStep('Linking citations');
    return answer;
  }
  if (result.kind === 'study') {
    onStep('Building active recall questions');
    return { ...result, label: workflow === 'study' ? 'Study' : result.label };
  }
  return result;
}
