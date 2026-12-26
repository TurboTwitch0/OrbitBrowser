// Short explanations for common concepts. Each snippet is an independent
// example, never code executed against the user's data.
const guide = (heading, idea, language, lines, note) => ({
  heading, text: [idea, '```' + language + '\n' + lines.join('\n') + '\n```', note].join('\n\n'),
});

function duplicates(python, objects) {
  if (python && objects) {
    return guide('Keep the first record for each key', 'Track the keys already seen. Append a record only on its first appearance.', 'python', [
      'def unique_by(rows, key):',
      '    seen = set()',
      '    result = []',
      '    for row in rows:',
      '        value = row[key]',
      '        if value not in seen:',
      '            result.append(row)',
      '            seen.add(value)',
      '    return result',
      '', 'unique_by([{"id": 2}, {"id": 2}], "id")  # [{"id": 2}]',
    ], 'Each record must have a hashable value for the requested key. This keeps input order.');
  }
  if (python) {
    return guide('Remove Python duplicates in order', 'Dictionary keys are unique. Python 3.7 and newer preserve their insertion order.', 'python', [
      'def unique(items):',
      '    return list(dict.fromkeys(items))',
      '', 'unique(["pear", "apple", "pear"])  # ["pear", "apple"]',
    ], 'This takes linear time on average and needs hashable items. For dictionaries, compare a key such as an ID.');
  }
  if (objects) {
    return guide('Filter duplicate objects by key', 'Store the keys in a Set to keep the first occurrence of each one.', 'javascript', [
      'function uniqueBy(rows, key) {',
      '  const seen = new Set();',
      '  return rows.filter(row => {',
      '    if (seen.has(row[key])) return false;',
      '    seen.add(row[key]);',
      '    return true;',
      '  });',
      '}',
      '', 'uniqueBy([{id: 2}, {id: 2}], "id"); // [{id: 2}]',
    ], 'Missing keys all count as undefined. Check the records first if every row must have an ID.');
  }
  return guide('Remove JavaScript duplicates', 'A Set keeps each distinct value once, in the order it first appeared. Spread it into a new array.', 'javascript', [
    'function unique(items) {',
    '  return [...new Set(items)];',
    '}',
    '', 'unique([4, 9, 4, 2]); // [4, 9, 2]',
  ], 'The original array is unchanged. Objects are compared by identity. For separate objects with matching fields, deduplicate by a key.');
}

function arrayGuide(text) {
  const wantMap = /\bmap\b/.test(text);
  const wantFilter = /\bfilter\b/.test(text);
  const wantReduce = /\breduce\b/.test(text);
  const lines = ['const values = [2, 3, 4];'];
  const notes = [];
  if (wantMap) {
    notes.push('`map` transforms each element into one new value.');
    lines.push('values.map(n => n * 2);      // [4, 6, 8]');
  }
  if (wantFilter) {
    notes.push('`filter` keeps only the elements that pass a test.');
    lines.push('values.filter(n => n > 2);   // [3, 4]');
  }
  if (wantReduce) {
    notes.push('`reduce` combines the elements into one result.');
    lines.push('values.reduce((sum, n) => sum + n, 0); // 9');
  }
  if (!notes.length) return null;
  return guide('JavaScript array methods', notes.join(' '), 'javascript', lines,
    wantReduce ? 'The 0 is the initial sum. With an empty array the result is still 0.' :
      'Use filter before map to avoid transforming entries you intend to discard. Neither example changes values.');
}

export function codeGuide(input, { offline = false } = {}) {
  const text = input.toLowerCase();
  if (text.length > 360 || /```|\n|=>|[{}]/.test(text)) return null;
  if (!/\b(?:why|what|explain|teach|how|show|write|compare|example|difference|vs|fix|use|error|function|help|create|remove|deduplicate|debug|make|keyerror|indexerror|nameerror)\b/.test(text)) return null;
  const python = /\b(?:python|py)\b/.test(text);
  const javascript = /\b(?:java\s?script|js|typescript|node\.js|array\.(?:map|filter|reduce))\b/.test(text);
  if ((python || javascript) && /\b(?:dedupl?icate|dedup|unique|duplicates?|repeated (?:items|elements|values))\b/.test(text) &&
    /\b(?:remove|filter|delete|keep|return|distinct|dedupl?icate|dedup|unique|eliminate)\b/.test(text) &&
    !/\b(?:without|case.insensitive|only duplicates|last occurrence|sort|sorted|adjacent)\b/.test(text)) {
    return duplicates(python, /\b(?:objects?|dicts?|dictionaries|records?|keys?|ids?|property|field)\b/.test(text));
  }
  if (/\btuples?\b/.test(text) && /\blists?\b/.test(text) && (python || !/\b(?:sql|rust|java|c\+\+|haskell)\b/.test(text))) {
    return guide('Lists and tuples in Python', 'Both are ordered sequences. A list is mutable, so you can change its elements or length. A tuple is immutable, so its elements cannot be reassigned.', 'python', [
      'scores = [2, 4]', 'scores.append(6)  # [2, 4, 6]', 'point = (2, 4)', 'x, y = point      # x = 2, y = 4',
    ], 'Use a list for a changing collection and a tuple for a fixed group of values. A mutable object inside a tuple can still change.');
  }
  if (/\bkeyerror\b/.test(text)) {
    return guide('Python KeyError', 'A dictionary lookup with `data[key]` raises KeyError when that key is absent. Check spelling, case and the type of the key first.', 'python', [
      'data = {"name": "Ada"}', 'city = data.get("city", "Unknown")', 'if "city" in data:', '    print(data["city"])',
    ], 'Use `.get()` when a missing key is allowed. For a required key, validate the input so the problem stays visible.');
  }
  if (/\bindexerror\b/.test(text)) {
    return guide('Python IndexError', 'The requested index is outside the sequence. With nonnegative indexing, the final position is one less than the length.', 'python', [
      'names = ["Ana", "Lee"]', 'for index, name in enumerate(names):', '    print(index, name)',
    ], 'Iterating over the items avoids an extra step past the end. Check that the list is nonempty before reading its first element.');
  }
  if (/\b(?:sql|postgresql|mysql|sqlite|database|tables?)\b/.test(text) && /\b(?:inner|left|right|outer|sql) (?:outer )?join\b/.test(text)) {
    if (/\b(?:cross|right|full|self) (?:outer )?join\b/.test(text)) return null;
    const left = /\bleft\b/.test(text);
    return guide(left ? 'Keeping unmatched rows with LEFT JOIN' : 'Matching rows with INNER JOIN',
      left ? 'LEFT JOIN keeps every row from the left table. The ON condition pairs it with matching rows on the right. If none match, right-side columns are NULL.' :
        'INNER JOIN returns one row for every pair satisfying the ON condition. Rows without a match are omitted.', 'sql', [
        'SELECT c.name, o.id AS order_id', 'FROM customers AS c', (left ? 'LEFT' : 'INNER') + ' JOIN orders AS o', '  ON o.customer_id = c.id;',
      ], 'A customer with two orders appears twice. ' + (left ?
        'To keep customers with no matching orders, put conditions on orders in ON. A WHERE condition such as o.status = \'paid\' would discard the NULL rows.' :
        'Use LEFT JOIN if customers with no orders must appear too.'));
  }
  if (javascript && /\b(?:map|filter|reduce)\b/.test(text) &&
      (/\b(?:vs|versus|compare|difference|filter|reduce)\b/.test(text) || offline) &&
      !/\b(?:error|async|promise|object|geographic|keys|google|callback error)\b/.test(text)) return arrayGuide(text);
  if (javascript && /\b(?:async|await|promises?)\b/.test(text) && /\b(?:difference|explain|what|example|how)\b/.test(text) &&
    !/\b(?:map|allsettled|race|forEach|parallel|fetch|chaining|reject)\b/i.test(text)) {
    return guide('Async functions and promises', 'An async function always returns a promise. Inside it, await pauses that function until the promise settles. Other work can continue.', 'javascript', [
      'async function doubleLater(value) {', '  const n = await Promise.resolve(value);', '  return n * 2;', '}',
      'doubleLater(4).then(console.log).catch(console.error); // 8',
    ], 'A rejected promise causes await to throw. Catch the error at the point where you can handle it.');
  }
  if (offline && javascript && /\bclosure\b/.test(text)) {
    return guide('Closures in JavaScript', 'A closure lets an inner function keep access to the surrounding variables even after the outer function returns.', 'javascript', [
      'function counter() {', '  let n = 0;', '  return () => ++n;', '}', 'const next = counter();', 'next(); // 1', 'next(); // 2',
    ], 'Each call to counter creates a separate n. Two counters can therefore advance independently.');
  }
  if (offline && /\bcent(?:er|re)\b/.test(text) && /\b(?:css|div|flexbox)\b/.test(text)) {
    return guide('Center a child with CSS', 'Place the element inside a grid container. Center it on both axes with place-items.', 'css',
      ['.parent {', '  display: grid;', '  min-height: 12rem;', '  place-items: center;', '}'],
      'Vertical centering needs spare height. Apply the rule to the parent element.');
  }
  return null;
}
