const encoder = new TextEncoder();

function messageText(message) {
  return typeof message?.text === 'string' ? message.text : message?.content;
}

/** Keep the current question and as many recent, complete exchanges as the local model can use. */
function fit(text, maxBytes) {
  if (maxBytes <= 0) return '';
  const bytes = encoder.encode(text);
  if (bytes.byteLength <= maxBytes) return text;
  return new TextDecoder().decode(bytes.subarray(0, maxBytes)).replace(/\uFFFD$/, '').trimEnd();
}

export function buildLocalContext(messages, currentText, { maxBytes = 2400, maxMessages = 9 } = {}) {
  const history = Array.isArray(messages) ? messages : [];
  const context = [{ role: 'user', content: currentText }];
  let remaining = maxBytes - encoder.encode(currentText).byteLength - 20;
  for (let index = history.length - 1; index > 0 && context.length + 2 <= maxMessages; index -= 2) {
    const answer = history[index];
    const question = history[index - 1];
    const reply = messageText(answer);
    const prompt = messageText(question);
    if (answer?.role !== 'assistant' || question?.role !== 'user' || typeof reply !== 'string' || typeof prompt !== 'string' || !reply.trim() || !prompt.trim()) break;
    const promptCost = encoder.encode(prompt).byteLength + 20;
    if (promptCost + 80 > remaining) break;
    // Keep the latest exchange even when its answer is long. A clipped answer
    // is more useful for a pronoun or follow-up than no history at all.
    const clipped = fit(reply, remaining - promptCost - 24);
    if (!clipped) break;
    context.unshift({ role: 'user', content: prompt }, { role: 'assistant', content: clipped });
    remaining -= promptCost + encoder.encode(clipped).byteLength + 20;
  }
  return context;
}

const more = /^(?:(?:tell|show) me more(?: about (?:it|that|this|them))?|(?:explain|elaborate on) (?:it|that|this))$/i;
const followups = [
  /^(?:(?:what|how) about|what (?:is|are)) (?:its|their) .+$/i,
  /^(?:why|how|when|where) (?:does|do|did|is|are|was|were) (?:it|that|this|they) (?:happen|work|occur|start|end|form|originate|created|built|invented|discovered|founded|released)$/i,
  /^how (?:long|far|old) (?:is|are|was|were) (?:it|that|they)$/i,
  /^how long (?:does|do|did) (?:it|that|they) (?:last|live)$/i,
  /^(?:who|what) (?:invented|created|caused|discovered|built|founded) (?:it|that|this|them)$/i,
];

function earlierTopic(messages) {
  const [question, answer] = messages.slice(-2);
  if (answer?.role !== 'assistant' || question?.role !== 'user' || !Array.isArray(answer.references)) return '';
  const title = answer.references.find(reference => typeof reference?.title === 'string' && reference.title.trim())?.title;
  for (const topic of [title, answer.searchQuery, messageText(question)]) {
    if (typeof topic !== 'string' || /[\p{Cc}]/u.test(topic)) continue;
    const clean = topic.replace(/\s+/g, ' ').replace(/[?!.]+$/, '').trim();
    if (clean && clean.length <= 140) return clean;
  }
  return '';
}

/** Add a previous topic to clearly referential searches within the active Search conversation. */
export function searchFollowupQuery(text, messages) {
  if (typeof text !== 'string' || text.length > 100 || /[\r\n]/.test(text) || !Array.isArray(messages)) return text;
  const phrase = text.trim().replace(/^and\s+/i, '').replace(/[?!.]+$/, '').replace(/\s+/g, ' ');
  const wantsMore = more.test(phrase);
  if (!wantsMore && !followups.some(pattern => pattern.test(phrase))) return text;
  const topic = earlierTopic(messages);
  if (!topic) return text;
  const query = wantsMore ? topic : `${topic} ${phrase}`;
  return query.length <= 200 ? query : text;
}
