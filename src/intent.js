import { addressIntent, read, save } from './state.js';

export const AGENT_MENU = [
  { id: 'research', name: 'Research', icon: 'search', detail: 'Find answers with public sources' },
  { id: 'summarize', name: 'Summarize', icon: 'note', detail: 'Condense a page, notes or pasted text' },
  { id: 'code', name: 'Code', icon: 'code', detail: 'Explore code and developer documentation' },
  { id: 'study', name: 'Study', icon: 'study', detail: 'Build study notes and recall questions' },
  { id: 'tabs', name: 'TabManager', icon: 'tabs', detail: 'Find tabs and notes across your spaces' },
];
export const agentById = id => AGENT_MENU.find(item => item.id === id);
export const HISTORY_KEY = 'orbit.recent-searches.v1';
const normalize = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
const aiQuery = /^(?:how|who|what|when|where|why|which|can you|could you|would you|draft|help|teach|write|create|explain|summari[sz]e|compare|describe|tell me|solve|brainstorm|make|define|translate|plan|show me|find (?:my |the )?(?:tabs|notes))\b|[?？]$|^\s*\d[\d\s()+\-*/.×÷]*[+\-*/×÷]\s*\d/i;

export function mentionAt(text, cursor = text.length) {
  const before = text.slice(0, cursor);
  const match = /(?:^|\s)@([a-z]*)$/i.exec(before);
  if (!match) return null;
  const start = cursor - match[1].length - 1;
  const suffix = /^[a-z]*/i.exec(text.slice(cursor))[0];
  return { start, end: cursor + suffix.length, filter: match[1].toLowerCase() };
}

export function takeMention(text) {
  const match = /(?:^|\s)@([a-z]+)(?:\s+|$)/i.exec(text);
  if (!match) return null;
  const agent = AGENT_MENU.find(item => item.name.toLowerCase() === match[1].toLowerCase());
  if (!agent) return null;
  return { agent, text: (text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length)).trim() };
}

export function recentSearches() {
  const items = read(HISTORY_KEY, []);
  if (!Array.isArray(items)) return [];
  return items.filter(item => typeof item?.query === 'string' && item.query.trim() && item.query.length <= 1200
    && (['auto', 'ask', 'web'].includes(item.workflow) || agentById(item.workflow))).slice(0, 20);
}

export function rememberSearch(text, workflow = 'auto') {
  const query = text.trim();
  if (!query || query.length > 1200 || /[\r\n]/.test(query) || ['tabs', 'summarize'].includes(workflow)) return;
  const { url, invalid } = addressIntent(query);
  if (url || invalid) return;
  const items = recentSearches().filter(item => normalize(item.query) !== normalize(query));
  save(HISTORY_KEY, [{ query, workflow }, ...items].slice(0, 20));
}

export function deleteSearch(query) {
  return save(HISTORY_KEY, query ? recentSearches().filter(item => item.query !== query) : []);
}

function matchingTabs(spaces, filter) {
  const words = filter.split(' ');
  return spaces.flatMap(space => space.tabs.map(tab => {
    const label = normalize(tab.title);
    const uri = tab.url || '';
    const terms = normalize([tab.title, tab.category, uri, space.label].join(' '));
    if (!words.every(word => terms.includes(word))) return null;
    const exact = label === filter || uri === filter || tab.id === filter;
    const match = exact ? 3 : label.startsWith(filter) ? 2 : label.includes(filter) ? 1 : 0;
    return { type: 'tab', title: tab.title, icon: tab.sourceId ? 'globe' : 'tabs', subtitle: space.label,
      tabId: tab.id, spaceId: space.id, sourceId: tab.sourceId, match };
  })).filter(Boolean).sort((a, b) => b.match - a.match);
}

export function suggestions(value, spaces, history, selectedAgent, engine = 'duckduckgo') {
  const query = value.trim();
  const term = normalize(query);
  const groups = [];
  const add = (title, items) => { if (items.length) groups.push({ title, items }); };
  if (selectedAgent) {
    add('TurboAgents', [{ type: 'ask', workflow: selectedAgent.id, icon: selectedAgent.icon,
      title: query || selectedAgent.detail, subtitle: '@' + selectedAgent.name }]);
    return { groups };
  }
  const internal = /^orbit:\/\//.test(term);
  const { url, invalid } = addressIntent(query);
  const target = term.replace(/^(?:open|switch to|go to|show)\s+(?:the\s+)?/, '').replace(/\s+space$/, '');
  const names = spaces.filter(space => space.label.toLowerCase().includes(target) || term === 'orbit://' + space.id)
    .map(space => ({ type: 'space', title: space.label, icon: space.id, spaceId: space.id, subtitle: 'Switch space' }));
  const tabs = matchingTabs(spaces, target);
  const provider = engine === 'google' ? 'Google' : 'DuckDuckGo';
  const recent = history.filter(item => normalize(item.query).includes(term))
    .sort((a, b) => Number(normalize(b.query) === term) - Number(normalize(a.query) === term)).map(item => ({
    type: 'recent', workflow: item.workflow, icon: 'clock', title: item.query,
    subtitle: agentById(item.workflow) ? '@' + agentById(item.workflow).name :
      item.workflow === 'ask' ? 'Turbo AI' : item.workflow === 'web' ? provider : 'Sources',
  }));
  if (invalid && !internal) return { groups, error: 'Enter a valid public HTTPS address without a password or custom port.' };
  if (url) {
    add('Website', [
      { type: 'website', title: url.href, url: url.href, icon: 'globe', subtitle: 'Open in Orbit' },
      { type: 'save', title: 'Save link in this space', url: url.href, icon: 'plus' },
    ]);
    add('Open tabs', tabs.slice(0, 4));
    return { groups };
  }
  const question = aiQuery.test(query);
  const exactRecent = recent[0] && normalize(recent[0].title) === term;
  const exactSpace = names.some(space => normalize(space.title) === target);
  const prioritizeTabs = internal || tabs[0]?.match === 3 || tabs[0]?.match >= 1 && !question && !exactRecent;
  const ask = { type: 'ask', title: query, icon: 'sparkles', subtitle: 'Ask Turbo AI', workflow: 'ask' };
  const search = { type: 'ask', title: query, icon: 'search', subtitle: 'Search with sources', workflow: 'auto' };
  const choices = question ? [ask, search] : [search, ask];
  choices.push({ type: 'ask', title: query, icon: 'globe', subtitle: 'Search ' + provider, workflow: 'web' });
  if (!query || exactRecent && !exactSpace && !prioritizeTabs) add('Recent searches', recent);
  if (query && !internal && !exactSpace && !prioritizeTabs) add('Search & AI', choices);
  add('Spaces', names);
  add('Open tabs', tabs.slice(0, query ? 8 : 6));
  if (query && !internal && (exactSpace || prioritizeTabs)) add('Search & AI', choices);
  if (query && !(exactRecent && !exactSpace && !prioritizeTabs)) add('Recent searches', recent);
  if (!query) add('TurboAgents', AGENT_MENU.map(agentChoice));
  return { groups, error: internal && !groups.length ? 'This Orbit tab or space is unavailable.' : '' };
}

export function agentChoice(agent) {
  return { type: 'agent', agent, title: '@' + agent.name, icon: agent.icon, description: agent.detail };
}
