import { MAX_TABS, currentSource, sourceHistory } from './browser-tabs.js';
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
  const tokens = new Set(fold(tabText(tab)).match(/[\p{L}\p{N}]+/gu) || []);
  let best = null;
  for (const topic of TOPIC_DEFS) {
    let score = 0;
    for (const word of topic.words) {
      if (tokens.has(word)) score += 2;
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
  const label = host.length > 85 ? host.slice(0, 72) + '-' + hash(host) : host || 'Other';
  return { id: 'host:' + label, key: label, name: label, color: GROUP_COLORS[hash(label) % GROUP_COLORS.length], kind: 'host', score: 0 };
}

function hash(value) {
  let total = 0;
  for (const char of String(value)) total = (total * 31 + char.charCodeAt(0)) >>> 0;
  return total;
}

/** Resolve the visible group for a tab. A user-assigned group wins. */
export function groupOfTab(tab, groupDefs = {}) {
  if (tab.group && Object.hasOwn(groupDefs, tab.group)) {
    const saved = groupDefs[tab.group];
    return { id: tab.group, name: saved.name, color: saved.color, kind: saved.kind || 'custom' };
  }
  const topic = topicFor(tab);
  const definition = groupDefs[topic.id] || topic;
  return { id: topic.id, name: definition.name, color: definition.color, kind: topic.kind };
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
    if (tab.group && Object.hasOwn(groups, tab.group)) continue;
    const topic = topicFor(tab);
    if (!groups[topic.id]) groups[topic.id] = { name: topic.name, color: topic.color, kind: topic.kind };
    assignments[tab.id] = topic.id;
  }
  const organized = tabs.map(tab => assignments[tab.id] ? { ...tab, group: assignments[tab.id] } : tab);
  return { tabs: organized, groups, assigned: Object.keys(assignments).length,
    groupsTouched: new Set(Object.values(assignments)).size };
}

// ------------------------------------------------------------- duplicates

const TRACKING = /^(?:utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid|igshid)$/i;

// This key only suggests addresses for manual review. Keep query order,
// encoding, referral codes, path slashes and hash-based application routes.
export function normalizeUrl(value) {
  let url;
  try { url = new URL(value); } catch { return ''; }
  const params = url.search.slice(1).split('&').filter(part => !TRACKING.test(part.split('=', 1)[0]));
  return url.origin + url.pathname + (params.join('&') ? '?' + params.join('&') : '') + url.hash;
}

// Exact means the same resolved URL in the same space. A similar title or
// tracking-only difference may have distinct state and is never bulk-closed.
export function findDuplicates(tabs, activeId) {
  const list = [];
  const compared = new Set();
  function collect(kind, keyFor) {
    const matches = new Map();
    for (const tab of tabs) {
      if (compared.has(tab.id)) continue;
      const match = keyFor(tab);
      if (!match) continue;
      const key = [kind, tab.spaceId, match].join('|');
      if (!matches.has(key)) matches.set(key, []);
      matches.get(key).push(tab);
    }
    for (const [key, group] of matches) {
      if (group.length < 2) continue;
      group.forEach(tab => compared.add(tab.id));
      const keep = group.find(tab => tab.id === activeId) || group.find(tab => tab.pinned) || group[0];
      const extras = group.filter(tab => tab !== keep && !tab.pinned && tab.id !== activeId);
      list.push({ key, kind, url: tabUrlOf(keep), keep: keep.id,
        duplicateIds: extras.map(tab => tab.id), tabIds: group.map(tab => tab.id) });
    }
  }
  collect('exact', tabUrlOf);
  collect('likely', tab => normalizeUrl(tabUrlOf(tab)));
  collect('likely', tab => {
    const title = fold(tabTitle(tab));
    return title.length >= 6 && title !== hostOf(tabUrlOf(tab)) ? hostOf(tabUrlOf(tab)) + '|' + title : '';
  });
  return list;
}

// ------------------------------------------------------------ related tabs

export function topicWords(query) {
  const words = fold(query).match(/[\p{L}\p{N}]{2,}/gu) || [];
  return [...new Set(words.filter(word => !STOP.has(word)))];
}

/** Tabs related to a topic, a keyword or an existing tab title. */
export function relatedTabs(tabs, query, { limit = 30, requireAll = false, groups = {} } = {}) {
  const words = topicWords(query);
  if (!words.length) return [];
  const scored = [];
  for (const tab of tabs) {
    const title = fold(tabTitle(tab));
    const url = fold(tabUrlOf(tab));
    const topic = topicFor(tab);
    const matches = new Set(topicWords(topic.name + ' ' + (groups[tab.group]?.name || '') + ' ' + tab.spaceId));
    const exactTitle = new Set(topicWords(title));
    const exactUrl = new Set(topicWords(url));
    let score = 0;
    for (const word of words) {
      if (exactTitle.has(word) || !requireAll && title.includes(word)) score += 4;
      else if (exactUrl.has(word) || !requireAll && url.includes(word)) score += 2;
      else if (matches.has(word) || topic.key === word) score += 3;
      else if (requireAll) { score = 0; break; }
    }
    if (score > 0) scored.push({ tab, score, topic: topic.name });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ------------------------------------------------------------------ memory

/** Memory of one tab. Only loaded page text that Orbit holds counts as measured. */
export function memoryEstimate(tab, pageBytes = null) {
  if (tab.suspended) return { measured: false, bytes: null, state: 'suspended', note: 'Suspended. The page is not loaded.' };
  if (Number.isFinite(pageBytes) && pageBytes > 0) {
    return { measured: true, bytes: pageBytes, state: 'loaded', note: 'UTF-8 size of the Reader paragraphs held by Orbit. Browser memory usage is unknown.' };
  }
  return { measured: false, bytes: null, state: 'loaded', note: 'No Reader text held for this page. Browser memory usage is unknown.' };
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
    reason: 'Pinned tabs and the active tab keep their Reader text.' };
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
  const duplicates = findDuplicates(tabs, currentId);
  const exact = duplicates.filter(item => item.kind === 'exact' && item.duplicateIds.length);
  const likely = duplicates.filter(item => item.kind === 'likely');
  if (exact.length) {
    const count = exact.reduce((sum, item) => sum + item.duplicateIds.length, 0);
    out.push({ id: 'close-exact-duplicates', kind: 'duplicates', destructive: true, tabIds: exact.flatMap(item => item.duplicateIds),
      title: `Close ${count} exact duplicate ${count === 1 ? 'tab' : 'tabs'}`,
      detail: 'Keep the active tab, all pinned copies and at least one tab for each address in each space.' });
  }
  if (likely.length) {
    out.push({ id: 'review-likely-duplicates', kind: 'review', destructive: false, tabIds: likely.flatMap(item => item.tabIds),
      title: `Review ${likely.length} ${likely.length === 1 ? 'pair' : 'pairs'} with similar addresses or titles`,
      detail: 'These pages may have different paths. Open them before you close one.' });
  }
  const stale = tabs.filter(tab => tab.id !== currentId && !tab.pinned && Number.isFinite(tab.usedAt) && now - tab.usedAt > staleDays * 86400000);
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
  const loadedInactive = tabs.filter(tab => !tab.suspended && !tab.pinned && tab.id !== currentId && pageBytesById[tab.id] > 0);
  if (loadedInactive.length) {
    const bytes = loadedInactive.reduce((sum, tab) => sum + pageBytesById[tab.id], 0);
    out.push({ id: 'suspend-inactive', kind: 'suspend', destructive: false, tabIds: loadedInactive.map(tab => tab.id),
      title: `Release Reader text in ${loadedInactive.length} inactive ${loadedInactive.length === 1 ? 'tab' : 'tabs'}`,
      detail: `These tabs hold ${formatBytes(bytes)} of text. Their addresses stay open. Reader may need the network to reload.` });
  }
  return out;
}

// ---------------------------------------------------------------- sessions

const cleanText = value => (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim();

export function snapshotTabs(tabs, limit = MAX_TABS) {
  const out = [];
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (out.length >= limit) break;
    const history = sourceHistory(tab);
    if (history) out.push(history);
  }
  return out;
}

export function newId(prefix = '') {
  return prefix + crypto.randomUUID();
}

function savedGroups(raw) {
  const groups = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return groups;
  for (const [key, value] of Object.entries(raw)) {
    if (!/^[a-z0-9._:-]{1,90}$/i.test(key) || Object.hasOwn(Object.prototype, key) || key === 'prototype' || !value || typeof value !== 'object') continue;
    const name = cleanText(value.name).slice(0, 60);
    const color = typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color) ? value.color : GROUP_COLORS[hash(key) % GROUP_COLORS.length];
    groups[key] = { name: name || 'Group', color, kind: ['topic', 'host', 'custom'].includes(value.kind) ? value.kind : 'custom' };
  }
  return groups;
}

function savedView({ tabs, groups, activeId, activeIndex }) {
  const snapshot = snapshotTabs(tabs);
  const selected = activeId ? tabs.findIndex(tab => tab.id === activeId) : activeIndex;
  const definitions = savedGroups(groups);
  const assigned = new Set(snapshot.map(tab => tab.group).filter(Boolean));
  return {
    tabs: snapshot,
    groups: Object.fromEntries(Object.entries(definitions).filter(([id]) => assigned.has(id))),
    activeIndex: Number.isInteger(selected) && snapshot[selected] ? selected : 0,
  };
}

export function createSession({ name, now = Date.now(), spaceId, ...view } = {}) {
  const label = cleanText(name).slice(0, 80) || 'Session ' + new Date(now).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return { id: newId('session-'), name: label, createdAt: now,
    spaceId: ['home', 'study', 'workshop', 'research'].includes(spaceId) ? spaceId : '', ...savedView(view) };
}

export function restoreSessionTabs(session, { limit = MAX_TABS } = {}) {
  const entries = Array.isArray(session?.tabs) ? session.tabs : [];
  const tabs = snapshotTabs(entries, limit).map(item => ({ ...item, id: newId() }));
  const active = tabs[session?.activeIndex] || tabs[0];
  if (active) delete active.suspended;
  return { tabs, skipped: entries.length - tabs.length, activeId: active?.id };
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
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const target = day === 'today' ? dayKey(now) : day === 'yesterday' ? dayKey(yesterday) : '';
  const candidates = list.filter(session => {
    if (target && dayKey(session.createdAt) !== target) return false;
    if (!words.length) return true;
    const titles = session.tabs.map(tab => tabTitle(tab) + ' ' + tab.spaceId);
    const tokens = new Set(topicWords([session.name, session.spaceId, ...titles].join(' ')));
    return words.every(word => tokens.has(word));
  }).sort((a, b) => b.createdAt - a.createdAt);
  return candidates.find(item => fold(item.name) === fold(topic)) || candidates[0] || null;
}

export function normalizeManager(saved) {
  function restoreList(value, limit, fields, newestFirst = true) {
    if (!Array.isArray(value)) return [];
    const items = [];
    const seen = new Set();
    for (const item of newestFirst ? value : value.slice().reverse()) {
      if (!Array.isArray(item?.tabs) || !item.tabs.length) continue;
      const id = typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 100 && !seen.has(item.id) ? item.id : newId();
      const view = savedView(item);
      if (!view.tabs.length) continue;
      seen.add(id);
      items.push({ id, ...fields(item), ...view });
      if (items.length === limit) break;
    }
    return newestFirst ? items : items.reverse();
  }
  const at = value => Number.isFinite(value) && value >= 0 && value <= 8640000000000000 ? value : 0;
  return {
    groups: savedGroups(saved?.groups),
    sessions: restoreList(saved?.sessions, MAX_SESSIONS, item => ({
      name: cleanText(item.name).slice(0, 80) || 'Session', createdAt: at(item.createdAt),
      spaceId: ['home', 'study', 'workshop', 'research'].includes(item.spaceId) ? item.spaceId : '',
    })),
    snapshots: restoreList(saved?.snapshots, MAX_SNAPSHOTS, item => ({
      at: at(item.at), reason: cleanText(item.reason).slice(0, 80),
    })),
    restorePoints: restoreList(saved?.restorePoints, MAX_RESTORE_POINTS, item => ({
      at: at(item.at), label: cleanText(item.label).slice(0, 80) || 'Closed tabs', reason: cleanText(item.reason).slice(0, 40),
    }), false),
  };
}

export function takeSnapshot({ reason = 'Manual snapshot', now = Date.now(), ...view } = {}) {
  return { id: newId('snapshot-'), at: now, reason: cleanText(reason).slice(0, 80), ...savedView(view) };
}

export function withSnapshot(manager, snapshot) {
  return { ...manager, snapshots: [snapshot, ...(manager.snapshots || [])].slice(0, MAX_SNAPSHOTS) };
}

export function withRestorePoint(manager, { label, reason, now = Date.now(), ...view }) {
  const snapshot = savedView({ groups: manager.groups, ...view });
  if (!snapshot.tabs.length) return manager;
  const point = { id: newId('point-'), at: now, label: cleanText(label).slice(0, 80) || 'Closed tabs', reason, ...snapshot };
  return { ...manager, restorePoints: [...(manager.restorePoints || []), point].slice(-MAX_RESTORE_POINTS) };
}

// ------------------------------------------------------ natural language

export { parseTabCommand } from './tab-command.js';

/** Preview a parsed command against real tabs. Read-only: nothing changes. */
export function previewTabCommand(command, { tabs = [], groups = {}, sessions = [], activeId = '', pageBytesById, now = Date.now() } = {}) {
  if (!command) return { ok: false, text: 'That is not a tab command. Try “Organize my tabs” or “Show duplicate tabs”.' };
  const byId = new Map(tabs.map(tab => [tab.id, tab]));
  const related = command.topic ? relatedTabs(tabs, command.topic, { requireAll: true, groups }).map(row => row.tab) : tabs;
  switch (command.action) {
    case 'closed':
    case 'sessions':
    case 'manager':
      return { ok: true, action: command.action, readOnly: true };
    case 'duplicates': {
      const dupes = findDuplicates(tabs, activeId);
      const exactCopies = dupes.filter(item => item.kind === 'exact').reduce((sum, item) => sum + item.duplicateIds.length, 0);
      const likely = dupes.filter(item => item.kind === 'likely').length;
      const parts = [];
      if (exactCopies) parts.push(exactCopies + ' extra ' + (exactCopies === 1 ? 'copy' : 'copies') + ' of a page');
      if (!exactCopies && dupes.some(item => item.kind === 'exact')) parts.push('All identical tabs are pinned or active');
      if (likely) parts.push(likely + ' possible ' + (likely === 1 ? 'pair' : 'pairs') + ' with similar addresses or titles');
      return { ok: true, readOnly: true, action: 'duplicates', pairs: dupes.map(item => ({ ...item, keepTitle: tabTitle(byId.get(item.keep) || {}), duplicateTitles: item.duplicateIds.map(id => tabTitle(byId.get(id) || {})) })),
        summary: parts.length ? parts.join('. ') + '.' : 'No duplicate tabs were found.' };
    }
    case 'find': {
      const rows = relatedTabs(tabs, command.topic, { groups });
      return { ok: true, readOnly: true, action: 'find', topic: command.topic, tabIds: rows.map(row => row.tab.id),
        items: rows.map(row => ({ tabId: row.tab.id, title: tabTitle(row.tab), url: tabUrlOf(row.tab), topic: row.topic, spaceId: row.tab.spaceId })),
        summary: rows.length ? `${rows.length} ${rows.length === 1 ? 'tab matches' : 'tabs match'} “${command.topic}”.` : `No open tab matches “${command.topic}”.` };
    }
    case 'organize': {
      const target = command.topic ? related : tabs;
      if (!target.length) return { ok: false, text: command.topic ? `No open tab matches “${command.topic}”.` : 'Open some pages to organize them.' };
      const planned = planOrganize(target, groups);
      if (!planned.assigned) return { ok: false, text: 'Matching tabs are already grouped.' };
      const changed = planned.tabs.filter((tab, index) => tab.group !== target[index].group);
      const names = [...new Set(changed.map(tab => tab.group).filter(Boolean)
        .map(id => planned.groups[id]?.name || id))];
      return { ok: true, action: 'organize', tabIds: changed.map(tab => tab.id), groups: planned.groups, assignments: changed,
        summary: `Group ${planned.assigned} ${planned.assigned === 1 ? 'tab' : 'tabs'} into ${names.length} ${names.length === 1 ? 'group' : 'groups'}: ${names.join(', ')}.`,
        changes: names };
    }
    case 'close-duplicates': {
      const dupes = findDuplicates(tabs, activeId).filter(item => item.kind === 'exact' && item.duplicateIds.length);
      if (!dupes.length) return { ok: false, text: 'There are no exact duplicate tabs to close.' };
      const ids = dupes.flatMap(item => item.duplicateIds);
      return { ok: true, destructive: true, action: 'close-duplicates', tabIds: ids,
        titles: ids.map(id => tabTitle(byId.get(id) || {})),
        summary: `Close ${ids.length} exact duplicate ${ids.length === 1 ? 'tab' : 'tabs'} and keep active and pinned tabs.` };
    }
    case 'suspend': {
      const pool = related;
      const activeTabId = activeId || tabs.find(tab => tab.active)?.id;
      const loadedIds = pageBytesById && new Set(Object.keys(pageBytesById).filter(key => pageBytesById[key] > 0));
      const plan = suspendPlan(pool, activeTabId, { loadedIds });
      if (!plan.tabIds.length) return { ok: false, text: 'No matching inactive, unpinned tabs have Reader text to release.' };
      return { ok: true, action: 'suspend', tabIds: plan.tabIds, reason: plan.reason,
        summary: `Release Reader text in ${plan.tabIds.length} ${plan.tabIds.length === 1 ? 'tab' : 'tabs'}. They stay in the tab strip and reload when you select them.` };
    }
    case 'move-space': {
      const move = related.filter(tab => tab.spaceId !== command.spaceId);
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
      const recommendations = cleanupPlan(tabs, { now, activeId, pageBytesById });
      return { ok: true, readOnly: true, action: 'cleanup', recommendations,
        summary: recommendations.length ? `${recommendations.length} cleanup ${recommendations.length === 1 ? 'recommendation' : 'recommendations'}.` : 'Nothing to clean up right now.' };
    }
    case 'snapshot':
      if (!tabs.length) return { ok: false, text: 'Open a tab before saving a snapshot.' };
      return { ok: true, action: 'snapshot', summary: `Save a snapshot of ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}. You can restore it later from the Tab manager.` };
    case 'close-all':
      if (!tabs.length) return { ok: false, text: 'No open tabs to close.' };
      return { ok: true, destructive: true, action: 'close-all', tabIds: tabs.map(tab => tab.id),
        summary: `Close all ${tabs.length} tabs. A restore point keeps them. Recently closed shows the last ten.` };
    default:
      return { ok: false, text: 'That tab command is not available.' };
  }
}
