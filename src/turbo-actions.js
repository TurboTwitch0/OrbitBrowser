import { TURBO_APPS, EXTERNAL_APPS, TURBO_AI_DESTINATIONS, TURBO_UNIVERSE_URL } from './turbo-catalog.js';
import { TURBO_TOOLS, detectTurboToolCommand } from './turbo-tools.js';
import { canReadTurboFolderName, canSaveTurboFolderName } from './turbo-files.js';

const SPACES = Object.freeze([
  { id: 'home', label: 'Home' },
  { id: 'study', label: 'Study' },
  { id: 'workshop', label: 'Workshop' },
]);
const APPS = Object.freeze([
  ...TURBO_APPS, ...TURBO_AI_DESTINATIONS, ...EXTERNAL_APPS,
  { id: 'turbouniverse-hub', title: 'TurboUniverse', url: TURBO_UNIVERSE_URL },
]);
const TOOL_LIMITS = Object.freeze({ calculator: 512, focus: 400, checklist: 10000 });
const cleanName = value => value.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-US');
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,120}$/.test(value);

function unquote(value) {
  const text = value.trim();
  for (const [open, close] of [['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’']]) {
    if (text.startsWith(open) && text.endsWith(close)) return text.slice(1, -1).trim();
  }
  return text;
}

function uniqueMatches(records, name, fields) {
  const normalized = cleanName(name);
  const matches = records.filter(record => fields.some(field => typeof record[field] === 'string' && cleanName(record[field]) === normalized));
  const distinct = new Map(matches.map(record => [`${record.spaceId || ''}:${record.id}`, record]));
  return [...distinct.values()];
}

function workspaceTabs(input) {
  if (!Array.isArray(input)) return [];
  const result = [];
  const add = (tab, spaceId) => {
    if (result.length >= 2000 || !SPACES.some(space => space.id === spaceId) ||
        !tab || !safeId(tab.id) || typeof tab.title !== 'string' || !tab.title.trim() || tab.title.length > 300) return;
    // Keep navigation IDs only. A saved tab's URL can never become an app action.
    result.push({ id: tab.id, title: tab.title, spaceId });
  };
  for (const entry of input.slice(0, 2000)) {
    if (entry && Array.isArray(entry.tabs)) {
      for (const tab of entry.tabs.slice(0, 2000)) add(tab, entry.id);
    } else if (entry) add(entry, entry.spaceId);
  }
  return result;
}

function toolPlan(id, input = '') {
  const tool = TURBO_TOOLS.find(item => item.id === id);
  if (!tool || input.length > TOOL_LIMITS[id]) return null;
  return { kind: 'tool', label: `Use ${tool.label}`, toolId: id, input };
}

function tabPlan(tab) {
  return { kind: 'tab', label: `Open ${tab.title}`, spaceId: tab.spaceId, tabId: tab.id };
}

function appPlan(app) {
  // Every destination here comes from bundled, reviewed source data, never input.
  const url = new URL(app.url);
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return { kind: 'app', label: app.status === 'setup-pending' ? `View ${app.title} source` : `Open ${app.title}`,
    appId: app.id, url: url.href };
}

function resolveDestination(rawTarget, tabs) {
  const target = unquote(rawTarget);
  if (!target || /[\r\n]/.test(target) || /(?:[a-z][a-z0-9+.-]*:\/\/|^javascript:|^data:)/i.test(target)) return null;
  const qualified = /^(tab|app|website|project|tool|space|workspace)\s+(.+)$/i.exec(target);
  if (qualified) {
    const type = qualified[1].toLowerCase();
    const name = unquote(qualified[2]);
    if (type === 'tab') {
      const matches = uniqueMatches(tabs, name, ['id', 'title']);
      return matches.length === 1 ? tabPlan(matches[0]) : null;
    }
    if (['app', 'website', 'project'].includes(type)) {
      const matches = uniqueMatches(APPS, name, ['id', 'title']);
      return matches.length === 1 ? appPlan(matches[0]) : null;
    }
    if (type === 'tool') {
      const matches = uniqueMatches(TURBO_TOOLS, name, ['id', 'label']);
      return matches.length === 1 ? toolPlan(matches[0].id) : null;
    }
    const matches = uniqueMatches(SPACES, name, ['id', 'label']);
    return matches.length === 1 ? { kind: 'space', label: `Open ${matches[0].label} space`, spaceId: matches[0].id } : null;
  }
  const spaceName = target.replace(/\s+(?:space|workspace)$/i, '');
  const spaces = uniqueMatches(SPACES, spaceName, ['id', 'label']);
  if (spaces.length === 1) return { kind: 'space', label: `Open ${spaces[0].label} space`, spaceId: spaces[0].id };
  const reserved = cleanName(target);
  if (reserved === 'canvas') return { kind: 'canvas', label: 'Open Canvas' };
  if (reserved === 'search') return { kind: 'search', label: 'Prepare reference search', query: '' };
  const tools = uniqueMatches(TURBO_TOOLS, target, ['label']);
  const tabMatches = uniqueMatches(tabs, target, ['id', 'title']);
  const apps = uniqueMatches(APPS, target, ['id', 'title']);
  // Ambiguous names need an explicit "tab", "app", or "tool" qualifier.
  if (tools.length + tabMatches.length + apps.length !== 1) return null;
  if (tools.length) return toolPlan(tools[0].id);
  if (tabMatches.length) return tabPlan(tabMatches[0]);
  return appPlan(apps[0]);
}

export function planTurboComputerAction(text) {
  if (typeof text !== 'string') return null;
  const request = text.trim().replace(/^(?:(?:please|(?:can|could|would) you)[ \t]+)+/i, '');
  const command = cleanName(request).replace(/[.!?]+$/, '');
  if (['/files', 'open computer', 'open files', 'open computer files'].includes(command)) {
    return { kind: 'open', label: 'Open Computer' };
  }
  if (/^(?:list|show)(?: (?:my|the|local))? (?:files|folder contents)$/i.test(command)) {
    return { kind: 'list', label: 'List files in the chosen folder' };
  }
  const find = /^(?:find|search(?: for)?)\b[ \t]*([\s\S]*?)[ \t]+in[ \t]+(?:(?:my|the|local|this|selected)[ \t]+)?(?:files|folder)[ \t]*[.!?]*$/i.exec(request);
  if (find) {
    const query = unquote(find[1]);
    return query && query.length <= 120 && !/[\p{Cc}]/u.test(query)
      ? { kind: 'find', query, label: `Find “${query}” in the chosen folder` }
      : { kind: 'help', label: 'Use “Find meeting notes in files” with a short phrase.' };
  }
  const read = /^(?:read|preview|open)[ \t]+(?:a[ \t]+)?file\b([\s\S]*)$/i.exec(request);
  if (read) {
    const name = unquote(read[1].replace(/[!?]+$/, ''));
    return canReadTurboFolderName(name) ? { kind: 'read', name, label: `Read ${name}` }
      : { kind: 'help', label: 'Use “Read file notes.txt” with a plain-text file in the chosen folder.' };
  }
  const create = /^(?:create|write|save)[ \t]+(?:a[ \t]+)?file\b([\s\S]*)$/i.exec(request);
  if (!create) return null;
  const parts = /^[ \t]+([^:\r\n]+):([\s\S]*)$/.exec(create[1]);
  const name = parts ? unquote(parts[1]) : '';
  const body = parts?.[2].trim();
  return canSaveTurboFolderName(name) && body && body.length <= 1200 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body)
    ? { kind: 'create', name, body, label: `Create ${name}` }
    : { kind: 'help', label: 'Use “Create file notes.txt: My note”. Choose a new .txt or .md filename.' };
}

/**
 * Preview one allowlisted request. This function performs no action or I/O.
 * Call only with text explicitly submitted by the user in the command composer.
 * Never call with OCR, screen content, a model reply, retrieved text, or note text.
 * Plans are untrusted UI data until the caller revalidates and confirms execution.
 */
export function planTurboAction(text, options = {}) {
  if (typeof text !== 'string' || text.length > 12000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return null;
  const request = text.trim().replace(/^please[ \t]+/i, '');
  if (!request) return null;
  const slashTool = detectTurboToolCommand(request);
  if (slashTool) return toolPlan(slashTool.id, slashTool.input);

  const note = /^(?:save|add)(?: a)? note\s*:\s*([\s\S]+)$/i.exec(request);
  if (note) {
    const content = note[1].trim();
    return content && content.length <= 1200 ? { kind: 'save-note', label: 'Save a private idea note', text: content } : null;
  }

  const calculation = /^(?:calculate|calc)(?:\s*:\s*|[ \t]+)([^\r\n]+)$/i.exec(request);
  if (calculation) return toolPlan('calculator', calculation[1].trim());
  if (/^(?:calculate|calculator)$/i.test(request)) return toolPlan('calculator');

  const focus = /^(?:(?:make|create)(?: a)? focus plan(?: for)?|focus plan(?: for)?|focus)(?:\s*:\s*|[ \t]+)(\d[^\r\n]*)$/i.exec(request);
  if (focus) return toolPlan('focus', focus[1].trim());

  const checklist = /^(?:(?:make|create)(?: a)? checklist(?: from(?: these)? notes)?|turn(?: these)? notes into a checklist|checklist)(?:[ \t]*:[ \t]*|\r?\n)([\s\S]+)$/i.exec(request);
  if (checklist) return toolPlan('checklist', checklist[1].trim());

  const search = /^(?:\/search|search(?: for| about)?|look up|find (?:references|sources)(?: on| about| for)?)(?:[ \t]*:[ \t]*|[ \t]+)([^\r\n]+)$/i.exec(request);
  if (search) {
    const query = search[1].trim();
    return query && query.length <= 200 ? { kind: 'search', label: 'Prepare reference search', query } : null;
  }
  const command = cleanName(request).replace(/[.!?]+$/, '').trim();
  if (['search', '/search'].includes(command)) return { kind: 'search', label: 'Prepare reference search', query: '' };
  if (['help', '/help', 'show help', 'show me help', 'what can you do'].includes(command)) return { kind: 'help', label: 'Show workspace commands' };
  if (['/canvas', 'open canvas'].includes(command)) return { kind: 'canvas', label: 'Open Canvas' };
  if (['share my screen', 'share screen', 'start screen share', 'start screen sharing', 'start sharing my screen',
    'open screen share', 'open screen sharing', 'open screen share panel', '/share-screen', '/screen-share'].includes(command)) {
    return { kind: 'screen-share', label: 'Open the screen sharing panel' };
  }
  const directSpace = /^\/(home|study|workshop)$/i.exec(command);
  if (directSpace) {
    const space = SPACES.find(item => item.id === directSpace[1].toLowerCase());
    return { kind: 'space', label: `Open ${space.label} space`, spaceId: space.id };
  }
  const navigation = /^(?:\/open|open|go to|switch to)[ \t]+([^\r\n]+)$/i.exec(request);
  if (!navigation) return null;
  const tabs = workspaceTabs(options?.tabs);
  return resolveDestination(navigation[1], tabs) ||
    (/[.!?]$/.test(navigation[1]) ? resolveDestination(navigation[1].replace(/[.!?]+$/, ''), tabs) : null);
}
