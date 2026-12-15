/**
 * Promise-based RPC to the compute worker. Calls are queued by the worker
 * (it is single-threaded), so results return in order.
 */
let worker = null;
let nextId = 1;
let generation = 0; // bumps whenever a new worker is created (its caches are empty)
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./compute.worker.js', import.meta.url), { type: 'module' });
  generation += 1;
  worker.onmessage = (e) => {
    const { id, ok, result, error, ms } = e.data;
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (ok) p.resolve({ result, ms });
    else p.reject(new Error(error));
  };
  worker.onerror = (e) => {
    const err = new Error(e.message || 'Compute worker crashed (possibly out of memory).');
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    worker.terminate();
    worker = null;
    generation += 1; // caches are gone; callers compare generations to detect this
  };
  return worker;
}

/** Run an op in the worker. Resolves to the op's result. */
export async function compute(op, args) {
  const w = getWorker();
  const id = nextId++;
  const promise = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  w.postMessage({ id, op, args });
  const { result } = await promise;
  return result;
}

/** Identifier of the current worker instance; changes after a crash/restart. */
export function workerGeneration() {
  return generation;
}
