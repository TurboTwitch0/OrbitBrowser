import { fold } from './match.js';

export const canvasRequest = /\b(?:my |our |the |this |on |in |a )canvas\b|\bcanvas (?:cards?|items?|plan|board|in|for)\b/i;

export function namedTab(text, context) {
  if (!context?.spaces || !/\b(?:my|read|show|from|in|summari[sz]e|about|find|open|notes?|explain|recap|review|using|what|where|which|quiz|flashcards?|practice|plan for)\b/i.test(text)) return;
  if (/\b(?:my |these |all |open )tabs\b|\bwhat i have open\b/i.test(text)) return;
  const value = fold(text);
  return context.spaces.flatMap(space => space.tabs).filter(tab => !['dashboard','agents'].includes(tab.category))
    .find(tab => [tab.title, tab.alias].some(title => title?.trim().length >= 5 && value.includes(fold(title))));
}

export function workspaceRequest(text, context) {
  return /\b(?:continue|resume|pick up)(?: from)? where i left off\b/i.test(text) ||
    /\b(?:find|locate|show|list|search|open)\b[^?.!]{0,60}\b(?:notes?|journal|bookmarks?|tabs?|cards?|tasks?)\b/i.test(text) ||
    /\bnotes?\s+(?:about|on|covering)\b/i.test(text) ||
    /\b(?:my |our |these |open |current |active |all |this )+(?:(?:home|study|workshop) )?(?:tabs?|spaces?|notes?|workspace|journal|bookmarks?|idea board|tasks?|checklist|schedule|planner)\b/i.test(text) ||
    /\b(?:(?:how much|when|where|what) (?:did i|have i|do i|was my|were my) (?:pay|paid|spend|spent|buy|bought|book|booked|leave|left|put|save|saved|keep|kept|plan|planned)|how much (?:is|was|are|were) my |when is my )/i.test(text) ||
    /\b(?:(?:what|where|when) (?:did|have) i (?:write|written|save|saved|put|note|noted|mention|mentioned|jot|jotted|say|said)|what(?:'s|’s| is) (?:left|next|unfinished)|what should i (?:do|work on) next|(?:study|workshop|home) (?:tabs|notes|tasks|planner|checklist))\b/i.test(text) ||
    /\b(?:find|locate|summari[sz]e|list|search|show|open|organize|group|which|what)\b.*\b(?:open tabs?|tabs?|my notes|notes (?:in|from)|spaces?)\b/i.test(text) ||
    /\b(?:in|from|across)\s+(?:my\s+)?(?:home|study|workshop)(?: space)?\b/i.test(text) ||
    /^(?:where am i|what do i have open|what(?:’s|'s| is) open|canvas|open bookmarks|find notes|(?:which|what) space am i in)[?.!]*$/i.test(text) ||
    canvasRequest.test(text) || Boolean(namedTab(text, context));
}
