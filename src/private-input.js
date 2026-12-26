// Protect the input before it becomes a draft, a search or a chat turn.
// Keep general questions about passwords and security searchable.
const assignment = /\b(?:password|passwd|pass[\s_-]?code|pin|api[\s_-]?key|access[\s_-]?(?:key|token|code)|auth(?:entication)?[\s_-]?token|token|secret|cvv|cvc)\s*(?:[:=]|\bis\b)\s*\S/i;
const inlineSecret = /\b(?:bearer\s+\S{8,}|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{12,}|eyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,})|https?:\/\/[^\s/?#@]+:[^\s/?#@]+@/i;
const payment = /(?:^|\D)(?:\d[ \u00a0\u202f-]?){12,18}\d(?!\d)/;
const memoryPrefix = /^(?:please\s+)?(?:remember|keep in mind|(?:add|save) to memory|forget|remove from memory|delete (?:from |the )?memory)\b/i;

const secretParameter = /[?&#;](?:(?:access|auth|id|refresh|session|reset|oauth)?[_-]?token|pass(?:word|wd|code)|(?:api|access)[_-]?key|(?:client[_-]?)?secret|(?:credit[_-]?)?card[_-]?number|cvv|cvc|x-(?:amz|goog)-signature)\s*=\s*[^&#;\s]/i;

// A long unbroken number in a labeled URL path or query often identifies a
// document. Only exempt that part, never the rest of the query or fragment.
const publicIdentifier = /(?:\/(?:status|posts?|articles?|videos?|documents?|isbn)\/|[?&#;](?:id|document|post|article|video|isbn|timestamp)=)\d{13,19}(?=[/?&#;]|$)/gi;
const linkInput = /^(?:(?:open|visit|go to)\s+)?(?:https?:\/\/|\/\/)?(?:[^\s./?#@]{1,63}\.)+[^\s./?#@]{1,63}[/?#]\S+$/i;

// Parse recognized credential fields even in a fragment or an encoded key.
export function hasCredentialLink(value) {
  if (typeof value !== 'string') return false;
  const text = value.includes('%')
    ? value.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))) : value;
  if (inlineSecret.test(text) || secretParameter.test(text)) return true;
  const numbers = text.includes('+') && /[?#]/.test(text) ? text.replaceAll('+', ' ') : text;
  if (!payment.test(numbers)) return false;
  return !linkInput.test(value) || payment.test(numbers.replace(publicIdentifier, '/'));
}

export function hasCredentials(value) {
  if (typeof value !== 'string') return false;
  const text = value.normalize('NFKC');
  return assignment.test(text) || hasCredentialLink(text);
}

export function isMemoryInput(value) {
  return typeof value === 'string' && memoryPrefix.test(value.trim());
}

export const privacyNotice = 'For privacy, remove passwords, tokens and payment details before continuing.';

const rememberCommand = /^(?:please\s+)?(?:remember\b(?:\s+(?:that|this))?|keep in mind(?:\s+that)?|add to memory|save to memory)\s*[:,\-]?\s*(.+)$/i;
const forgetCommand = /^(?:please\s+)?(?:forget\b(?:\s+(?:that|about))?|remove from memory|delete (?:from |the )?memory)\s*[:,\-]?\s*(.+)$/i;
const listCommand = /^(?:please\s+)?(?:what do you (?:remember|know about me)|show(?:\s+me)?(?:\s+my|\s+your)?\s+memor(?:y|ies)|list(?:\s+my|\s+your)?\s+memor(?:y|ies)|view memory)[?.!]*$/i;

export function parseMemoryCommand(text) {
  if (typeof text !== 'string' || text.length > 1200) return null;
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (listCommand.test(trimmed)) return { action: 'list' };
  const remember = rememberCommand.exec(trimmed);
  if (remember && remember[1].trim().length >= 3) {
    let text = remember[1].trim();
    let expiresInDays;
    const expiry = /^(.+?)\s+for\s+(\d{1,4})\s+(day|days|week|weeks|month|months)$/i.exec(text);
    if (expiry) {
      text = expiry[1].trim();
      const unit = expiry[3].toLowerCase();
      expiresInDays = Number(expiry[2]) * (unit.startsWith('week') ? 7 : unit.startsWith('month') ? 30 : 1);
    }
    return { action: 'save', text, ...(expiresInDays != null ? { expiresInDays } : {}) };
  }
  const forget = forgetCommand.exec(trimmed);
  if (forget && forget[1].trim().length >= 2) return { action: 'forget', query: forget[1].trim().replace(/[?.!]+$/, '') };
  return null;
}

const lastPattern = /^(?:what (?:were|was) (?:we|i) (?:talking|discussing|chatting) about|what (?:did|have) we (?:talk|talked|discuss|discussed) about|where did we leave off|remind me where we left off|continue (?:our|the|my) (?:conversation|chat|discussion)|what was my last question|(?:what|which) did i ask (?:you )?(?:last time|before|earlier|last))[?.!\s]*$/i;

const searchPatterns = [
  /^(?:what|where|when) did i (?:ask|type) (?:you )?about\s+(.{2,120}?)[?.!\s]*$/i,
  /^what did you (?:tell|say to) me about\s+(.{2,120}?)[?.!\s]*$/i,
  /^(?:show|find|list|search|look through|check)\s+(?:me\s+)?(?:my\s+)?(?:past|previous|saved|older|old)\s+(?:questions?|answers?|chats?|conversations?|history)\s+(?:about|for|on)\s+(.{2,120}?)[?.!\s]*$/i,
  /^(?:search|look through|check)\s+(?:my|our)\s+(?:past\s+|saved\s+|previous\s+)?(?:chats?|conversations?|history|answers?)\s+(?:for|about)\s+(.{2,120}?)[?.!\s]*$/i,
  /^remind me what (?:you (?:said|told me)|i asked|we said) about\s+(.{2,120}?)[?.!\s]*$/i,
  /^(?:have|did) i (?:ever )?ask(?:ed)? (?:you )?about\s+(.{2,120}?)(?: before)?[?.!\s]*$/i,
];

/** Detect a question that asks to recall saved chats, not a new topic. */
export function parseRecallCommand(text) {
  if (typeof text !== 'string' || text.length > 220) return null;
  const trimmed = text.trim();
  if (lastPattern.test(trimmed)) return { action: 'last' };
  for (const pattern of searchPatterns) {
    const match = pattern.exec(trimmed);
    const query = match?.[1]?.trim().replace(/[?.!]+$/, '').replace(/^(?:the|a|an)\s+/i, '').trim();
    if (query && query.length >= 2) return { action: 'search', query };
  }
  return null;
}

// /model is an explicit request for local generation. Privacy checks also
// inspect the payload before it becomes a draft, history entry or context.
export function modelRequest(value) {
  return typeof value === 'string' ? /^\/model(?:\s+|$)([\s\S]*)$/i.exec(value.trim())?.[1]?.trim() ?? null : null;
}

export function isPrivatePrompt(value) {
  const text = modelRequest(value) ?? value;
  return hasCredentials(value) || isMemoryInput(text) || Boolean(parseMemoryCommand(text) || parseRecallCommand(text));
}

// A prompt can be appropriate to keep in the user's chosen conversation
// without being safe to offer as a query, search history or autocomplete.
const editingInput = /^(?:(?:please|(?:can|could|would) you)\s+)*(?:rewrite|proofread|rephrase|shorten|polish|translate|format|validate|beautify|debug|refactor|summari[sz]e|extract|sort|deduplicate|analy[sz]e|critique|review|fix|correct|edit|make this|turn this|explain (?:this|my))\b[^:\n]{0,100}[:\n]/i;
export function isPrivateSearch(value) {
  if (typeof value !== 'string') return true;
  const text = value.trim();
  return modelRequest(text) !== null || isPrivatePrompt(text) || editingInput.test(text)
    || /[\r\n]|\b[^\s@]+@[^\s@]+\.[^\s@]+|(?:^|\s)(?:\{\s*"[^"]+"\s*:|```)/.test(text);
}

// Old versions of standalone chat saved some unmarked command/reply pairs.
// Drop both halves together when restoring, recalling or exporting a thread.
export function retainedMessages(messages) {
  const result = [];
  let omit = false;
  for (const message of messages) {
    if (message?.role === 'user') omit = isPrivatePrompt(message.text);
    if (omit || message?.local || message?.private || typeof message?.text !== 'string') continue;
    if (message.role === 'user' || message.role === 'assistant') result.push(message);
  }
  return result;
}

export function retainedTurn(turn) {
  return typeof turn?.question === 'string' && typeof turn.result?.text === 'string' &&
    turn.result.kind !== 'unavailable' && !turn.result.error && !turn.result.partial && !turn.result.coordinator?.failed &&
    !turn.result.private && !isPrivatePrompt(turn.question);
}
