import type { WorkerJob, WorkerPool, WorkerResponse } from '../contracts/workers.ts';

interface Job {
  readonly id: number;
  readonly request: WorkerJob<unknown>;
  resolve(value: unknown): void;
  reject(error: Error): void;
}

interface Slot {
  readonly worker: Worker;
  readonly script: string;
  job: Job | undefined;
}

export function createWorkerPool(concurrency: number) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError('Worker concurrency must be a positive safe integer');
  }

  const queued: Job[] = [];
  const slots: Slot[] = [];
  let nextId = 0;
  let disposed = false;

  function release(slot: Slot) {
    slot.worker.terminate();
    const index = slots.indexOf(slot);
    if (index >= 0) slots.splice(index, 1);
  }

  function fail(slot: Slot, error: Error) {
    slot.job?.reject(error);
    slot.job = undefined;
    release(slot);
    drain();
  }

  function spawn(script: string): Slot {
    const worker = new Worker(script, { type: 'module' });
    const slot: Slot = { script, worker, job: undefined };
    worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      const job = slot.job;
      const reply = event.data;
      if (!job || !reply || reply.id !== job.id || typeof reply.ok !== 'boolean') {
        fail(slot, new Error('Worker sent an invalid job response'));
        return;
      }
      slot.job = undefined;
      if (reply.ok) job.resolve(reply.value);
      else job.reject(new Error(reply.message));
      drain();
    });
    worker.addEventListener('error', (event) => fail(slot, new Error(event.message || 'Worker failed')));
    worker.addEventListener('messageerror', () => fail(slot, new Error('Worker response could not be decoded')));
    slots.push(slot);
    return slot;
  }

  function drain() {
    while (!disposed && queued.length) {
      const next = queued[0]!;
      const script = next.request.script.href;
      let slot = slots.find((entry) => entry.script === script && !entry.job);
      if (!slot && slots.length === concurrency) {
        const idle = slots.find((entry) => !entry.job);
        if (!idle) return;
        release(idle);
      }
      queued.shift();
      try {
        slot ??= spawn(script);
        slot.job = next;
        slot.worker.postMessage({ id: next.id, payload: next.request.payload }, [...(next.request.transfer ?? [])]);
      } catch (error) {
        if (slot) slot.job = undefined;
        next.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  const workers: WorkerPool = {
    get queued() { return queued.length; },
    submit<Input, Output>(request: WorkerJob<Input>): Promise<Output> {
      if (disposed) return Promise.reject(new Error('Worker pool is disposed'));
      if (typeof Worker === 'undefined') return Promise.reject(new Error('Web Workers are unavailable'));
      return new Promise<Output>((resolve, reject) => {
        queued.push({ id: ++nextId, request, resolve: (value) => resolve(value as Output), reject });
        drain();
      });
    },
  };
  return {
    workers,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const job of queued) job.reject(new Error('Worker pool is disposed'));
      for (const slot of slots) {
        slot.job?.reject(new Error('Worker pool is disposed'));
        slot.job = undefined;
        slot.worker.terminate();
      }
      queued.length = 0;
      slots.length = 0;
    },
  };
}
