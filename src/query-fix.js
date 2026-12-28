import { fold, matchScore, near } from './match.js';

// Small, local spelling fixes for common English mistakes. This is not a
// question-and-answer table: it only repairs words before normal search,
// instant-answer and workspace matching runs.
const MISSPELLINGS = {
  definately: 'definitely', definatly: 'definitely', seperate: 'separate', seperated: 'separated',
  recieve: 'receive', recieved: 'received', occured: 'occurred', occuring: 'occurring',
  untill: 'until', wich: 'which', becuase: 'because', beacuse: 'because', thier: 'their',
  alot: 'a lot', teh: 'the', adn: 'and', nad: 'and', taht: 'that', waht: 'what',
  goverment: 'government', enviroment: 'environment', tommorrow: 'tomorrow', tomorow: 'tomorrow',
  wensday: 'wednesday', wednsday: 'wednesday', febuary: 'february', janurary: 'january',
  libary: 'library', calender: 'calendar', knowlege: 'knowledge', questionaire: 'questionnaire',
  neccessary: 'necessary', necesary: 'necessary', accomodate: 'accommodate', arguement: 'argument',
  begining: 'beginning', beleive: 'believe', belive: 'believe', buisness: 'business', comming: 'coming',
  diffrent: 'different', diffrence: 'difference', embarass: 'embarrass', existance: 'existence',
  foriegn: 'foreign', freind: 'friend', greatful: 'grateful', happend: 'happened',
  immediatly: 'immediately', independant: 'independent', intresting: 'interesting',
  langauge: 'language', mathmatics: 'mathematics', millenium: 'millennium', noticable: 'noticeable',
  occassion: 'occasion', oppurtunity: 'opportunity', persistant: 'persistent', posession: 'possession',
  prefered: 'preferred', priviledge: 'privilege', proffesional: 'professional', reccommend: 'recommend',
  refered: 'referred', relevent: 'relevant', religous: 'religious', remeber: 'remember',
  resturant: 'restaurant', rythem: 'rhythm', similiar: 'similar', succesful: 'successful',
  sucessful: 'successful', supercede: 'supersede', definate: 'definite', explaination: 'explanation',
  transalte: 'translate', translte: 'translate', calcluate: 'calculate', caluclate: 'calculate',
  weathr: 'weather', wierd: 'weird', writting: 'writing', scince: 'science', sience: 'science',
  studing: 'studying', assigment: 'assignment', homewrok: 'homework', vocabuary: 'vocabulary',
  equasion: 'equation', chemestry: 'chemistry', chemisty: 'chemistry', biologhy: 'biology',
  phyics: 'physics', geograpy: 'geography', paraphrase: 'paraphrase', pargraph: 'paragraph',
  paragrahp: 'paragraph', summry: 'summary', sumary: 'summary', quetion: 'question',
  anwser: 'answer', anwsered: 'answered', decribe: 'describe', discribe: 'describe',
  probelm: 'problem', problm: 'problem', sovle: 'solve', equaton: 'equation',
};

const WORD = /[\p{L}][\p{L}'’-]*/gu;

export function fixSpelling(query) {
  if (typeof query !== 'string' || query.length < 2 || query.length > 300) return '';
  let changed = false;
  const fixed = query.replace(WORD, word => {
    const lower = word.toLowerCase();
    const right = Object.hasOwn(MISSPELLINGS, lower) && MISSPELLINGS[lower];
    if (!right || right === lower) return word;
    changed = true;
    if (word[0] === word[0].toUpperCase()) return right[0].toUpperCase() + right.slice(1);
    return right;
  });
  if (!changed) return '';
  const result = fixed.replace(/\s+/g, ' ').trim();
  return result.toLowerCase() !== query.trim().toLowerCase() ? result : '';
}

export function isMisspelled(word) {
  return typeof word === 'string' && Object.hasOwn(MISSPELLINGS, word.toLowerCase());
}

// Correct a short query against the words that really exist in the user's
// spaces. This catches misspelled tab, note and folder names.
export function workspaceCorrection(query, spaces = []) {
  if (typeof query !== 'string' || query.length < 4 || query.length > 160 || !Array.isArray(spaces)) return '';
  const words = fold(query).match(/[\p{L}\p{N}]+/gu) || [];
  if (!words.length || words.length > 10) return '';
  const vocab = new Map();
  const add = text => {
    if (typeof text !== 'string' || vocab.size >= 1500) return;
    for (const word of fold(text).match(/[\p{L}]{3,}/gu) || []) {
      if (word.length <= 24) vocab.set(word, (vocab.get(word) || 0) + 1);
      if (vocab.size >= 1500) break;
    }
  };
  for (const space of spaces) {
    if (!space || typeof space !== 'object') continue;
    add(space.label);
    for (const tab of Array.isArray(space.tabs) ? space.tabs : []) {
      if (!tab || typeof tab !== 'object') continue;
      add(tab.title);
      add(tab.folder);
    }
  }
  if (!vocab.size) return '';
  const list = [...vocab.keys()];
  let changed = false;
  const fixed = words.map(word => {
    if (word.length < 4 || /^\d+$/.test(word)) return word;
    if (vocab.has(word) || list.some(candidate => candidate.startsWith(word))) return word;
    let best = '';
    for (const candidate of list) {
      if (candidate.length < 4 || !near(word, candidate)) continue;
      if (!best || vocab.get(candidate) > vocab.get(best) ||
        (vocab.get(candidate) === vocab.get(best) && candidate.length < best.length)) best = candidate;
    }
    if (best) {
      changed = true;
      return best;
    }
    return word;
  });
  return changed ? fixed.join(' ') : '';
}

const STOP = new Set('a an and are as at be by did do does for from how in is it of on or that the this to was what when where which who why will with you your'.split(' '));

// Related searches come only from the user's own recent history. They share a
// meaningful word with the current query and are not plain duplicates.
export function relatedSearches(query, history = [], limit = 3) {
  if (typeof query !== 'string' || !Array.isArray(history)) return [];
  const own = fold(query);
  const words = [...new Set(own.match(/[\p{L}\p{N}]{3,}/gu) || [])].filter(word => !STOP.has(word));
  if (!words.length || words.length > 12) return [];
  const seen = new Set([own]);
  const rows = [];
  for (const item of history.slice(0, 40)) {
    const text = fold(item?.query);
    if (!text || seen.has(text) || matchScore(item.query, own)) continue;
    const parts = text.match(/[\p{L}\p{N}]{3,}/gu) || [];
    const shared = words.filter(word => parts.some(part => part === word ||
      (word.length >= 5 && part.startsWith(word)) || (part.length >= 5 && word.startsWith(part))));
    if (!shared.length) continue;
    seen.add(text);
    rows.push({ ...item, shared });
    if (rows.length >= limit) break;
  }
  return rows;
}
