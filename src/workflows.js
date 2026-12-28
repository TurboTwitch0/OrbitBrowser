import { evidenceAnswer } from './citation-evidence.js';
import { matchingLessonSources, refersToLesson } from './lesson-sources.js';
import { lessonReply } from './lessons.js';
import { isPrivatePrompt, modelRequest } from './private-input.js';
import { getReaderPage, streamSources } from './online.js';
import { referenceIssue } from './reference-issue.js';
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
import { writeAnswer, writingReply } from './writer.js';
import { normalizeQuestion, smallTalkAnswer } from './language.js';
import { clarificationFor } from './clarify.js';
import { currentInfo, freshnessAnswer, applyFreshness } from './freshness.js';
import { mathReply } from './math-reason.js';
import { codeHelpAnswer, containsCode } from './code-help.js';
import { applyAnswerStyle, applyMemoryStyle, resolveFollowupQuestion, contextualFollowUp, styleContinuation, styleRequest } from './answer-style.js';
import { rememberedName, memoryAnswerStyle } from './memory.js';
import { explainConfidence } from './confidence.js';
import { planCoordinator, runCoordinator } from './agent-coordinator.js';
export { runCoordinator };
import { analyzeData, claimsFrom, critiqueText, dataFromQuestion, factCheckClaims, organizeChecklist, presentationOutline } from './agent-tools.js';
import { agentSystemById } from './agent-system.js';
import { buildTeachLesson, saveTeachSession } from './learning.js';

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
  let articles = previous || [];
  if (!source) {
    onStep('Finding the source article');
    try {
      articles = await streamSources(fact.subject, { signal, onStep });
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
  if (!points.length && /^when\b/i.test(fact.focus || '')) return;
  if (!points.length) return failure('I couldn’t verify that measurement from this article. Open the source to check it directly.', label);
  const citation = points.length ? { ...source, excerpt: points.join(' '), expanded: false } : source;
  const { findContradictions, contradictionNote } = await import('./verify.js');
  const matching = (articles || []).filter(item => item?.excerpt && comparisonSource(fact.subject, [item]));
  const conflicts = findContradictions(matching.length >= 2 ? matching : [source], fact.focus.replace(/\bit\b/, fact.subject));
  const caveat = !points.length ? 'I couldn’t verify that measurement from this article. Open the source to check it directly.' : contradictionNote(conflicts);
  onStep('Linking evidence');
  const conflicting = new Set(conflicts.flatMap(group => group.values.map(row => row.url)));
  const cited = [citation, ...matching.filter(item => item.url !== source.url && conflicting.has(item.url))];
  const answer = digest(label, source.title, points, cited, {
    agent: 'browser', query: source.title, citations: points.map(() => source.url),
    ...(caveat ? { caveat } : {}), ...(conflicts.length ? { contradictions: conflicts } : {}),
  });
  if (conflicts.length) answer.contradictions = conflicts;
  return answer;
}

async function fetchMarket(ticker, { signal }) {
  const response = await fetch('/api/orbit-market?' + new URLSearchParams({ symbol: ticker }),
    { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
  if (!response.ok) throw new Error('The market data source is unavailable.');
  return response.json();
}

async function searchPublic(query, { signal, agent, onSources, onStep, onIssue }) {
  const source = /\b(?:journal articles?|peer.reviewed|scientific papers?|research papers?|scholarly)\b/i.test(query) ? 'research'
    : /\b(?:latest|today|recent|breaking|current|news|updates?)\b/i.test(query) && /\b(?:technology|tech|software|ai|internet|open source|world|politics|sports|business)\b/i.test(query)
      || /\b(?:latest|today's|todays|breaking|recent)\s+(?:news|headlines?|updates?)\b/i.test(query) ? 'technology' : null;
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
  if (!parts.length) return streamSources(query, { signal, onSources, onStep, onIssue });
  onStep('Looking up both topics');
  const evidence = [];
  const combined = () => evidence.filter(Boolean);
  const tasks = parts.map((part, i) => streamSources(part, { signal, onIssue, onSources: items => {
    const article = comparisonSource(part, items);
    if (!article || evidence[i]?.url === article.url) return;
    evidence[i] = article;
    onSources(combined());
  } }));
  const completed = await Promise.allSettled(tasks);
  signal.throwIfAborted();
  const failed = completed.find(item => item.status === 'rejected');
  if (failed && !combined().length) throw failed.reason;
  if (failed) onIssue(referenceIssue(failed.reason));
  return combined();
}

function instantResult(answer) {
  const definition = answer.kind === 'definition';
  const heading = definition ? answer.value : answer.label;
  const sourceTitle = answer.kind === 'currency' ? 'European Central Bank · Euro reference rates' :
    definition ? 'Wiktionary · ' + answer.value + ' · CC BY-SA 3.0' : answer.detail;
  const sources = answer.url ? [{ url: answer.url, title: sourceTitle, excerpt: answer.detail }] : [];
  const value = definition ? `${answer.value}: ${answer.detail}` : answer.value + '\n' + answer.detail;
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
  // A search tab's URL is a link to the user's external engine. Only
  // summarize what Orbit displayed, without sending the query there.
  if (item?.search === true) {
    const entries = (Array.isArray(item.results) ? item.results : []).filter(entry =>
      publicAddress(entry?.url) && typeof entry.title === 'string' && entry.title.trim()).slice(0, 5);
    if (!entries.length) return { ...failure('Open a result or retry the search before summarizing.', 'Summarize'), private: true };
    const points = entries.map(entry => keySentences(entry.excerpt || '').find(line =>
      /[.!?。！？]$/u.test(line) && !/\.{2,}$|^\d+\s+comments?\b/i.test(line)) || entry.title);
    return digest('Summarize', 'Top results for ' + item.title, points, entries, {
      private: true, searchDigest: true, citations: entries.map(entry => entry.url),
      caveat: 'Based on search titles and excerpts. Open a source to check the full page.',
    });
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
    ...(previousRequest && last ? { caveat: 'This is a summary of the cited sources only.' } : {}),
  });
}

function documentationTopic(question) {
  return question.replace(/^(?:how (?:do i|can i|to)|show me|explain|what (?:is|are)|help me (?:with )?|write (?:a )?(?:function|code) (?:to )?)\s+/i, '')
    .replace(/\b(?:in|using|with) (?:java\s?script|js)\b/i, ' JavaScript').replace(/[?.!]+$/, '').trim();
}

async function codeAnswer(question, { signal, onStep, onSources, onIssue, answerLocal, browse, localReady }) {
  const useLocal = browse === 'off' || privateMaterial.test(question) || containsCode(question) || localReady;
  if (useLocal) {
    if (!answerLocal) return failure('A local model is needed for this code question. Load Lite or ask about a specific error.', 'Code');
    onStep('Working through the code on this device');
    const text = await answerLocal(question, { signal, agent: 'build' });
    return { ...localResult(text, 'Code'), label: 'Code', private: true };
  }
  const topic = documentationTopic(question);
  if (!topic || topic.length > 200) return failure('Use a shorter documentation topic, or load the local model for a longer code question.', 'Code');
  let docs;
  try {
    docs = await streamSources(topic, { kind: 'code', signal, onSources, onStep, onIssue });
  } catch (error) {
    signal.throwIfAborted();
    const issue = referenceIssue(error);
    return { ...failure(issue.message, 'Code'), error: issue };
  }
  if (docs.length) return referenceAnswer(docs, topic, question, 'Code');
  return failure('No matching MDN documentation was found. Try a web API or JavaScript method name, or load the local model.', 'Code');
}

// Agents with their own deterministic tools. They never invent output: a tool
// that cannot work returns a clear failure instead of a guess.
const TOOL_WORKFLOWS = new Set(['factcheck', 'presentation', 'organize', 'analyze', 'critique', 'translate', 'brainstorm', 'teach']);
const TOOL_AGENT = {
  factcheck: 'factcheck', presentation: 'presentation', organize: 'organizer', analyze: 'dataanalyst',
  critique: 'critic', translate: 'translator', brainstorm: 'brainstorm', teach: 'teacher',
};

function requestTopic(question) {
  return cleanText(question)
    .replace(/^(?:fact[- ]?check|verify|create|make|build|prepare|write|explain|teach me|translate|analy[sz]e|organi[sz]e|critique|review)\b/i, ' ')
    .replace(/\b(?:a\s+|an\s+|the\s+)?(?:presentation|slide deck|slides|outline|checklist|plan|findings|claims|facts|data|table|numbers)\b/gi, ' ')
    .replace(/\b(?:for|on|about|from|into|to|in)\s+/i, ' ').replace(/[:?!.]+$/, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}
const cleanText = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function evidenceFrom(result) {
  const sources = !result?.private || result.publicEvidence ? (result?.sources || []).filter(item => item?.url && item?.excerpt) : [];
  const points = [];
  for (const point of Array.isArray(result?.points) ? result.points : []) {
    if (typeof point === 'string' && point.length >= 20) points.push(point.replace(/\s*\[\d+\]\s*$/, '').trim());
  }
  for (const note of Array.isArray(result?.study?.notes) ? result.study.notes : []) {
    if (typeof note?.text === 'string' && note.text.length >= 20) points.push(note.text.trim());
  }
  return { sources, points: [...new Set(points)] };
}

async function toolWorkflow(kind, question, { previous, browse, signal, onStep, answerLocal, localReady }) {
  const last = previous?.result;
  const label = agentSystemById(TOOL_AGENT[kind])?.name || 'Turbo AI';
  const finish = (result) => ({ ...result, label: result.label || label, agent: TOOL_AGENT[kind],
    ...(last?.private && !last.publicEvidence ? { private: true } : {}) });
  const evidence = evidenceFrom(last);
  const publicLookup = browse === 'auto' && (!last?.private || last.publicEvidence) &&
    !privateMaterial.test(question) && !containsCode(question) && !isPrivatePrompt(question);

  if (kind === 'analyze') {
    const data = dataFromQuestion(question);
    if (!data) return failure('Paste CSV, TSV or a list of numbers after a colon. Example: Analyze: size\n3\n5\n8', label);
    onStep('Reading the pasted data');
    const column = /\bcolumn\s+["“']?([\w .-]{1,40})/i.exec(question)?.[1]?.trim() || '';
    onStep('Computing count, average and spread');
    const analysis = analyzeData(data, { column });
    if (analysis.error) return failure(analysis.error, label);
    return finish(analysis);
  }

  if (kind === 'critique') {
    const pasted = question.replace(/^(?:critique|review|give feedback on|improve)\b[:\s]*/i, '').trim();
    const target = pasted.length >= 20 ? pasted : (typeof last?.text === 'string' ? last.text : '');
    if (!target) return failure('Add the text to review, or ask for a critique after an answer.', label);
    onStep('Counting words, sentences and patterns');
    const review = critiqueText(target, { sources: evidence.sources, label });
    if (review.error) return failure(review.error, label);
    return finish({ ...review, sources: evidence.sources });
  }

  if (kind === 'factcheck') {
    let sources = evidence.sources;
    const asked = question.replace(/^(?:fact[- ]?check|verify)\b[:\s]*/i, '').trim();
    let claims = claimsFrom(last);
    if (asked.length >= 20 && !/^(?:those|these|the) (?:findings|claims|facts|sources|results)/i.test(asked)) claims = [asked];
    if (!claims.length) return failure('Give a claim to check, or research a topic first and then ask for a fact check.', label);
    if (!sources.length && publicLookup) {
      const topic = requestTopic(asked);
      if (topic) {
        onStep('Looking up the claims');
        try { sources = await streamSources(topic, { signal, onStep }); } catch { signal.throwIfAborted(); }
      }
    }
    onStep('Matching each claim to a source passage');
    const checked = factCheckClaims(claims, sources, { topic: last?.heading || requestTopic(asked) });
    if (checked.error) return failure(checked.error, label);
    return finish(checked);
  }

  if (kind === 'presentation') {
    let { sources, points } = evidence;
    const topic = requestTopic(question) || last?.heading || '';
    if (!points.length && !sources.length && publicLookup && topic) {
      onStep('Looking up the topic');
      try { sources = await streamSources(topic, { signal, onStep }); } catch { signal.throwIfAborted(); }
      onStep('Selecting key sentences');
      points = sources.flatMap(source => keySentences(source.excerpt, 2)).slice(0, 6);
    }
    if (!points.length && !sources.length) {
      return failure('No findings were collected yet. Research the topic first, or add the facts you want on the slides.', label);
    }
    onStep('Building slides and speaker notes');
    return finish(presentationOutline({ topic, points, sources }));
  }

  if (kind === 'organize') {
    const points = evidence.points.length ? evidence.points : claimsFrom(last);
    onStep('Ordering the work');
    return finish(organizeChecklist({
      topic: requestTopic(question) || last?.heading || '',
      steps: last?.coordinator?.steps || [], points, sources: evidence.sources,
      questions: last?.points || [],
    }));
  }

  if (kind === 'teach') {
    const explicit = question.replace(/^teach me(?: about| on)?\s*/i, '').replace(/[?.!]+$/, '').trim();
    const freshTopic = explicit && !refersToLesson(explicit);
    const topic = freshTopic ? explicit : last?.heading || evidence.sources[0]?.title || '';
    let sources = matchingLessonSources(freshTopic ? topic : 'this', evidence.sources);
    const citedPoints = !freshTopic || sources.length || last?.heading === topic ? evidence.points : [];
    if (!sources.length && !citedPoints.length && freshTopic && browse === 'auto' &&
        !privateMaterial.test(topic) && !containsCode(topic) && !isPrivatePrompt(topic) && !/\b(?:this|that|these|those|it|them)\b/i.test(topic)) {
      onStep('Looking up the topic');
      try { sources = await streamSources(topic, { signal, onStep }); }
      catch (error) {
        signal.throwIfAborted();
        if (!localReady) return failure(referenceIssue(error).message, label);
      }
    }
    onStep('Building a progressive lesson with understanding checks');
    const built = buildTeachLesson({ subject: topic, sources, notes: citedPoints.join(' '), now: new Date() });
    if (built.ok) {
      saveTeachSession(built.lesson);
      return finish({ kind: 'teach', heading: 'Teach Me · ' + topic,
        sources, citations: [], teach: built.lesson,
        caveat: 'This lesson uses only the cited passages. It does not add new facts.',
        text: built.lesson.intro + ' Each check helps schedule your review on this device.' });
    }
    if (sources.length || citedPoints.length) return failure(built.error, label);
  }

  // Translator, brainstorm and teacher need the on-device model. Say so plainly.
  if (!answerLocal || !localReady) {
    const need = kind === 'translate' ? 'Translation' : kind === 'brainstorm' ? 'Brainstorming' : 'This lesson';
    return failure(`${need} needs the on-device model. Open Browse Web Off or load the model below, then try again.`, label);
  }
  onStep(kind === 'translate' ? 'Translating on this device' : kind === 'brainstorm' ? 'Generating options on this device' : 'Preparing the lesson on this device');
  const text = await answerLocal(question, { signal, agent: TOOL_AGENT[kind] });
  return finish({ ...localResult(text, label), private: true });
}

async function runWorkflowCore(question, {
  workflow = 'auto', context, previous, source, browse = 'auto', signal,
  localReady, answerLocal, pageScope, semantic, onStep = () => {}, onPartial = () => {},
}) {
  signal.throwIfAborted();
  const name = agentById(workflow)?.name || 'Turbo AI';
  if (TOOL_WORKFLOWS.has(workflow)) {
    return toolWorkflow(workflow, question, { previous, browse, signal, onStep, answerLocal, localReady });
  }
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
        lookUp: browse === 'auto' && !privateMaterial.test(question) && publicSources.length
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
    return { ...localResult(answer.text, 'Writer'), label: 'Writer', agent: 'writer', private: true,
      ...(answer.empty ? { clarify: true } : { revision: answer.revised, mode: answer.mode }) };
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
  let issue;
  const onIssue = value => { issue = value; };
  const withIssue = result => issue && result.sources?.length ? { ...result, partial: true, sourceIssue: issue } : result;
  const onSources = sources => {
    if (!sources.length || signal.aborted) return;
    onStep('Reading ' + sources.length + (sources.length === 1 ? ' source' : ' sources'));
    onPartial(referenceAnswer(sources, route.query, question, name));
  };
  if (workflow === 'code') {
    const answer = await codeAnswer(question, { signal, onStep, onSources, onIssue, answerLocal, browse, localReady });
    onStep(answer.sources.length ? 'Linking documentation' : 'Formatting the answer');
    return withIssue(answer);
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
    if (!answerLocal) return failure('This question needs a local model. Load Lite to keep working on this device.', name);
    onStep('Answering on this device');
    const answer = await answerLocal(question, { signal, agent: route.agent });
    return { ...localResult(answer), label: name, private: true, onDevice: true };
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
    search: (query, options) => searchPublic(query, { ...options, onStep, onSources, onIssue }),
    answerLocal: localReady && !fact && !currentInfo(question) && !comparisonTopics(question).length && answerLocal
      ? (prompt, options) => { onStep('Trying the on-device model without sources'); return answerLocal(prompt, options); }
      : undefined,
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
    return withIssue(answer);
  }
  if (result.kind === 'study') {
    onStep('Building active recall questions');
    return withIssue({ ...result, label: workflow === 'study' ? 'Study' : result.label });
  }
  return result;
}

// Public entry point. It adds language normalization, small talk, clarification,
// honest freshness checks, contextual follow-ups, advanced math/offline code
// tools, and response style on top of the core multi-agent workflow.
export async function runWorkflow(question, options = {}) {
  if (!options.signal) options = { ...options, signal: new AbortController().signal };
  const prior = options.previous?.result;
  if (prior && (prior.error || prior.partial || prior.limitation || prior.kind === 'unavailable' || prior.coordinator?.failed)) {
    // Preserve a private selection across an empty lookup. Only references
    // are carried forward, so a refinement cannot spill into a web search.
    const scope = prior.private && prior.references?.length
      ? { result: { private: true, references: prior.references, sources: [], agent: 'tabs' } } : undefined;
    options = { ...options, previous: scope };
  }
  const { workflow = 'auto', context, previous, source, browse = 'auto', signal, pageScope,
    semantic, answerLocal, localReady, skipCoordinator = false,
    onStep = () => {}, onPartial = () => {} } = options;
  if (typeof signal?.throwIfAborted === 'function') signal.throwIfAborted();
  const rawQuestion = typeof question === 'string' ? question : '';
  const direct = modelRequest(rawQuestion);
  if (direct !== null) {
    if (!direct || isPrivatePrompt(rawQuestion) || pageScope || source) {
      return { ...failure('Use /model with a plain prompt. Detach any sources and leave out private commands or credentials.', 'On-device model'), private: true };
    }
    if (!answerLocal) return { ...failure('Load a local model to use /model.', 'On-device model'), private: true };
    onStep('Asking the on-device model');
    const reply = await answerLocal(direct, { signal, agent: 'general' });
    signal?.throwIfAborted?.();
    return reply?.trim() ? { ...localResult(reply, 'On-device model'), label: 'On-device model', private: true, onDevice: true } :
      { ...failure('The local model returned no text. Try a shorter question.', 'On-device model'), private: true };
  }
  if (!source && !pageScope) {
    const evidence = evidenceAnswer(rawQuestion, previous?.result);
    if (evidence) {
      onStep('Checking saved passages on this device');
      return evidence;
    }
  }
  const text = normalizeQuestion(rawQuestion);
  const last = previous?.result;
  const label = agentById(workflow)?.name || 'Turbo AI';
  let freshInfo = currentInfo(text);

  const finish = (result, info = freshInfo) => {
    if (!result || typeof result !== 'object') return result;
    let out = result;
    if (info && out.kind !== 'unavailable' && !(out.kind === 'local' && out.fresh)) {
      out = applyFreshness(out, info);
    }
    if (Array.isArray(out.sources) && out.sources.some(item => /^(?:research|technology):/.test(item?.id || ''))
      && out.text === 'Relevant publications and articles') {
      const lines = out.sources.slice(0, 5).map((item, index) => `[${index + 1}] ${item.title}${item.excerpt ? ' — ' + item.excerpt : ''}`);
      out = { ...out, text: 'Relevant publications and articles\n\n' + lines.join('\n') };
    }
    const wanted = styleRequest(rawQuestion);
    if (out.kind === 'study' && (wanted.simple || wanted.oneSentence || wanted.concise || wanted.bullets || wanted.count || wanted.steps || wanted.detailed)) {
      const notes = out.study?.notes?.map(note => note.text).filter(Boolean) || [];
      const points = notes.length ? notes : (out.points || []).slice();
      out = { ...out, kind: 'digest', heading: out.study?.subject || out.heading || out.label,
        points, sources: out.sources || [] };
    }
    out = applyMemoryStyle(out, memoryAnswerStyle());
    out = applyAnswerStyle(out, rawQuestion);
    out = explainConfidence(out);
    return out;
  };

  if (!source && !pageScope) {
    if (!text) return finish(clarificationFor('', { previous, pageScope, source }), null);
    const social = smallTalkAnswer(text, { name: rememberedName() });
    if (social) return finish(social, null);
    if (['ask', 'auto', 'general', 'study', 'teach', 'math', 'code'].includes(workflow)) {
      const lesson = lessonReply(text, last, { offline: browse === 'off' || globalThis.navigator?.onLine === false });
      if (lesson) {
        onStep('Reading a built-in lesson');
        return { ...lesson, private: true };
      }
    }
    const clarify = clarificationFor(text, { previous, pageScope: pageScope || context?.page, source });
    if (clarify) return finish(clarify, null);
    if (['auto', 'ask', 'write', 'organize'].includes(workflow)) {
      const edited = writingReply(rawQuestion, last);
      if (edited) return finish(edited, null);
    }
    const offlineCode = codeHelpAnswer(rawQuestion, { offline: browse === 'off' });
    if (offlineCode) return finish(offlineCode, null);
    if (['auto', 'ask', 'math', 'general'].includes(workflow)) {
      const math = mathReply(text, last, workflow === 'math');
      if (math) {
        onStep('Working through the math steps');
        if (math.plain) {
          const card = instantPreview(text).answer;
          if (card?.kind === 'math') return finish({ ...instantResult(card), calculation: math.calculation, private: browse === 'off' }, null);
        }
        return finish(math, null);
      }
    }
  }

  // A repeated question gets a short reminder instead of the same long answer.
  if (last && text && previous?.question && !source && !pageScope && last.kind !== 'unavailable' && typeof last.text === 'string') {
    const strip = value => value.replace(/\s+again[?.!]*$/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (strip(text) === strip(normalizeQuestion(previous.question))) {
      const point = (last.points?.[0] ? String(last.points[0]).replace(/\s*\[\d+\]\s*$/, '') :
        last.text.split('\n').map(line => line.replace(/^[-*]\s*/, '').trim())
          .find(line => line.length > 20 && !/^https?:|^\[\d+\]|^\p{L}+ · /u.test(line)) || '').trim();
      const heading = last.heading || 'Answer';
      if (point) {
        return finish({ ...last, heading, repeat: true, points: [point],
          text: `You asked this just now. Here is the short version:\n\n${heading}\n\n- ${point}` }, null);
      }
    }
  }

  // A request with two clear actions is planned and run in order. Each step
  // uses the real workflow and the sources collected by earlier steps.
  if (!source && !pageScope && !skipCoordinator && ['auto', 'study', 'research', 'ask', 'web'].includes(workflow)) {
    const steps = planCoordinator(text);
    if (steps?.length) {
      const planned = await runCoordinator(steps, {
        runWorkflow: (next, nextOptions = {}) => runWorkflow(next, { ...nextOptions, skipCoordinator: true }),
        context, previous, browse, signal, semantic, answerLocal, localReady, onStep,
      });
      return finish(planned, freshInfo);
    }
  }

  if (!source && !pageScope && !['tabs', 'code', 'study', 'summarize'].includes(workflow)) {
    const preview = instantPreview(text);
    if (['clock', 'calendar', 'percent'].includes(preview.answer?.kind)) {
      onStep(preview.answer.label + ' on this device');
      return finish({ ...instantResult(preview.answer), private: browse === 'off' }, freshInfo);
    }
  }

  // Style-only and contextual follow-ups reuse only what was already cited.
  if (!source && !pageScope && last) {
    const publicSources = !last.private || last.publicEvidence
      ? (last.sources || []).filter(item => item?.excerpt) : [];
    if (publicSources.length) {
      const req = styleRequest(text);
      const referential = styleContinuation(text);
      if (referential && (req.simple || req.oneSentence || req.concise || req.bullets || req.count || req.steps)) {
        const styled = applyAnswerStyle({ ...last, points: last.points?.length ? last.points : [last.heading].filter(Boolean),
          sources: last.sources }, rawQuestion);
        if (styled !== last) return finish(styled, null);
      }
    }
    const follow = contextualFollowUp(text, previous);
    if (follow) return finish(follow, null);
  }

  let resolved = workflow === 'write' || workflow === 'code' && containsCode(rawQuestion) ? rawQuestion : text;
  const legacyFollowup = /^(?:and\s+)?(?:how|what)\s+(?:tall|high|wide|long|old|deep|big|large|far|fast|heavy)\s+(?:is|was|are|were)\s+(?:it|that|this)\b/i.test(text)
    || /^(?:and\s+)?(?:when|what year)\s+(?:was|were|is|did|has)\s+(?:it|that|this)\b/i.test(text);
  const comparisonContext = Array.isArray(last?.pointTitles) && last.pointTitles.length >= 2;
  const workspaceFollow = last && (last.kind === 'workspace' || last.agent === 'tabs' || Array.isArray(last.items) && !last.sources?.length);
  const hasEvidence = Boolean(last?.sources?.length || last?.citations?.length || last?.references?.length);
  const keepForCore = legacyFollowup
    || /^is (?:it|that|this|the first one) \w+ than\b/i.test(text)
    || /^compare\b/i.test(text)
    || /^how (?:many|much) .{0,40}\b(?:does|do|did)\s+(?:it|that|this)\b/i.test(text)
    || last?.references?.length && /\b(?:it|its|they|their|them)\b/i.test(text)
      && /^(?:does|do|is|are|was|were|can|could|did|will|would|has|have)\b/i.test(text)
    || comparisonContext && /^what about\b/i.test(text);
  if (!source && !pageScope && workflow !== 'code' && last && (!last.private || last.publicEvidence) && hasEvidence && !workspaceFollow && !keepForCore) {
    const rewritten = resolveFollowupQuestion(text, previous);
    if (rewritten) {
      resolved = normalizeQuestion(rewritten);
      freshInfo = currentInfo(resolved) || freshInfo;
    }
  }

  // A tool agent reads the text the user gave it. A word such as “rain” in a
  // data column must not turn the request into a live-weather answer.
  if (freshInfo && ['weather', 'price', 'result'].includes(freshInfo.kind) && !TOOL_WORKFLOWS.has(workflow)) {
    const fresh = freshnessAnswer(resolved);
    if (fresh) return finish(fresh, null);
  }

  let result = await runWorkflowCore(resolved, options);
  if (result?.kind === 'unavailable' && freshInfo && !['market', 'currency'].includes(freshInfo.kind)) {
    const fresh = freshnessAnswer(resolved);
    if (fresh) result = fresh;
  }
  return finish(result, freshInfo);
}
