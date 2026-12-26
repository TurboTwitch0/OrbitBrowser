import { agendaRequest, durationInMinutes, namedSpace, pendingWork, timePlan } from './focus-plan.js';
import { fold } from './match.js';
import { asksMeasurement, keywords, passages, rankPassages } from './passages.js';
import { namedTab, noteTypes, scanWorkspace, workspaceRequest } from './workspace-answers.js';
import { recallQuestion } from './router.js';
import { publicAddress } from './state.js';
import { digest } from './evidence.js';
import { weakQuestions } from './study-progress.js';

const practice = /\b(?:quiz (?:me|us)|(?:make|create|give me|build|generate|start|do)\s+(?:me\s+)?(?:a\s+|some\s+|an?\s+)?(?:multiple[- ]choice\s+|practice\s+|mock\s+)?(?:quiz|exam|test|flash\s?cards?)(?:\s+(?:from|on|about|covering|of))?|multiple[- ]choice(?:\s+(?:quiz|exam|test|questions?))?|practice exam|mock exam|mcq|practice questions?|flash\s?cards?|test (?:me|us)|self[- ]test)\b/i;
const multipleExamRequest = /\b(?:multiple[- ]choice|practice exam|mock exam|mcq)\b/i;
const brief = /\b(?:shorter|shorten|one sentence|one line|briefly|tl;?dr)\b/i;
const synopsis = /\b(?:summari[sz]e|summary|recap|takeaways?|key (?:points|ideas|facts)|main (?:ideas?|points?)|highlights?|overview|gist)\b/i;
const more = /^(?:(?:please )?(?:tell|show|give) me )?(?:more(?: (?:details?|facts?|about (?:that|it|this|them)))?|go (?:deeper|on)|keep going|what else|continue|expand (?:on )?(?:that|it))[?!. ]*$/i;
const referential = /\b(?:those|them|these|that answer|your answer|the last (?:answer|response)|the previous (?:sources?|answer)|the other one|the two|the above)\b|^(?:and )?(?:it|that|what about|how about|why|how so|tell me more|explain (?:it|that|this)|quiz me|test me)[?!. ]*$|\b(?:do|does|is|are|was|were|can|would|did|will|summari[sz]e|on|about|turn|in|of|for|fit|from|use|explain) (?:it|they|that)\b|\b(?:from|of|about|using|for|on) (?:those|these|them)\b|\b(?:its|their) \w/i;
const conceptsRequest = /^(?:please\s+)?(?:explain|break down|go over|teach me|walk me through|what are|summari[sz]e)\s+(?:the\s+)?(?:hardest|main|key|core|important|difficult|tricky|biggest|most important)\s+(?:concepts?|ideas?|points?|topics?|parts?)[?.!]*$/i;
const hintsRequest = /^(?:give me |show me |need )?(?:a |some )?hints?(?: please)?[?.!]*$/i;
const revisionRequest = /\b(?:revision|revise|study|review)\s+plan\b|\bplan\s+(?:based on|from|for)\s+(?:what|my|the quiz|those|the questions)\b/i;
const prioritizeRequest = /\bprioriti[sz]e\b|\bin order of importance\b|\bmost important (?:things|tasks|first)\b/i;
const directPage = /\b(?:this|the active|my active|the current|current|the open) (?:article|page|website|source|tab|note|selection)\b/i;
const followScope = /^(?:(?:and|now) )?(?:only|just|what about|how about|focus on|filter (?:to|by)|show (?:me )?only)\b/i;
const readingQuestion = /\b(?:what|when|where|why|which|how|who|does|do|is there|can you|find|search|explain|tell me|look for|list)\b/i;
const filterWords = /\b(?:home|study|workshop|journal|canvas|workspaces?|bookmarks?|search|look|across|saved|put|writ(?:ten|ing)|mention(?:ed|s)?|related|containing|recall|learn|talk|talks|discuss(?:es)?|think|quiz|test|practice|flashcards?|multiple|choice|exam|mcq|takeaways?|key points?|using)\b/gi;

function ordinal(text) {
  const numbered = /\b(?:source|citation|result|article|tab|note|item|passage)\s*#?(\d{1,2})\b|^\s*#(\d{1,2})\b/i.exec(text);
  if (numbered) return Number(numbered[1] || numbered[2]) || Infinity;
  const word = /\b(first|second|third|fourth|fifth|last) (?:one|source|article|result|note|tab|item|passage)\b/i.exec(text)?.[1];
  if (!word) return null;
  return ['last', 'first', 'second', 'third', 'fourth', 'fifth'].indexOf(word.toLowerCase());
}

function documentsIn(context) {
  if (!context?.spaces?.length) return [];
  return scanWorkspace(context).cards.map(({ tab, space, text }) => ({
    key: tab.id, tab, tabId: tab.id, sourceId: tab.sourceId, spaceId: space.id, space: space.label,
    category: tab.category, title: tab.title, url: tab.category === 'web' ? tab.url : undefined, text,
  }));
}

function fromSource(source, context) {
  if (!publicAddress(source?.url) || !source.title || !source.excerpt) return null;
  const space = context?.spaces?.find(item => item.id === context.spaceId);
  return { key: source.url, title: source.title, url: source.url, text: source.excerpt, source,
    spaceId: space?.id || 'home', space: space?.label || 'Home', tabId: source.url, category: 'reference' };
}

const ref = doc => ({
  space: doc.space, spaceId: doc.spaceId, tabId: doc.tabId, sourceId: doc.sourceId,
  url: doc.url, title: doc.title, category: doc.category,
  ...(doc.source ? { source: doc.source } : {}),
  ...(doc.selection ? { selection: doc.selection } : {}),
});

function resolveReference(target, docs, context) {
  if (target?.source) return fromSource(target.source, context);
  const current = docs.find(doc => doc.tabId === target?.tabId && doc.spaceId === target.spaceId &&
    (!target.url || doc.url === target.url));
  if (!current || !target.selection) return current;
  return { ...current, selection: target.selection, text: target.selection };
}

function previousTargets(last) {
  return last?.references || last?.items || last?.sources?.map(source => ({ source })) || [];
}

function uniqueDocs(docs) {
  return [...new Map(docs.filter(Boolean).map(doc => [doc.key, doc])).values()];
}

// A new question can search the full referenced documents. A transformation
// of the answer ("shorter", "quiz me on those passages") uses only its quotes.
function quotedRows(last, docs) {
  if (!last) return [];
  const rows = last.passages ? last.items.map(item => [item.tabId, item.quote])
    : last.study?.notes?.map(note => [note.target?.tabId || last.sources.find(source => source.id === note.sourceId)?.url, note.text])
    || last.points?.map((point, i) => [last.citations?.[i], point]) || [];
  return rows.flatMap(([id, text]) => {
    const doc = docs.find(doc => doc.tabId === id);
    if (!doc || !text) return [];
    return passages(text).filter(quote => doc.text?.includes(quote)).map(quote => ({ doc, quote }));
  });
}

function availableWork(docs, question, context) {
  const requested = namedSpace(question);
  const reference = namedTab(question, context);
  if (reference && !/\b(?:open tabs|all tabs)\b/i.test(question)) {
    return docs.filter(doc => doc.tabId === reference.id);
  }
  const scope = requested || (/\b(?:this|current|active) space\b/i.test(question) && context.spaceId);
  return docs.filter(doc => {
    if (scope && doc.spaceId !== scope) return false;
    if (/\bjournal\b/i.test(question) && doc.category !== 'journal') return false;
    if (/\b(?:notes?|notebook)\b/i.test(question) && !noteTypes.has(doc.category)) return false;
    if (/\b(?:canvas cards?|on (?:my )?canvas)\b/i.test(question) && doc.category !== 'canvas-card') return false;
    if (/\b(?:web|browser|reader) (?:pages?|tabs?|articles?)\b/i.test(question) && doc.category !== 'web') return false;
    return !['dashboard', 'radio', 'agents'].includes(doc.category);
  });
}

const unavailable = (text, docs = []) => ({ kind: 'unavailable', private: true, label: 'Turbo AI', sources: [], text, references: docs.map(ref) });

function studyAnswer(rows, multiple = false) {
  const selected = [];
  const notes = [];
  const questions = [];
  for (const { doc, quote } of rows) {
    if (quote.length > 280 || quote.includes('____') || quote.split(/\s+/).length < 5) continue;
    const question = recallQuestion(quote, doc.title);
    if (!question.includes('____')) continue;
    const link = { sourceId: doc.source?.id, target: { ...ref(doc), quote } };
    selected.push(doc);
    notes.push({ text: quote, ...link });
    questions.push({ question, answer: quote, ...link });
    if (questions.length === 6) break;
  }
  const docs = uniqueDocs(selected);
  if (!questions.length) return unavailable('There isn’t enough readable text for a quiz. Try a note or article with complete sentences.', uniqueDocs(rows.map(row => row.doc)));
  const subject = docs.length === 1 ? docs[0].title : 'Practice across ' + docs.length + ' tabs';
  const text = [subject, ...questions.map((item, i) => (i + 1) + '. ' + item.question),
    'Answer key', ...notes.map((note, i) => (i + 1) + '. ' + note.text + ' · ' + note.target.title)].join('\n\n');
  return { kind: 'study', agent: 'study', label: 'Study', private: true, quiet: true,
    references: docs.map(ref), sources: docs.map(doc => doc.source).filter(Boolean),
    study: { subject, notes, questions, practice: true, ...(multiple ? { multiple: true } : {}) }, text };
}

function answerFrom(rows, intent) {
  const docs = uniqueDocs(rows.map(row => row.doc));
  const references = docs.map(ref);
  const cited = docs.every(doc => doc.source);
  const heading = docs.length === 1 ? docs[0].title : cited ? 'From your sources' : 'From your workspace';
  const seen = [...intent.skip, ...rows.map(row => row.quote)].slice(-40);
  if (cited) {
    const sources = docs.map(doc => doc.source);
    return digest('Research', heading, rows.map(row => row.quote), sources, { agent: 'browser', references,
      query: heading, quiet: true, private: true, publicEvidence: true, seen, citations: rows.map(row => row.doc.url),
      ...(intent.summarySources ? { caveat: 'This is a summary of the cited sources only.' } : {}) });
  }
  const items = rows.map(({ doc, quote }) => ({ ...ref(doc), detail: quote, quote }));
  const count = docs.length;
  const intro = docs.length === 1 && docs[0].selection ? 'Selected text · ' + docs[0].space :
    (intent.overview ? 'Key passages' : rows.some(row => row.semantic) ? 'Related passages · On-device AI' : 'Matching passages')
      + ' · ' + count + (count === 1 ? ' tab' : ' tabs');
  return {
    kind: 'workspace', passages: true, agent: 'tabs', private: true, label: 'Turbo AI', references, heading, intro,
    subject: 'Passages', sources: [], scope: docs.every(doc => doc.space === docs[0].space) ? docs[0].space : 'all spaces',
    seen, items, count: items.length,
    text: [heading, ...items.map(item => '“' + item.detail + '”\n' + item.title + ' · ' + (item.url || item.space))].join('\n\n'),
  };
}

function cleanTopic(question, docs) {
  let text = question.replace(filterWords, ' ')
    .replace(/\b(?:first|second|third|fourth|fifth|last) (?:one|article|tab|source|passage|result)\b|(?:source|citation|tab|result|article|passage)\s*#?\d{1,2}\b/gi, ' ');
  if (docs.length === 1) text = fold(text).replace(fold(docs[0].title), ' ');
  return text.trim();
}

function parseIntent(question, context, last) {
  const which = ordinal(question);
  const quiz = practice.test(question);
  const multipleExam = quiz && multipleExamRequest.test(question);
  const short = brief.test(question);
  const expand = more.test(question);
  const concepts = conceptsRequest.test(question);
  const hints = hintsRequest.test(question);
  const prioritize = prioritizeRequest.test(question);
  const revision = Boolean(last?.study?.questions) && revisionRequest.test(question);
  const learnedQuiz = quiz && /\b(?:everything|what) i (?:learned|studied|read|covered)\b/i.test(question);
  const minutes = durationInMinutes(question);
  const timed = minutes !== 0 && /\b(?:plan|fit|make|create|build|spend|use|i have|i’ve got|i've got|only have|study|session|schedule|work on|review|tackle|shorten|extend|resize)\b/i.test(question);
  const agenda = agendaRequest(question);
  const page = directPage.test(question);
  const personal = workspaceRequest(question, context);
  const summarySources = /\b(?:these|those|the previous|last) (?:sources|passages|articles|citations)\b/i.test(question);
  const refine = followScope.test(question) || short || expand || concepts || prioritize || referential.test(question) || /\bcompare (?:it|that|this)\b/i.test(question) ||
    /\b(?:last answer|these sources|previous reply|quiz me on (?:this|that)|that into|turn this|from this|both|same thing)\b/i.test(question);
  const explicitWorkspace = personal && !/^(?:only|just)\b/i.test(question) && !/\b(?:those|these|them)\b/i.test(question);
  const prior = previousTargets(last).length > 0 && (refine || timed && (last?.minutes || last?.agenda)) && !explicitWorkspace;
  const specific = which !== null || page;
  const workspaceQuestion = personal && readingQuestion.test(question) &&
    !/\b(?:what (?:do i |i )have open|which (?:space|tabs?)|how many (?:tabs|notes|items|cards)|what(?:’s|'s| is) open|what space|where am i)\b/i.test(question);
  const plan = timed || prior && /\b(?:plan|checklist)\b/i.test(question);
  const workspaceFollow = Boolean(last?.references?.length) && concepts || prioritize && Boolean(last?.agenda) ||
    Boolean(last?.study) && (hints || revision);
  return { which, quiz, multipleExam, short, expand, concepts, hints, prioritize, revision, learnedQuiz, minutes, timed, agenda, page, prior, specific, plan, summarySources,
    use: specific || prior || agenda || timed || learnedQuiz || workspaceQuestion || quiz && personal || workspaceFollow };
}

function hintsAnswer(last) {
  const notes = last?.study?.notes || [];
  const questions = last?.study?.questions || [];
  if (!questions.length) return unavailable('There are no quiz questions yet. Choose “Quiz me on those passages” first.');
  const lines = questions.map((item, index) => {
    const question = String(item.question || '');
    const answer = String(item.answer || '');
    const [before, after] = question.replace(/^Fill in the blank · /, '').split('____');
    const missing = after !== undefined && answer.startsWith(before) && answer.endsWith(after)
      ? answer.slice(before.length, answer.length - after.length) : '';
    const hint = missing.trim() ? missing.trim() : (answer.trim().split(/\s+/).slice(0, 2).join(' '));
    const words = hint.split(/\s+/).filter(Boolean);
    return `${index + 1}. Starts with “${hint[0] || '?'}” · ${hint.length} characters${words.length > 1 ? ' · ' + words.length + ' words' : ''}`;
  });
  const sources = (last.sources || []).filter(source => source?.url);
  const refs = (last.references || []).map(ref);
  const intro = 'Hints for ' + (last.study?.subject || 'your quiz') + '. Try to recall the answer before revealing it.';
  return {
    kind: 'local', label: 'Study', agent: 'study', private: true, heading: 'Quiz hints',
    text: [intro, ...lines, '', notes.length ? 'When you are ready, check your answer against the study notes.' : ''].filter(Boolean).join('\n'),
    sources, references: refs,
  };
}

function revisionPlan(last, question) {
  const questions = last.study?.questions || [];
  if (!questions.length) return unavailable('There are no quiz questions to revise yet.');
  const minutes = durationInMinutes(question);
  const budget = minutes > 0 ? minutes : 25;
  const missed = weakQuestions(last.study?.subject);
  const source = missed.length ? missed : questions.slice(0, 6);
  const items = source.slice(0, 6).map((item, index) => ({
    ...(item.target || { title: last.study?.subject || 'Study', space: 'Study', spaceId: 'study', tabId: 'study' }),
    task: 'Review: ' + (item.question || `Question ${index + 1}`).replace(/^Fill in the blank · /, 'Fill in the blank: ').slice(0, 140),
    detail: 'Answer: ' + String(item.answer || '').slice(0, 120) + (item.wrong ? ' · missed ' + item.wrong + (item.wrong === 1 ? ' time' : ' times') : ''),
    weight: index < 2 ? 3 : 2,
  }));
  const result = timePlan([], budget, items);
  if (!result) return unavailable('I couldn’t build a revision plan from this quiz.');
  result.label = 'Study';
  result.heading = budget + '-minute revision plan for ' + (last.study?.subject || 'your quiz');
  result.intro = (missed.length ? 'Built from the ' + missed.length + (missed.length === 1 ? ' answer' : ' answers') + ' you got wrong on this device. ' : 'Focus on the questions you found hardest first. ') + result.intro;
  result.weak = missed.length > 0;
  result.text = [result.heading, result.intro, ...result.items.map((item, i) => (i + 1) + '. ' + item.task + ' (' + item.minutes + ' min)\n' + item.detail)].join('\n\n');
  return result;
}

function prioritizeAnswer(last) {
  const items = Array.isArray(last.items) ? [...last.items] : [];
  if (!items.length) return unavailable('There are no tasks to prioritize yet. Ask “What do I have left to finish?” first.', (last.references || []).map(ref));
  const weight = item => {
    const detail = [item.detail, item.task, item.title].filter(Boolean).join(' ');
    const category = item.category || last.category;
    let score = Number.isFinite(item.priority) ? item.priority * 10 : 0;
    if (category === 'canvas-card') score += 30;
    if (category === 'checklist') score += 20;
    if (/today|overdue|due/i.test(detail)) score += 25;
    if (/exam|test|quiz|deadline|urgent|important/i.test(detail)) score += 15;
    return score + (items.length - items.indexOf(item)) / Math.max(1, items.length);
  };
  const ordered = items.map((item, index) => ({ item, index, weight: weight(item) }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index).map(entry => entry.item);
  const label = item => {
    const detail = [item.detail, item.task, item.title].filter(Boolean).join(' ');
    if (Number.isFinite(item.priority) && item.priority >= 4 || /overdue|today|due/i.test(detail)) return 'High';
    if (item.category === 'canvas-card' || /exam|deadline|important/i.test(detail)) return 'Medium';
    return 'Next';
  };
  const points = ordered.map((item, index) => ({ ...item, priorityLabel: label(item), rank: index + 1 }));
  const baseHeading = last.heading || 'your tasks';
  const heading = /^Still to do/i.test(baseHeading) ? baseHeading.replace(/^Still to do/i, 'Prioritized') : 'Prioritized: ' + baseHeading;
  const text = [heading, ...points.map(item => `${item.rank}. [${item.priorityLabel}] ` + (item.task || item.title) + ' · ' + (item.detail || '')),"",
    'Start with the high items. If your time is short, do only the first item fully.'].join('\n');
  return { ...last, heading, intro: 'Sorted by urgency, deadline and item type. ' + last.intro, items: points, count: points.length, prioritized: true, text,
    references: (last.references || []).map(ref) };
}

function resolveDocuments(question, context, intent, all, last, pageScope) {
  if (pageScope) {
    const doc = resolveReference(pageScope, all, context);
    return doc ? [doc] : [];
  }
  if (intent.which !== null) {
    // Select against the original ordering *before* removing closed tabs.
    const rows = last?.passages && /\b(?:result|passage|item|one)\b/i.test(question) ? last.items : previousTargets(last);
    const entry = rows.at(intent.which - 1);
    const doc = resolveReference(entry, all, context);
    return doc ? [entry.quote && doc.text?.includes(entry.quote) ? { ...doc, text: entry.quote } : doc] : [];
  }
  if (intent.page) {
    const id = /\bnote\b/i.test(question) ? context.tabId : context.page?.id || context.tabId;
    return all.filter(doc => doc.tabId === id);
  }
  if (!intent.prior) return availableWork(all, question, context);
  const prior = uniqueDocs(previousTargets(last).map(entry => resolveReference(entry, all, context)));
  if (last.citations?.[0] && /\b(?:it|its|that article|this source|that source)\b/i.test(question)) {
    const subject = prior.find(doc => doc.source && doc.url === last.citations[0]);
    if (subject) return [subject];
  }
  if (!followScope.test(question)) return prior;
  const filtered = availableWork(prior, question, context);
  return !filtered.length && prior.length && namedSpace(question) ? availableWork(all, question, context) : filtered;
}

function planFor(question, context, all, docs, intent, last, scoped, onStep) {
  const { minutes, timed, prior, specific, agenda } = intent;
  const carry = last?.agenda && prior && !scoped;
  let work;
  const reading = /\b(?:tabs?|notes?|journal|articles?|reading|study plan)\b/i.test(question) || namedTab(question, context);
  const carryAgenda = prior && last.agenda && !last.minutes && !agenda;
  if (carryAgenda) {
    onStep('Checking unfinished work');
    const record = pendingWork(last.agendaQuery, context, all);
    work = record.items.filter(item => last.items.some(before => before.task === item.task && before.tabId === item.tabId));
    if (!intent.plan || !work.length) return record;
  } else if (prior && last.minutes && !agenda) {
    work = last.items.filter(item => docs.some(doc => doc.tabId === item.tabId && doc.spaceId === item.spaceId));
    if (!work.length) return unavailable('The tabs for that plan have closed. Choose open tabs for a new plan.');
  } else if (!scoped && (agenda || carry || timed && !prior && !specific && !reading)) {
    onStep('Checking unfinished work');
    const record = pendingWork(carry ? last.agendaQuery : question, context, all);
    if (carry) {
      // Keep the user's original task selection, but drop tasks finished since.
      work = record.items.filter(item => last.items.some(before => before.task === item.task && before.tabId === item.tabId));
    } else work = record.items;
    if (!intent.plan) return record;
    if (!work.length) {
      if (!docs.length) return record;
      work = [];
    }
  }
  if (!intent.plan) return null;
  if (minutes < 0) return unavailable('Choose a whole number of minutes between 1 and 1,440.', docs);
  onStep('Allocating focus time');
  return timePlan(docs, minutes || 25, work) || unavailable('I couldn’t find work to schedule. Try a note or an open Reader page.');
}

function isOverview(question, topic, intent) {
  if (intent.concepts || intent.learnedQuiz) return true;
  if (intent.short || intent.expand || synopsis.test(question)) return true;
  if (intent.quiz && !/\b(?:about|on|covering)\b/i.test(question)) return true;
  if (!keywords(topic).length && !asksMeasurement(topic) && !/\bwhy\b/i.test(topic)) return true;
  return /^(?:explain|read|show|review) (?:this|that|it|the (?:first|second|third|last) (?:one|source))[.!?]*$/i.test(question);
}

// Resolve explicit pages and local references before a search provider or
// model sees the prompt. A stale or missing reference always stays local.
export async function answerInContext(question, { context, previous, pageScope, signal, onStep, semantic, readMore }) {
  const last = previous?.result;
  const intent = parseIntent(question, context, last);
  const { prior, specific, which, plan, quiz, expand, short } = intent;
  if (!pageScope && !intent.use) return null;
  if (intent.hints && last?.study?.questions) return hintsAnswer(last);
  if (intent.revision) return revisionPlan(last, question);
  if (intent.prioritize && last?.agenda) return prioritizeAnswer(last);
  if (!pageScope && intent.page && !quiz && !plan && /^(?:please )?(?:summari[sz]e )?(?:this|the active|my active|the current|my current) (?:tab|page|article|website)[.!?]*$/i.test(question)) return null;
  const general = !pageScope && !specific && !prior && !plan && !intent.agenda && !quiz;
  if (general && /^(?:find|locate|show|list|search|open)\b/i.test(question) && workspaceRequest(question, context) && !/["“”]/.test(question)) return null;
  if (general && /\b(?:continue|resume|pick up)(?: from)? where i left off\b/i.test(question)) return null;
  if (general && !intent.concepts && !intent.learnedQuiz && (!keywords(question.replace(filterWords, '')).some(word => !['list', 'locat', 'organiz', 'group', 'what', 'want'].includes(word))
    || /^what did i write in /i.test(question)
    || /\b(?:find|locate|search|list|show)\b/i.test(question) && !/\b(?:notes?|journal|mention(?:ed)?|text|containing|about|wrote)\b/i.test(question))) return null;
  signal.throwIfAborted();
  onStep('Reading the current workspace');
  const all = documentsIn(context);
  let docs = resolveDocuments(question, context, intent, all, last, pageScope);
  if (!docs.length && pageScope) return unavailable('That Reader tab changed or closed. Choose Ask on a page to reconnect it.');
  if (!docs.length && which !== null) {
    const links = last?.sources?.filter(source => source?.url) || [];
    if (links.length && which > links.length && /\b(?:source|article|citation)\b/i.test(question)) {
      const count = links.length === 1 ? 'one source' : links.length + ' sources';
      return { kind: 'local', label: 'Sources', agent: 'browser', private: true, limitation: true,
        text: 'The previous answer lists only ' + count + '. Choose a link below or ask for more sources.',
        heading: 'Source unavailable', sources: links };
    }
    return unavailable('I couldn’t find that source in the previous answer. Choose one of its listed references.');
  }
  const reuse = prior && !specific && !intent.agenda;
  const quotes = reuse ? quotedRows(last, docs) : [];
  const transform = reuse && (short || /\b(?:these|those|the|this) (?:passages?|quotes?|answer|excerpts?|points?)\b/i.test(question) ||
    plan && /\b(?:those|them|these|that|this)\b/i.test(question));
  if (transform && quotes.length) {
    docs = uniqueDocs(quotes.map(row => row.doc)).map(doc => ({
      ...doc, text: quotes.filter(row => row.doc === doc).map(row => row.quote).join('\n'),
    }));
  }
  if (plan || intent.agenda) {
    const result = planFor(question, context, all, docs, intent, last, pageScope, onStep);
    if (result) return result;
  }
  docs = docs.filter(doc => doc.text);
  if (!docs.length) return unavailable('I couldn’t find readable text in that selection. Open Reader View or a note and try again.');
  const topic = cleanTopic(question, docs);
  const overview = isOverview(question, topic, intent);
  if (general && overview) return null;
  onStep(quiz ? 'Picking recall prompts' : overview ? 'Selecting key passages' : 'Matching the question to passages');
  const skip = expand ? last?.seen || quotes.map(row => row.quote) : [];
  const limit = quiz ? 24 : short ? 1 : 4;
  const measurement = !overview && docs.length === 1 && (docs[0].source || docs[0].category === 'web') && asksMeasurement(topic);
  const match = documents => {
    const ranked = rankPassages(documents, topic, { overview, seen: skip, limit });
    return measurement ? ranked.filter(row => row.direct).slice(0, 1) : ranked;
  };
  let rows = match(docs);
  if (!rows.length && readMore && !pageScope && !quiz && !short && docs.length === 1 && docs[0].source && !docs[0].source.expanded) {
    const source = await readMore(docs[0].source);
    signal.throwIfAborted();
    if (source) {
      docs = [fromSource(source, context)];
      rows = match(docs);
    }
  }
  if (semantic && !measurement && !overview && !quiz && !rows.some(row => row.direct) && !/["“][^"”]+["”]/.test(topic)) {
    rows = await semantic(docs, topic, rows);
    signal.throwIfAborted();
  }
  if (!rows.length) {
    if (pageScope && (pageScope.selection || !docs[0].tab?.paragraphs?.length)) {
      return unavailable('I couldn’t find a supporting passage in ' + (pageScope.selection ? 'the selected text.' : 'this excerpt.'), docs);
    }
    if (expand) return unavailable('That covers the available passages. Open a full article for more detail.', docs);
    return unavailable('I couldn’t find a supporting passage in ' + (docs.length === 1 ? docs[0].title : 'those tabs') +
      '. Try another keyword or choose a different source.', docs);
  }
  if (quiz) return studyAnswer(rows, intent.multipleExam);
  onStep('Linking each passage to its source');
  return answerFrom(rows, { overview, skip, summarySources: intent.summarySources });
}
