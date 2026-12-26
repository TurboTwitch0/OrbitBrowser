import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { classifyDevice } from '../src/local-ai.js';
import { createLocalModel } from '../src/local-model.js';
import { SHELL_UPDATED } from '../src/offline-shell.js';

function chat(t, readyState = 'complete', inspect = async () => ({ modelCached: false })) {
  const events = new EventTarget();
  const frames = new Map();
  let nextFrame = 0;
  events.document = { readyState };
  events.requestAnimationFrame = callback => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  };
  events.cancelAnimationFrame = id => frames.delete(id);
  const paint = async () => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(callback => callback());
    await turn();
  };
  const reads = [];
  const engine = name => ({ check: async () => { reads.push(name); return inspect(); } });
  const model = createLocalModel({
    events, models: { lite: engine('lite'), cpu: engine('cpu') },
    detect: async () => classifyDevice(), estimate: async () => ({}),
  });
  const unsubscribe = model.subscribe(() => {});
  t.after(() => { unsubscribe(); model.unload(); });
  return { events, paint, reads, model, frames, emit: event => events.dispatchEvent(new Event(event)) };
}

test('a rapid reload or unmount before the first visible chat frame starts no model reads', async t => {
  const { model, paint, emit, reads, frames } = chat(t, 'loading');
  const close = model.refreshAfterPaint();
  emit(SHELL_UPDATED);
  await paint();
  assert.equal(frames.size, 0);
  emit('pageshow');
  await paint();
  emit('pagehide');
  await paint();
  assert.deepEqual(reads, []);
  assert.equal(frames.size, 0);
  emit('pageshow');
  await paint();
  close();
  emit('pageshow');
  await paint();
  await paint();
  assert.deepEqual(reads, []);
});

test('returning to a page before its first inspection checks the saved model once across both views', async t => {
  const { model, paint, reads, emit } = chat(t);
  t.after(model.refreshAfterPaint());
  t.after(model.refreshAfterPaint());
  emit('pagehide');
  emit('pageshow');
  await paint();
  assert.deepEqual(reads, []);
  await paint();
  assert.deepEqual(reads, ['lite']);
  assert.equal(model.snapshot().checking, false);
});

test('an explicit model change runs immediately and replaces the queued background read', async t => {
  const { model, paint, reads } = chat(t);
  t.after(model.refreshAfterPaint());
  await model.select('cpu', false);
  assert.deepEqual(reads, ['cpu']);
  await paint();
  await paint();
  assert.deepEqual(reads, ['cpu']);
  assert.equal(model.snapshot().kind, 'cpu');
});

test('an installed worker update waits for an in-flight inspection and rechecks an incomplete runtime', async t => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  let count = 0;
  const { model, emit, reads } = chat(t, 'complete', async () =>
    ++count === 1 ? pending : { modelCached: true, ready: true });
  const checking = model.refresh();
  await turn();
  emit(SHELL_UPDATED);
  await turn();
  assert.deepEqual(reads, ['lite']);
  resolve({ modelCached: true, ready: false });
  await checking;
  await turn();
  assert.deepEqual(reads, ['lite', 'lite']);
  assert.equal(model.snapshot().offline.ready, true);
  emit(SHELL_UPDATED);
  await turn();
  assert.equal(reads.length, 2);
});
