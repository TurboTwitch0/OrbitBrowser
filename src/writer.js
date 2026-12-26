import { normalizeQuestion } from './language.js';
import { listReply, politeRequest, writingIntent } from './text-tools.js';
import { activeTabText } from './workspace-answers.js';

// Local writing tools. Every change is deterministic and shown to the user.

const typos = new Map([
  ['teh', 'the'], ['recieve', 'receive'], ['seperate', 'separate'], ['definately', 'definitely'],
  ['occured', 'occurred'], ['untill', 'until'], ['becuase', 'because'], ['thier', 'their'],
  ['wich', 'which'], ['adress', 'address'], ['enviroment', 'environment'], ['goverment', 'government'],
  ['neccessary', 'necessary'], ['acheive', 'achieve'], ['arguement', 'argument'], ['begining', 'beginning'],
  ['calender', 'calendar'], ['catagory', 'category'], ['commitee', 'committee'], ['existance', 'existence'],
  ['foriegn', 'foreign'], ['freind', 'friend'], ['grammer', 'grammar'], ['happend', 'happened'],
  ['immediatly', 'immediately'], ['knowlege', 'knowledge'], ['libary', 'library'], ['maintainance', 'maintenance'],
  ['occassion', 'occasion'], ['publically', 'publicly'], ['recomend', 'recommend'], ['succesful', 'successful'],
  ['tommorow', 'tomorrow'], ['writting', 'writing'], ['dont', "don't"], ['cant', "can't"],
  ['wont', "won't"], ['isnt', "isn't"], ['arent', "aren't"], ['didnt', "didn't"],
  ['doesnt', "doesn't"], ['wasnt', "wasn't"], ['werent', "weren't"], ['couldnt', "couldn't"],
  ['wouldnt', "wouldn't"], ['shouldnt', "shouldn't"], ['havent', "haven't"], ['hasnt', "hasn't"],
  ['im', "I'm"], ['ive', "I've"], ['alot', 'a lot'], ['gonna', 'going to'],
  ['wanna', 'want to'], ['gotta', 'have to'], ['kinda', 'kind of'], ['sorta', 'sort of'],
  ['thats', "that's"], ['lets', "let's"], ['youre', "you're"], ['theyre', "they're"],
  ['weve', "we've"], ['theyve', "they've"], ['youve', "you've"],
]);
const contractions = new Map([
  ["don't", 'do not'], ["doesn't", 'does not'], ["didn't", 'did not'], ["can't", 'cannot'],
  ["won't", 'will not'], ["isn't", 'is not'], ["aren't", 'are not'], ["wasn't", 'was not'],
  ["weren't", 'were not'], ["haven't", 'have not'], ["hasn't", 'has not'], ["hadn't", 'had not'],
  ["wouldn't", 'would not'], ["couldn't", 'could not'], ["shouldn't", 'should not'], ["i'm", 'I am'],
  ["i've", 'I have'], ["i'll", 'I will'], ["i'd", 'I would'], ["it's", 'it is'], ["that's", 'that is'],
  ["there's", 'there is'], ["we're", 'we are'], ["they're", 'they are'], ["you're", 'you are'],
  ["let's", 'let us'], ["gonna", 'going to'], ["wanna", 'want to'], ["gotta", 'have to'],
]);
const informal = new Map([
  ['a lot of', 'many'], ['lots of', 'many'], ['kids', 'children'], ['stuff', 'material'],
  ['kind of', 'somewhat'], ['sort of', 'somewhat'], ['really', 'very'], ['totally', 'completely'],
  ['super', 'very'], ['awesome', 'excellent'], ['okay', 'acceptable'], ['ok', 'acceptable'],
]);
const filler = [
  [/\bin order to\b/gi, 'to'], [/\bdue to the fact that\b/gi, 'because'], [/\bat this point in time\b/gi, 'now'],
  [/\bin the event that\b/gi, 'if'], [/\bfor the purpose of\b/gi, 'for'], [/\bin spite of the fact that\b/gi, 'although'],
  [/\bhas the ability to\b/gi, 'can'], [/\bis able to\b/gi, 'can'], [/\bmake a decision\b/gi, 'decide'],
  [/\bvery unique\b/gi, 'unique'], [/\bbasically\b/gi, ''], [/\bactually\b/gi, ''], [/\bjust\b/gi, ''],
  [/\breally\b/gi, ''], [/\bvery\b/gi, ''], [/\bin my (?:personal |humble )?opinion,?\s*/gi, ''], [/\bi believe that\b/gi, ''],
  [/\bin my opinion,? i think that\b/gi, 'I think'], [/\bi think that\b/gi, 'I think'],
  [/\bwe should consider the possibility of ([a-z]+)ing\b/gi, 'we could $1'], [/\bconsider the possibility of ([a-z]+)ing\b/gi, '$1'],
  [/\bthere is a need for\b/gi, 'we need'], [/\bso that\b/gi, 'so'],
];

const modes = [
  ['polite', /\b(?:polite(?:ly)?|courteous|respectful)\b/i],
  ['casual', /\b(?:less formal|informal)\b/i],
  ['formal', /\b(?:make|write|rewrite|sound|turn)\b.*\b(?:more\s+)?(?:formal|professional|academic)\b|\bformal\s+(?:version|tone|tone)\b/i],
  ['casual', /\b(?:more\s+)?(?:casual|friendly|conversational|less formal|informal)\b/i],
  ['concise', /\b(?:shorten|shorter|concise|trim|tighten|cut\s+(?:it\s+)?down|reduce|brief)\b/i],
  ['grammar', /\b(?:grammar|proofread|fix\s+(?:the\s+)?(?:spelling|errors?|mistakes?|typos?)|correct\s+(?:the\s+)?(?:grammar|spelling|text|sentence)|spelling)\b/i],
  ['polish', /\b(?:improve|rewrite|polish|edit|revise|clean\s+up|rephrase)\b/i],
];

function capitalizeSentences(text) {
  return text.replace(/(^|[.!?]\s+|\n)([a-z])/g, (_, lead, letter) => lead + letter.toUpperCase());
}

function applyGrammar(input, changes) {
  let text = input.replace(/\r\n?/g, '\n');
  const before = text;
  text = text.replace(/\b(i)\b/g, 'I').replace(/\b(i)(['’](?:m|ve|ll|d))\b/gi, (match, letter, rest) => 'I' + rest);
  for (const [wrong, right] of typos) {
    const pattern = new RegExp('\\b' + wrong + '\\b', 'gi');
    if (pattern.test(text)) {
      text = text.replace(pattern, match => (match[0] === match[0].toUpperCase() ? right[0].toUpperCase() + right.slice(1) : right));
      changes.push(`Fixed spelling: ${wrong} → ${right}`);
    }
  }
  const beforeFix = text;
  text = text.replace(/\bits(?=\s+(?:a|an|the|not|going|gonna|been|very|so|too|really|just|about|much|more|less|only|also|still|already|time|the)\b)/gi, "it's")
    .replace(/\byour welcome\b/gi, "you're welcome").replace(/\bcould of\b/gi, 'could have')
    .replace(/\bwould of\b/gi, 'would have').replace(/\bshould of\b/gi, 'should have')
    .replace(/(?<!\b(?:can|could|will|would|does|did|must|may|might|should|shall) )\b(he|she|it)\s+go\b/gi, (_, subject) => subject + ' goes')
    .replace(/(?<!\b(?:can|could|will|would|does|did|must|may|might|should|shall) )\b(he|she|it)\s+have\b/gi, (_, subject) => subject + ' has')
    .replace(/\b(he|she|it)\s+don['’]t\b/gi, (_, subject) => subject + " doesn't")
    .replace(/\b(they|we|you)\s+was\b/gi, (_, subject) => subject + ' were')
    .replace(/\bdone good stuff\b/gi, 'did good work').replace(/\bdone good\b/gi, 'done well');
  if (text !== beforeFix) changes.push('Fixed common grammar slips');
  const spaced = text.replace(/(?<![ \t])[ \t]+([,.;:!?])/g, '$1').replace(/([,.;:!?])(?=[A-Za-z])/g, '$1 ')
    .replace(/ {2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (spaced !== text) { changes.push('Fixed spacing and punctuation'); text = spaced; }
  const repeats = text.replace(/\b(the|a|an|to|in|of|is|are|for|from|and|on)([ \t]+\1\b)+/gi, '$1');
  if (repeats !== text) { changes.push('Removed repeated words'); text = repeats; }
  const capitalized = capitalizeSentences(text);
  if (capitalized !== text) { changes.push('Capitalized sentence starts'); text = capitalized; }
  return { text, changed: text !== before };
}

function applyMode(input, mode, changes) {
  let text = input;
  if (mode === 'formal') {
    for (const [short, long] of contractions) {
      const pattern = new RegExp(short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      if (pattern.test(text)) {
        text = text.replace(pattern, match => long[0] === 'I' || /^[A-Z]/.test(match) ? long[0].toUpperCase() + long.slice(1) : long);
      }
    }
    for (const [casual, formal] of informal) {
      const pattern = new RegExp('\\b' + casual + '\\b', 'gi');
      if (pattern.test(text)) text = text.replace(pattern, formal);
    }
    if (text !== input) changes.push('Adjusted tone to be more formal');
  } else if (mode === 'casual') {
    for (const [short, long] of contractions) {
      if (long[0] !== 'I' && !/^[A-Z]/.test(long)) continue;
      const pattern = new RegExp('\\b' + long.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
      if (pattern.test(text)) text = text.replace(pattern, short);
    }
    if (text !== input) changes.push('Adjusted tone to be more conversational');
  } else if (mode === 'concise') {
    const start = text;
    for (const [pattern, replacement] of filler) {
      text = text.replace(pattern, replacement);
    }
    text = text.replace(/(?<!\s)\s+([,.;:!?])/g, '$1').replace(/ {2,}/g, ' ').trim();
    if (text !== start) changes.push('Removed filler words and shortened phrases');
  } else if (mode === 'polish') {
    for (const [pattern, replacement] of filler) text = text.replace(pattern, replacement);
    text = text.replace(/(?<!\s)\s+([,.;:!?])/g, '$1').replace(/ {2,}/g, ' ').trim();
    if (text !== input) changes.push('Tightened wording and removed filler');
  }
  return text;
}

const commandPrefix = /^(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:help me\s+)?(?:make|rewrite|rephrase|write|improve|edit|polish|fix|shorten|tighten|trim|cut|correct|proofread|revise|turn|change)\b/i;
const unquote = value => /^["“]([\s\S]+)["”]$/.exec(value)?.[1] || value;

// Correct the instruction only. Quoted and pasted content is literal.
function normalizeWritingCommand(question) {
  const text = String(question || '').trim().replace(/^@writer\s+/i, '');
  const split = text.search(/[\n:“"]/);
  if (split < 0) return text.replace(/^(?:plz|pls)\b/i, 'please');
  return normalizeQuestion(text.slice(0, split)) + (text[split] === '"' || text[split] === '“' ? ' ' : '') + text.slice(split);
}

export function parseWritingRequest(question) {
  const text = normalizeWritingCommand(question);
  const split = text.search(/[\n:]/);
  const command = split < 0 ? text.split(/["“]/)[0] : text.slice(0, split);
  const mode = modes.find(([, pattern]) => pattern.test(command))?.[0] || 'polish';
  let content = '';
  if (commandPrefix.test(text)) {
    if (split > 0 && !/["“]/.test(command)) content = unquote(text.slice(split + 1).trim());
    else {
      const quote = /["“]([\s\S]+)["”]/.exec(text);
      if (quote) content = quote[1];
      else content = /[.!?]\s+([\s\S]+)/.exec(text)?.[1]?.trim() || '';
    }
  }
  return { mode, content };
}

// A spelling or spacing change must never rewrite a URL, a mailbox, inline
// code, an account name or a number that is part of the supplied text.
function protectSpans(text) {
  const saved = [];
  const mask = text.replace(/```[\s\S]*?```|`[^`\n]+`|(?:https?:\/\/|www\.)[^\s<>]+|(?<![\w.+-])[\w.+-]+@[\w.-]+\.[\w-]+|(?<![\w.-])(?:[\w-]+\.)+[\w-]{2,}|[@#]\w+|\b\d+(?:[.,:]\d+)+\b/gi, match => {
    saved.push(match);
    return '\uE000' + (saved.length - 1) + '\uE001';
  });
  return { mask, restore: value => value.replace(/\uE000(\d+)\uE001/g, (whole, i) => saved[i] ?? whole) };
}

export function improveWriting(input, mode = 'polish') {
  const original = String(input || '').trim();
  if (!original) return null;
  if (original.length > 20000) return { error: 'Keep the text under 20,000 characters.' };
  if (/[\uE000\uE001]/.test(original)) return { error: 'This text contains unsupported formatting characters.' };
  if (mode === 'polite') {
    const edited = politeRequest(original);
    if (!edited) return { error: 'Paste one direct request that starts with an action, such as “Please review the report.”' };
    return { text: edited, changes: edited === original ? [] : ['Rephrased the request as a courteous question'], changed: edited !== original, mode };
  }
  const changes = [];
  const { mask, restore } = protectSpans(original);
  const grammar = applyGrammar(mask, changes);
  const edited = restore(applyMode(grammar.text, mode, changes).trim());
  return { text: edited, changes, changed: edited !== original, mode };
}

export function writeAnswer(question, { context, previous, source } = {}) {
  const { mode, content } = parseWritingRequest(question);
  let input = content;
  if (!input) {
    input = source?.paragraphs?.join('\n') || source?.excerpt || previous?.result?.revision || previous?.result?.text || '';
  }
  if (!input && context) {
    const tab = activeTabText(context);
    if (tab?.text) input = tab.text;
  }
  if (!input) {
    return { text: 'Paste the text you want me to revise. You can write, for example: “@Writer make this more formal: our team done good work”.', empty: true, mode };
  }
  const improved = improveWriting(input, mode);
  if (!improved) return { text: 'Add some text for me to revise.', empty: true, mode };
  if (improved.error) return { text: improved.error, empty: true, mode };
  const labels = { formal: 'a more formal tone', casual: 'a more conversational tone', concise: 'a shorter version', grammar: 'corrected grammar', polish: 'clearer wording' };
  const notes = improved.changes.length ? improved.changes.map(change => '- ' + change).join('\n')
    : '- No matching edits were found.';
  if (mode === 'polite') return { text: improved.text, revised: improved.text, changes: improved.changes, mode, empty: false };
  const output = mode === 'concise'
    ? `Revised text\n\n${improved.text}\n\nWhat changed: ${improved.changes.slice(0, 2).join('. ') || 'No matching edits were found.'}`
    : `Revised text\n\n${improved.text}\n\nWhat changed (${labels[mode] || 'clearer wording'})\n\n${notes}`;
  return { text: output, revised: improved.text, changes: improved.changes, mode, empty: false };
}

export function writingReply(question, previous) {
  if (typeof question !== 'string' || !/^(?:(?:@writer\s+|plz |pls |please |can you |would you |could you )+)?(?:turn|change|convert|make|put|format|organi[sz]e|create|build|sort|alphabeti[sz]e|order|deduplicate|dedupe|remove|rewrite|rephrase|write|improve|edit|polish|fix|shorten|tighten|trim|cut|correct|proofread|revise)\b/i.test(question.trim())) return null;
  const command = normalizeWritingCommand(question);
  const list = listReply(command);
  if (list) return list;
  if (!writingIntent(command)) return null;
  const { content } = parseWritingRequest(question);
  const follows = /\b(?:that|it|this|(?:last|previous|your) (?:reply|text|answer|version|sentence|message))\b/i.test(question);
  if (!content && (!follows || !previous?.revision)) return null;
  const result = writeAnswer(question, { previous: { result: previous } });
  return { kind: 'local', agent: 'writer', label: 'Writer', heading: result.mode === 'polite' ? 'Polite request' : 'Writer',
    text: result.text, private: true, sources: [], ...(result.empty ? { clarify: true } : { revision: result.revised, mode: result.mode }) };
}
