// Shared chat model session. The dashboard and standalone chat subscribe to
// this snapshot. Only an explicit download action may fetch missing weights.
import {
  LOCAL_MODELS, LOCAL_AI_SETTINGS_KEY, LOCAL_AI_STATS_KEY, lastStatsFor, normalizeSettings,
  readLocalSettings, readStats, mergeStats, writeStats, writeLocalSettings, speedLabel,
  storagePlan, storageMessage, standardBlockReason, recommendModel,
} from './local-ai.js';
import { detectDevice } from './graphics.js';
import { SHELL_UPDATED } from './offline-shell.js';
import { createTurboLite, getTurboLiteOfflineStatus, removeTurboLiteModel, repairTurboLiteModel } from './turbo-lite.js';
import { createTurboAI, getTurboOfflineStatus, removeTurboAiModel, repairTurboAiModel, TurboAIError } from './turbo-ai.js';

const PREFERENCE = 'orbit.turbo.model.v1';
const IDLE_MS = 10 * 60_000;
const abort = () => new DOMException('Local model stopped.', 'AbortError');
const isOnline = () => globalThis.navigator?.onLine !== false;
const cpuEngine = model => ({
  create: options => createTurboLite({ ...options, model }),
  check: () => getTurboLiteOfflineStatus(model),
  remove: () => removeTurboLiteModel(model),
  repair: () => repairTurboLiteModel(model),
});
const engines = {
  lite: cpuEngine('lite'),
  cpu: cpuEngine('cpu'),
  gpu: { create: createTurboAI, check: getTurboOfflineStatus, remove: removeTurboAiModel, repair: status => repairTurboAiModel(status.variant) },
};
export const modelLabels = { lite: 'Lite · CPU', gpu: 'Standard · WebGPU', cpu: 'Standard · CPU' };

function preferred() {
  try {
    const kind = JSON.parse(globalThis.localStorage?.getItem(PREFERENCE));
    return typeof kind === 'string' && Object.hasOwn(engines, kind) ? kind : 'lite';
  }
  catch { return 'lite'; }
}

export async function quota() {
  try {
    const estimate = await globalThis.navigator.storage.estimate();
    return { quotaBytes: estimate.quota, usageBytes: estimate.usage };
  } catch { return {}; }
}

// The lock is released automatically if a tab closes during a download.
// An interrupted tab can still reuse each complete file on the next attempt.
export async function withCacheLock(kind, task) {
  if (!globalThis.navigator?.locks?.request) return task();
  // Firefox reports a rejected Web Locks callback as a page error even when
  // the request is caught. Propagate the same error after releasing the lock.
  const result = await navigator.locks.request('orbit.model.' + kind, { ifAvailable: true }, async lock => {
    if (!lock) return { error: new TurboAIError('busy', 'Another Orbit window is changing this download. Try again when it finishes.') };
    try { return { value: await task() }; }
    catch (error) { return { error }; }
  });
  if (Object.hasOwn(result, 'error')) throw result.error;
  return result.value;
}

export function modelPresentation(state) {
  const { kind, device, status, progress, offline, error, message, armed, online, checking, removing } = state;
  const model = LOCAL_MODELS[kind];
  const gpu = kind === 'gpu';
  const label = modelLabels[kind];
  const name = gpu ? 'Standard' : kind === 'cpu' ? 'Standard CPU' : 'Lite';
  const loading = status === 'loading';
  const ready = status === 'ready';
  const saved = Boolean(offline?.modelCached);
  const damaged = Boolean(offline?.cacheHealth?.damagedCount || error?.code === 'damaged');
  const partial = offline?.download?.state === 'partial';
  const plan = storagePlan(model, { ...state.storage, savedBytes: offline?.validBytes, cached: saved && !damaged });
  const blocked = !ready && !loading && (gpu ? standardBlockReason(device) : device?.[kind]?.reason);
  const waiting = !offline && checking && !ready && !loading;
  const noSpace = !plan.ok && !ready && !loading;
  const needsNetwork = !online && (!offline?.ready || damaged) && !loading && !ready;
  const canRemove = !removing && !loading && Boolean(saved || offline?.modelPartial || ready || damaged);
  const warning = !ready && !loading && !waiting && (blocked ||
    (offline?.storageBlocked ? 'Browser storage is blocked. Allow site storage and try again.' :
      noSpace ? storageMessage(model, plan) :
        needsNetwork ? 'Connect once to finish saving this model for offline use.' : ''));
  const percent = Math.min(99, Math.round(progress * 100));
  const title = armed ? 'Confirm removal of these model files. Your chats and notes stay.'
    : removing ? 'Removing the saved model…'
      : loading ? (message || 'Preparing the model…') + (percent ? ' · ' + percent + '%' : '')
        : waiting ? gpu ? 'Checking WebGPU…' : 'Checking saved files…'
          : error?.message || message || warning ||
          (ready ? offline?.ready ? 'Local AI is ready and saved for offline use.' : 'Local AI is ready. Offline copy is not confirmed.'
            : damaged ? 'A saved model file is damaged.'
              : offline?.runtimeDamaged ? 'The saved runtime is damaged. The model files will be reused.'
              : partial ? 'Download interrupted. Completed files will be reused.'
                : offline?.ready && offline.verificationPending ? 'Saved files found. Load to verify the model and chat offline.'
                  : offline?.ready ? 'Offline model saved. Load it to chat on this device.'
                  : saved ? 'Model files are saved. Load them to chat.' : 'Set up local AI');
  const action = removing ? 'Removing…' : loading ? 'Cancel download' : ready ? 'Unload model'
    : waiting ? 'Checking…' : blocked && gpu ? 'Check WebGPU'
      : damaged ? 'Repair download' : offline?.runtimeDamaged ? 'Repair runtime' : partial ? 'Resume download'
        : offline?.ready ? 'Load offline model' : saved ? 'Load saved model'
          : error ? 'Try model again' : 'Download model';
  const compatible = blocked || (gpu
    ? device?.standard.ok && 'Hardware WebGPU detected · ' + (device.shaderF16 ? '16' : '32') + '-bit shaders.'
    : kind === 'cpu' ? model.speed : 'Runs on the processor.');
  const details = [
    model.name + ' · about ' + model.downloadMB + ' MB.',
    compatible !== title && compatible,
    !noSpace && storageMessage(model, plan, {
      cached: saved && !damaged,
      showEstimate: !offline?.storageBlocked && !['quota', 'storage', 'cache'].includes(error?.code),
    }),
    partial && offline.download.present + ' of ' + offline.download.expected + ' files saved.',
    device?.warnings?.find(text => text.startsWith('Data saver')) && !saved && 'Data saver is on.',
    state.settingsWarning,
  ].filter(Boolean).join(' ');
  return { name, label, title, action, details, plan, loading, ready, canRemove, blocked, damaged,
    disabled: Boolean(removing || waiting || (!loading && !ready && !blocked && (offline?.storageBlocked || noSpace || needsNetwork)) ||
      (blocked && !gpu)),
    canUseLite: Boolean(kind !== 'lite' && (blocked || noSpace || error) && device?.lite?.ok !== false),
    canUseCpu: Boolean(gpu && device?.cpu?.ok && !loading && !ready && !removing &&
      (blocked || error) && !noSpace && !offline?.storageBlocked),
    canAutoLoad: Boolean(!state.unloaded && offline?.ready && !warning && !damaged && !error && !removing && !loading),
    speed: speedLabel(lastStatsFor(state.stats, kind)),
  };
}

export function createLocalModel({ models = engines, detect = detectDevice, estimate = quota, events = globalThis.window } = {}) {
  let state = { kind: preferred(), status: 'idle', online: isOnline(), offline: null, checking: true,
    progress: 0, settings: readLocalSettings(), stats: readStats() };
  const listeners = new Set();
  let engine;
  let operation;
  let refreshId = 0;
  let pendingCheck;
  let idleTimer;
  let removeTimer;
  let channel;
  const snapshot = () => state;
  function update(changes) {
    state = { ...state, ...changes };
    for (const listener of listeners) listener();
  }

  function scheduleUnload() {
    clearTimeout(idleTimer);
    if (!engine?.modelId || engine.busy || (listeners.size && globalThis.document?.visibilityState !== 'hidden')) return;
    idleTimer = setTimeout(() => {
      if (engine?.modelId && !engine.busy) unload('Local model unloaded to free memory. Your files stay.', false);
    }, IDLE_MS);
  }

  async function inspect(kind, report) {
    const [device, storage] = await Promise.all([report ?? detect({ probeGPU: kind === 'gpu' }), estimate()]);
    const offline = await models[kind].check(device);
    return { device, storage, offline };
  }

  async function refresh({ force = false, changed = false } = {}) {
    if (state.removing || operation) return;
    // Both chat surfaces can mount in the same tick. A Cache.match on
    // WebKit can materialize the entire file, even for a status check.
    if (!force && !changed && pendingCheck?.id === refreshId) return pendingCheck.promise;
    const kind = state.kind;
    const id = ++refreshId;
    update({ checking: true, online: isOnline(), ...(force && { offline: null, message: '', error: null, status: 'idle' }) });
    const promise = inspect(kind).then(next => {
      if (id === refreshId) update({ ...next, checking: false });
    }, () => {
      if (id === refreshId) update({ checking: false, offline: { storageBlocked: true } });
    }).finally(() => {
      if (pendingCheck?.id === id) pendingCheck = undefined;
    });
    pendingCheck = { id, promise };
    return promise;
  }

  // Cache.match and Cache.keys cannot be aborted. WebKit reports an error
  // outside the promise if navigation tears down a page during either call.
  // Only start background inspection after the page has shown a frame.
  // Explicit selections, downloads and repairs continue to check immediately.
  function refreshAfterPaint() {
    const id = refreshId;
    let frame;
    const cancel = () => events.cancelAnimationFrame(frame);
    const schedule = () => {
      cancel();
      frame = events.requestAnimationFrame(() => {
        frame = events.requestAnimationFrame(() => {
          if (id === refreshId) void refresh();
        });
      });
    };
    if (events.document.readyState === 'complete') schedule();
    events.addEventListener('pageshow', schedule);
    events.addEventListener('pagehide', cancel);
    return () => {
      cancel();
      events.removeEventListener('pageshow', schedule);
      events.removeEventListener('pagehide', cancel);
    };
  }

  function unload(message = 'Local model unloaded. Saved files stay on this device.', explicit = true) {
    if (state.removing) return;
    ++refreshId;
    clearTimeout(idleTimer);
    clearTimeout(removeTimer);
    operation?.abort();
    operation = undefined;
    engine?.unload();
    engine = undefined;
    update({ status: 'idle', unloaded: explicit, progress: 0, message, error: null, armed: false });
  }

  function select(kind, persist = true) {
    if (!Object.hasOwn(models, kind) || state.removing || state.kind === kind) return;
    unload('', false);
    let settingsWarning = '';
    if (persist) {
      try { globalThis.localStorage.setItem(PREFERENCE, JSON.stringify(kind)); }
      catch { settingsWarning = 'This model choice applies only to the current visit.'; }
    }
    update({ kind, offline: null, device: null, checking: true, settingsWarning });
    return refresh();
  }

  function configure(choice) {
    const settings = normalizeSettings({ ...state.settings, ...choice });
    const saved = writeLocalSettings(settings);
    update({ settings, settingsWarning: saved ? '' : 'These reply settings apply only to the current visit.' });
  }

  async function choose() {
    if (operation || state.removing || engine?.busy) return;
    const id = ++refreshId;
    const device = await detect();
    // Never choose a new half-gigabyte CPU download automatically.
    const [lite, gpu, cpu, storage] = await Promise.all([
      models.lite.check(device), models.gpu.check(device), device.cpu?.ok && models.cpu?.check(device), estimate(),
    ]);
    if (id !== refreshId || operation || engine?.busy) return;
    const plan = storagePlan(LOCAL_MODELS.gpu, { ...storage, savedBytes: gpu.validBytes, cached: gpu.modelCached });
    const report = { ...device, standard: { ...device.standard, ok: device.standard.ok && plan.ok && (isOnline() || gpu.ready) } };
    const usable = status => isOnline() ? status?.modelCached : status?.ready;
    const recommended = recommendModel(report, { liteCached: usable(lite), standardCached: usable(gpu), cpuCached: usable(cpu) });
    if (state.kind !== recommended.id) await select(recommended.id);
    else update({ checking: false, device, storage, offline: { lite, gpu, cpu }[state.kind] });
  }

  async function load({ signal, cachedOnly = false } = {}) {
    if (signal?.aborted) throw abort();
    if (engine?.modelId) return engine.modelId;
    if (operation || state.removing) throw new TurboAIError('busy', 'The model is busy. Wait for this operation or cancel it.');
    const { kind } = state;
    const entry = models[kind];
    const repair = modelPresentation(state).damaged;
    let recheck = true;
    const job = new AbortController();
    const cancel = () => job.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    operation = job;
    ++refreshId;
    clearTimeout(removeTimer);
    update({ status: 'loading', armed: false, progress: 0, error: null, message: 'Checking this device…', checking: false });
    try {
      const info = await inspect(kind);
      job.signal.throwIfAborted();
      const { offline, device } = info;
      update(info);
      const support = kind === 'gpu' ? device.standard : device[kind];
      if (!support.ok) throw new TurboAIError(support.code || 'wasm', support.reason);
      if (offline.storageBlocked) throw new TurboAIError('cache', 'Allow site storage to keep this model.');
      const broken = repair || Boolean(offline.cacheHealth?.damagedCount);
      if ((cachedOnly || !isOnline()) && (!offline.ready || broken)) {
        throw new TurboAIError('offline-model', 'Reconnect to finish saving this model.');
      }
      const plan = storagePlan(LOCAL_MODELS[kind], { ...info.storage, savedBytes: offline.validBytes, cached: offline.modelCached && !broken });
      if (!plan.ok) throw new TurboAIError('quota', storageMessage(LOCAL_MODELS[kind], plan));
      return await withCacheLock(kind, async () => {
        job.signal.throwIfAborted();
        if (broken) {
          update({ message: 'Checking and repairing damaged files…' });
          await entry.repair(offline);
          job.signal.throwIfAborted();
        }
        const instance = entry.create({
          onProgress(report) {
            if (operation !== job) return;
            update({ progress: Math.max(state.progress, report.fraction || 0), message: report.text });
          },
          onStats(stats) {
            if (engine !== instance) return;
            const records = mergeStats(state.stats, { model: kind, stats });
            writeStats(records);
            update({ stats: records });
          },
          onCrash() {
            if (engine !== instance) return;
            update({ status: 'error', error: new TurboAIError('worker', 'The background worker stopped. Reload the model to retry.') });
          },
        });
        engine = instance;
        const id = await instance.load({ signal: job.signal, cachedOnly, variant: offline.variant });
        job.signal.throwIfAborted();
        // The preflight checked all saved files and the worker verified
        // their hashes. Only transfers and repairs can add new files.
        recheck = !offline.ready || broken;
        update({ status: 'ready', unloaded: false, progress: 1, message: '', error: null });
        scheduleUnload();
        return id;
      });
    } catch (error) {
      if (operation === job) {
        engine?.unload();
        engine = undefined;
        const stopped = job.signal.aborted || error.name === 'AbortError';
        update({ status: stopped ? 'idle' : 'error', progress: 0, message: stopped ? 'Loading stopped. Completed files stay saved.' : '',
          error: stopped ? null : error instanceof TurboAIError ? error : new TurboAIError('load', 'Could not load the model. Check site storage and try again.') });
      }
      throw job.signal.aborted ? abort() : state.error ?? error;
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (operation === job) {
        operation = undefined;
        if (recheck) {
          void refresh();
          channel?.postMessage(kind);
        }
      }
    }
  }

  async function toggle() {
    if (state.removing) return;
    if (state.status === 'loading' || state.status === 'ready') {
      const interrupted = state.status === 'loading';
      unload(interrupted ? 'Loading stopped. Completed files stay saved.' : undefined);
      if (interrupted || state.checking || !state.offline?.ready) await refresh();
      return;
    }
    const ui = modelPresentation(state);
    if (ui.blocked) return refresh({ force: true });
    if (!ui.disabled) return load().catch(() => null);
  }

  async function stream(messages, options = {}) {
    if (!engine?.modelId && modelPresentation(state).canAutoLoad) await load({ signal: options.signal, cachedOnly: true });
    const active = engine;
    if (!active?.modelId) throw new TurboAIError('not-loaded', 'This question needs the on-device model. Load it below to continue.');
    clearTimeout(idleTimer);
    try {
      return await active.stream(messages, { ...options, settings: state.settings });
    } catch (error) {
      if (engine === active && !active.modelId) {
        const stopped = error.name === 'AbortError';
        update({ status: stopped ? 'idle' : 'error', message: stopped ? 'Reply stopped. Saved files stay on this device.' : '',
          progress: 0, error: stopped ? null : error });
        if (!stopped || !state.offline?.ready) void refresh();
      }
      throw error;
    } finally { scheduleUnload(); }
  }

  async function remove() {
    if (!modelPresentation(state).canRemove || engine?.busy) return;
    clearTimeout(removeTimer);
    if (!state.armed) {
      update({ armed: true });
      removeTimer = setTimeout(() => update({ armed: false }), 10000);
      return;
    }
    const { kind } = state;
    unload('');
    update({ removing: true });
    try {
      const removed = await withCacheLock(kind, () => models[kind].remove());
      update({ removing: false, offline: null, message: removed ? 'Downloaded model removed from this browser.' : 'No saved model files were found in this browser.' });
    } catch (error) {
      update({ removing: false, status: 'error', offline: { modelPartial: true },
        error: new TurboAIError('remove', error.code === 'busy' ? error.message : 'Could not remove all model files. Check browser storage and try again.') });
    }
    channel?.postMessage(kind);
    await refresh();
  }

  function storageChanged({ key }) {
    if (key === LOCAL_AI_SETTINGS_KEY || !key) update({ settings: readLocalSettings(), settingsWarning: '' });
    if (key === LOCAL_AI_STATS_KEY || !key) update({ stats: readStats() });
    if ((key === PREFERENCE || !key) && !operation && !engine?.modelId) void select(preferred(), false);
  }
  function observe() {
    const ctrl = new AbortController();
    const options = { signal: ctrl.signal };
    events?.addEventListener('storage', storageChanged, options);
    const connectivityChanged = () => update({ online: isOnline() });
    events?.addEventListener('online', connectivityChanged, options);
    events?.addEventListener('offline', connectivityChanged, options);
    events?.addEventListener(SHELL_UPDATED, async () => {
      // Let an existing check finish before deciding whether it saw the old
      // runtime. Never start an extra weight read or preempt the first paint.
      if (pendingCheck) await pendingCheck.promise;
      if (!ctrl.signal.aborted && state.offline?.modelCached && !state.offline.ready) void refresh();
    }, options);
    globalThis.document?.addEventListener('visibilitychange', scheduleUnload, options);
    if (events?.BroadcastChannel) {
      channel = new events.BroadcastChannel('orbit.model.state');
      channel.onmessage = event => { if (event.data === state.kind) void refresh({ changed: true }); };
    }
    return () => {
      ctrl.abort();
      channel?.close();
      channel = undefined;
    };
  }
  let stopObserving;
  function subscribe(listener) {
    if (!listeners.size) {
      stopObserving = observe();
      if (!state.settingsWarning) {
        const kind = preferred();
        if (state.kind !== kind && !operation && !engine?.modelId) void select(kind, false);
        update({ settings: readLocalSettings(), stats: readStats() });
      }
    }
    listeners.add(listener);
    scheduleUnload();
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        stopObserving();
        scheduleUnload();
      }
    };
  }
  return { snapshot, subscribe, refresh, refreshAfterPaint, select, choose, configure, load, toggle, unload, stream, remove };
}

export const localModel = createLocalModel();
