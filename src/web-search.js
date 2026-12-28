import { publicAddress, read } from './state.js';
import { request } from './web-request.js';
import { searchDestination } from './search-request.js';
import { featureEnabled } from './privacy.js';
import { currentWebTopic } from './freshness.js';

export const dashboardKey = 'orbit.agent-workspace.v1';
// The user can turn browsing off even if saving chats has been disabled or
// storage is full. Retain that choice for subsequently mounted search panes.
let sessionBrowse;
export function setSessionBrowse(choice) {
  sessionBrowse = choice;
  window.dispatchEvent(new Event('orbit:browse'));
}
export function browsingEnabled() {
  return featureEnabled('ai') && (sessionBrowse ?? read(dashboardKey, {})?.browse) !== 'off';
}

const siteSearches = new Map([
  ['youtube.com', { name: 'YouTube', action: 'https://www.youtube.com/results', field: 'search_query' }],
  ['google.com', { name: 'Google', action: 'https://www.google.com/search', field: 'q' }],
  ['bing.com', { name: 'Bing', action: 'https://www.bing.com/search', field: 'q' }],
  ['duckduckgo.com', { name: 'DuckDuckGo', action: 'https://duckduckgo.com/', field: 'q' }],
  ['github.com', { name: 'GitHub', action: 'https://github.com/search', field: 'q' }],
  ['reddit.com', { name: 'Reddit', action: 'https://www.reddit.com/search/', field: 'q' }],
  ['roblox.com', { name: 'Roblox', action: 'https://www.roblox.com/discover/', field: 'Keyword' }],
  ['wikipedia.org', { name: 'Wikipedia', action: 'https://www.wikipedia.org/search-redirect.php', field: 'search' }],
]);

// Only offer a site search at its own public home page. A document cannot
// supply a form destination, tracking fields or a pre-filled query.
export function siteSearch(url) {
  if (!url || url.pathname !== '/' || url.search || url.hash) return null;
  return siteSearches.get(url.hostname.replace(/^www\./, '')) ?? null;
}

// A shortcut is intentionally separate from the returned pages. It works
// without fetching an icon, sending a location or guessing a domain name.
const shortcuts = new Map([
  ['YouTube', 'www.youtube.com'], ['YouTube Music', 'music.youtube.com'], ['Roblox', 'www.roblox.com'],
  ['Minecraft', 'www.minecraft.net'], ['Google', 'www.google.com'], ['Google Maps', 'maps.google.com'],
  ['Google Drive', 'drive.google.com'], ['Google Classroom', 'classroom.google.com'], ['Google Docs', 'docs.google.com'],
  ['Gmail', 'mail.google.com'], ['Outlook', 'outlook.live.com'], ['Microsoft', 'www.microsoft.com'],
  ['ChatGPT', 'chatgpt.com'], ['OpenAI', 'openai.com'], ['Claude', 'claude.ai'], ['Gemini', 'gemini.google.com'],
  ['Spotify', 'open.spotify.com'], ['Netflix', 'www.netflix.com'], ['Twitch', 'www.twitch.tv'],
  ['TikTok', 'www.tiktok.com'], ['Facebook', 'www.facebook.com'], ['Instagram', 'www.instagram.com'],
  ['Reddit', 'www.reddit.com'], ['Discord', 'discord.com'], ['WhatsApp', 'web.whatsapp.com'],
  ['Twitter', 'x.com'], ['Pinterest', 'www.pinterest.com'], ['LinkedIn', 'www.linkedin.com'],
  ['Amazon', 'www.amazon.com'], ['eBay', 'www.ebay.com'], ['Apple', 'www.apple.com'],
  ['DuckDuckGo', 'duckduckgo.com'], ['Bing', 'www.bing.com'], ['Wikipedia', 'www.wikipedia.org'],
  ['GitHub', 'github.com'], ['Stack Overflow', 'stackoverflow.com'], ['Steam', 'store.steampowered.com'],
  ['Epic Games', 'www.epicgames.com'], ['Fortnite', 'www.fortnite.com'], ['Scratch', 'scratch.mit.edu'],
  ['CrazyGames', 'www.crazygames.com'], ['Coolmath Games', 'www.coolmathgames.com'], ['Poki', 'poki.com'],
  ['Nintendo', 'www.nintendo.com'], ['Pokémon', 'www.pokemon.com'], ['Xbox', 'www.xbox.com'], ['PlayStation', 'www.playstation.com'],
  ['Google Flights', 'www.google.com/travel/flights'], ['Google Translate', 'translate.google.com'],
  ['Khan Academy', 'www.khanacademy.org'], ['Canva', 'www.canva.com'], ['Figma', 'www.figma.com'],
].map(([name, host]) => [name.toLowerCase().replaceAll(' ', ''), { name, url: 'https://' + host + '/' }]));

// A site may not let Reader see its home page. Offer an explicit name
// search using only Orbit's known destinations. Do not turn a URL, page
// title, query string or third-party subdomain into a search.
const homeNames = new Map([...shortcuts.values()].flatMap(({ name, url }) => {
  const { hostname, pathname } = new URL(url);
  return pathname === '/' ? [[hostname.replace(/^www\./, ''), name]] : [];
}));

export function homeSearchName(url) {
  if (!url || url.pathname !== '/' || url.search || url.hash) return '';
  return homeNames.get(url.hostname.replace(/^www\./, '')) || '';
}

export function webShortcut(query) {
  const name = query.trim().toLowerCase().replace(/^(?:open|go to|visit|launch)\s+/, '').replace(/\s+(?:website|official site|homepage)$/, '');
  const target = shortcuts.get(name.replaceAll(' ', ''));
  if (target) return { label: 'Open ' + target.name, url: target.url };
  if (/\b(?:near me|nearby|nearest|directions to|directions from)\b/.test(name)) {
    return { label: 'Find on Google Maps', url: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query),
      note: 'Orbit doesn’t use your location. Add a city or open Maps for nearby places.' };
  }
  if (/\b(?:youtube|videos?)\b/.test(name)) {
    const term = query.replace(/^(?:search )?youtube(?: for)?\s+|\s+on youtube$/i, '') || query;
    return { label: 'Search YouTube', url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(term) };
  }
  const topic = currentWebTopic(query);
  if (topic === 'weather') {
    return { label: 'Check the forecast', url: searchDestination(query, 'google'),
      note: 'Weather changes quickly. Open a forecast to check the time and location.' };
  }
  if (['news', 'result', 'current', 'person'].includes(topic)) {
    return { label: 'See recent coverage', url: 'https://news.google.com/search?q=' + encodeURIComponent(query),
      note: 'Web results can include older reports. Check the publication date.' };
  }
  if (topic === 'price' || topic === 'version') {
    return { label: topic === 'price' ? 'Check current prices' : 'Check the latest release',
      url: searchDestination(query, 'google'), note: 'Search excerpts can be out of date. Check the original page for updates.' };
  }
  return null;
}

export function engineLinks(query, engine) {
  const google = engine === 'google';
  const base = searchDestination(query, engine);
  return [
    { label: google ? 'Google' : 'DuckDuckGo', url: base },
    { label: 'Images', url: base + (google ? '&udm=2' : '&iax=images&ia=images') },
    { label: 'Videos', url: base + (google ? '&tbm=vid' : '&iax=videos&ia=videos') },
    { label: 'News', url: base + (google ? '&tbm=nws' : '&iar=news&ia=news') },
  ];
}

export async function findWebPages(query, signal) {
  const response = await request('/api/orbit-search', { query }, signal, 8500);
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) throw new SyntaxError();
  const data = await response.json();
  signal.throwIfAborted();
  const provider = data?.provider === 'mwmbl' ? { name: 'Mwmbl', url: 'https://mwmbl.org/' }
    : data?.provider === 'wiby' ? { name: 'Wiby', url: 'https://wiby.me/' } : null;
  if (!Array.isArray(data?.results) || data.results.length > 12 || (!provider && data.results.length)) throw new SyntaxError();
  const items = [];
  for (const row of data.results) {
    const url = publicAddress(row?.url);
    if (!url || url.origin === globalThis.location?.origin || !/^https:\/\//i.test(row.url) ||
        typeof row.title !== 'string' || !row.title.trim() || items.some(item => item.url === url.href)) continue;
    const title = row.title.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 180);
    if (!title) continue;
    items.push({ title, host: url.hostname.replace(/^www\./, ''), url: url.href,
      snippet: typeof row.snippet === 'string' ? row.snippet.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 380) : '' });
  }
  if (data.results.length && !items.length) throw new SyntaxError();
  return { items, provider };
}

export function searchProblem(error) {
  if (error?.reason === 'privacy-disabled') return 'Online search is off in Privacy Center.';
  if (globalThis.navigator?.onLine === false) return 'You’re offline. Reconnect to search the web.';
  if (error?.status === 429) return 'The search index is busy. Try again in a moment.';
  if (error?.status === 403) return 'Access to this search index is restricted.';
  if (error?.status === 504 || error?.name === 'TimeoutError') return 'The search took too long.';
  if (error instanceof SyntaxError) return 'The search index returned unreadable links.';
  return 'Orbit couldn’t reach the search index.';
}
