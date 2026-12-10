const textExtensions = ['.txt', '.md', '.markdown', '.rst', '.adoc', '.org', '.csv', '.tsv'];
const MAX_NAME_LENGTH = 180;
const MAX_LISTED = 200;
const MAX_SCANNED = 1000;
const SAVE_LOCK = 'orbit-turbo-note-save';
let saveQueue = Promise.resolve();

export const TURBO_TEXT_ACCEPT = textExtensions.join(',');
export const TURBO_TEXT_MAX_BYTES = 64 * 1024;

export class TurboFolderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TurboFolderError';
    this.code = code;
  }
}

function protectedName(name) {
  const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  return /(?:^|[^a-z0-9])(?:passwords?|passwd|passphrases?|secrets?|credentials?|tokens?|api[\W_]*keys?|private[\W_]*keys?|access[\W_]*keys?|client[\W_]*secrets?|authentication|authorization|auth|oauth|env|dotenv|config(?:s|uration)?|settings|id[\W_]*(?:rsa|dsa|ecdsa|ed25519)|ssh)(?:$|[^a-z0-9])/.test(words);
}

function safeName(name) {
  if (typeof name !== 'string' || !name || name.length > MAX_NAME_LENGTH) return false;
  const normalized = name.normalize('NFKC');
  if (normalized !== normalized.trim() || normalized.startsWith('.') || normalized.endsWith('.')) return false;
  const unsafe = /[<>:"/\\|?*\p{Cc}\p{Cf}]/u;
  if (unsafe.test(name) || unsafe.test(normalized)) return false;
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(normalized)) return false;
  return !protectedName(normalized);
}

function extensionOf(name) {
  return name.slice(name.lastIndexOf('.')).toLowerCase();
}

export function canReadTurboFolderName(name) {
  return safeName(name) && textExtensions.includes(extensionOf(name));
}

export function canSaveTurboFolderName(name) {
  return safeName(name) && ['.txt', '.md'].includes(extensionOf(name));
}

const nativeAbort = (error) => error?.name === 'AbortError' || error?.name === 'TimeoutError';
const isAccessError = (error) => ['NotAllowedError', 'SecurityError', 'NotReadableError'].includes(error?.name);
const noPermission = () => new TurboFolderError('permission', 'The browser did not grant folder access.');
const exists = () => new TurboFolderError('exists', 'That name already exists. Choose a different name.');
const tooLarge = () => new TurboFolderError('too-large', 'Choose text under 64 KB.');
const unsupportedText = () => new TurboFolderError('text', 'This file is not readable plain text. Use a UTF-8 or UTF-16 text file.');
const plainText = (text) => !/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text);

/** The browser picker must be called from the user's action. */
export async function chooseTurboFolder(picker = globalThis.showDirectoryPicker?.bind(globalThis)) {
  if (typeof picker !== 'function') {
    throw new TurboFolderError('unsupported', 'This browser cannot connect a folder. You can choose an individual text file instead.');
  }
  try {
    const folder = await picker({ mode: 'read' });
    if (folder?.kind !== 'directory') throw noPermission();
    return folder;
  } catch (error) {
    if (nativeAbort(error) || error instanceof TurboFolderError) throw error;
    throw noPermission();
  }
}

/** Enumerate a bounded, top-level view. Hidden and sensitive names are omitted. */
export async function listTurboFolder(folder, { limit = 100, signal } = {}) {
  const max = Math.max(0, Math.min(MAX_LISTED, Number.isFinite(limit) ? Math.floor(limit) : 100));
  signal?.throwIfAborted();
  if (!max) return [];
  if (typeof folder?.entries !== 'function') throw new TurboFolderError('no-folder', 'Connect a folder first.');
  const visible = [];
  let scanned = 0;
  try {
    for await (const [name, entry] of folder.entries()) {
      signal?.throwIfAborted();
      scanned += 1;
      if (safeName(name) && (entry.kind === 'file' || entry.kind === 'directory')) {
        visible.push({ name, kind: entry.kind, readable: entry.kind === 'file' && canReadTurboFolderName(name) });
      }
      if (visible.length >= max || scanned >= MAX_SCANNED) break;
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (nativeAbort(error)) throw error;
    if (isAccessError(error)) throw noPermission();
    throw new TurboFolderError('list', 'The folder could not be listed. Reconnect it and try again.');
  }
  return visible.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Decode one explicitly chosen browser File. The same file rules apply to connected folders. */
export async function readTurboTextFile(file, { signal } = {}) {
  signal?.throwIfAborted();
  if (!canReadTurboFolderName(file?.name)) {
    throw new TurboFolderError('name', 'Choose a supported text file. Hidden files and credential or configuration files are excluded.');
  }
  if (file.size > TURBO_TEXT_MAX_BYTES) throw tooLarge();
  const bytes = new Uint8Array(await file.slice(0, TURBO_TEXT_MAX_BYTES + 1).arrayBuffer());
  signal?.throwIfAborted();
  if (bytes.byteLength > TURBO_TEXT_MAX_BYTES) throw tooLarge();
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
    : 'utf-8';
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw unsupportedText();
  }
  if (!plainText(text)) throw unsupportedText();
  return text;
}

export async function readTurboFolderText(folder, name, { signal } = {}) {
  signal?.throwIfAborted();
  if (!canReadTurboFolderName(name)) {
    throw new TurboFolderError('name', 'Choose a supported text file from the folder list.');
  }
  if (typeof folder?.getFileHandle !== 'function') throw new TurboFolderError('no-folder', 'Connect a folder first.');
  try {
    const entry = await folder.getFileHandle(name);
    signal?.throwIfAborted();
    const file = await entry.getFile();
    return await readTurboTextFile(file, { signal });
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof TurboFolderError || nativeAbort(error)) throw error;
    if (isAccessError(error)) throw noPermission();
    if (['NotFoundError', 'TypeMismatchError'].includes(error?.name)) {
      throw new TurboFolderError('missing', 'That file is no longer in the folder. Refresh the list and try again.');
    }
    throw new TurboFolderError('read', 'That file could not be read.');
  }
}

function withSaveLock(callback, signal) {
  const locks = globalThis.navigator?.locks;
  if (typeof locks?.request === 'function') return locks.request(SAVE_LOCK, { signal }, callback);
  const next = saveQueue.then(callback);
  saveQueue = next.catch(() => {});
  return next;
}

async function ensureNameAvailable(folder, name) {
  try {
    await folder.getFileHandle(name);
  } catch (error) {
    if (error?.name === 'NotFoundError') return;
    if (error?.name === 'TypeMismatchError') throw exists();
    throw error;
  }
  throw exists();
}

/** Save a new note from a confirmed click. Checks run again when a queued writer starts. */
export async function saveTurboFolderNote(folder, name, text, { signal } = {}) {
  signal?.throwIfAborted();
  if (!canSaveTurboFolderName(name)) {
    throw new TurboFolderError('name', 'Use a plain filename ending in .txt or .md.');
  }
  if (typeof text !== 'string' || !text.trim() || !plainText(text)) {
    throw new TurboFolderError('text', 'Enter text for the note before saving.');
  }
  if (text.length > TURBO_TEXT_MAX_BYTES) throw tooLarge();
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > TURBO_TEXT_MAX_BYTES) throw tooLarge();
  if (typeof folder?.getFileHandle !== 'function') throw new TurboFolderError('no-folder', 'Connect a folder first.');
  if (typeof folder.requestPermission !== 'function') {
    throw new TurboFolderError('unsupported', 'This browser cannot request permission to save here.');
  }
  let openedNewFile = false;
  try {
    // Invoke directly, before any awaited work, while the confirming click can grant access.
    const permission = await folder.requestPermission({ mode: 'readwrite' });
    signal?.throwIfAborted();
    if (permission !== 'granted') throw noPermission();
    return await withSaveLock(async () => {
      signal?.throwIfAborted();
      await ensureNameAvailable(folder, name);
      signal?.throwIfAborted();
      const file = await folder.getFileHandle(name, { create: true });
      openedNewFile = true;
      signal?.throwIfAborted();
      const created = await file.getFile();
      if (created.size !== 0) throw exists();
      let writer;
      try {
        signal?.throwIfAborted();
        writer = await file.createWritable({ keepExistingData: true, mode: 'exclusive' });
        signal?.throwIfAborted();
        await writer.write(bytes);
        const current = await file.getFile();
        if (current.size !== 0 || current.lastModified !== created.lastModified) throw exists();
        signal?.throwIfAborted();
        await writer.close();
      } catch (error) {
        await writer?.abort().catch(() => {});
        throw error;
      }
      return { name, bytes: bytes.byteLength };
    }, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof TurboFolderError || nativeAbort(error)) throw error;
    if (isAccessError(error)) throw noPermission();
    if (error?.name === 'TypeMismatchError') throw exists();
    if (error?.name === 'NoModificationAllowedError') {
      throw new TurboFolderError('busy', 'Another app or tab is using that file. Choose a different name.');
    }
    throw new TurboFolderError('save', openedNewFile
      ? 'The note could not be saved. The browser may have left an empty file with that name.'
      : 'The note could not be saved. Choose a different name or folder and try again.');
  }
}
