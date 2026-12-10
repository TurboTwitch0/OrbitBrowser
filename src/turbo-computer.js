import './turbo-computer.css';
import { icon } from './icons.js';
import {
  chooseTurboFolder, listTurboFolder, readTurboFolderText, readTurboTextFile, searchTurboFolderText,
  canReadTurboFolderName, TurboFolderError, TURBO_TEXT_ACCEPT, TURBO_FOLDER_SEARCH_MAX_QUERY
} from './turbo-files.js';

const PASSAGE_LIMIT = 1200;
const FILE_LIST_LIMIT = 100;

export function renderTurboComputer() {
  return `<dialog id="turbo-computer-dialog" class="turbo-computer-dialog" aria-labelledby="turbo-computer-title">
    <header class="turbo-computer-header">
      <div><h2 id="turbo-computer-title">Computer</h2><p>Choose a folder or text file to read. The preview stays on this device.</p></div>
      <button type="button" id="turbo-computer-close" aria-label="Close Computer">${icon('close', 19)}</button>
    </header>
    <div class="turbo-computer-controls">
      <button type="button" id="turbo-computer-folder">${icon('folder', 15)} Choose a folder</button>
      <button type="button" id="turbo-computer-upload">${icon('note', 15)} Choose a text file</button>
      <button type="button" id="turbo-computer-actions" hidden>${icon('bolt', 15)} Workspace Actions</button>
      <input id="turbo-computer-file" type="file" accept="${TURBO_TEXT_ACCEPT}" hidden>
    </div>
    <p class="turbo-computer-unsupported" hidden>Folder selection needs a supported browser. You can still choose one text file.</p>
    <p class="turbo-computer-status" role="status" aria-live="polite"></p>
    <section class="turbo-computer-folder" aria-labelledby="turbo-computer-folder-heading" hidden>
      <div class="turbo-computer-folder-heading">
        <h3 id="turbo-computer-folder-heading"></h3>
        <div class="turbo-computer-folder-actions">
          <button type="button" id="turbo-computer-refresh">Refresh files</button>
          <button type="button" id="turbo-computer-disconnect">Disconnect folder</button>
        </div>
      </div>
      <form class="turbo-computer-search" id="turbo-computer-search-form" aria-labelledby="turbo-computer-search-label">
        <label id="turbo-computer-search-label" for="turbo-computer-search-query">Find text in this folder</label>
        <div class="turbo-computer-search-controls">
          <input type="search" id="turbo-computer-search-query" maxlength="${TURBO_FOLDER_SEARCH_MAX_QUERY}" autocomplete="off" spellcheck="false" enterkeyhint="search" required>
          <button type="submit" id="turbo-computer-search">${icon('search', 15)} Find</button>
          <button type="button" id="turbo-computer-search-clear" aria-label="Clear search" hidden>Clear</button>
        </div>
      </form>
      <ul class="turbo-computer-matches" role="list" aria-label="Matching lines" hidden></ul>
      <ul class="turbo-computer-files" role="list" aria-label="Folder contents"></ul>
      <p class="turbo-computer-list-note" hidden></p>
    </section>
    <section class="turbo-computer-preview" aria-labelledby="turbo-computer-preview-title" hidden>
      <h3 id="turbo-computer-preview-title"></h3>
      <label for="turbo-computer-document">File preview</label>
      <textarea id="turbo-computer-document" rows="5" readonly spellcheck="false"></textarea>
      <div class="turbo-computer-selection">
        <p>Select a passage in the preview to replace the text below.</p>
        <button type="button" id="turbo-computer-select">Use selected text</button>
      </div>
      <label for="turbo-computer-passage">Text for private chat</label>
      <textarea id="turbo-computer-passage" rows="3" maxlength="${PASSAGE_LIMIT}" spellcheck="false"></textarea>
      <div class="turbo-computer-preview-actions">
        <span id="turbo-computer-length" aria-hidden="true"></span>
        <button type="button" id="turbo-computer-use">Use in private chat</button>
      </div>
    </section>
  </dialog>`;
}

function readableError(error) {
  if (error instanceof TurboFolderError) return error.message;
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return 'The browser didn’t allow access. Choose a folder or text file yourself.';
  if (error?.name === 'NotFoundError') return 'That file is no longer available.';
  return 'Computer couldn’t read that item. Choose a folder or file again.';
}

export function bindTurboComputer(root, { onAttach = () => false, onFolderChange = () => {}, onActions } = {}) {
  const dialog = root.id === 'turbo-computer-dialog' ? root : root.querySelector('#turbo-computer-dialog');
  const get = id => dialog.querySelector(`#turbo-computer-${id}`);
  const choose = get('folder');
  const upload = get('upload');
  const actions = get('actions');
  const fileInput = get('file');
  const closeButton = get('close');
  const refresh = get('refresh');
  const disconnect = get('disconnect');
  const folderPane = dialog.querySelector('.turbo-computer-folder');
  const listing = dialog.querySelector('.turbo-computer-files');
  const listNote = dialog.querySelector('.turbo-computer-list-note');
  const searchForm = get('search-form');
  const searchInput = get('search-query');
  const searchButton = get('search');
  const clearSearchButton = get('search-clear');
  const matchesList = dialog.querySelector('.turbo-computer-matches');
  const unsupported = dialog.querySelector('.turbo-computer-unsupported');
  const status = dialog.querySelector('.turbo-computer-status');
  const preview = dialog.querySelector('.turbo-computer-preview');
  const documentText = get('document');
  const passage = get('passage');
  const selectText = get('select');
  const use = get('use');
  const canChooseFolder = globalThis.isSecureContext === true && typeof globalThis.showDirectoryPicker === 'function';
  let folder;
  let fileName;
  let job;
  let showingMatches = false;
  const isWorking = () => Boolean(job);

  function say(message, kind = '') {
    status.textContent = message;
    status.dataset.kind = kind;
  }

  function updatePassage() {
    use.disabled = isWorking() || !passage.value.trim();
    selectText.disabled = isWorking() || !documentText.value;
    get('length').textContent = `${passage.value.length.toLocaleString()} / ${PASSAGE_LIMIT.toLocaleString()}`;
  }

  function update() {
    choose.hidden = !canChooseFolder;
    unsupported.hidden = canChooseFolder;
    choose.disabled = isWorking();
    upload.disabled = isWorking();
    actions.hidden = typeof onActions !== 'function';
    folderPane.hidden = !folder;
    refresh.disabled = isWorking();
    disconnect.disabled = !folder;
    searchInput.readOnly = isWorking();
    searchButton.disabled = isWorking() || !searchInput.value.trim();
    clearSearchButton.hidden = !showingMatches && !searchInput.value;
    clearSearchButton.disabled = isWorking();
    matchesList.hidden = !showingMatches || !matchesList.children.length;
    listing.hidden = showingMatches;
    listNote.hidden = showingMatches || !listNote.textContent;
    folderPane.querySelectorAll('li button').forEach(button => { button.disabled = isWorking(); });
    preview.hidden = !fileName;
    updatePassage();
  }

  function clearPreview() {
    fileName = undefined;
    fileInput.value = '';
    documentText.value = '';
    documentText.wrap = 'soft';
    passage.value = '';
    get('preview-title').textContent = '';
  }

  function clearList() {
    listing.replaceChildren();
    listNote.textContent = '';
    listNote.hidden = true;
    get('folder-heading').textContent = '';
  }

  function clearSearch({ keepQuery = false } = {}) {
    if (!keepQuery) searchInput.value = '';
    matchesList.replaceChildren();
    showingMatches = false;
  }

  function setFolder(nextFolder) {
    if (nextFolder === folder) return;
    folder = nextFolder;
    onFolderChange(folder ?? null);
  }

  function showPreview(name, text, match) {
    fileName = name;
    get('preview-title').textContent = name;
    documentText.value = text;
    documentText.wrap = match ? 'off' : 'soft';
    documentText.scrollTop = 0;
    passage.value = match ? '' : text.slice(0, PASSAGE_LIMIT);
    if (!match) {
      say(!text.trim() ? 'This file has no text.'
        : text.length > PASSAGE_LIMIT ? 'File opened. The first 1,200 characters are ready to attach.' : 'File opened.');
    }
    update();
    documentText.focus({ preventScroll: true });
    if (match) selectMatchLine(match);
    preview.scrollIntoView({ block: 'nearest' });
  }

  function selectMatchLine({ lineNumber, query }) {
    const lines = documentText.value.split('\n');
    const line = lines[lineNumber - 1];
    const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = line && new RegExp(literal, 'iu').exec(line);
    if (!match) {
      say('This line has changed. Search again for the updated match.', 'error');
      return;
    }
    let offset = 0;
    for (let index = 0; index < lineNumber - 1; index++) offset += lines[index].length + 1;
    const context = Math.floor((PASSAGE_LIMIT - match[0].length) / 2);
    const start = Math.max(0, Math.min(match.index - context, line.length - PASSAGE_LIMIT));
    const end = Math.min(line.length, start + PASSAGE_LIMIT);
    documentText.setSelectionRange(offset + start, offset + end);
    documentText.scrollTop = Math.max(0, lineNumber - 2) * parseFloat(getComputedStyle(documentText).lineHeight);
    passage.value = line.slice(start, end);
    say(`Line ${lineNumber} selected.`);
    updatePassage();
  }

  async function work(action) {
    const request = new AbortController();
    const active = () => job === request && dialog.open;
    job = request;
    update();
    try {
      return await action(active, request.signal);
    } catch (error) {
      if (active()) {
        const canceled = error?.name === 'AbortError' || error?.code === 'cancelled';
        say(canceled ? 'Selection canceled.' : readableError(error), canceled ? '' : 'error');
      }
      return false;
    } finally {
      if (active()) {
        job = undefined;
        update();
      }
    }
  }

  async function showFolder(selected, active, signal, withFile = false) {
    const entries = await listTurboFolder(selected, { limit: FILE_LIST_LIMIT + 1, signal });
    if (!active()) return false;
    get('folder-heading').textContent = selected.name;
    const fragment = document.createDocumentFragment();
    for (const entry of entries.slice(0, FILE_LIST_LIMIT)) {
      const row = document.createElement('li');
      if (entry.kind === 'file' && entry.readable) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = entry.name;
        button.disabled = isWorking();
        button.addEventListener('click', () => {
          if (!isWorking() && folder === selected && dialog.open) void readFromFolder(entry.name);
        });
        row.append(button);
      } else {
        const name = document.createElement('span');
        const type = document.createElement('small');
        name.textContent = entry.name;
        type.textContent = entry.kind === 'directory' ? 'Folder' : 'Unavailable';
        row.append(name, type);
      }
      fragment.append(row);
    }
    listing.replaceChildren(fragment);
    listNote.textContent = entries.length > FILE_LIST_LIMIT ? 'Showing the first 100 entries.' : '';
    listNote.hidden = !listNote.textContent;
    if (!withFile) {
      say(entries.length === 0 ? 'This folder is empty.'
        : entries.some(entry => entry.kind === 'file' && entry.readable) ? '' : 'There are no supported text files in the displayed entries.');
    }
    return true;
  }

  async function readFromFolder(name, match) {
    clearPreview();
    if (!folder || !canReadTurboFolderName(name)) {
      say(folder ? 'Choose a supported text file in the selected folder.' : 'Choose a folder in Computer first.', 'error');
      update();
      return false;
    }
    const selected = folder;
    say('Opening file…');
    return work(async (active, signal) => {
      const text = await readTurboFolderText(selected, name, { signal });
      if (!active()) return false;
      showPreview(name, text, match);
      return true;
    });
  }

  function addMatch(match, query, selected) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const title = document.createElement('span');
    const name = document.createElement('strong');
    const line = document.createElement('small');
    const excerpt = document.createElement('span');
    button.type = 'button';
    title.className = 'turbo-computer-match-title';
    name.textContent = match.name;
    line.textContent = `Line ${match.lineNumber}`;
    excerpt.className = 'turbo-computer-match-excerpt';
    excerpt.textContent = match.excerpt;
    title.append(name, line);
    button.append(title, excerpt);
    button.addEventListener('click', () => {
      if (!isWorking() && folder === selected && dialog.open) void readFromFolder(match.name, { lineNumber: match.lineNumber, query });
    });
    row.append(button);
    return row;
  }

  function findText(value) {
    if (!folder) {
      say('Choose a folder in Computer first.', 'error');
      return false;
    }
    const query = typeof value === 'string' ? value.trim() : '';
    if (!query || query.length > TURBO_FOLDER_SEARCH_MAX_QUERY) {
      say(`Enter up to ${TURBO_FOLDER_SEARCH_MAX_QUERY} characters to find.`, 'error');
      searchInput.focus();
      return false;
    }
    if (isWorking()) return false;
    const selected = folder;
    clearPreview();
    clearSearch();
    searchInput.value = query;
    say('Searching text in the selected folder…');
    return work(async (active, signal) => {
      const { matches, filesScanned, limited } = await searchTurboFolderText(selected, query, { signal });
      if (!active()) return false;
      showingMatches = true;
      matchesList.replaceChildren(...matches.map(match => addMatch(match, query, selected)));
      const checked = filesScanned === 1 ? '1 text file' : `${filesScanned} text files`;
      let summary = filesScanned === 0 ? 'No supported text files could be searched.'
        : matches.length === 0 ? `No matches in ${checked}.`
          : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}. Checked ${checked}.`;
      if (limited) summary += ' Search limit reached. Try a more specific phrase or a smaller folder.';
      say(summary);
      return true;
    });
  }

  async function open({ fileName: requestedFile, searchQuery } = {}) {
    if (!dialog.open) {
      clearPreview();
      clearList();
      clearSearch();
      say('');
      update();
      dialog.showModal();
      (canChooseFolder ? choose : upload).focus();
    }
    if (isWorking()) return false;
    if (folder) {
      const selected = folder;
      get('folder-heading').textContent = selected.name;
      say('Reading folder…');
      if (!await work((active, signal) => showFolder(selected, active, signal, Boolean(requestedFile || searchQuery)))) return false;
      if (!dialog.open || folder !== selected) return false;
    }
    if (requestedFile) return readFromFolder(requestedFile);
    if (searchQuery) {
      if (folder) searchInput.focus();
      return findText(searchQuery);
    }
    return true;
  }

  function reset({ disconnect: dropFolder = false } = {}) {
    job?.abort();
    job = undefined;
    if (dropFolder) setFolder(undefined);
    clearPreview();
    clearList();
    clearSearch();
    say('');
    update();
  }

  function close(options) {
    reset(options);
    if (dialog.open) dialog.close();
  }

  choose.addEventListener('click', () => {
    if (isWorking() || !canChooseFolder || !dialog.open) return;
    say('Choose which folder to open.');
    void work(async (active, signal) => {
      const selected = await chooseTurboFolder();
      if (!selected || !active()) return false;
      clearPreview();
      clearList();
      clearSearch();
      setFolder(selected);
      get('folder-heading').textContent = selected.name;
      say('Reading folder…');
      update();
      return showFolder(selected, active, signal);
    });
  });
  upload.addEventListener('click', () => { if (!isWorking() && dialog.open) fileInput.click(); });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file || isWorking() || !dialog.open) return;
    clearPreview();
    say('Opening file…');
    void work(async (active, signal) => {
      const text = await readTurboTextFile(file, { signal });
      if (!active()) return false;
      showPreview(file.name, text);
      return true;
    });
  });
  disconnect.addEventListener('click', () => {
    reset({ disconnect: true });
    say('Folder disconnected.');
    (canChooseFolder ? choose : upload).focus();
  });
  refresh.addEventListener('click', () => {
    if (!folder || isWorking()) return;
    const selected = folder;
    clearSearch();
    clearList();
    get('folder-heading').textContent = selected.name;
    say('Refreshing files…');
    void work((active, signal) => showFolder(selected, active, signal));
  });
  searchForm.addEventListener('submit', event => {
    event.preventDefault();
    void findText(searchInput.value);
  });
  searchInput.addEventListener('input', () => {
    if (showingMatches) {
      clearSearch({ keepQuery: true });
      say('');
    }
    update();
  });
  clearSearchButton.addEventListener('click', () => {
    clearSearch();
    say('');
    update();
    searchInput.focus();
  });
  closeButton.addEventListener('click', () => close());
  actions.addEventListener('click', () => {
    if (!dialog.open || typeof onActions !== 'function') return;
    close();
    onActions();
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
  selectText.addEventListener('click', () => {
    const selected = documentText.value.slice(documentText.selectionStart, documentText.selectionEnd);
    if (!selected.trim()) {
      say('Select a passage in the file preview first.', 'error');
      documentText.focus();
      return;
    }
    passage.value = selected.slice(0, PASSAGE_LIMIT);
    say(selected.length > PASSAGE_LIMIT ? 'Used the first 1,200 characters of the selection.' : 'Selected text added.');
    update();
    passage.focus();
  });
  passage.addEventListener('input', updatePassage);
  use.addEventListener('click', () => {
    const text = passage.value.slice(0, PASSAGE_LIMIT).trim();
    if (isWorking() || !fileName || !text) return;
    if (onAttach({ text, name: fileName }) === true) close();
  });
  update();
  return { open, close };
}
