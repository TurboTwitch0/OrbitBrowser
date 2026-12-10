import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canReadTurboFolderName, canSaveTurboFolderName, chooseTurboFolder, listTurboFolder,
  readTurboFolderText, readTurboTextFile, saveTurboFolderNote, searchTurboFolderText,
  TURBO_FOLDER_SEARCH_MAX_QUERY, TURBO_TEXT_MAX_BYTES,
} from '../src/turbo-files.js';

const native = (name) => new DOMException(name, name);
const code = (name) => ({ name: 'TurboFolderError', code: name });
const defer = () => Promise.withResolvers();

function mockDirectory(initial = {}) {
  const files = new Map(Object.entries(initial).map(([name, bytes]) => [name, bytes === null ? null : { bytes, modified: 1 }]));
  const events = [];
  const folder = {
    kind: 'directory',
    async *entries() {
      for (const [name, item] of files) yield [name, { kind: item === null ? 'directory' : 'file' }];
    },
    requestPermission(options) {
      events.push(['permission', options.mode]);
      return Promise.resolve('granted');
    },
    async getFileHandle(name, { create = false } = {}) {
      events.push([create ? 'create' : 'lookup', name]);
      if (files.has(name) && files.get(name) === null) throw native('TypeMismatchError');
      if (!files.has(name)) {
        if (!create) throw native('NotFoundError');
        files.set(name, { bytes: '', modified: 1 });
      }
      const info = files.get(name);
      return {
        getFile: async () => new File([info.bytes], name, { lastModified: info.modified }),
        async createWritable(options) {
          events.push(['writer', options]);
          let buffer;
          return {
            async write(bytes) { buffer = bytes; if (folder.onWrite) await folder.onWrite(name); },
            async close() { info.bytes = buffer; info.modified += 1; events.push(['close', name]); },
            async abort() { events.push(['abort', name]); },
          };
        },
      };
    },
  };
  return { folder, events, files };
}

test('folder picker requests read-only access and preserves canceled selection', async () => {
  const handle = { kind: 'directory' };
  assert.equal(await chooseTurboFolder((options) => {
    assert.deepEqual(options, { mode: 'read' });
    return handle;
  }), handle);
  await assert.rejects(chooseTurboFolder(null), code('unsupported'));
  await assert.rejects(chooseTurboFolder(() => { throw native('AbortError'); }), { name: 'AbortError' });
});

test('top-level list hides sensitive paths and bounds enumeration', async () => {
  const { folder } = mockDirectory({
    '.env': 'ignored', 'api_key.txt': 'ignored', 'Credentials.md': 'ignored', 'localConfig.md': 'ignored',
    'Photo.png': 'image', 'My Notes.md': 'readable', 'Other notes': null, 'file2.txt': 'readable',
  });
  assert.deepEqual(await listTurboFolder(folder), [
    { name: 'file2.txt', kind: 'file', readable: true },
    { name: 'My Notes.md', kind: 'file', readable: true },
    { name: 'Other notes', kind: 'directory', readable: false },
    { name: 'Photo.png', kind: 'file', readable: false },
  ]);
  assert.equal((await listTurboFolder(folder, { limit: 2 })).length, 2);
  let scanned = 0;
  const crowded = { async *entries() { for (let i = 0; i < 2000; i++) { scanned++; yield [`.hidden${i}`, { kind: 'file' }]; } } };
  assert.deepEqual(await listTurboFolder(crowded), []);
  assert.equal(scanned, 1000);
});

test('file reads accept supported literal basenames and reject sensitive, oversized and binary input', async () => {
  const { folder, events } = mockDirectory({ 'Résumé.MD': 'one\n二', 'disk.txt': new Uint8Array([0, 171, 254]) });
  assert.equal(canReadTurboFolderName('Résumé.MD'), true);
  assert.equal(canSaveTurboFolderName('work.md'), true);
  assert.equal(canSaveTurboFolderName('data.csv'), false);
  assert.equal(await readTurboFolderText(folder, 'Résumé.MD'), 'one\n二');
  for (const name of ['../outside.txt', 'a/b.md', 'a\\b.md', 'a／b.md', '.secret.txt', 'id_ed25519.txt', 'accessToken.txt', 'project.json', 'Con.txt', 'trailing.txt ']) {
    assert.equal(canReadTurboFolderName(name), false, name);
    await assert.rejects(readTurboFolderText(folder, name), code('name'));
  }
  assert.deepEqual(events, [['lookup', 'Résumé.MD']]);
  await assert.rejects(readTurboFolderText(folder, 'missing.txt'), code('missing'));
  await assert.rejects(readTurboFolderText(folder, 'disk.txt'), code('text'));
  await assert.rejects(readTurboTextFile(new File(['x'.repeat(TURBO_TEXT_MAX_BYTES + 1)], 'big.txt')), code('too-large'));
  const utf16 = new File([new Uint8Array([0xff, 0xfe, 0x4f, 0x00, 0x4b, 0x00])], 'part.txt');
  assert.equal(await readTurboTextFile(utf16), 'OK');
});

test('save requests write only after validating, commits new notes, and refuses every existing name', async () => {
  const { folder, events, files } = mockDirectory({ 'existing.md': 'old', 'blank.txt': '', 'directory.md': null });
  await assert.rejects(saveTurboFolderNote(folder, 'private-key.txt', 'text'), code('name'));
  await assert.rejects(saveTurboFolderNote(folder, 'new.md', '😀'.repeat(17_000)), code('too-large'));
  assert.deepEqual(events, []);
  for (const name of ['existing.md', 'blank.txt', 'directory.md']) {
    await assert.rejects(saveTurboFolderNote(folder, name, 'revised'), code('exists'));
    assert.equal(events.some(event => event[0] === 'create' && event[1] === name), false);
  }
  assert.deepEqual(await saveTurboFolderNote(folder, 'new.md', 'café\n'), { name: 'new.md', bytes: 6 });
  assert.equal(new TextDecoder().decode(files.get('new.md').bytes), 'café\n');
  assert.equal(files.get('existing.md').bytes, 'old');
  assert.ok(events.some(event => event[0] === 'writer' && event[1].mode === 'exclusive'));
});

test('parallel saves serialize and recheck a name before creating it', async () => {
  const { folder, files } = mockDirectory();
  const [first, second] = await Promise.allSettled([
    saveTurboFolderNote(folder, 'race.txt', 'first'),
    saveTurboFolderNote(folder, 'race.txt', 'second'),
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.equal(second.reason.code, 'exists');
  assert.equal(new TextDecoder().decode(files.get('race.txt').bytes), 'first');
});

test('disconnect during the browser permission prompt never creates a file', async () => {
  const { folder, events } = mockDirectory();
  const permission = defer();
  folder.requestPermission = () => permission.promise;
  const controller = new AbortController();
  const request = saveTurboFolderNote(folder, 'new.txt', 'body', { signal: controller.signal });
  controller.abort();
  permission.resolve('granted');
  await assert.rejects(request, { name: 'AbortError' });
  assert.deepEqual(events, []);
});

test('disconnect before close aborts the writer without committing text', async () => {
  const { folder, events, files } = mockDirectory();
  const controller = new AbortController();
  folder.onWrite = () => controller.abort();
  await assert.rejects(saveTurboFolderNote(folder, 'interrupted.txt', 'body', { signal: controller.signal }), { name: 'AbortError' });
  assert.deepEqual(events.at(-1), ['abort', 'interrupted.txt']);
  assert.equal(files.get('interrupted.txt').bytes, '');
});

test('a file changed by another writer is detected before close', async () => {
  const { folder, events, files } = mockDirectory();
  folder.onWrite = (name) => { files.get(name).bytes = 'outside'; };
  await assert.rejects(saveTurboFolderNote(folder, 'new.txt', 'local', {}), code('exists'));
  assert.deepEqual(events.at(-1), ['abort', 'new.txt']);
  assert.equal(files.get('new.txt').bytes, 'outside');
});

test('folder search is literal and case-insensitive, with one bounded excerpt per original line', async () => {
  const long = `${'x'.repeat(250)} C++ is here ${'y'.repeat(250)}`;
  const { folder, events } = mockDirectory({
    'Guide.md': `cc is different\r\nC++ and c++ in this line\rOther line\n${long}`,
    'unrelated.csv': 'no match',
    'Passwords.txt': 'C++ ignored',
    '.private.md': 'C++ ignored',
    'image.png': 'C++ ignored',
    'Examples': null,
  });
  const result = await searchTurboFolderText(folder, '  c++ ');
  assert.equal(result.filesScanned, 2);
  assert.equal(result.limited, false);
  assert.deepEqual(result.matches.map(({ name, lineNumber }) => [name, lineNumber]), [['Guide.md', 2], ['Guide.md', 4]]);
  assert.equal(result.matches[0].excerpt, 'C++ and c++ in this line');
  assert.match(result.matches[1].excerpt, /^….*C\+\+ is here.*…$/);
  assert.ok(result.matches[1].excerpt.length <= 160);
  assert.deepEqual(events, [['lookup', 'Guide.md'], ['lookup', 'unrelated.csv']]);
});

test('folder search skips oversized, unreadable, or missing files without counting them', async () => {
  const { folder } = mockDirectory({
    'large.txt': 'x'.repeat(TURBO_TEXT_MAX_BYTES + 1),
    'binary.txt': new Uint8Array([0, 255, 10]),
    'removed.txt': 'matching phrase',
    'kept.txt': 'Matching Phrase',
  });
  const getFileHandle = folder.getFileHandle.bind(folder);
  folder.getFileHandle = async (name) => {
    if (name === 'removed.txt') throw native('NotFoundError');
    return getFileHandle(name);
  };
  assert.deepEqual(await searchTurboFolderText(folder, 'matching phrase'), {
    matches: [{ name: 'kept.txt', lineNumber: 1, excerpt: 'Matching Phrase' }],
    filesScanned: 1,
    limited: false,
  });
});

test('folder search bounds candidate visits, matching lines, and directory entries', async () => {
  const { folder, events } = mockDirectory(Object.fromEntries(Array.from({ length: 42 }, (_, i) => [`note-${i}.txt`, 'other'])));
  assert.deepEqual(await searchTurboFolderText(folder, 'find'), { matches: [], filesScanned: 35, limited: true });
  assert.equal(events.length, 35);
  const matchDirectory = mockDirectory({ 'many.txt': Array.from({ length: 19 }, () => 'name').join('\n') });
  const capped = await searchTurboFolderText(matchDirectory.folder, 'name');
  assert.equal(capped.matches.length, 15);
  assert.equal(capped.matches.at(-1).lineNumber, 15);
  assert.equal(capped.limited, true);

  let entries = 0;
  const crowded = {
    async *entries() { for (let i = 0; i < 1500; i++) { entries++; yield [`.hidden${i}`, { kind: 'file' }]; } },
    getFileHandle() { assert.fail('Should never open hidden names'); },
  };
  assert.deepEqual(await searchTurboFolderText(crowded, 'find'), { matches: [], filesScanned: 0, limited: true });
  assert.equal(entries, 1001);
});

test('folder search rejects empty or multiline queries before file access and stops when disconnected', async () => {
  const { folder, events } = mockDirectory({ 'one.txt': 'hit', 'two.txt': 'hit' });
  for (const query of ['', ' \n ', 'a\nb', 'x'.repeat(TURBO_FOLDER_SEARCH_MAX_QUERY + 1)]) {
    await assert.rejects(searchTurboFolderText(folder, query), code('query'));
  }
  assert.deepEqual(events, []);
  const reading = defer();
  const controller = new AbortController();
  const getFileHandle = folder.getFileHandle.bind(folder);
  folder.getFileHandle = async (name) => {
    const file = await getFileHandle(name);
    reading.resolve();
    controller.abort();
    return file;
  };
  const result = searchTurboFolderText(folder, 'hit', { signal: controller.signal });
  await reading.promise;
  await assert.rejects(result, { name: 'AbortError' });
  assert.deepEqual(events, [['lookup', 'one.txt']]);
});
