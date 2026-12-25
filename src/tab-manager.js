import { currentSource, sourceEntry } from './browser-tabs.js';
import { fold } from './match.js';

// Orbit tab manager engine. Every value here comes from the real tabs or the
// saved manager data. Unmeasured values stay null and are labelled as such.

export const MANAGER_STORAGE = 'orbit.tab-manager.v1';
export const MAX_SESSIONS = 20;
export const MAX_SNAPSHOTS = 12;
export const MAX_RESTORE_POINTS = 40;

export const GROUP_COLORS = ['#ff8556', '#f2b35c', '#72d8c6', '#7fb3ff', '#a99af8', '#f18fb4', '#9ad37f', '#d9c37a'];

const TOPIC_DEFS = [
  ['biology', 'Biology', '#72d8c6', 'biology cells cell gene genes dna rna photosynthesis organism species ecology anatomy protein bacteria evolution plant plants animal animals enzyme enzymes membrane mitochondria chlorophyll microscope virus vaccine'],
  ['space', 'Space', '#a99af8', 'space nasa planet planets mars moon galaxy galaxies star stars telescope orbit rocket satellite astronomy asteroid comet solar universe'],
  ['physics-chemistry', 'Physics and chemistry', '#7fb3ff', 'physics chemistry chemical molecule atom atoms energy force gravity quantum light electricity magnet reaction reactions catalyst acid periodic element electron neutron'],
  ['math', 'Math', '#f2b35c', 'math mathematics algebra geometry calculus equation equations statistics probability theorem fraction fractions number numbers graph matrix'],
  ['programming', 'Programming', '#9ad37f', 'javascript typescript python react code coding api css html github stackoverflow developer developer.mozilla.org mdn node nodejs function functions array programming software git docker sql database bug debug'],
  ['design', 'Design', '#f18fb4', 'design typography palette figma ux ui color colors font fonts illustration wireframe layout accessibility contrast dribbble behance'],
  ['business', 'Business and finance', '#ff8556', 'business startup market marketing finance money invest investing stock stocks economy economic sales revenue profit budget plan invoice'],
  ['news', 'News', '#d9c37a', 'news times daily post guardian bbc reuters headline headlines breaking cnn nytimes'],
  ['history', 'History', '#d9c37a', 'history historical war empire ancient century revolution medieval roman greek egypt dynasty'],
  ['literature', 'Literature and writing', '#f18fb4', 'book books novel novels poem poetry literature story stories writing writer author library essay'],
  ['travel', 'Travel', '#72d8c6', 'travel trip flight flights hotel map maps city guide visit tourism airbnb booking'],
  ['health', 'Health', '#9ad37f', 'health exercise sleep diet nutrition fitness mental stress medicine symptom therapy workout'],
  ['entertainment', 'Music and film', '#a99af8', 'music film movie movies game games gaming netflix spotify youtube video videos song album concert'],
  ['education', 'Study and courses', '#7fb3ff', 'course courses learn learning study school university exam lesson tutorial lecture homework revision classroom'],
  ['shopping', 'Shopping', '#ff8556', 'shop shopping buy price prices store amazon cart deal deals product review reviews ebay etsy'],
  ['work', 'Work and projects', '#d9c37a', 'project meeting meetings task tasks plan calendar email manage management team deadline roadmap'],
].map(([key, name, color, words]) => ({ key, name, color, words: words.split(' ') }));

const TOPIC_BY_KEY = new Map(TOPIC_DEFS.map(topic => [topic.key, topic]));

const HOST_TOPIC = [
  [/github\.|gitlab\.|bitbucket\./, 'programming'], [/stackoverflow\.|stackexchange\./, 'programming'],
  [/developer\.mozilla\.org|dev\.to|npmjs\.com|w3schools\./, 'programming'],
  [/wikipedia\.org|wiktionary\.|khanacademy\.|coursera\.|edx\./, 'education'],
  [/arxiv\.|nature\.com|science\.org|ncbi\.|pubmed\.|cell\.com|sciencedirect\./, 'biology'],
  [/nasa\.gov|esa\.int|space\.com|esa\./, 'space'],
  [/nytimes\.|bbc\.|reuters\.|theguardian\.|cnn\.|apnews\./, 'news'],
  [/medium\.com|substack\.com|goodreads\./, 'literature'],
  [/amazon\.|ebay\.|etsy\.|shopify\./, 'shopping'],
  [/spotify\.|netflix\.|youtube\.|twitch\.|imdb\./, 'entertainment'],
  [/figma\.|dribbble\.|behance\.|fonts\.google\./, 'design'],
];

const STOP = new Set('the a an and or of in on at to for from with by about into over under is are was were be this that these those my all show find list websites website sites pages page tabs tab related to'.split(' '));

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}

export function tabTitle(tab) {
  const entry = currentSource(tab);
  return entry?.title || hostOf(entry?.url) || 'Untitled';
}

export function tabUrlOf(tab) {
  return currentSource(tab)?.url || '';
}

function tabText(tab) {
  const entry = currentSource(tab);
  return `${entry?.title || ''} ${entry?.url || ''}`.toLowerCase();
}

/** Best topic for one tab. Returns a topic def or a host fallback. */
export function topicFor(tab) {
  const text = tabText(tab);
  let best = null;
  for (const topic of TOPIC_DEFS) {
    let score = 0;
    for (const word of topic.words) {
      if (word.length <= 3) {
        if (new RegExp(`(?:^|[^a-z])${word}(?:[^a-z]|$)`).test(text)) score += 2;
      } else if (text.includes(word)) score += 2;
    }
    if (score && (!best || score > best.score)) best = { topic, score };
  }
  if (best) return { id: 'topic:' + best.topic.key, key: best.topic.key, name: best.topic.name, color: best.topic.color, kind: 'topic', score: best.score };
  const host = hostOf(currentSource(tab)?.url);
  for (const [pattern, key] of HOST_TOPIC) {
    if (pattern.test(host)) {
      const topic = TOPIC_BY_KEY.get(key);
      return { id: 'topic:' + key, key, name: topic.name, color: topic.color, kind: 'topic', hostHint: true, score: 1 };
    }
  }
  const label = host || 'Other';
  return { id: 'host:' + label, key: label, name: label, color: GROUP_COLORS[hash(label) % GROUP_COLORS.length], kind: 'host', score: 0 };
}

function hash(value) {
  let total = 0;
  for (const char of String(value)) total = (total * 31 + char.charCodeAt(0)) >>> 0;
  return total;
}

/** Resolve the visible group for a tab. A user-assigned group wins. */
export function groupOfTab(tab, groupDefs = {}) {
  if (tab.group && groupDefs[tab.group]) {
    const saved = groupDefs[tab.group];
    return { id: tab.group, name: saved.name, color: saved.color, kind: saved.kind || 'custom' };
  }
  const topic = topicFor(tab);
  return { id: topic.id, name: topic.name, color: topic.color, kind: topic.kind };
}

/** Group tabs by topic or by their assigned group. Pure; safe for 1000+ tabs. */
export function groupTabs(tabs, groupDefs = {}) {
  const map = new Map();
  for (const tab of tabs) {
    const group = groupOfTab(tab, groupDefs);
    let item = map.get(group.id);
    if (!item) {
      item = { id: group.id, name: group.name, color: groupColor(group.id, groupDefs, group.color), kind: group.kind, tabIds: [], tabs: [], custom: Boolean(tab.group) };
      map.set(group.id, item);
    }
    item.tabIds.push(tab.id);
    item.tabs.push(tab);
  }
  return [...map.values()].sort((a, b) => b.tabs.length - a.tabs.length || a.name.localeCompare(b.name));
}

export function groupColor(id, groupDefs, fallback) {
  return groupDefs?.[id]?.color || fallback || GROUP_COLORS[hash(id) % GROUP_COLORS.length];
}

/** Assign a group to every tab that has no group yet. Returns the new tab list and group defs. */
export function planOrganize(tabs, groupDefs = {}) {
  const groups = { ...groupDefs };
  const assignments = {};
  for (const tab of tabs) {
    if (tab.group && groups[tab.group]) continue;
    const topic = topicFor(tab);
    if (!groups[topic.id]) groups[topic.id] = { name: topic.name, color: topic.color, kind: topic.kind };
    assignments[tab.id] = topic.id;
  }
  const organized = tabs.map(tab => assignments[tab.id] ? { ...tab, group: assignments[tab.id] } : tab);
  return { tabs: organized, groups, assigned: Object.keys(assignments).length,
    groupsTouched: new Set(Object.values(assignments)).size };
}

// ------------------------------------------------------------- duplicates

const TRACKING = /^(?:utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|igshid|ref|ref_src)$/i;

/** Canonical URL for duplicate checks: no hash, no tracking, no trailing slash. */
export function normalizeUrl(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { return String(value || '').trim().toLowerCase(); }
  const params = [...url.searchParams].filter(([key]) => !TRACKING.test(key)).sort(([a], [b]) => a.localeCompare(b));
  const search = params.length ? '?' + new URLSearchParams(params).toString() : '';
  const host = url.hostname.replace(/^www\./i, '').toLowerCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return host + path + search;
}

/** Exact duplicates (same canonical URL) and likely duplicates (same title, same site). */
export function findDuplicates(tabs) {
  const exact = new Map();
  for (const tab of tabs) {
    const url = tabUrlOf(tab);
    if (!url) continue;
    const key = normalizeUrl(url);
    if (!exact.has(key)) exact.set(key, []);
    exact.get(key).push(tab);
  }
  const list = [];
  const used = new Set();
  for (const [key, group] of exact) {
    if (group.length < 2) continue;
    group.forEach(tab => used.add(tab.id));
    list.push({ key, kind: 'exact', url: key, keep: group[0].id, duplicateIds: group.slice(1).map(tab => tab.id), tabIds: group.map(tab => tab.id) });
  }
  const titles = new Map();
  for (const tab of tabs) {
    if (used.has(tab.id)) continue;
    const title = fold(tabTitle(tab)).replace(/\s*[-–—|·]\s*[^-–—|·]{1,30}$/, '').trim();
    if (title.length < 6) continue;
    const key = hostOf(tabUrlOf(tab)) + '|' + title;
    if (!titles.has(key)) titles.set(key, []);
    titles.get(key).push(tab);
  }
  for (const [key, group] of titles) {
    if (group.length < 2) continue;
    list.push({ key, kind: 'likely', url: tabUrlOf(group[1]), keep: group[0].id, duplicateIds: group.slice(1).map(tab => tab.id), tabIds: group.map(tab => tab.id) });
  }
  return list;
}

// ------------------------------------------------------------ related tabs

export function topicWords(query) {
  const words = fold(query).match(/[\p{L}\p{N}]{2,}/gu) || [];
  return [...new Set(words.filter(word => !STOP.has(word)))];
}

/** Tabs related to a topic, a keyword or an existing tab title. */
export function relatedTabs(tabs, query, { limit = 30 } = {}) {
  const words = topicWords(query);
  if (!words.length) return [];
  const topicMatch = TOPIC_DEFS.find(topic => words.some(word => topic.key === word || topic.name.toLowerCase().includes(word)));
  const scored = [];
  for (const tab of tabs) {
    const title = fold(tabTitle(tab));
    const url = fold(tabUrlOf(tab));
    const topic = topicFor(tab);
    let score = 0;
    for (const word of words) {
      if (title.includes(word)) score += 4;
      else if (url.includes(word)) score += 2;
      else if (topic.key === word) score += 3;
    }
    if (topicMatch && topic.key === topicMatch.key) score += 3;
    if (score > 0) scored.push({ tab, score, topic: topic.name });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ------------------------------------------------------------------ memory

/** Memory of one tab. Only loaded page text that Orbit holds counts as measured. */
export function memoryEstimate(tab, pageBytes = null) {
  if (tab.suspended) return { measured: false, bytes: null, state: 'suspended', note: 'Suspended. The page is not loaded.' };
  if (Number.isFinite(pageBytes) && pageBytes > 0) {
    return { measured: true, bytes: pageBytes, state: 'loaded', note: 'Measured from the page text held in memory.' };
  }
  return { measured: false, bytes: null, state: 'loaded', note: 'Not measured. Orbit does not keep the text of this page.' };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return 'not measured';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}

export function memorySummary(tabs, pageBytesById = {}) {
  let measured = 0, bytes = 0, unmeasured = 0, suspended = 0;
  for (const tab of tabs) {
    const info = memoryEstimate(tab, pageBytesById[tab.id]);
    if (info.measured) { measured++; bytes += info.bytes; }
    else if (info.state === 'suspended') suspended++;
    else unmeasured++;
  }
  return { measured, unmeasured, suspended, bytes, total: tabs.length };
}

// --------------------------------------------------------------- suspension

/** Tabs that can be suspended without touching the active or pinned tabs. */
export function suspendPlan(tabs, activeId, { loadedIds } = {}) {
  const list = tabs.filter(tab => tab.id !== activeId && !tab.pinned && !tab.suspended
    && (!loadedIds || loadedIds.has(tab.id)));
  return { tabIds: list.map(tab => tab.id), skippedActive: tabs.some(tab => tab.id === activeId && !tab.suspended && !tab.pinned),
    reason: 'Pinned tabs and the active tab stay loaded. A page with text you typed and did not send can lose that text when suspended.' };
}

export function suspendTabs(tabs, ids, activeId) {
  const set = new Set(ids);
  return tabs.map(tab => set.has(tab.id) && tab.id !== activeId && !tab.pinned ? { ...tab, suspended: true } : tab);
}

export function resumeTab(tabs, id) {
  return tabs.map(tab => tab.id === id ? { ...tab, suspended: false } : tab);
}

// ------------------------------------------------------------- cleanup plan

export function cleanupPlan(tabs, { now = Date.now(), staleDays = 7, pageBytesById = {}, activeId = '' } = {}) {
  const currentId = activeId || tabs.find(tab => tab.active)?.id;
  const out = [];
  const duplicates = findDuplicates(tabs);
  const exact = duplicates.filter(item => item.kind === 'exact');
  const likely = duplicates.filter(item => item.kind === 'likely');
  if (exact.length) {
    const count = exact.reduce((sum, item) => sum + item.duplicateIds.length, 0);
    out.push({ id: 'close-exact-duplicates', kind: 'duplicates', destructive: true, tabIds: exact.flatMap(item => item.duplicateIds),
      title: `Close ${count} exact duplicate ${count === 1 ? 'tab' : 'tabs'}`,
      detail: 'Keep the first copy of each address and close the others. Closed tabs stay in Recently closed.' });
  }
  if (likely.length) {
    out.push({ id: 'review-likely-duplicates', kind: 'review', destructive: false, tabIds: likely.flatMap(item => item.duplicateIds),
      title: `Review ${likely.length} ${likely.length === 1 ? 'pair' : 'pairs'} with the same title and site`,
      detail: 'These pages may have different paths. Open them before you close one.' });
  }
  const stale = tabs.filter(tab => !tab.pinned && Number.isFinite(tab.usedAt) && now - tab.usedAt > staleDays * 86400000);
  if (stale.length) {
    out.push({ id: 'close-stale', kind: 'stale', destructive: true, tabIds: stale.map(tab => tab.id),
      title: `Close ${stale.length} ${stale.length === 1 ? 'tab' : 'tabs'} not opened in ${staleDays} days`,
      detail: 'Based on the last time each tab was active on this device.' });
  }
  const ungrouped = tabs.filter(tab => !tab.group);
  if (ungrouped.length >= 3) {
    out.push({ id: 'organize', kind: 'organize', destructive: false, tabIds: ungrouped.map(tab => tab.id),
      title: `Group ${ungrouped.length} tabs by topic`,
      detail: 'Adds a topic group to each tab. You can rename groups, change colors and undo.' });
  }
  const groups = groupTabs(tabs);
  const big = groups.filter(group => group.tabs.length >= 6);
  if (big.length) {
    out.push({ id: 'suspend-big-groups', kind: 'suspend', destructive: false,
      tabIds: big.flatMap(group => group.tabs).map(tab => tab.id),
      title: `Suspend tabs in ${big.length === 1 ? 'the large group ' + big[0].name : big.length + ' large groups'}`,
      detail: 'Suspended tabs stay in the tab strip and reload when you select them.' });
  }
  const loadedInactive = tabs.filter(tab => !tab.suspended && !tab.pinned && tab.id !== currentId);
  const stringBytes = Object.values(pageBytesById).reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
  if (tabs.length >= 12 || stringBytes > 200000) {
    out.push({ id: 'suspend-inactive', kind: 'suspend', destructive: false, tabIds: loadedInactive.map(tab => tab.id),
      title: `Suspend ${loadedInactive.length} inactive loaded ${loadedInactive.length === 1 ? 'tab' : 'tabs'}`,
      detail: 'Keeps pinned tabs and the active tab loaded. This can free memory but Orbit cannot measure the exact saving.' });
  }
  return out;
}

// ---------------------------------------------------------------- sessions

const cleanText = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function snapshotTabs(tabs, limit = 200) {
  const out = [];
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (!Array.isArray(tab?.entries)) continue;
    const entries = tab.entries.map(sourceEntry).filter(Boolean).slice(-24);
    if (!entries.length) continue;
    out.push({
      spaceId: ['home', 'study', 'workshop', 'research'].includes(tab.spaceId) ? tab.spaceId : 'home',
      pinned: tab.pinned === true, group: typeof tab.group === 'string' ? tab.group.slice(0, 80) : '',
      index: Math.min(entries.length - 1, Math.max(0, Number.isInteger(tab.index) ? tab.index : entries.length - 1)),
      entries,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function newId(prefix = '') {
  return prefix + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
}

export function createSession({ name, tabs, groups = {}, now = Date.now(), spaceId } = {}) {
  const snapshot = snapshotTabs(tabs);
  const label = cleanText(name).slice(0, 80) || 'Session ' + new Date(now).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return { id: newId('session-'), name: label, createdAt: now, spaceId: ['home', 'study', 'workshop', 'research'].includes(spaceId) ? spaceId : '',
    groups: snapshotGroups(tabs, groups), tabs: snapshot };
}

function snapshotGroups(tabs, groups) {
  const used = {};
  for (const tab of tabs || []) if (tab?.group && groups?.[tab.group]) used[tab.group] = { ...groups[tab.group] };
  return used;
}

/** Turn a saved session back into dock tabs. Unknown or unsafe URLs are skipped. */
export function restoreSessionTabs(session, { limit = 20 } = {}) {
  const tabs = [];
  let skipped = 0;
  for (const saved of Array.isArray(session?.tabs) ? session.tabs : []) {
    const entries = (Array.isArray(saved?.entries) ? saved.entries : []).map(sourceEntry).filter(Boolean).slice(-24);
    if (!entries.length) { skipped++; continue; }
    if (tabs.length >= limit) { skipped++; continue; }
    tabs.push({
      id: newId(), spaceId: ['home', 'study', 'workshop', 'research'].includes(saved.spaceId) ? saved.spaceId : 'home',
      pinned: saved.pinned === true, group: typeof saved.group === 'string' ? saved.group.slice(0, 80) : '',
      entries, index: Math.min(entries.length - 1, Math.max(0, Number.isInteger(saved.index) ? saved.index : entries.length - 1)),
      suspended: false,
    });
  }
  return { tabs, skipped };
}

function dayKey(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Pick the best saved session for phrasing like “yesterday’s study session”. */
export function resolveSession(sessions, { day = '', topic = '', now = Date.now() } = {}) {
  const list = (Array.isArray(sessions) ? sessions : []).filter(item => Array.isArray(item?.tabs) && item.tabs.length);
  if (!list.length) return null;
  const words = topicWords(topic).filter(word => !['session', 'workspace', 'tabs', 'tab'].includes(word));
  const matchesTopic = session => !words.length || words.some(word =>
    fold(session.name).includes(word) || session.spaceId === word
    || session.tabs.some(tab => fold(tab.entries?.[0]?.title || '').includes(word) || (tab.spaceId === word)));
  let target = '';
  if (day === 'today') target = dayKey(now);
  if (day === 'yesterday') target = dayKey(now - 86400000);
  if (day === 'recent') return [...list].filter(matchesTopic).sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  if (day === 'last') {
    const week = list.filter(session => now - session.createdAt <= 7 * 86400000);
    return [...week].filter(matchesTopic).sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  }
  const sameDay = target ? list.filter(session => dayKey(session.createdAt) === target) : list;
  const exact = sameDay.filter(matchesTopic).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (exact) return exact;
  if (words.length) {
    const anyDay = list.filter(matchesTopic).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (anyDay) return anyDay;
  }
  if (day) {
    // No session matched the words on that day. Name the closest real one.
    return [...sameDay].sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  }
  return null;
}

// ---------------------------------------------------------- snapshots/points

export function normalizeManager(saved) {
  const groups = {};
  for (const [key, value] of Object.entries(saved?.groups && typeof saved.groups === 'object' ? saved.groups : {})) {
    if (typeof key !== 'string' || key.length > 90 || !value || typeof value !== 'object') continue;
    const name = cleanText(value.name).slice(0, 60);
    const color = /^#[0-9a-f]{6}$/i.test(value.color || '') ? value.color : GROUP_COLORS[hash(key) % GROUP_COLORS.length];
    groups[key] = { name: name || 'Group', color, kind: ['topic', 'host', 'custom'].includes(value.kind) ? value.kind : 'custom' };
  }
  const sessions = (Array.isArray(saved?.sessions) ? saved.sessions : []).filter(item => Array.isArray(item?.tabs) && typeof item?.id === 'string').slice(0, MAX_SESSIONS)
    .map(item => ({ id: item.id, name: cleanText(item.name).slice(0, 80) || 'Session', createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0,
      spaceId: ['home', 'study', 'workshop', 'research'].includes(item.spaceId) ? item.spaceId : '',
      groups: item.groups && typeof item.groups === 'object' ? item.groups : {}, tabs: snapshotTabs(item.tabs) }));
  const snapshots = (Array.isArray(saved?.snapshots) ? saved.snapshots : []).filter(item => Array.isArray(item?.tabs) && typeof item?.id === 'string').slice(0, MAX_SNAPSHOTS)
    .map(item => ({ id: item.id, at: Number.isFinite(item.at) ? item.at : 0, reason: cleanText(item.reason).slice(0, 80),
      tabs: snapshotTabs(item.tabs), groups: item.groups && typeof item.groups === 'object' ? item.groups : {} }));
  const restorePoints = (Array.isArray(saved?.restorePoints) ? saved.restorePoints : []).filter(item => Array.isArray(item?.tabs)).slice(-MAX_RESTORE_POINTS)
    .map(item => ({ id: typeof item.id === 'string' ? item.id : newId('point-'), at: Number.isFinite(item.at) ? item.at : 0,
      label: cleanText(item.label).slice(0, 80), reason: cleanText(item.reason).slice(0, 40), tabs: snapshotTabs(item.tabs) }));
  return { groups, sessions, snapshots, restorePoints };
}

export function takeSnapshot({ tabs, groups = {}, reason = 'Manual snapshot', now = Date.now() } = {}) {
  return { id: newId('snapshot-'), at: now, reason: cleanText(reason).slice(0, 80), tabs: snapshotTabs(tabs), groups: snapshotGroups(tabs, groups) };
}

export function withSnapshot(manager, snapshot) {
  return { ...manager, snapshots: [snapshot, ...(manager.snapshots || [])].slice(0, MAX_SNAPSHOTS) };
}

export function withRestorePoint(manager, { label, reason, tabs, now = Date.now() }) {
  const tabsSnapshot = snapshotTabs(tabs);
  if (!tabsSnapshot.length) return manager;
  const point = { id: newId('point-'), at: now, label: cleanText(label).slice(0, 80) || 'Closed tabs', reason, tabs: tabsSnapshot };
  return { ...manager, restorePoints: [...(manager.restorePoints || []), point].slice(-MAX_RESTORE_POINTS) };
}

// ------------------------------------------------------ natural language

const SPACE_WORDS = { home: 'home', study: 'study', workshop: 'workshop' };

/** Read a natural-language tab command. Returns null when the text is not one. */
export function parseTabCommand(input) {
  const text = cleanText(input).replace(/[.!?]+$/, '');
  if (text.length < 3 || text.length > 200) return null;
  const lower = text.toLowerCase();

  const restore = /^(?:please\s+)?(?:restore|reopen|bring\s+back|recover|open)\b/i.exec(text);
  if (restore && /\b(?:session|workspace)\b/i.test(text)) {
    const day = /\byesterday(?:'s|’s)?\b/i.test(lower) ? 'yesterday' : /\btoday(?:'s|’s)?\b/i.test(lower) ? 'today'
      : /\b(?:last|previous)\s+(?:session|workspace)\b/i.test(lower) ? 'last' : '';
    const about = /\b(?:about|for|on)\s+(.+)$/i.exec(text)?.[1];
    const possessive = /\b(?:yesterday|today)(?:'s|’s)?\s+([\w-]+)\s+(?:session|workspace)\b/i.exec(text)?.[1]
      || /\b(?:my|the)\s+([\w-]+)\s+(?:session|workspace)\b/i.exec(text)?.[1];
    const topic = cleanText(about || possessive || '').replace(/\b(?:session|workspace)\b.*$/i, '').trim().slice(0, 60);
    return { action: 'restore-session', day, topic, text };
  }
  if (/^(?:please\s+)?(?:reopen|restore)\b/i.test(text) && /\bclosed\b/i.test(text)) return { action: 'closed', text };
  if (/\b(?:close|remove|delete|clear)\b.*\bduplicates?\b/i.test(lower)) return { action: 'close-duplicates', destructive: true, text };
  if (/\b(?:show|find|list|check|any|got)\b.*\bduplicates?\b/i.test(lower) || /^duplicate(?:s|\s+tabs?)?$/i.test(lower)) return { action: 'duplicates', text };
  if (/^(?:please\s+)?(?:create|make|save|turn|build)\b.*\b(?:workspace|session)\b/i.test(text)) {
    const name = /\b(?:called|named|as)\s+["“']?([^"”']{1,60})["”']?/i.exec(text)?.[1]
      || /\bfrom\s+(?:these|my|the|all)\s+([\w ]{1,40}?)\s*(?:tabs?|pages?)?$/i.exec(text)?.[1] || '';
    const wantsReplace = /\b(?:this|current)\b/i.test(text) && /\btabs?\b/i.test(text);
    return { action: 'session', name: cleanText(name).replace(/\btabs?\b$/i, '').trim(), fromCurrent: wantsReplace || !name, text };
  }
  const find = /^(?:please\s+)?(?:find|show|list|which|get)\b[^]*?\b(?:related\s+to|about|on|for)\s+(.+)$/i.exec(text);
  if (find && /\b(?:websites?|sites?|pages?|tabs?|links?)\b/i.test(text)) {
    return { action: 'find', topic: cleanText(find[1]).replace(/\b(?:tabs?|pages?|websites?)\b.*$/i, '').trim().slice(0, 80), text };
  }
  if (/^(?:please\s+)?(?:organi[sz]e|group|sort|tidy)\b[^]*?\btabs?\b/i.test(text) || /^(?:organi[sz]e|group)\s+(?:them|these|those|everything)$/i.test(text)) {
    const topic = /\b(?:organi[sz]e|group|sort|tidy)\b\s+(?:all\s+)?(?:my\s+|the\s+|these\s+|those\s+)?([\w-]{2,40})\s+tabs?\b/i.exec(text)?.[1] || '';
    const cleaned = cleanText(topic).replace(/^(?:my|the|these|those|all|open|current|browser|of)$/i, '').trim();
    return { action: 'organize', topic: cleaned, rawTopic: cleaned, text };
  }
  if (/^(?:please\s+)?(?:close)\b/i.test(text) && /\b(?:all|every|everything)\b/i.test(text) && /\btabs?\b/i.test(text)) return { action: 'close-all', destructive: true, text };
  if (/^(?:please\s+)?(?:clean\s?up|tidy|recommend|suggest)\b/i.test(lower) || /\bcleanup\b/i.test(lower)) return { action: 'cleanup', text };
  if (/^(?:please\s+)?suspend\b/i.test(lower)) {
    const inactive = /\b(?:inactive|other|background|unused|old)\b/i.test(lower);
    const topic = /\b(?:in|about|related to|from)\s+(.+)$/i.exec(text)?.[1];
    return { action: 'suspend', inactiveOnly: inactive || !topic, topic: cleanText(topic || '').replace(/\btabs?\b$/i, '').trim().slice(0, 60), text };
  }
  const move = /^(?:please\s+)?move\b[^]*?\b(?:to|into)\s+(?:the\s+)?(home|study|workshop)\b[^]*$/i.exec(text);
  if (move) {
    const topic = /\b(?:tabs?|websites?|pages?)\s+(?:about|on|for|related to)\s+(.+?)\s+(?:to|into)\s+/i.exec(text)?.[1]
      || /\b(?:move|send)\s+(?:my|the|these|all)?\s*(.+?)\s+tabs?\b/i.exec(text)?.[1];
    return { action: 'move-space', spaceId: SPACE_WORDS[move[1].toLowerCase()], topic: cleanText(topic || '').trim().slice(0, 60), text };
  }
  if (/^(?:please\s+)?(?:save|take|make|create)\b.*\bsnapshot\b/i.test(text) || /^snapshot\b/i.test(text)) return { action: 'snapshot', text };
  return null;
}

/** Preview a parsed command against real tabs. Read-only: nothing changes. */
export function previewTabCommand(command, { tabs = [], groups = {}, sessions = [], activeId = '', now = Date.now() } = {}) {
  if (!command) return { ok: false, text: 'That is not a tab command. Try “Organize my tabs” or “Show duplicate tabs”.' };
  const byId = new Map(tabs.map(tab => [tab.id, tab]));
  const related = command.action === 'find'
    ? relatedTabs(tabs, command.topic).map(row => row.tab)
    : command.action === 'organize' && command.topic
      ? relatedTabs(tabs, command.topic).map(row => row.tab) : tabs;
  switch (command.action) {
    case 'duplicates': {
      const dupes = findDuplicates(tabs);
      const exactCopies = dupes.filter(item => item.kind === 'exact').reduce((sum, item) => sum + item.duplicateIds.length, 0);
      const likely = dupes.filter(item => item.kind === 'likely').length;
      const parts = [];
      if (exactCopies) parts.push(exactCopies + ' extra ' + (exactCopies === 1 ? 'copy' : 'copies') + ' of a page');
      if (likely) parts.push(likely + ' possible ' + (likely === 1 ? 'pair' : 'pairs') + ' with the same title and site');
      return { ok: true, readOnly: true, action: 'duplicates', pairs: dupes.map(item => ({ ...item, keepTitle: tabTitle(byId.get(item.keep) || {}), duplicateTitles: item.duplicateIds.map(id => tabTitle(byId.get(id) || {})) })),
        summary: parts.length ? parts.join('; ') + '.' : 'No duplicate tabs were found.' };
    }
    case 'find': {
      const rows = relatedTabs(tabs, command.topic);
      return { ok: true, readOnly: true, action: 'find', topic: command.topic, tabIds: rows.map(row => row.tab.id),
        items: rows.map(row => ({ tabId: row.tab.id, title: tabTitle(row.tab), url: tabUrlOf(row.tab), topic: row.topic, spaceId: row.tab.spaceId })),
        summary: rows.length ? `${rows.length} ${rows.length === 1 ? 'tab matches' : 'tabs match'} “${command.topic}”.` : `No open tab matches “${command.topic}”.` };
    }
    case 'organize': {
      const target = command.topic ? related : tabs;
      if (!target.length) return { ok: false, text: `No open tab matches “${command.topic}”.` };
      const planned = planOrganize(target, groups);
      const names = [...new Set(target.map(tab => planned.tabs.find(item => item.id === tab.id)?.group).filter(Boolean)
        .map(id => planned.groups[id]?.name || id))];
      return { ok: true, action: 'organize', tabIds: target.map(tab => tab.id), groups: planned.groups, assignments: planned.tabs,
        summary: `Group ${planned.assigned} ${planned.assigned === 1 ? 'tab' : 'tabs'} into ${names.length} ${names.length === 1 ? 'group' : 'groups'}: ${names.join(', ')}.`,
        changes: names };
    }
    case 'close-duplicates': {
      const dupes = findDuplicates(tabs).filter(item => item.kind === 'exact');
      if (!dupes.length) return { ok: false, text: 'There are no exact duplicate tabs to close.' };
      const ids = dupes.flatMap(item => item.duplicateIds);
      return { ok: true, destructive: true, action: 'close-duplicates', tabIds: ids,
        titles: ids.map(id => tabTitle(byId.get(id) || {})),
        summary: `Close ${ids.length} exact duplicate ${ids.length === 1 ? 'tab' : 'tabs'} and keep the first copy of each address.` };
    }
    case 'suspend': {
      const pool = command.topic || command.inactiveOnly ? related : tabs;
      const activeTabId = activeId || tabs.find(tab => tab.active)?.id;
      const plan = suspendPlan(pool, activeTabId);
      if (!plan.tabIds.length) return { ok: false, text: 'Nothing can be suspended safely. The active tab and pinned tabs stay loaded.' };
      return { ok: true, action: 'suspend', tabIds: plan.tabIds, reason: plan.reason,
        summary: `Suspend ${plan.tabIds.length} ${plan.tabIds.length === 1 ? 'tab' : 'tabs'}. They stay in the tab strip and reload when you select them.` };
    }
    case 'move-space': {
      const target = command.topic ? related : tabs.filter(tab => tab.spaceId !== command.spaceId);
      const move = target.filter(tab => tab.spaceId !== command.spaceId);
      if (!move.length) return { ok: false, text: `No matching tab is outside the ${command.spaceId} space.` };
      return { ok: true, action: 'move-space', spaceId: command.spaceId, tabIds: move.map(tab => tab.id),
        summary: `Move ${move.length} ${move.length === 1 ? 'tab' : 'tabs'} to ${command.spaceId[0].toUpperCase() + command.spaceId.slice(1)}.` };
    }
    case 'session': {
      const label = command.name || 'Session ' + new Date(now).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      if (!tabs.length) return { ok: false, text: 'There are no tabs to save in a session.' };
      return { ok: true, action: 'session', name: label, summary: `Save ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'} as a named workspace called “${label}”.` };
    }
    case 'restore-session': {
      const session = resolveSession(sessions, { day: command.day, topic: command.topic, now });
      if (!session) return { ok: false, text: sessions.length ? `No saved session matches that request. Saved sessions: ${sessions.map(item => item.name).join(', ')}.` : 'No saved sessions yet. Save one from the Tab manager.' };
      return { ok: true, action: 'restore-session', sessionId: session.id, sessionName: session.name, tabCount: session.tabs.length,
        summary: `Open “${session.name}” from ${new Date(session.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. It has ${session.tabs.length} ${session.tabs.length === 1 ? 'tab' : 'tabs'} in the saved snapshot.` };
    }
    case 'cleanup': {
      const recommendations = cleanupPlan(tabs, { now });
      return { ok: true, readOnly: true, action: 'cleanup', recommendations,
        summary: recommendations.length ? `${recommendations.length} cleanup ${recommendations.length === 1 ? 'recommendation' : 'recommendations'}.` : 'Nothing to clean up right now.' };
    }
    case 'snapshot':
      return { ok: true, action: 'snapshot', summary: `Save a snapshot of ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}. You can restore it later from the Tab manager.` };
    case 'close-all':
      if (!tabs.length) return { ok: false, text: 'No open tabs to close.' };
      return { ok: true, destructive: true, action: 'close-all', tabIds: tabs.map(tab => tab.id),
        summary: `Close all ${tabs.length} tabs. They remain in Recently closed and a restore point is saved.` };
    default:
      return { ok: false, text: 'That tab command is not available.' };
  }
}
