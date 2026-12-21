import { fold, near } from './match.js';
import { fixSpelling } from './query-fix.js';

// Natural-language cleanup for short chat questions. It repairs casual typing
// and common spelling slips before matching, math or search. It never changes
// text inside code blocks, JSON, HTML or multi-line pasted material.
const phrases = [
  [/\bhow r u\b/gi, 'how are you'], [/\br u\b/gi, 'are you'], [/\bu know\b/gi, 'do you know'],
  [/\bu think\b/gi, 'do you think'], [/\bu have\b/gi, 'do you have'], [/\bu want\b/gi, 'do you want'],
  [/(?<![a-z])u(?![a-z])/gi, 'you'],
  [/\bcn u\b/gi, 'can you'], [/\bcan u\b/gi, 'can you'], [/\bcould u\b/gi, 'could you'],
  [/\bdo u\b/gi, 'do you'], [/\bdid u\b/gi, 'did you'], [/\bu r\b/gi, 'you are'],
  [/\bwuts\b/gi, "what's"], [/\bwhats\b/gi, "what's"], [/\bwut\b/gi, 'what'], [/\bwat\b/gi, 'what'],
  [/\bwhut\b/gi, 'what'], [/\bdefn\b/gi, 'definition'], [/\bdef\b/gi, 'definition'],
  [/\bpls\b/gi, 'please'], [/\bplz\b/gi, 'please'], [/\bpleaze\b/gi, 'please'],
  [/\bthx\b/gi, 'thanks'], [/\bthanx\b/gi, 'thanks'], [/\btnx\b/gi, 'thanks'], [/\bty\b/gi, 'thanks'],
  [/\bsrry\b/gi, 'sorry'], [/\bsry\b/gi, 'sorry'], [/\bgimme\b/gi, 'give me'], [/\blemme\b/gi, 'let me'],
  [/\bwanna\b/gi, 'want to'], [/\bgonna\b/gi, 'going to'], [/\bgotta\b/gi, 'have to'],
  [/\btryna\b/gi, 'trying to'], [/\bdunno\b/gi, "don't know"], [/\bkinda\b/gi, 'kind of'], [/\bsorta\b/gi, 'sort of'],
  [/\boutta\b/gi, 'out of'], [/\bhafta\b/gi, 'have to'], [/\bima\b/gi, 'I am going to'],
  [/\bya\b/gi, 'you'], [/\byeh\b/gi, 'yes'], [/\byep\b/gi, 'yes'], [/\byup\b/gi, 'yes'], [/\bnope\b/gi, 'no'],
  [/\bdat\b/gi, 'that'], [/\bdis\b/gi, 'this'], [/\bdem\b/gi, 'them'], [/\bdis\b/gi, 'this'],
  [/\bcuz\b/gi, 'because'], [/\bcoz\b/gi, 'because'], [/\bbc\b/gi, 'because'], [/\bcause\b/gi, 'because'],
  [/\bbout\b/gi, 'about'], [/\bhw\b/gi, 'how'], [/\bw\/\b/gi, 'with'], [/\bw\/o\b/gi, 'without'],
  [/\bidk\b/gi, "I don't know"], [/\bimo\b/gi, 'in my opinion'], [/\bimho\b/gi, 'in my opinion'],
  [/\bbtw\b/gi, 'by the way'], [/\bomg\b/gi, ''], [/\blmao\b/gi, ''], [/\blol\b/gi, ''], [/\bbrb\b/gi, ''],
  [/\bno cap\b/gi, ''], [/\bngl\b/gi, ''], [/\btbh\b/gi, ''], [/\bsmh\b/gi, ''], [/\bbruh\b/gi, ''],
  [/\bfr\b/gi, ''], [/\breal talk\b/gi, ''], [/\bhonestly\b/gi, ''],
  [/\bcmpre\b/gi, 'compare'], [/\bcmpare\b/gi, 'compare'], [/\bcompar\b/gi, 'compare'],
  [/\bapprox\b/gi, 'approximately'], [/\binfo\b/gi, 'information'], [/\bhow 2\b/gi, 'how to'], [/\b2 me\b/gi, 'to me'], [/\b2day\b/gi, 'today'], [/\b2nite\b/gi, 'tonight'],
  [/\b4 me\b/gi, 'for me'], [/\bb4\b/gi, 'before'], [/\bgr8\b/gi, 'great'], [/\bppl\b/gi, 'people'],
  [/\bmsg\b/gi, 'message'], [/\bplenty of\b/gi, 'plenty of'], [/\bgotcha\b/gi, 'got it'],
  [/\bkk\b/gi, 'ok'], [/\boki\b/gi, 'ok'], [/\bokay\b/gi, 'ok'],
];

const typoMap = {
  photosynthsis: 'photosynthesis', photosyntesis: 'photosynthesis', photosynthasis: 'photosynthesis',
  photosinthesis: 'photosynthesis', photosynthesis: 'photosynthesis', photosynthisis: 'photosynthesis',
  gravty: 'gravity', gravety: 'gravity', gravitty: 'gravity', oxigen: 'oxygen', oxyjen: 'oxygen',
  tempreature: 'temperature', temprature: 'temperature', tempreture: 'temperature', tempurature: 'temperature',
  goverment: 'government', enviroment: 'environment', definately: 'definitely', recieve: 'receive',
  calender: 'calendar', libary: 'library', knowlege: 'knowledge', tommorrow: 'tomorrow', tomorow: 'tomorrow',
  wensday: 'wednesday', febuary: 'february', seperate: 'separate', occured: 'occurred', untill: 'until',
  becuase: 'because', beacuse: 'because', thier: 'their', alot: 'a lot', neccessary: 'necessary',
  arguement: 'argument', begining: 'beginning', beleive: 'believe', buisness: 'business', comming: 'coming',
  diffrent: 'different', explaination: 'explanation', equasion: 'equation', chemestry: 'chemistry',
  chemisty: 'chemistry', biologhy: 'biology', phyics: 'physics', geograpy: 'geography', scince: 'science',
  studing: 'studying', assigment: 'assignment', homewrok: 'homework', vocabuary: 'vocabulary',
  writting: 'writing', sumary: 'summary', summry: 'summary', quetion: 'question', anwser: 'answer',
  decribe: 'describe', probelm: 'problem', problm: 'problem', sovle: 'solve', equaton: 'equation',
  calcluate: 'calculate', caluclate: 'calculate', translte: 'translate', transalte: 'translate',
  cmpare: 'compare', compaer: 'compare', compar: 'compare',
  reccommend: 'recommend', relevent: 'relevant', intresting: 'interesting', immediatly: 'immediately',
  occassion: 'occasion', oppurtunity: 'opportunity', persistant: 'persistent', prefered: 'preferred',
  proffesional: 'professional', resturant: 'restaurant', similiar: 'similar', succesful: 'successful',
  sucessful: 'successful', weathr: 'weather', wierd: 'weird', writen: 'written', sentance: 'sentence',
  paragrap: 'paragraph', pargraph: 'paragraph', paragrahp: 'paragraph', comprehnsion: 'comprehension',
  mitocondria: 'mitochondria', clorophyll: 'chlorophyll', chlorophyl: 'chlorophyll', atomsphere: 'atmosphere',
  atmoshpere: 'atmosphere', polution: 'pollution', popultion: 'population', populaton: 'population',
  curent: 'current', currant: 'current', acctually: 'actually', agian: 'again', agianst: 'against',
  ammount: 'amount', arugment: 'argument', athor: 'author', beleif: 'belief', calulate: 'calculate',
  checmical: 'chemical', concious: 'conscious', concensus: 'consensus', definate: 'definite',
  depedent: 'dependent', desparate: 'desperate', developement: 'development', dilemna: 'dilemma',
  embarass: 'embarrass', existance: 'existence', familar: 'familiar', finaly: 'finally', foriegn: 'foreign',
  freind: 'friend', futher: 'further', greatful: 'grateful', happend: 'happened', independant: 'independent',
  langauge: 'language', mathmatics: 'mathematics', millenium: 'millennium', noticable: 'noticeable',
  posession: 'possession', priviledge: 'privilege', refered: 'referred', religous: 'religious', remeber: 'remember',
  rythem: 'rhythm', supercede: 'supersede', tendancy: 'tendency', threshhold: 'threshold', wich: 'which',
  teh: 'the', adn: 'and', nad: 'and', taht: 'that', waht: 'what', taht: 'that',
};

// A small academic vocabulary used to correct one-letter slips such as
// "photosynthsis" without changing names, code identifiers or URLs.
const vocabulary = `photosynthesis chlorophyll chloroplast mitochondria osmosis gravity oxygen temperature environment government
definitely receive calendar library knowledge tomorrow wednesday february separate occurred until because their
necessary argument beginning believe business coming different explanation equation chemistry biology physics geography
science studying assignment homework vocabulary writing summary question answer describe problem solve calculate translate
recommend relevant interesting immediately occasion opportunity persistent preferred professional restaurant similar
successful weather written sentence paragraph comprehension atmosphere population current actually against amount
author belief chemical conscious consensus definite dependent desperate development dilemma embarrass existence familiar
finally foreign friend further grateful happened independent language mathematics millennium noticeable possession
privilege referred religious remember rhythm supersede tendency threshold energy force motion electricity magnet
friction pressure volume density mass atom molecule cell nucleus membrane protein enzyme photosynthesis evolution
ecosystem habitat climate democracy economy government constitution revolution independence literature metaphor
simile algebra geometry calculus statistics probability fraction decimal percentage equation function variable
algorithm database browser internet server network program software hardware javascript python typescript binary
compression encryption password security privacy public speaking presentation paragraph essay conclusion introduction
evidence source citation argument conclusion compare contrast describe explain summarize analyze evaluate`.split(/\s+/);
const vocabSet = new Set(vocabulary);

// One insertion, deletion, replacement or neighboring swap. Vocabulary repair
// must not turn a valid word into a different word with two edits.
function oneEdit(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length === b.length) {
      if (i + 1 < a.length && j + 1 < b.length && a[i + 1] === b[j] && a[i] === b[j + 1]) { i += 2; j += 2; }
      else { i += 1; j += 1; }
    } else if (a.length > b.length) i += 1;
    else j += 1;
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

function correctWord(word) {
  const lower = word.toLowerCase();
  if (lower.length < 4 || /^\d+$/.test(lower)) return word;
  if (vocabSet.has(lower)) return word;
  const mapped = typoMap[lower] ?? (() => {
    const fixed = fixSpelling(lower);
    return fixed && !/\s/.test(fixed) ? fixed : null;
  })();
  if (mapped) {
    if (word[0] === word[0].toUpperCase()) return mapped[0].toUpperCase() + mapped.slice(1);
    return mapped;
  }
  // Near-match repair only for long academic words. Short common words such as
  // "simple" or "interest" must never become "simile" or "internet".
  if (lower.length < 9) return word;
  let best = '';
  for (const candidate of vocabulary) {
    if (Math.abs(candidate.length - lower.length) > 2) continue;
    if (oneEdit(lower, candidate)) {
      if (!best || candidate.length < best.length) best = candidate;
    }
  }
  if (!best) return word;
  return word[0] === word[0].toUpperCase() ? best[0].toUpperCase() + best.slice(1) : best;
}

const codeLike = /```|~~`|=>|<\/?[a-z][\s\S]*>|\{[\s\S]*\}|;\s*$|^\s*(?:function|def|class|import|const|let|var)\b|\n/i;

export function normalizeCasual(text) {
  if (typeof text !== 'string' || !text.trim()) return typeof text === 'string' ? text : '';
  let value = text.normalize('NFC').replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
  const trimmed = value.trim();
  if (trimmed.length <= 400 && !codeLike.test(trimmed)) {
    for (const [pattern, replacement] of phrases) value = value.replace(pattern, replacement);
    // "earth n mars" means "earth and mars"; skip code operators and single letters near punctuation.
    value = value.replace(/(?<=[\p{L}])\s+n\s+(?=[\p{L}])/gu, ' and ');
    value = value.replace(/\b2\b(?=\s*(?:me|you|us|them|it)\b)/gi, 'to');
    value = value.replace(/(?<=\b(?:explain|tell|show|give|send|read|describe|translate)\b[^.!?\n]{0,40})\s+2\s+(?=\w)/gi, ' to ');
  }
  value = codeLike.test(trimmed) ? value.trim() : value.replace(/\s+/g, ' ').trim();
  return value;
}

export function normalizeQuestion(text) {
  if (typeof text !== 'string') return '';
  let value = normalizeCasual(text);
  if (value.length <= 400 && !codeLike.test(value)) {
    value = value.replace(/[\p{L}][\p{L}'-]*/gu, word => correctWord(word));
    value = fixSpelling(value) || value;
  }
  // "solve ... again" repeats the same command; drop the trailing marker.
  value = value.replace(/\s+again[?!.]*$/i, match => /^(?:solve|calculate|what is|what's|compute)\b/i.test(value) ? '' : match);
  if (codeLike.test(text)) return value.trim();
  return value.replace(/\s+/g, ' ').trim() || (text.trim() ? text.trim() : '');
}

const social = [
  [/^(?:hi|hello|hey|hiya|yo|sup|greetings)(?: there)?[!. ]*$/i, 'greeting'],
  [/^good (?:morning|afternoon|evening|day)[!. ]*$/i, 'greeting'],
  [/^how (?:are you|is it going|are things)(?: doing)?[?.! ]*$/i, 'how'],
  [/^(?:ok(?:ay)?\s+)?(?:thanks|thank you|many thanks|cheers|appreciate it?)[!. ]*$/i, 'thanks'],
  [/^(?:ok|okay|cool|got it|sounds good|nice|great)[!. ]*$/i, 'ok'],
  [/^(?:bye|goodbye|see you|good night|night)[!. ]*$/i, 'bye'],
  [/^what's up[?.! ]*$/i, 'how'],
];

export function socialIntent(text) {
  const value = normalizeQuestion(text);
  if (!value || value.length > 42) return null;
  for (const [pattern, kind] of social) if (pattern.test(value)) return kind;
  return null;
}

function namePhrase(name) {
  const clean = typeof name === 'string' ? name.trim().replace(/[^\p{L}\p{M}' -]/gu, '').slice(0, 40) : '';
  return clean ? ', ' + clean : '';
}

export function smallTalkAnswer(text, { name = '' } = {}) {
  const kind = socialIntent(text);
  if (!kind) return null;
  const lines = {
    greeting: { heading: 'Hello', text: 'Hello' + namePhrase(name) + '! I can look up topics with sources, solve math, explain code, or help you study. What would you like to do?' },
    how: { heading: 'Ready to help', text: 'I’m doing well and ready to help' + namePhrase(name) + '. What would you like to work on?' },
    thanks: { heading: 'You’re welcome', text: 'You’re welcome' + namePhrase(name) + '! Ask me anything else when you’re ready.' },
    ok: { heading: 'Sounds good', text: 'Sounds good. What would you like to do next?' },
    bye: { heading: 'Goodbye', text: 'Goodbye' + namePhrase(name) + '! Your chats and notes stay in this browser.' },
  }[kind];
  return { kind: 'local', label: 'Turbo AI', agent: 'general', private: true, sources: [], ...lines };
}
