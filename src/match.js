export const fold = text => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().trim().replace(/\s+/g, ' ');

function words(value) {
  return value.match(/[\p{L}\p{N}]+/gu) || [];
}

// Bounded optimal string alignment. A neighboring transposition costs one edit.
// Only compare short title words, never arbitrarily long notes or URLs.
export function near(term, candidate) {
  const cap = term.length >= 7 ? 2 : 1;
  if (term.length < 3 || term.length > 40 || candidate.length < 3 ||
      Math.abs(term.length - candidate.length) > cap || /^\d+$/.test(term)) return false;
  let previous = Array.from({ length: candidate.length + 1 }, (_, i) => i);
  let before;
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
    if (best > cap) return false;
    before = previous;
    previous = current;
  }
  return previous[candidate.length] <= cap;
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
  const parts = words(title.slice(0, 240)).slice(0, 18);
  if (!parts.length) return 0;
  if (target.every(token => parts.some(part => part.startsWith(token)))) return 74;
  if (filter.length < 4) return 0;
  const remaining = [...parts];
  for (const token of target) {
    let index = remaining.findIndex(part => part.startsWith(token));
    if (index === -1) index = remaining.findIndex(part => near(token, part));
    if (index === -1) return 0;
    remaining.splice(index, 1);
  }
  return remaining.length ? 56 : 65;
}
