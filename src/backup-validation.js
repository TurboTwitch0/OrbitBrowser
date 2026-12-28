import { parseWebAddress, publicAddress } from './state.js';
import { searchDetails } from './search-request.js';
import { BOARD_STORE, validBoardRecord, validBoardStore } from './board-records.js';

// A checksum detects accidental changes. The contents still come from an
// untrusted file. Validate changes before writing a journal or replacing data.
const lists = new Set([
  'orbit.links', 'orbit.answer-notes.v1', 'orbit.reader-highlights.v1', 'orbit.saved-readings.v1',
  'orbit.recent-searches.v1', 'orbit.saved-searches.v1', 'orbit.memory.v1', 'orbit.learning-exams.v1',
  'orbit.local-ai.stats.v1',
]);
const flags = new Set(['orbit.search-by-meaning.v1', 'orbit.memory-enabled.v1']);
const nullable = new Set(['orbit.resume.v1', 'orbit.teach-session.v1', 'orbit.agent-position.v1']);
const plain = new Set(['orbit.research.style', 'orbit.canvas-mode.v1']);
const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const strings = (record, keys) => object(record) && keys.every(key => typeof record[key] === 'string');
const space = id => ['home', 'study', 'workshop', 'research'].includes(id);
const unsafeFields = new Set(['__proto__', 'prototype', 'constructor']);

function safeTree(item, depth = 0) {
  if (depth > 48) return false;
  if (typeof item === 'number') return Number.isFinite(item);
  if (!item || typeof item !== 'object') return true;
  if (Array.isArray(item)) return item.length <= 50000 && item.every(child => safeTree(child, depth + 1));
  const keys = Object.keys(item);
  return keys.length <= 10000 && keys.every(key => !unsafeFields.has(key) && safeTree(item[key], depth + 1));
}

function validList(key, list) {
  if (!Array.isArray(list)) return false;
  switch (key) {
    case 'orbit.answer-notes.v1': {
      const ids = new Set();
      return list.every(note => {
        if (!strings(note, ['id', 'title', 'text']) || !/^note-[a-f0-9-]{36}$/.test(note.id)
          || ids.has(note.id) || !space(note.spaceId)) return false;
        ids.add(note.id);
        return !note.sources || Array.isArray(note.sources) && note.sources.every(source => publicAddress(source?.url));
      });
    }
    case 'orbit.links': return list.every(link => strings(link, ['id', 'title', 'url']) &&
      /^link-[a-z0-9-]+$/.test(link.id) && space(link.spaceId) && parseWebAddress(link.url));
    case 'orbit.saved-readings.v1': return list.every(page => publicAddress(page?.url) && Array.isArray(page.paragraphs)
      && page.paragraphs.every(line => typeof line === 'string'));
    case 'orbit.reader-highlights.v1': return list.every(entry => publicAddress(entry?.url) && typeof entry.quote === 'string');
    case 'orbit.memory.v1': return list.every(entry => strings(entry, ['id', 'text']));
    case 'orbit.recent-searches.v1':
    case 'orbit.saved-searches.v1': return list.every(entry => typeof entry?.query === 'string');
    default: return list.every(object);
  }
}

function validVisit(entry) {
  if (entry?.search === true) return Boolean(searchDetails(entry));
  return Boolean(publicAddress(typeof entry === 'string' ? entry : entry?.url));
}

function validHistory(tab) {
  return Array.isArray(tab?.entries) && tab.entries.length > 0 && tab.entries.every(validVisit);
}

function validRecord(key, value) {
  if (!safeTree(value)) return false;
  if (value === null && nullable.has(key)) return true;
  if (lists.has(key)) return validList(key, value);
  if (flags.has(key)) return typeof value === 'boolean';
  if (key === 'orbit.turbo.model.v1') return typeof value === 'string';
  if (!object(value)) return false;
  switch (key) {
    case 'orbit.source-browser.v1':
      return (Array.isArray(value.tabs) ? value.tabs.every(validHistory) : validHistory(value)) &&
        (value.closed === undefined || Array.isArray(value.closed) && value.closed.every(tab =>
          validVisit(tab?.entry) && (tab.entries === undefined || validHistory(tab))));
    case 'orbit.tab-manager.v1':
      return ['sessions', 'snapshots', 'restorePoints'].every(field => value[field] === undefined ||
        Array.isArray(value[field]) && value[field].every(snapshot =>
          Array.isArray(snapshot?.tabs) && snapshot.tabs.every(validHistory)));
    case 'orbit.navigation': return value.visits === undefined || Array.isArray(value.visits) &&
      value.visits.every(visit => strings(visit, ['spaceId', 'tabId']));
    case 'orbit.agent-workspace.v1':
      return (value.draft == null || typeof value.draft === 'string') && (value.turns === undefined ||
        Array.isArray(value.turns) && value.turns.every(turn => strings(turn, ['id', 'question']) &&
        strings(turn.result, ['text']) && (!turn.result.sources || Array.isArray(turn.result.sources))));
    case 'orbit.turbo.conversations.v1':
      return Array.isArray(value.threads) && value.threads.every(thread => typeof thread?.id === 'string' &&
        Array.isArray(thread.messages) && thread.messages.every(message => strings(message, ['role', 'text'])
          && ['user', 'assistant'].includes(message.role)));
    case BOARD_STORE: return validBoardStore(value);
    case 'orbit.board-history.v1': return Object.entries(value).every(([id, entry]) =>
      [entry?.past, entry?.future].every(stack => Array.isArray(stack) && stack.every(snapshot =>
        snapshot?.board?.id === id && validBoardRecord(snapshot.board))));
    case 'orbit.research.v1': return Array.isArray(value.projects) && value.projects.every(project =>
      typeof project?.id === 'string' && Array.isArray(project.sources));
    case 'orbit.note-history.v1':
      return Object.values(value).every(entries => Array.isArray(entries) && entries.every(item => strings(item, ['text', 'title'])));
    case 'orbit.recent-tabs.v1': return Object.values(value).every(entries => Array.isArray(entries) && entries.every(id => typeof id === 'string'));
    case 'orbit.study-progress.v1': return !value.subjects || object(value.subjects);
    default: return true;
  }
}

export function validBackupValue(key, raw) {
  if (plain.has(key)) return raw.length <= 64 && !/[\p{Cc}<>]/u.test(raw);
  try { return validRecord(key, JSON.parse(raw)); }
  catch { return false; }
}
