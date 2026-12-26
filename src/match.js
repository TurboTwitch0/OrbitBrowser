export function fold(value) {
  const text = String(value ?? '');
  const simple = /[^\x00-\x7f]/.test(text) ? text.normalize('NFKD').replace(/\p{M}/gu, '') : text;
  const lower = simple.toLowerCase().trim();
  return /[^\S ]|  /.test(lower) ? lower.replace(/\s+/g, ' ') : lower;
}

function words(value) {
  return value.match(/[\p{L}\p{N}]+/gu) || [];
}

// Bounded optimal string alignment. A neighboring transposition costs one edit.
// Results are cached because large workspaces compare the same short tokens
// against many candidates on every keystroke.
const distanceCache = new Map();
function boundedDistance(term, candidate, cap) {
  const key = term + '\u0000' + candidate + '\u0000' + cap;
  if (distanceCache.has(key)) return distanceCache.get(key);
  let previous = Array.from({ length: candidate.length + 1 }, (_, i) => i);
  let before;
  let answer = cap + 1;
  for (let i = 1; i <= term.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= candidate.length; j++) {
      let cost = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + Number(term[i - 1] !== candidate[j - 1]));
      if (i > 1 && j > 1 && term[i - 1] === candidate[j - 2] && term[i - 2] === candidate[j - 1]) {
        cost = Math.min(cost, before[j - 2] + 1);
      }
      current.push(cost);
      best = Math.min(best, cost);
    }
    if (best > cap) break;
    before = previous;
    previous = current;
    if (i === term.length) answer = previous[candidate.length];
  }
  if (distanceCache.size >= 6000) distanceCache.clear();
  distanceCache.set(key, answer);
  return answer;
}

export function near(term, candidate) {
  if (typeof term !== 'string' || typeof candidate !== 'string') return false;
  const cap = term.length >= 7 ? 2 : 1;
  if (term.length < 3 || term.length > 40 || candidate.length < 3 ||
      Math.abs(term.length - candidate.length) > cap || /^\d+$/.test(term)) return false;
  return boundedDistance(term, candidate, cap) <= cap;
}

// A compact token root helps match saved notes and plans with plural or past
// tense wording without pulling in unrelated words.
const roots = new Map();

export function stem(token) {
  if (token.length <= 3) return token;
  const known = roots.get(token);
  if (known !== undefined) return known;
  let root = token;
  if (root.endsWith('ies') && root.length > 4) root = root.slice(0, -3) + 'y';
  else {
    if (root.endsWith('s')) {
      root = root.replace(/(ss|ch|sh|x|z)es$/, '$1').replace(/([^siu])s$/, '$1');
    }
    if (root.length >= 7 && root.endsWith('ing')) root = root.slice(0, -3);
    if (root.length >= 6 && root.endsWith('ed')) root = root.slice(0, -2);
  }
  if (token.length < 80) {
    if (roots.size >= 4096) roots.clear();
    roots.set(token, root);
  }
  return root;
}

function acronym(value) {
  const parts = words(value).slice(0, 9);
  return parts.length >= 2 ? parts.map(part => part[0]).join('') : '';
}

function subsequence(needle, haystack) {
  if (needle.length < 4 || needle.length > 24 || haystack.length > 120) return false;
  let at = 0;
  let gaps = 0;
  let previous = -1;
  for (const char of needle) {
    const found = haystack.indexOf(char, at);
    if (found === -1) return false;
    if (previous >= 0 && found - previous > 3) gaps += 1;
    previous = found;
    at = found + 1;
  }
  return gaps <= 2 && haystack.length <= needle.length * 3;
}

// Cache only short labels, never whole documents. Both search bars score
// the same titles, folders and domains against every successive prefix.
const labels = new Map();
let lastFilter;
let compiled;

function prepare(query) {
  if (lastFilter !== query) {
    const terms = words(query);
    compiled = { terms, stems: terms.map(stem), joined: query.replace(/\s+/g, ''), initials: query.length >= 2 && !/\d/.test(query) };
    lastFilter = query;
  }
  return compiled;
}

export function matchScore(value, filter) {
  if (!filter) return 1;
  const raw = String(value ?? '');
  if (!raw) return 0;
  let row = labels.get(raw);
  if (!row) {
    row = { title: fold(raw) };
    if (raw.length <= 240) {
      if (labels.size >= 4096) labels.clear();
      labels.set(raw, row);
    }
  }
  const title = row.title;
  if (!title) return 0;
  if (title === filter) return 100;
  if (title.startsWith(filter)) return 90;
  if (title.includes(filter)) return 80;
  if (filter.length < 2 || filter.length > 96) return 0;
  const { terms: target, stems, joined, initials } = prepare(filter);
  if (!target.length || target.length > 8) return 0;
  if (!row.parts) {
    row.parts = words(title.slice(0, 240)).slice(0, 24);
    row.stems = row.parts.map(stem);
    row.acronym = acronym(title.slice(0, 120));
    row.joined = title.replace(/\s+/g, '');
  }
  const parts = row.parts;
  if (!parts.length) return 0;
  if (initials && row.acronym && row.acronym.startsWith(joined)) return 69;
  if (target.every(token => parts.some(part => part.startsWith(token)))) return 74;
  if (stems.every(token => row.stems.includes(token))) return 71;
  if (filter.length < 4 || target.length > parts.length) return 0;
  let used = 0;
  for (let i = 0; i < target.length; i++) {
    const token = target[i];
    let exact = -1;
    let root = -1;
    for (let j = 0; j < parts.length; j++) {
      if (used & (1 << j)) continue;
      if (parts[j].startsWith(token)) { exact = j; break; }
      if (root < 0 && row.stems[j] === stems[i]) root = j;
    }
    if (exact < 0) exact = root;
    if (exact < 0) {
      for (let j = 0; j < parts.length; j++) {
        if (used & (1 << j)) continue;
        if (near(token, parts[j])) { exact = j; break; }
      }
    }
    if (exact < 0) return 0;
    used |= 1 << exact;
  }
  if (parts.length === target.length) return 65;
  if (subsequence(joined, row.joined)) return 51;
  return 56;
}

export function tokens(value) {
  return words(fold(value));
}
