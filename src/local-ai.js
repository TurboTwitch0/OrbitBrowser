// On-device AI policy: what this device can run, how much space it needs,
// how a download is going, how fast generation ran and what the user chose.
// Everything here is plain data and small pure functions so it can be tested
// without a GPU, a browser or a model download.

export const LOCAL_AI_SETTINGS_KEY = 'orbit.local-ai.settings.v1';
export const LOCAL_AI_STATS_KEY = 'orbit.local-ai.stats.v1';

// Public facts about the two shipped models. Sizes are the download sizes that
// the browser cache holds, rounded up. `workMB` is the extra space the runtime
// needs while the model is loaded, so a full disk does not break a working chat.
export const LOCAL_MODELS = {
  lite: {
    key: 'lite', name: 'SmolLM2 135M Instruct', parameters: '135M',
    license: 'Apache-2.0', runtime: 'WebAssembly', downloadMB: 162, workMB: 120,
    speed: 'Runs on the CPU without WebGPU.',
  },
  cpu: {
    key: 'cpu', name: 'Qwen2.5 0.5B Instruct', parameters: '0.5B',
    license: 'Apache-2.0', runtime: 'WebAssembly', downloadMB: 542, workMB: 320,
    speed: 'Runs without WebGPU. Slower than Lite and uses more memory.',
  },
  gpu: {
    key: 'gpu', name: 'Qwen2.5 0.5B Instruct', parameters: '0.5B',
    license: 'Apache-2.0', runtime: 'WebGPU (WebLLM)', downloadMB: 297, workMB: 320,
    speed: 'Needs a hardware graphics card through WebGPU.',
  },
};

export const meaningModel = {
  key: 'meaning', name: 'all-MiniLM-L6-v2', parameters: '22M',
  license: 'Apache-2.0', runtime: 'WebAssembly', downloadMB: 47, workMB: 90,
  speed: 'Ranks saved notes by meaning. No chat.',
};

// Reasonable alternative open-weight models were checked. They stay out of the
// picker until a real inference test passes on a supported device:
// - HuggingFaceTB/SmolLM2-360M-Instruct: Apache-2.0, about 390 MB at q8 on the
//   CPU. Slower than Lite with a small quality gain, so it adds a third download
//   without a clear user.
// - Qwen2.5-1.5B-Instruct (WebLLM q4f16_1): Apache-2.0, about 1.1 GB and needs a
//   hardware WebGPU adapter with shader-f16 and about 2 GB of free memory.
//   It stalls on software WebGPU, like Standard does, and is much slower to
//   start. It would only suit a strong desktop.
export const EVALUATED_MODELS = [
  { name: 'SmolLM2-360M-Instruct', license: 'Apache-2.0', downloadMB: 390, verdict: 'not added' },
  { name: 'Qwen2.5-1.5B-Instruct', license: 'Apache-2.0', downloadMB: 1100, verdict: 'not added' },
];

export const lengthOptions = [
  { id: 'short', label: 'Short', maxTokens: 192 },
  { id: 'balanced', label: 'Balanced', maxTokens: 448 },
  { id: 'long', label: 'Long', maxTokens: 768 },
];

export const creativityOptions = [
  { id: 'precise', label: 'Precise', temperature: 0.15, topP: 0.85 },
  { id: 'balanced', label: 'Balanced', temperature: 0.45, topP: 0.92 },
  { id: 'creative', label: 'Creative', temperature: 0.8, topP: 0.95 },
];

export const DEFAULT_SETTINGS = { length: 'balanced', creativity: 'balanced' };

const fallback = (list, id) => list.find(item => item.id === id) ?? list.find(item => item.id === 'balanced') ?? list[0];

/** Accept only known choices. Anything else falls back to Balanced. */
export function normalizeSettings(raw) {
  return {
    length: fallback(lengthOptions, raw?.length).id,
    creativity: fallback(creativityOptions, raw?.creativity).id,
  };
}

/** Turn the two simple choices into exact generation limits. */
export function generationOptions(settings) {
  const safe = normalizeSettings(settings);
  const length = fallback(lengthOptions, safe.length);
  const creativity = fallback(creativityOptions, safe.creativity);
  return {
    maxTokens: length.maxTokens,
    temperature: creativity.temperature,
    topP: creativity.topP,
    // Lite samples only when the user asks for some variety. Warming up the
    // random generators costs time on a small CPU.
    sample: creativity.id !== 'precise',
  };
}

export function generationSummary(settings) {
  const safe = normalizeSettings(settings);
  return `${fallback(lengthOptions, safe.length).label} replies · ${fallback(creativityOptions, safe.creativity).label}`;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Both ONNX models use the SIMD runtime. Validate a minimal module with
// a single function returning v128.const 0, without compiling any model.
export function supportsCpuRuntime(wasm = globalThis.WebAssembly) {
  try {
    return wasm?.validate?.(new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0,
      10, 22, 1, 20, 0, 253, 12, ...Array(16).fill(0), 11,
    ])) === true;
  } catch { return false; }
}

/**
 * Read what the hardware can do. Pure: the caller passes browser facts, so the
 * rules can be tested without a real adapter.
 */
export function classifyDevice({
  webgpu = false, fallbackAdapter = false, shaderF16 = false,
  cores = 0, memoryGB = 0, saveData = false, adapterAvailable = true, missingLimit,
  compute = true, pipeline = true, workers = true, wasm = true, simd = true,
} = {}) {
  const warnings = [];
  const hasWebgpu = webgpu === true;
  const software = hasWebgpu && fallbackAdapter === true;
  const graphics = !hasWebgpu ? 'none' : !adapterAvailable ? 'unavailable' : software ? 'software' : 'hardware';
  const knownMemory = Number.isFinite(memoryGB) && memoryGB > 0;
  const knownCores = Number.isFinite(cores) && cores > 0;

  if (graphics === 'none') warnings.push('This browser has no WebGPU.');
  if (graphics === 'unavailable') warnings.push('WebGPU could not find a graphics adapter.');
  if (software) warnings.push('This device uses software WebGPU, which is very slow and can stall Standard replies.');
  if (graphics === 'hardware' && !shaderF16) warnings.push('This graphics card cannot use the faster 16-bit model files.');
  if (knownMemory && memoryGB < 4) warnings.push('This device reports little memory.');
  if (saveData) warnings.push('Data saver is on, so a large download is not recommended.');

  const simdReason = 'This browser needs WebAssembly SIMD for on-device CPU models. Update the browser to use them.';
  const liteReason = !workers || !wasm ? 'Lite needs WebAssembly and background workers in this browser.' : !simd ? simdReason : '';
  const cpuReason = !workers || !wasm ? 'Standard on CPU needs WebAssembly and background workers.'
    : !simd ? simdReason
    : knownMemory && memoryGB < 4 ? 'Standard on CPU needs about 4 GB of device memory. Choose Lite.' : '';
  const blockers = [
    [!hasWebgpu, 'webgpu', 'WebGPU is not available in this browser.', 'Lite runs on the processor instead.'],
    [!adapterAvailable, 'adapter', 'WebGPU could not access a graphics adapter.', 'Check hardware acceleration or choose Lite.'],
    [software, 'software', 'Software WebGPU is too slow for Standard.', 'Lite runs on the processor instead.'],
    [!workers || !wasm, 'worker', 'Standard needs WebAssembly and background workers.'],
    [knownMemory && memoryGB < 4, 'memory', 'Standard needs about 4 GB of device memory.', 'Lite is the safer choice.'],
    [!compute || missingLimit, 'features', 'This GPU lacks the compute features or limits required by Standard.', 'Choose Lite.'],
    [!pipeline, 'pipeline', 'WebGPU rejected a compute pipeline.', 'Update the graphics driver or choose Lite.'],
  ];
  const [, code = '', reason = '', advice] = blockers.find(([blocked]) => blocked) ?? [];
  const nextStep = !cpuReason ? 'Choose Standard on CPU or Lite.' : liteReason || advice;
  const standardReason = advice ? reason + ' ' + nextStep : reason;
  if (knownCores && cores < 2) warnings.push('Lite may be slow on a single processor core.');
  const tier = standardReason ? software ? 'weak' : 'unsupported'
    : shaderF16 && (!knownCores || cores >= 8) && (!knownMemory || memoryGB >= 8) ? 'strong' : 'capable';

  return {
    graphics, tier, shaderF16: shaderF16 === true, fallbackAdapter: software,
    lite: { ok: !liteReason, reason: liteReason },
    cpu: { ok: !cpuReason, reason: cpuReason, code: cpuReason ? (!workers || !wasm || !simd ? 'wasm' : 'memory') : '' },
    standard: { ok: !standardReason, reason: standardReason, code, missingLimit },
    recommendation: standardReason ? 'lite' : 'gpu',
    warnings,
  };
}

/** Free space is quota minus used bytes. Required space is download plus work room. */
export function storagePlan(model, { quotaBytes = 0, usageBytes = 0, savedBytes = 0, cached = false } = {}) {
  const size = (model?.downloadMB ?? 0) * 1e6;
  const saved = Number.isFinite(savedBytes) ? clamp(savedBytes, 0, size) : 0;
  const requiredBytes = cached ? 0 : Math.ceil(size - saved + (model?.workMB ?? 0) * 1e6);
  const quota = Number.isFinite(quotaBytes) && quotaBytes > 0 ? quotaBytes : 0;
  const used = Number.isFinite(usageBytes) && usageBytes > 0 ? usageBytes : 0;
  const freeBytes = Math.max(0, quota - used);
  return {
    requiredBytes, freeBytes, quotaKnown: quota > 0,
    ok: quota === 0 ? true : freeBytes >= requiredBytes,
  };
}

export const megabytes = bytes => Math.round((Number.isFinite(bytes) ? bytes : 0) / 1e6);

// Browsers can pad the reported quota for privacy. A real write failure
// takes precedence over an optimistic estimate.
export function storageMessage(model, plan, { cached = false, showEstimate = true } = {}) {
  const needs = megabytes(plan.requiredBytes);
  const estimate = plan.quotaKnown && showEstimate ? ` ${megabytes(plan.freeBytes)} MB free (estimate).` : '';
  if (cached) return 'Saved on this device.' + estimate;
  const requirement = `Needs about ${needs} MB.`;
  if (!plan.ok) return requirement + estimate + ` Free some space${['gpu', 'cpu'].includes(model?.key) ? ', or use Lite' : ''}.`;
  return requirement + estimate;
}

/** Pick the model that fits this device. Cached files always win. */
export function recommendModel(report, { liteCached = false, standardCached = false, cpuCached = false } = {}) {
  if (standardCached && report?.standard?.ok) return { id: 'gpu', why: 'The Standard model is already saved on this device.' };
  if (cpuCached && report?.cpu?.ok) return { id: 'cpu', why: 'Standard is saved for use on the processor.' };
  if (liteCached && report?.lite?.ok !== false) return { id: 'lite', why: 'Lite is already saved and runs on this device.' };
  if (report?.standard?.ok) return { id: 'gpu', why: 'This device has hardware WebGPU.' };
  return { id: 'lite', why: report?.lite?.reason || 'Lite runs on the processor and works on this device.' };
}

/** WebLLM and Transformers.js report progress in different shapes. */
export function normalizeProgress(report) {
  const raw = Number(report?.progress);
  let fraction = Number.isFinite(raw) ? raw : 0;
  if (fraction > 1) fraction /= 100;
  fraction = clamp(fraction, 0, 1);
  return {
    fraction,
    percent: Math.round(fraction * 100),
    text: typeof report?.text === 'string' ? report.text.slice(0, 160) : '',
  };
}

/**
 * A cache can hold some files from a cancelled or failed download. Report what
 * is there so a reload can resume instead of starting again.
 */
export function downloadState({ expected = 0, present = 0, complete = false } = {}) {
  const total = Math.max(0, Math.floor(expected));
  const found = clamp(Math.floor(present), 0, total || Infinity);
  if (total === 0) return { state: 'unknown', present: found, expected: total, resumeFraction: 0 };
  if (complete || found >= total) return { state: 'complete', present: total, expected: total, resumeFraction: 1 };
  if (found === 0) return { state: 'absent', present: 0, expected: total, resumeFraction: 0 };
  return { state: 'partial', present: found, expected: total, resumeFraction: found / total };
}

/**
 * Find damaged files in a cache. A file with no bytes, or a config file that is
 * not valid JSON, breaks every later load until it is deleted.
 */
export function cacheHealth({ required = [], entries = [] } = {}) {
  const byUrl = new Map(entries.map(entry => [entry.url, entry]));
  const missing = [];
  const damaged = [];
  for (const file of required) {
    const entry = byUrl.get(file.url);
    if (!entry) {
      missing.push(file.url);
      continue;
    }
    const bytes = Number(entry.bytes);
    if (!Number.isFinite(bytes) || bytes <= 0) {
      damaged.push(file.url);
      continue;
    }
    if ((file.bytes && file.bytes !== bytes) || (file.json === true && entry.validJson === false)) damaged.push(file.url);
  }
  return {
    missing, damaged,
    damagedCount: damaged.length,
    partial: missing.length > 0 || damaged.length > 0,
    healthy: missing.length === 0 && damaged.length === 0,
  };
}

/** A short, safe label for a broken cache. Never includes a URL or user text. */
export function cacheProblemMessage(health) {
  if (!health || health.healthy) return '';
  if (health.damagedCount) return 'Saved model files are damaged. Repair the download to load the model again.';
  return 'The model download did not finish. Resume it to load the model.';
}

/** Rough token estimate from text length. Used only when a runtime gives no count. */
export const estimateTokens = chars => (chars <= 0 ? 0 : Math.max(1, Math.round(chars / 4)));

/** Measure the time from request to first token, and tokens per second after. */
export function createMeter(clock = () => performance.now()) {
  const started = clock();
  let firstAt = null;
  let chars = 0;
  let exactTokens = 0;
  return {
    chunk(text) {
      if (typeof text !== 'string' || !text) return;
      if (firstAt === null) firstAt = clock();
      chars += text.length;
    },
    tokens(value) {
      if (Number.isFinite(value) && value > 0) exactTokens = Math.floor(value);
    },
    result() {
      const elapsedMs = Math.max(0, Math.round(clock() - started));
      const tokens = exactTokens || estimateTokens(chars);
      const generationMs = Math.max(1, elapsedMs - (firstAt === null ? elapsedMs : Math.round(firstAt - started)));
      return {
        firstTokenMs: firstAt === null ? null : Math.max(0, Math.round(firstAt - started)),
        elapsedMs,
        tokens,
        chars,
        tokensPerSecond: Math.round((tokens / (generationMs / 1000)) * 10) / 10,
      };
    },
  };
}

/** Keep one speed record per model. Old entries drop first. */
export function mergeStats(previous, { model, stats, when = Date.now(), limit = 12 } = {}) {
  if (!Object.hasOwn(LOCAL_MODELS, model) || !stats || !Number.isFinite(stats.tokensPerSecond)) return sanitizeStats(previous);
  const record = {
    model,
    when: Number.isFinite(when) ? when : Date.now(),
    tokens: clamp(Math.round(stats.tokens || 0), 0, 100000),
    firstTokenMs: Number.isFinite(stats.firstTokenMs) ? clamp(Math.round(stats.firstTokenMs), 0, 600000) : null,
    tokensPerSecond: clamp(Math.round(stats.tokensPerSecond * 10) / 10, 0.1, 1000),
    elapsedMs: clamp(Math.round(stats.elapsedMs || 0), 0, 3600000),
  };
  const rows = sanitizeStats(previous).filter(row => row.model !== model);
  rows.push(record);
  return rows.slice(-limit);
}

export function sanitizeStats(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(row => row && typeof row.model === 'string' && Object.hasOwn(LOCAL_MODELS, row.model) &&
    Number.isFinite(row.tokensPerSecond) && row.tokensPerSecond > 0 &&
    Number.isFinite(row.when)).slice(-12);
}

export function lastStatsFor(rows, model) {
  const list = sanitizeStats(rows).filter(row => row.model === model);
  return list.at(-1) ?? null;
}

export function speedLabel(row) {
  if (!row) return '';
  const speed = row.tokensPerSecond >= 10
    ? Math.round(row.tokensPerSecond)
    : String(Math.round(row.tokensPerSecond * 10) / 10);
  const start = Number.isFinite(row.firstTokenMs)
    ? ' · first token in ' + (row.firstTokenMs < 1000 ? row.firstTokenMs + ' ms' : (row.firstTokenMs / 1000).toFixed(1) + ' s') : '';
  return `Last reply: about ${speed} tokens each second${start}.`;
}

/**
 * Software WebGPU can look fine at load time and then take minutes for the
 * first token. Standard needs a hardware adapter; we refuse early instead of
 * leaving the user in a stalled chat.
 */
export function standardBlockReason(report) {
  // Before the device check finishes, say nothing. The worker checks again.
  if (!report) return '';
  if (report.standard?.ok === false) return report.standard.reason;
  return '';
}

/** Advice for each failure code. Always names a next action. */
export function describeFailure(error) {
  const code = typeof error === 'string' ? error : error?.code || '';
  const map = {
    webgpu: { text: 'WebGPU is not available. Use Lite, which runs on the processor.', action: 'lite' },
    adapter: { text: 'The graphics device could not start. Use Lite, or turn on graphics acceleration.', action: 'lite' },
    software: { text: 'Software WebGPU stalls Standard. Use Lite to keep chatting.', action: 'lite' },
    storage: { text: 'This browser has too little free space. Free some space, or use Lite.', action: 'free' },
    cache: { text: 'The browser could not save the model files. Free some space, close other tabs, or use Lite.', action: 'free' },
    quota: { text: 'This browser has too little free space. Free some space, or use Lite.', action: 'free' },
    'offline-model': { text: 'The model files are not fully saved. Reconnect to finish the download.', action: 'retry' },
    corruption: { text: 'Saved model files are damaged. Repair the download, then load again.', action: 'repair' },
    damaged: { text: 'Saved model files are damaged. Repair the download, then load again.', action: 'repair' },
    timeout: { text: 'The model stopped responding. Load it again, or use Lite.', action: 'retry' },
    generation: { text: 'The reply could not finish. Try a shorter message, or use Lite.', action: 'retry' },
    worker: { text: 'The background worker stopped. Turn the model on again.', action: 'retry' },
    wasm: { text: 'This device could not run the processor model. Close other tabs and try again.', action: 'retry' },
    'not-loaded': { text: 'Turn on the local model before sending a message.', action: 'retry' },
    busy: { text: 'Wait for the current reply, or stop it first.', action: 'retry' },
  };
  return map[code] ?? { text: typeof error?.message === 'string' ? error.message : 'The local model could not finish.', action: 'retry' };
}

/** Unload after a long idle period so memory goes back to the browser. */
export function shouldAutoUnload({ idleMs, hidden = false, thresholdMs = 10 * 60_000 } = {}) {
  return hidden === true && Number.isFinite(idleMs) && idleMs >= thresholdMs;
}

/** Read settings from storage. Never throws. */
export function readLocalSettings(storage) {
  try {
    const raw = JSON.parse((storage ?? globalThis.localStorage)?.getItem(LOCAL_AI_SETTINGS_KEY) ?? 'null');
    return normalizeSettings(raw);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Write settings and report success, so a blocked storage write is visible. */
export function writeLocalSettings(settings, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(LOCAL_AI_SETTINGS_KEY, JSON.stringify(normalizeSettings(settings)));
    return true;
  } catch {
    return false;
  }
}

export function readStats(storage) {
  try {
    return sanitizeStats(JSON.parse((storage ?? globalThis.localStorage)?.getItem(LOCAL_AI_STATS_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function writeStats(rows, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(LOCAL_AI_STATS_KEY, JSON.stringify(sanitizeStats(rows)));
    return true;
  } catch {
    return false;
  }
}
