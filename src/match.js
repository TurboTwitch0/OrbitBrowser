export const fold = text => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().trim().replace(/\s+/g, ' ');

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
export function stem(token) {
  if (token.length <= 3 || /^\d+$/.test(token)) return token;
  if (/ies$/.test(token) && token.length > 4) return token.slice(0, -3) + 'y';
  return token.replace(/(ss|ch|sh|x|z)es$/, '$1').replace(/([^siu])s$/, '$1')
    .replace(/^(.{4,})ing$/, '$1').replace(/^(.{4,})ed$/, '$1');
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

export function matchScore(value, filter) {
  if (!filter) return 1;
  const title = fold(value);
  if (!title) return 0;
  if (title === filter) return 100;
  if (title.startsWith(filter)) return 90;
  if (title.includes(filter)) return 80;
  if (filter.length > 96) return 0;
  const target = words(filter);
  if (!target.length || target.length > 8) return 0;
  const parts = words(title.slice(0, 240)).slice(0, 24);
  if (!parts.length) return 0;
  const initials = acronym(title.slice(0, 120));
  if (filter.length >= 2 && initials && !/\d/.test(filter) && initials.startsWith(filter.replace(/\s+/g, ''))) return 69;
  if (target.every(token => parts.some(part => part.startsWith(token)))) return 74;
  const roots = parts.map(stem);
  if (target.every(token => roots.includes(stem(token)))) return 71;
  if (filter.length < 4) return 0;
  const remaining = [...parts];
  for (const token of target) {
    let index = remaining.findIndex(part => part.startsWith(token));
    if (index === -1) index = remaining.findIndex(part => stem(part) === stem(token));
    if (index === -1) index = remaining.findIndex(part => near(token, part));
    if (index === -1) return 0;
    remaining.splice(index, 1);
  }
  if (!remaining.length) return 65;
  // Allow a short partial query such as "obs" to reach "observations" when
  // other words already matched, while keeping very loose sequences out.
  if (subsequence(filter.replace(/\s+/g, ''), title.replace(/\s+/g, ''))) return 51;
  return 56;
}

export function tokens(value) {
  return words(fold(value));
}
