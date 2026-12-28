// Detect questions that depend on live or recent information. Orbit never
// guesses a live price, forecast or result; it asks for a live source instead.

const liveKinds = [
  ['currency', /\b(?:exchange rate|usd to eur|eur to usd|gbp to usd|dollar to euro)\b/i],
  ['weather', /\b(?:weather|forecast|rain(?:ing)?|snow(?:ing)?|temperature (?:today|now|in)|uv index|air quality|hurricane|storm warning)\b/i],
  ['price', /\b(?:bitcoin|ethereum|crypto(?:currency)?|dogecoin|stock price|share price|price of|cost of|how much (?:is|does) (?:a|an|the)?\s*(?:gallon|litre|liter|pound|kg|kilo)?|exchange rate|gas price|rent price)\b/i],
  ['result', /\b(?:who won|who wins|what was the (?:final )?score|final score|match result|game result|election results?|world cup|championship winner|lottery|hurricane category)\b/i],
  ['version', /\b(?:latest|newest|current)\s+(?:version|release|edition|model|iphone|android|ios|browser|os)\b|\bwhat is the newest\b/i],
  ['person', /\b(?:current|new)\s+(?:president|prime minister|ceo|leader|coach|champion|mayor|governor|king|queen)\b|\bwho is the (?:current|new)\b/i],
  ['news', /\b(?:latest|recent|breaking|today's|todays|this (?:week|month|year)'?s?)\s+(?:news|updates?|headlines?|ai|tech|technology|research|sports|politics|world)|what happened in the news\b|\bnews (?:about|on|today)\b/i],
];

export function currentInfo(text) {
  if (typeof text !== 'string' || text.length > 500) return null;
  const value = text.trim();
  if (!value) return null;
  // A subject is not necessarily a request for live data. Preserve creative
  // and explanatory requests while still flagging real forecasts and prices.
  const dated = /\b(?:right now|now|today|tonight|tomorrow|yesterday|this (?:week|month|year|morning)|next week|latest|newest|recent|live|current(?:ly)?)\b/i.test(value);
  if (!dated && /\b(?:write|draft|compose|tell|create|make|brainstorm)\b.{0,40}\b(?:poem|haiku|story|joke|rhyme|song|essay|dialogue|metaphor|simile|scene)\b/i.test(value)) return null;
  if (!dated && /\bweather\b/i.test(value) && /\bclimate\b/i.test(value) &&
      /\b(?:compare|versus|vs|difference|differ|different)\b/i.test(value)) return null;
  if (!dated && (/^(?:what (?:is|are) (?:a |an )?(?:bitcoin|ethereum|crypto(?:currency)?|rain|snow|hurricanes?|air quality|weather|uv index))[?!. ]*$/i.test(value) ||
      /^(?:why (?:do|does|is)|how (?:do|does)|explain|define|teach me)\b/i.test(value) &&
      !/\b(?:price|worth|cost|forecast|weather in|temperature in|exchange rate|who won|near me)\b/i.test(value))) return null;
  for (const [kind, pattern] of liveKinds) {
    if (!pattern.test(value)) continue;
    if (kind === 'price' && /\b(?:stock|shares?|ticker|nyse|nasdaq)\b/i.test(value)) {
      // Market history is handled by the ticker workflow with cited daily data.
      return { kind: 'market', fresh: true };
    }
    if (kind === 'currency') return { kind: 'currency', fresh: true };
    return { kind, fresh: true };
  }
  if (/\b(?:latest|newest|current|recent|today)\b/i.test(value) && /\b(?:who|what|which|when|where|how)\b/i.test(value)) {
    if (/\b(?:time|date|day|today's date)\b/i.test(value)) return null;
    if (/\b(?:latest|newest|current)\s+(?:research|study|news)\b/i.test(value)) return { kind: 'news', fresh: true };
    return { kind: 'current', fresh: true };
  }
  return null;
}

// A browser submission can open search results for live topics. Keep the
// specialized chart, conversion, and arithmetic routes where they apply.
export function currentWebTopic(text) {
  const kind = currentInfo(text)?.kind;
  if (kind === 'market' || kind === 'currency') return '';
  if (kind === 'price' && /\d\s*(?:[+*/÷×%-]|\b(?:plus|times|minus|divided by|percent)\b)/i.test(text)) return '';
  return kind || '';
}

const messages = {
  weather: 'I can’t check live weather on this device, and I won’t guess a forecast. Open a weather site or search the web for the current conditions.',
  price: 'I can’t check live prices on this device. Prices change by the minute, so use a live market or store page. I won’t guess a number.',
  result: 'I can’t verify recent results or current events from saved sources. Search the web and check a dated source for the latest result.',
  version: 'I can’t confirm the newest version from saved sources. Check the official page or a dated source before relying on it.',
  news: 'I can’t read today’s news from saved sources. Open Search or the wider web for current headlines, and check the date on each source.',
  current: 'This depends on current information. Saved sources may be out of date, so check a live source and its date before relying on the answer.',
  person: 'This can change with time, so check a dated source for the current office holder. I won’t guess from memory.',
};

export function freshnessAnswer(text) {
  const info = currentInfo(text);
  if (!info) return null;
  return {
    kind: 'local', label: 'Turbo AI', agent: 'general', private: true, fresh: true, limitation: true, heading: 'Current information',
    sources: [], text: messages[info.kind] || messages.current,
  };
}

// A short honest answer for chat modes where no live source is connected.
export function freshnessChatAnswer(text) {
  const info = currentInfo(text);
  if (!info) return null;
  return freshnessAnswer(text);
}

export function freshnessNote(info) {
  if (!info?.fresh) return '';
  if (info.kind === 'news') return 'These results are dated articles or search hits. Check each source date for the latest information.';
  if (info.kind === 'market') return 'This is recorded market history, not a live quote. Check a live market source for the current price.';
  if (info.kind === 'currency') return 'Currency rates come from the dated ECB snapshot shown with the result. Check the date before using the rate.';
  return 'This question asks for current information. The cited source may not be the latest; check its date before relying on it.';
}

export function applyFreshness(result, info) {
  if (!result || !info?.fresh || !freshnessNote(info)) return result;
  if (result.kind === 'unavailable') return result;
  if (result.kind === 'local' && result.fresh) return result;
  const note = freshnessNote(info);
  if (typeof result.text === 'string' && result.text.includes(note)) return result;
  return { ...result, fresh: true, text: [result.text, note].filter(Boolean).join('\n\n') };
}
