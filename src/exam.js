// Deterministic multiple-choice options for a recall quiz. Every option is a
// real word or answer from the same study material; nothing is invented.
const STOP = new Set(('the and for with that this from have has had are was were will would could should about into your our their them they there here what when where which who how why than then also just very really some any can does did not but you your i my me we us it its a an of to in on at by or is be as if do so more most other over same such only used using make makes made onto they them these those been being').split(' '));

export function choiceKey(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function multipleChoice(cards) {
  const list = Array.isArray(cards) ? cards : [];
  const answers = [...new Set(list.map(card => card.missing).filter(Boolean))];
  return list.map((card, index) => {
    if (!card?.missing) return { ...card };
    const key = choiceKey(card.missing);
    const seen = new Set([key]);
    const options = [];
    const add = value => {
      const text = String(value ?? '').trim();
      const other = choiceKey(text);
      if (!text || text.length > 50 || other.length < 3 || seen.has(other)) return;
      if (other.split(' ').length > 3 || other.includes(key) || key.includes(other)) return;
      seen.add(other);
      options.push(text);
    };
    // First use answers from the other questions in this round.
    for (let offset = 1; offset < answers.length && options.length < 3; offset += 1) {
      add(answers[(index + offset) % answers.length]);
    }
    // Then use real words from the same passage.
    if (options.length < 3) {
      const words = String(card.answer ?? '').match(/[A-Za-z][A-Za-z'-]{3,}/g) || [];
      for (const word of [...new Set(words)].sort((a, b) => b.length - a.length || a.localeCompare(b))) {
        if (options.length >= 3) break;
        if (STOP.has(choiceKey(word))) continue;
        add(word);
      }
    }
    if (options.length < 2) return { ...card };
    let hash = 7;
    for (const char of String(card.question ?? '')) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    const position = hash % (options.length + 1);
    return { ...card, choices: [...options.slice(0, position), card.missing, ...options.slice(position)] };
  });
}

/** True when at least one card has enough real material for answer choices. */
export function hasChoices(cards) {
  return multipleChoice(cards).some(card => card.choices?.length >= 3);
}
