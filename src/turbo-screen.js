import { icon } from './icons.js';

const TEXT_LIMIT = 6000;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

export function renderTurboScreen() {
  return `<dialog id="turbo-screen-dialog" class="turbo-screen-dialog" aria-labelledby="turbo-screen-title">
    <header class="turbo-screen-header">
      <div><h2 id="turbo-screen-title">Share your screen</h2><p>Choose a tab, window, or screen. Orbit reads a snapshot only when you ask.</p></div>
      <button type="button" id="turbo-screen-close" aria-label="Close screen sharing">${icon('close', 20)}</button>
    </header>
    <div class="turbo-screen-preview">
      <video id="turbo-screen-video" autoplay muted playsinline aria-label="Shared screen preview" hidden></video>
      <div class="turbo-screen-empty">${icon('screen', 28)}<p>Your shared screen will appear here.</p></div>
    </div>
    <div class="turbo-screen-controls">
      <button type="button" id="turbo-screen-start">Choose a screen</button>
      <button type="button" id="turbo-screen-upload">Choose a screenshot</button>
      <input id="turbo-screen-file" type="file" accept="image/png,image/jpeg,image/webp" hidden>
      <button type="button" id="turbo-screen-capture" disabled>Read visible text</button>
      <button type="button" id="turbo-screen-stop" hidden>Stop sharing</button>
    </div>
    <p class="turbo-screen-status" role="status"></p>
    <div class="turbo-screen-text" hidden>
      <label for="turbo-screen-text">Text from this snapshot</label>
      <textarea id="turbo-screen-text" rows="5" maxlength="${TEXT_LIMIT}" spellcheck="false"></textarea>
      <p>Select the passage you want to attach. Private chat uses the start of longer selections.</p>
      <div class="turbo-screen-actions">
        <button type="button" id="turbo-screen-copy">Copy text</button>
        <button type="button" id="turbo-screen-use">Use in private chat</button>
      </div>
    </div>
  </dialog>`;
}

function sharingError(error) {
  if (['NotAllowedError', 'AbortError'].includes(error?.name)) return 'The browser did not start sharing. You can try again.';
  if (error?.name === 'NotReadableError') return 'Your device could not share that screen. Try a different tab or window.';
  return 'Screen sharing could not start here. Try opening OrbitBrowser in a desktop browser.';
}

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

function captureAllowed() {
  if (!globalThis.isSecureContext || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') return false;
  const policy = document.featurePolicy ?? document.permissionsPolicy;
  return typeof policy?.allowsFeature !== 'function' || policy.allowsFeature('display-capture');
}

export function bindTurboScreen(dialog, { notify, onUseText }) {
  const listeners = new AbortController();
  const { signal } = listeners;
  const get = id => dialog.querySelector(`#turbo-screen-${id}`);
  const video = get('video');
  const start = get('start');
  const capture = get('capture');
  const stopButton = get('stop');
  const text = get('text');
  const results = dialog.querySelector('.turbo-screen-text');
  const placeholder = dialog.querySelector('.turbo-screen-empty');
  const status = dialog.querySelector('.turbo-screen-status');
  const supported = captureAllowed();
  let stream;
  let captureJob;
  let starting = false;
  let selection = 0;
  let snapshotAvailable = false;

  function setStatus(message, kind = '') {
    status.textContent = message;
    status.dataset.kind = kind;
  }

  function update() {
    const sharing = Boolean(stream);
    const hasText = Boolean(text.value.trim());
    start.hidden = sharing;
    start.disabled = starting || !supported;
    stopButton.hidden = !sharing;
    video.hidden = !sharing;
    placeholder.hidden = sharing;
    capture.disabled = !sharing || !video.videoWidth || video.readyState < 2 || Boolean(captureJob);
    capture.textContent = captureJob ? 'Reading…' : 'Read visible text';
    get('upload').disabled = Boolean(captureJob);
    results.hidden = !snapshotAvailable;
    get('copy').disabled = !hasText;
    get('use').disabled = !hasText;
  }

  function stop(message, clear = false) {
    selection++;
    starting = false;
    if (captureJob) {
      captureJob.abort();
      captureJob = undefined;
    }
    const previous = stream;
    stream = undefined;
    video.pause();
    video.srcObject = null;
    stopTracks(previous);
    if (clear) {
      text.value = '';
      snapshotAvailable = false;
      get('file').value = '';
    }
    if (message !== undefined) setStatus(message);
    update();
  }

  async function startShare() {
    if (!supported || starting || stream || signal.aborted) return;
    const current = ++selection;
    starting = true;
    setStatus('Choose what to share in the browser picker.');
    update();
    let selected;
    try {
      selected = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      if (signal.aborted || selection !== current || !dialog.open) {
        stopTracks(selected);
        return;
      }
      const track = selected.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') throw new Error('No live video track');
      stream = selected;
      track.addEventListener('ended', () => {
        if (stream === selected) stop('Sharing ended.');
      }, { once: true, signal });
      video.muted = true;
      video.srcObject = selected;
      setStatus('Sharing is on. Choose Read visible text to capture one snapshot.', 'success');
      await video.play();
    } catch (error) {
      stopTracks(selected);
      if (selection === current && !signal.aborted) {
        stop();
        setStatus(sharingError(error), 'error');
      }
    } finally {
      if (selection === current) {
        starting = false;
        update();
      }
    }
  }

  function drawFrame(frame, source, width, height) {
    const scale = Math.min(1, 1800 / Math.max(width, height));
    frame.width = Math.max(1, Math.round(width * scale));
    frame.height = Math.max(1, Math.round(height * scale));
    const context = frame.getContext('2d', { alpha: false });
    if (!context) throw new Error('This browser could not prepare the snapshot.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, frame.width, frame.height);
    context.drawImage(source, 0, 0, frame.width, frame.height);
  }

  async function captureText(draw) {
    if (!dialog.open || captureJob) return;
    const job = new AbortController();
    const { signal: jobSignal } = job;
    captureJob = job;
    setStatus('Preparing text recognition…');
    update();
    const frame = document.createElement('canvas');
    try {
      await draw(frame);
      if (jobSignal.aborted) return;
      const { readSharedText } = await import('./turbo-screen-ocr.js');
      if (jobSignal.aborted) return;
      const result = await readSharedText(frame, {
        signal: jobSignal,
        onProgress(progress) {
          if (captureJob === job) setStatus(`Reading this snapshot… ${Math.round(progress * 100)}%`);
        }
      });
      if (jobSignal.aborted || !dialog.open) return;
      text.value = result.text.trim().slice(0, TEXT_LIMIT);
      snapshotAvailable = Boolean(text.value);
      setStatus(text.value ? 'Text is ready to review.' : 'No readable text found. Try a larger view of the text.', text.value ? 'success' : '');
    } catch (error) {
      if (!jobSignal.aborted) setStatus(error.message || 'The text could not be read. Try another snapshot.', 'error');
    } finally {
      frame.width = frame.height = 0;
      if (captureJob === job) {
        captureJob = undefined;
        update();
      }
    }
  }

  function open() {
    if (dialog.open || signal.aborted) return;
    const guidance = supported ? 'Screen capture and text recognition run on this device.'
      : 'Live screen sharing is unavailable here. Choose a screenshot to read instead.';
    setStatus(guidance, supported ? '' : 'error');
    update();
    dialog.showModal();
    (supported ? start : get('close')).focus();
  }

  function close() {
    stop('', true);
    dialog.close();
  }

  start.addEventListener('click', () => void startShare(), { signal });
  capture.addEventListener('click', () => {
    if (!capture.disabled && stream) void captureText(frame => drawFrame(frame, video, video.videoWidth, video.videoHeight));
  }, { signal });
  get('upload').addEventListener('click', () => get('file').click(), { signal });
  get('file').addEventListener('change', () => {
    const fileInput = get('file');
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file || !dialog.open) return;
    if (!imageTypes.has(file.type) || file.size > MAX_IMAGE_BYTES) {
      setStatus('Choose a PNG, JPEG, or WebP image under 12 MB.', 'error');
      return;
    }
    void captureText(async frame => {
      const bitmap = await createImageBitmap(file);
      try { drawFrame(frame, bitmap, bitmap.width, bitmap.height); }
      finally { bitmap.close(); }
    });
  }, { signal });
  stopButton.addEventListener('click', () => {
    stop('Screen sharing stopped.');
    start.focus();
  }, { signal });
  get('close').addEventListener('click', close, { signal });
  dialog.addEventListener('close', () => {
    // Escape or the containing workspace may close the dialog independently.
    if (!dialog.open) stop('', true);
  }, { signal });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  }, { signal });
  video.addEventListener('loadeddata', update, { signal });
  video.addEventListener('playing', update, { signal });
  text.addEventListener('input', update, { signal });
  get('copy').addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text.value);
      if (dialog.open) setStatus('Text copied.', 'success');
    } catch {
      if (!dialog.open) return;
      text.select();
      setStatus('The text is selected. Use your browser’s copy command.', 'error');
    }
  }, { signal });
  get('use').addEventListener('click', () => {
    const selection = text.value.slice(text.selectionStart, text.selectionEnd).trim();
    const selectedText = selection || text.value.trim();
    if (selectedText && onUseText(selectedText)) {
      close();
      notify('Screen text attached to a private chat.');
    }
  }, { signal });

  return {
    open,
    dispose() {
      listeners.abort();
      stop('', true);
      if (dialog.open) dialog.close();
    }
  };
}
