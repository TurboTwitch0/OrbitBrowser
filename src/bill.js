// Integer cents for ordinary two-decimal currencies. Round each line once,
// half up, and allocate any leftover cents when splitting a total.
function hundredths(text) {
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function splitCents(cents, people, display) {
  const each = Math.floor(cents / people);
  const extra = cents % people;
  if (!extra) return display(each) + ' each';
  return extra + ' × ' + display(each + 1) + ' and ' + (people - extra) + ' × ' + display(each);
}

export function billMath(input) {
  const text = input.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  if (!/[$€£]/.test(text) || !/\b(?:tax|tip|off|discount|markup|split|divide|service charge)\b/.test(text)) return null;
  if (/\b(?:already|including|includes?|included|inclusive|original|before|refund|revenue|live|today|yesterday|either|instead|or|profit|worth|per month|annual|interest|paid|after|savings?)\b|[−-]\s*\d/.test(text)) return null;
  const prices = [...text.matchAll(/([$€£])\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![\d,]|\.\d)/g)];
  if (prices.length !== 1) return null;
  const [, currency, whole, cents = ''] = prices[0];
  let total = hundredths(whole.replaceAll(',', '') + '.' + cents);
  if (!Number.isSafeInteger(total) || total < 1 || total > 1e10) return null;
  const adjustments = [...text.matchAll(/(\d{1,3}(?:\.\d{1,2})?)\s*(?:%|percent)\s*(?:sales |service )?(off|tax|discount|markup|tip|charge)\b|\b(tax|tip|discount|markup|service charge)(?: of| at)? (\d{1,3}(?:\.\d{1,2})?)\s*(?:%|percent)/g)];
  const split = /\b(?:between|among|by|into|for|split)\s+(\d{1,4})\s*(?:people|friends|diners|persons|ways?|parts?)?\b/.exec(text);
  const requestedSplit = /\b(?:split|divide|each|share|per person|between|among)\b/.test(text);
  if (!adjustments.length && !requestedSplit) return null;
  if (adjustments.length > 4 || (text.match(/%|\bpercent\b/g) || []).length !== adjustments.length) return null;
  if ((text.match(/\d[\d,.]*/g) || []).length !== 1 + adjustments.length + Number(Boolean(split))) return null;
  if (/\b(?:tip|tax|discount|markup|off|charge)\b/.test(text) &&
      text.match(/\b(?:tip|tax|discount|markup|off|charge)\b/g).length !== adjustments.length) return null;
  if (requestedSplit && !Number(split?.[1])) return { clarify: true, text: 'How many people are sharing the bill?' };
  if (split && !requestedSplit && !/people|friends|diners|persons/.test(split[0])) return null;
  const display = amount => currency + (amount / 100).toFixed(2);
  const steps = [];
  for (const [, percent, type, typeFirst, rateLast] of adjustments) {
    const name = type || typeFirst;
    const rate = hundredths(percent || rateLast);
    if (rate > 10000) return null;
    const remove = /off|discount/.test(name);
    const amount = Math.floor((total * rate + 5000) / 10000);
    const next = total + (remove ? -amount : amount);
    steps.push((rate / 100) + '% ' + (name === 'charge' ? 'service charge' : name) + ' · ' + display(total) +
      (remove ? ' − ' : ' + ') + display(amount) + ' = ' + display(next));
    total = next;
  }
  const people = Number(split?.[1]);
  const answer = people ? splitCents(total, people, display) : display(total);
  if (people) steps.push('Split ' + display(total) + ' between ' + people + ' · ' + answer);
  const heading = people ? answer + ' (' + display(total) + ' total)' : 'Total: ' + display(total);
  const note = adjustments.length > 1 ? '\nApplied in the order given, rounded to cents at each step.' : '';
  return { value: answer, text: heading + '\n\n' + steps.join('\n') + note };
}
