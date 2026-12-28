import { isPrivateSearch } from './private-input.js';
import { addressIntent, publicAddress } from './state.js';
import { workspaceRequest } from './workspace-request.js';

export function searchDestination(query, engine) {
  const base = engine === 'google' ? 'https://www.google.com/search?q=' : 'https://duckduckgo.com/?q=';
  // The URL parser escapes a straight apostrophe in an HTTPS query. Use the
  // same spelling when validating a restored visit as when saving the visit.
  return base + encodeURIComponent(query).replaceAll("'", '%27');
}

// A web search is a deliberate submission. A local command, page scope or
// pasted credential must never become an automatic fallback to another index.
export function publicSearchText(value) {
  if (typeof value !== 'string' || value.length > 1200 || /[\p{Cc}\p{Cs}]/u.test(value)) return '';
  const query = value.trim();
  const check = query.normalize('NFKC');
  if (!query || isPrivateSearch(check) || workspaceRequest(check) ||
      /(?:^|\s)(?:(?:is|type|kind|in|space|folder|tag|tags|title|year|after|before|site):|#[\p{L}][\p{L}\p{N}_-]|@[\p{L}])/iu.test(check) ||
      /^(?:@|orbit:|(?:please\s+)?(?:save|pin)\s+(?:(?:this|the|my)\s+)?(?:search|filter)\b)|\b(?:my|our|saved|private|current|this|active)\s+(?:chats?|history|notes?|readings?|highlights?|pages?|conversations?|documents?|files?|boards?|tasks?|tabs?|workspace|calendar|filters?|search(?:es)?)\b/i.test(check)) return '';
  const intent = addressIntent(check);
  return intent.url || intent.invalid ? '' : query;
}

// A visit carries the actual external search URL so bookmarks and exports
// still work. Only an explicit search visit may run the in-app index.
export function searchVisit(value, engine) {
  const text = publicSearchText(value);
  const query = text.replace(/^(?:please\s+)?(?:search (?:the )?web(?: for)?|search for|look up|search(?!\s+(?:engine|engines|history|results?|bar|terms?|and|party|algorithms?)\b))\s+/i, '');
  if (!publicSearchText(query)) return null;
  const url = publicAddress(searchDestination(query, engine));
  return url && { url: url.href, title: query.slice(0, 180), search: true };
}

export function searchDetails(entry) {
  if (entry?.search !== true) return null;
  const url = publicAddress(entry.url);
  if (!url) return null;
  const engine = url.hostname === 'www.google.com' ? 'google' : 'duckduckgo';
  const query = publicSearchText(url.searchParams.get('q'));
  return query && url.href === searchDestination(query, engine) ? { query, engine } : null;
}
