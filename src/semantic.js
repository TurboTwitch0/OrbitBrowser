export const meaningKey = 'orbit.search-by-meaning.v1';
// Small, local meaning map for common close synonyms. It is not a model and
// does not invent facts. Search uses it only to connect a query word to a word
// that is actually present in a saved item. Exact and fuzzy matches still rank
// higher. This keeps semantic search fast and available offline.

const GROUPS = [
  ['rate', 'rates', 'speed', 'pace', 'velocity'],
  ['fast', 'quick', 'quickly', 'rapid', 'rapidly', 'swift'],
  ['slow', 'slowly', 'sluggish', 'gradual', 'gradually'],
  ['leaf', 'leaves', 'foliage'],
  ['plants', 'plant', 'vegetation'],
  ['meeting', 'meetings', 'appointment', 'appointments'],
  ['trip', 'trips', 'journey', 'travel', 'itinerary'],
  ['train', 'trains', 'rail', 'railway'],
  ['flight', 'flights', 'airfare'],
  ['due', 'deadline', 'deadlines'],
  ['bug', 'bugs', 'defect', 'defects'],
  ['save', 'saved', 'bookmark', 'bookmarked'],
  ['exam', 'exams', 'test', 'tests', 'quiz', 'quizzes', 'assessment'],
  ['holiday', 'holidays', 'vacation', 'vacations', 'break'],
  ['medicine', 'medicines', 'drug', 'drugs', 'medication'],
  ['doctor', 'doctors', 'physician', 'clinician'],
  ['price', 'prices', 'cost', 'costs', 'fee', 'fees', 'fare', 'fares'],
  ['buy', 'buys', 'purchase', 'purchases', 'shop', 'shopping'],
  ['car', 'cars', 'automobile', 'vehicle', 'vehicles'],
  ['child', 'children', 'kid', 'kids'],
  ['teacher', 'teachers', 'instructor', 'instructors', 'tutor'],
  ['start', 'starts', 'begin', 'begins', 'beginning', 'started'],
  ['end', 'ends', 'finish', 'finishes', 'finished', 'ending'],
  ['big', 'bigger', 'large', 'larger', 'huge', 'giant'],
  ['small', 'smaller', 'tiny', 'little', 'mini'],
  ['city', 'cities', 'town', 'towns', 'urban'],
  ['country', 'countries', 'nation', 'nations'],
  ['river', 'rivers', 'stream', 'streams'],
  ['mountain', 'mountains', 'hill', 'hills', 'peak', 'peaks'],
  ['ocean', 'oceans', 'sea', 'seas', 'marine'],
  ['phone', 'phones', 'mobile', 'mobiles', 'smartphone'],
  ['computer', 'computers', 'laptop', 'laptops', 'pc'],
  ['photo', 'photos', 'picture', 'pictures', 'image', 'images'],
  ['movie', 'movies', 'film', 'films', 'cinema'],
  ['job', 'jobs', 'career', 'careers', 'employment'],
  ['money', 'cash', 'funds', 'budget', 'budgets'],
  ['important', 'importance', 'key', 'main', 'essential'],
  ['example', 'examples', 'instance', 'sample', 'samples'],
  ['summary', 'summaries', 'recap', 'overview', 'gist'],
];

const index = new Map();
for (const group of GROUPS) {
  for (const word of group) {
    if (!index.has(word)) index.set(word, new Set());
    for (const other of group) if (other !== word) index.get(word).add(other);
  }
}

export function relatedTerms(word) {
  const key = String(word || '').toLowerCase();
  return key ? [...(index.get(key) || [])] : [];
}

// Concepts are weaker than synonyms. Require an independent match in the
// same document before using a concept to complete a multi-word search.
const concepts = new Map([
  ['leaf', ['photosynthesis', 'chlorophyll', 'chloroplast']],
  ['leaves', ['photosynthesis', 'chlorophyll', 'chloroplast']],
  ['photosynthesis', ['chlorophyll', 'chloroplast']],
  ['quickly', ['rate', 'rates', 'speed']],
  ['fast', ['rate', 'rates', 'speed']],
  ['slowly', ['rate', 'rates', 'speed']],
  ['slow', ['rate', 'rates', 'speed']],
  ['activation', ['catalyst', 'enzyme']],
  ['catalyst', ['activation', 'enzyme']],
]);
export const relatedConcepts = word => concepts.get(word);

const cache = new Map();
/** Return related words for the query tokens, with a small fixed limit. */
export function semanticTerms(tokens = []) {
  const key = tokens.slice(0, 8).join(' ');
  if (cache.has(key)) return cache.get(key);
  const out = [];
  const seen = new Set(tokens);
  for (const token of tokens.slice(0, 8)) {
    for (const word of relatedTerms(token)) {
      if (seen.has(word) || out.length >= 24) continue;
      seen.add(word);
      out.push({ term: word, from: token });
    }
  }
  if (cache.size >= 400) cache.clear();
  cache.set(key, out);
  return out;
}
