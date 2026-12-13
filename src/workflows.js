import { getReaderPage, streamSources } from './online.js';
import { addressIntent, publicAddress } from './state.js';
import { dispatchOrbitPrompt, routeOrbitPrompt } from './router.js';
import { activeTabText, keySentences, workspaceAnswer, workspaceRequest } from './workspace-answers.js';
import { answerTurboCalculation, detectTurboToolCommand, runTurboTool } from './turbo-tools.js';
import { bestReferencePassage } from './turbo-search.js';
import { agentById } from './intent.js';

const localResult = (text, heading = 'Answer') => ({ kind: 'local', agent: 'general', label: 'Turbo AI', heading, text, sources: [] });
const failure = (text, label) => ({ kind: 'unavailable', label, text, sources: [] });
const summaryCommand = /^(?:please\s+)?(?:summari[sz]e|give me (?:a )?summary (?:of )?|tl;?dr)\b[:\s]*/i;
const privateMaterial = /[\n\r]|[{}]|(?:\w+@[\w.-]+\.\w+)|\b(?:my|our|private|password|token|secret)\b/i;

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
  return streamSources(query, { signal, onSources, onStep });
}

function digest(label, title, points, sources, extra = {}) {
  const body = points.length === 1 ? points[0] : points.map(line => '- ' + line).join('\n');
  return { kind: 'digest', label, heading: title, points, text: title + '\n\n' + body, sources, ...extra };
}

function referenceAnswer(sources, topic, question, label) {
  const best = bestReferencePassage(question, topic, sources);
  const lead = best?.source || sources[0];
  const heading = lead.title;
  const points = keySentences(lead.excerpt, 3);
  if (best && !points.includes(best.quote)) points.unshift(best.quote);
  const facts = points.length ? points.slice(0, 3) : ['Open a source below to read the article.'];
  return digest(label, heading, facts, sources, { citation: lead.url, query: topic, agent: 'browser' });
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
  return digest('Summarize', title, keySentences(content), sources, { private: true });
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

export function chooseWorkflow(question, selected = 'auto') {
  if (/^(?:(?:please )?summari[sz]e )?(?:this|the active|my active|the current|my current) (?:tab|page|article|website)[.!?]*$/i.test(question)) return 'summarize';
  if (selected === 'tabs' || workspaceRequest(question)) return 'tabs';
  if (selected === 'summarize' || summaryCommand.test(question)) return 'summarize';
  if (selected === 'auto' && /\b(?:code example|javascript|html|css|web api|debug)\b/i.test(question)) return 'code';
  return selected;
}

export async function runWorkflow(question, {
  workflow = 'auto', context, previous, source, browse = 'auto', signal,
  localReady, answerLocal, onStep = () => {}, onPartial = () => {},
}) {
  signal.throwIfAborted();
  const name = agentById(workflow)?.name || 'Turbo AI';
  if (workflow === 'tabs') {
    onStep('Looking through your Orbit tabs');
    return workspaceAnswer(question, context);
  }
  if (workflow === 'summarize') return summarize(question, { source, context, previous, browse, signal, onStep });
  const tool = detectTurboToolCommand(question);
  const calculation = answerTurboCalculation(question) ?? answerTurboCalculation('calculate ' + question);
  if (tool || calculation) {
    onStep('Calculating on this device');
    return { ...localResult(calculation || runTurboTool(tool.id, tool.input).text, tool ? 'Quick tool' : 'Calculation'),
      private: Boolean(tool) || browse === 'off' };
  }
  const last = previous?.result;
  const prior = last && !last.private ? { agent: last.agent, ticker: last.market?.symbol, query: last.query, references: last.sources } : undefined;
  const route = routeOrbitPrompt(question, { context: prior, workflow, browse });
  const onSources = sources => {
    if (!sources.length || signal.aborted) return;
    onStep('Reading ' + sources.length + (sources.length === 1 ? ' source' : ' sources'));
    onPartial(referenceAnswer(sources, route.query, question, name));
  };
  if (workflow === 'code') return codeAnswer(question, { signal, onStep, onSources, answerLocal, browse, localReady });
  if (browse === 'off' || !route.address && (workflow === 'ask' && localReady || privateMaterial.test(question))) {
    onStep('Answering on this device');
    const answer = await answerLocal(question, { signal, agent: route.agent });
    return { ...localResult(answer), label: name, private: true };
  }
  onStep(route.agent === 'stocks' ? 'Checking daily market data' : 'Looking up the topic');
  const result = await dispatchOrbitPrompt(question, {
    workflow, browse, signal, context: prior, fetchMarket,
    search: (query, options) => searchPublic(query, { ...options, onStep, onSources }),
    answerLocal: localReady ? answerLocal : undefined,
  });
  signal.throwIfAborted();
  if (result.kind === 'reference') {
    if (result.sources.some(item => /^(?:research|technology):/.test(item.id))) {
      return { ...result, label: name, text: 'Relevant publications and articles' };
    }
    return referenceAnswer(result.sources, result.query, question, name);
  }
  if (result.kind === 'study') return { ...result, label: workflow === 'study' ? 'Study' : result.label };
  return result;
}

export function followUps(result) {
  if (result.kind === 'workspace') return [
    { question: 'Find notes in Study', workflow: 'tabs' },
    { question: 'Show my Workshop tabs', workflow: 'tabs' },
    { question: 'Summarize my open tabs', workflow: 'tabs' },
  ];
  const topic = result.sources?.find(item => publicAddress(item.url)?.hostname === 'en.wikipedia.org')?.title;
  if (result.sources?.length) return [
    { question: 'Summarize these sources', workflow: 'summarize' },
    ...(topic ? [{ question: 'Quiz me on ' + topic, workflow: 'study' },
      { question: 'Research ' + topic, workflow: 'research' }] : []),
  ];
  if (result.kind === 'unavailable' || result.kind === 'address') return [];
  return [{ question: 'Summarize the last answer', workflow: 'summarize' }];
}
