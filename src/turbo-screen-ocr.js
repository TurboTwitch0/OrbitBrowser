import workerUrl from '../node_modules/tesseract.js/dist/worker.min.js?url';
import coreUrl from '../node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import englishUrl from '../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';

const MAX_EDGE = 2304;
const MAX_PIXELS = 2_600_000;
const MAX_TEXT = 7000;
const TIME_LIMIT_MS = 45_000;
const workerError = () => new Error('The text reader could not finish. Try a smaller area or a tab with clearer text.');

async function imageBytes(canvas) {
  const { width, height } = canvas;
  if (!width || !height) throw new Error('There is no captured image to read.');
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
  const image = document.createElement('canvas');
  image.width = Math.max(1, Math.round(width * scale));
  image.height = Math.max(1, Math.round(height * scale));
  try {
    const context = image.getContext('2d', { alpha: false });
    if (!context) throw new Error('This browser cannot read the captured image.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, image.width, image.height);
    context.filter = 'grayscale(1)';
    context.imageSmoothingQuality = 'high';
    context.drawImage(canvas, 0, 0, image.width, image.height);
    const blob = await new Promise(resolve => image.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The captured image could not be prepared.');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    image.width = 0;
    image.height = 0;
  }
}

async function englishBytes(signal) {
  const response = await fetch(englishUrl, { signal });
  if (!response.ok) throw new Error('The English text reader could not load. Check your connection and try again.');
  return new Uint8Array(await response.arrayBuffer());
}

/** Read text from one canvas. All image data stays in the browser and is discarded after reading. */
export async function readSharedText(canvas, { signal, onProgress } = {}) {
  signal?.throwIfAborted();
  if (typeof Worker !== 'function' || typeof WebAssembly !== 'object') {
    throw new Error('This browser does not support reading shared text.');
  }
  const controller = new AbortController();
  const stop = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException('Reading timed out. Try capturing a smaller area.', 'TimeoutError')), TIME_LIMIT_MS);
  let worker;
  let pending;
  let id = 0;
  let fraction = 0;
  function report(value) {
    fraction = Math.max(fraction, Math.min(1, value));
    onProgress?.(fraction);
  }
  function run(action, payload, transfer = []) {
    controller.signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      pending = { jobId: ++id, resolve, reject };
      worker.postMessage({ workerId: 'orbit-ocr', jobId: id, action, payload }, transfer);
    });
  }
  const failed = () => pending?.reject(workerError());
  const cancel = () => pending?.reject(controller.signal.reason);
  controller.signal.addEventListener('abort', cancel);
  try {
    report(0);
    worker = new Worker(workerUrl, { name: 'orbit-screen-ocr' });
    worker.addEventListener('error', failed);
    worker.addEventListener('messageerror', failed);
    // The pinned Tesseract worker protocol gives us a Worker immediately so an aborted
    // initialization can be terminated just like an in-progress recognition.
    worker.addEventListener('message', ({ data }) => {
      if (!pending || pending.jobId !== data.jobId) return;
      if (data.status === 'resolve') pending.resolve(data.data);
      else if (data.status === 'reject') failed();
      else if (data.status === 'progress' && data.action === 'recognize') {
        const progress = Number.isFinite(data.data?.progress) ? data.data.progress : 0;
        try { report(0.48 + 0.5 * progress); } catch (error) { pending.reject(error); }
      }
    });
    const [, english, image] = await Promise.all([
      run('load', { options: { lstmOnly: true, corePath: new URL(coreUrl, location.href).href, logging: false } }),
      englishBytes(controller.signal),
      imageBytes(canvas),
    ]);
    report(0.2);
    await run('loadLanguage', { langs: [{ code: 'eng', data: english }], options: { cacheMethod: 'none', lstmOnly: true } }, [english.buffer]);
    await run('initialize', { langs: 'eng', oem: 1, config: {} });
    report(0.48);
    const data = await run('recognize', {
      image,
      options: { tessedit_pageseg_mode: '11', user_defined_dpi: '144' },
      output: { text: true },
    }, [image.buffer]);
    report(1);
    const text = String(data.text ?? '').replace(/[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, MAX_TEXT);
    return { text, confidence: Number.isFinite(data.confidence) ? Math.max(0, Math.min(100, data.confidence)) : 0 };
  } finally {
    clearTimeout(timer);
    worker?.terminate();
    controller.abort();
    controller.signal.removeEventListener('abort', cancel);
    signal?.removeEventListener('abort', stop);
  }
}
