import { prepareRuntime } from './turbo-lite.js';
import { fold } from './match.js';
import { passages } from './passages.js';

import { semanticModel as config, expectedMeaningFiles } from './meaning-files.js';
import { inspectModelFiles, repairModelFiles } from './model-cache.js';
import { removeModelCaches } from './turbo-ai.js';
import { quota, withCacheLock } from './local-model.js';
import { meaningModel, storageMessage, storagePlan, supportsCpuRuntime } from './local-ai.js';

export async function meaningStatus() {
  try {
    if (!globalThis.caches || !globalThis.crypto?.subtle) throw new Error('Storage unavailable');
    const files = expectedMeaningFiles();
    const [inspection, storage] = await Promise.all([inspectModelFiles(files, { full: true }), quota()]);
    const plan = storagePlan(meaningModel, { ...storage, savedBytes: inspection.validBytes, cached: inspection.complete });
    const hasFiles = inspection.entries.length > 0 || await caches.has(config.cacheName)
      && (await (await caches.open(config.cacheName)).keys()).length > 0;
    return { complete: inspection.complete, partial: hasFiles && !inspection.complete, hasFiles,
      damaged: inspection.health.damagedCount > 0, present: inspection.present, expected: files.length, plan };
  } catch { return { blocked: true, complete: false }; }
}

export { meaningKey } from './semantic.js';

// Don't teach the embedding that words like "find" are the subject of the
// search. Leave substantive questions intact, including negation and units.
export function meaningQuery(question) {
  const plain = fold(question).replace(/[?!.]+$/, '');
  return plain.replace(/^(?:(?:please )?(?:find|locate|show(?: me)?|tell me|look for|search(?: for)?) |(?:what|where) (?:did i|have i) (?:write|put|save|mention) |what (?:do|does|did) (?:my |the )?(?:(?:notes?|pages?|tabs?) )?(?:say |mention )?about |what about )/, '')
    .replace(/^(?:about|for) /, '').replace(/ (?:in|from|on)(?: my| the)?(?: notes?| pages?| tabs?)?$/, '').trim() || plain;
}

// Keep an equal opportunity for shorter notes and later tabs. Limit the
// transformer workload regardless of page length or the number of open tabs.
export function candidatesFor(docs, lexical) {
  const candidates = [];
  const seen = new Set();
  function add(row) {
    const key = fold(row.quote);
    if (seen.has(key) || row.quote.length < 8 || candidates.length >= 48) return;
    seen.add(key);
    candidates.push(row);
  }
  lexical.forEach(add);
  const entries = docs.slice(0, 40).map(doc => ({ doc, lines: passages(doc.text, 80) }));
  for (let index = 0; index < 80 && candidates.length < 48; index++) {
    for (const { doc, lines } of entries) {
      const quote = lines[index];
      if (quote && quote.split(/\s+/).length >= 4) add({ doc, quote, index });
    }
  }
  return candidates;
}

export function combineMatches(candidates, scores, lexical) {
  if (!Array.isArray(scores) || candidates.length !== scores.length || !scores.every(Number.isFinite)) return lexical;
  const ranked = candidates.map((row, i) => {
    const priority = lexical.indexOf(row);
    const similarity = scores[i];
    return { ...row, semantic: priority === -1, similarity, weighted: similarity + (priority === -1 ? 0 : .19 / (priority + 1)) };
  }).sort((a, b) => b.weighted - a.weighted);
  // A single clear winner can be useful even if its absolute score is modest.
  // Require stronger evidence for ties or a small set without distractors.
  const best = ranked[0]?.similarity || 0;
  if (!lexical.length && ranked.length >= 4 && best >= .27 && best - ranked[1].similarity >= .1) return ranked.slice(0, 1);
  const minimum = Math.max(.34, best - .11);
  return ranked.filter(row => !row.semantic || row.similarity >= minimum).slice(0, 4);
}

export function createMatcher(onProgress) {
  let worker;
  let sequence = 0;
  let operation;
  let idle;
  let loaded = false;
  function finish(error, value) {
    if (!operation) return;
    const job = operation;
    operation = null;
    clearTimeout(job.timer);
    job.signal?.removeEventListener('abort', stop);
    if (error) job.reject(error);
    else job.resolve(value);
  }
  function unload(error) {
    clearTimeout(idle);
    worker?.terminate();
    loaded = false;
    worker = null;
    finish(error || new DOMException('Canceled', 'AbortError'));
  }
  function stop() { unload(); }
  function request(kind, value, signal) {
    signal?.throwIfAborted();
    if (operation) throw new Error('The matching model is busy.');
    clearTimeout(idle);
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => unload(new Error('Matching timed out.')), kind === 'load' ? 120000 : 20000);
      operation = { id, resolve, reject, timer, signal };
      signal?.addEventListener('abort', stop, { once: true });
      try { worker.postMessage({ id, kind, value }); }
      catch (error) { unload(error); }
    });
  }
  function checkRuntime() {
    if (typeof Worker !== 'function' || !supportsCpuRuntime()) {
      throw new Error('Semantic search needs WebAssembly SIMD and background workers. Keyword search is still available.');
    }
  }

  async function load(signal, cachedOnly = true) {
    if (loaded) return;
    checkRuntime();
    if (!cachedOnly) await prepareRuntime();
    signal?.throwIfAborted();
    if (operation) throw new Error('The matching model is busy.');
    const next = new Worker(new URL('./turbo-lite.worker.js', import.meta.url), { type: 'module', name: 'orbit-meaning' });
    worker = next;
    next.onmessage = ({ data: { id, kind, value } }) => {
      if (worker !== next || operation?.id !== id) return;
      if (kind === 'progress') return onProgress(value.progress);
      if (kind === 'error') return unload(Object.assign(new Error(value.message), { code: value.code }));
      if (kind === 'done') loaded = true;
      finish(null, value);
      idle = setTimeout(stop, 180000);
    };
    next.onerror = next.onmessageerror = () => {
      if (next === worker) unload(new Error('The matching model could not start.'));
    };
    await request('load', { ...config, cachedOnly }, signal);
  }

  return {
    stop,
    async enable(signal, { cachedOnly = false } = {}) {
      return withCacheLock('meaning', async () => {
        signal?.throwIfAborted();
        checkRuntime();
        const status = await meaningStatus();
        signal?.throwIfAborted();
        if (status.blocked) throw new Error('Allow site storage before enabling semantic search.');
        if (cachedOnly && !status.complete) throw new Error('The search model needs a connection to finish setup.');
        if (!status.plan.ok) throw new Error(storageMessage(meaningModel, status.plan));
        if (status.damaged) await repairModelFiles(expectedMeaningFiles());
        signal?.throwIfAborted();
        await load(signal, cachedOnly);
      });
    },
    async rank(docs, question, lexical, signal) {
      const candidates = candidatesFor(docs, lexical);
      if (!candidates.length || !question.trim()) return lexical;
      await load(signal);
      const scores = await request('match', {
        question: meaningQuery(question).slice(0, 480), texts: candidates.map(row => row.quote.slice(0, 390)),
      }, signal);
      return combineMatches(candidates, scores, lexical);
    },
    async remove() {
      stop();
      await withCacheLock('meaning', () => removeModelCaches([config.cacheName]));
    },
  };
}
