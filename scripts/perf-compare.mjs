// Print a before/after table from two perf-audit JSON files.
// Usage: node scripts/perf-compare.mjs evals/perf-baseline.json evals/perf-after.json
import { readFile } from 'node:fs/promises';

const [beforePath = 'evals/perf-baseline.json', afterPath = 'evals/perf-after.json'] = process.argv.slice(2);
const before = JSON.parse(await readFile(beforePath, 'utf8'));
const after = JSON.parse(await readFile(afterPath, 'utf8'));

const flat = (value, prefix = '', out = {}) => {
  for (const [key, item] of Object.entries(value || {})) {
    const path = prefix ? prefix + '.' + key : key;
    if (item && typeof item === 'object' && !Array.isArray(item)) flat(item, path, out);
    else if (typeof item === 'number') out[path] = item;
  }
  return out;
};
const left = flat(before);
const right = flat(after);
const rows = Object.keys(right).filter(key => key in left).map(key => {
  const a = left[key];
  const b = right[key];
  const change = a ? ((b - a) / a) * 100 : 0;
  return { key, before: a, after: b, change: Math.abs(change) < 0.5 ? 'same' : (change > 0 ? '+' : '') + change.toFixed(1) + '%' };
});
const width = Math.max(...rows.map(row => row.key.length), 8);
console.log('metric'.padEnd(width), 'before'.padStart(12), 'after'.padStart(12), 'change'.padStart(9));
for (const row of rows) {
  console.log(row.key.padEnd(width), String(row.before).padStart(12), String(row.after).padStart(12), row.change.padStart(9));
}
