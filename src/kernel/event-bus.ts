import type { EventBus, EventToken } from '../contracts/kernel.ts';

interface Listener {
  active: boolean;
  deliver(payload: unknown): void;
}

const EVENT_CAPACITY = 4096;

export function createEventBus() {
  const listeners = new Map<string, Listener[]>();
  let tokens = new Array<string | undefined>(EVENT_CAPACITY);
  let payloads = new Array<unknown>(EVENT_CAPACITY);
  let spareTokens = new Array<string | undefined>(EVENT_CAPACITY);
  let sparePayloads = new Array<unknown>(EVENT_CAPACITY);
  let size = 0;
  let disposed = false;

  const bus: EventBus = {
    on<T>(token: EventToken<T>, listener: (payload: T) => void) {
      if (disposed) throw new Error('Event bus is disposed');
      const slot = { active: true, deliver: (payload: unknown) => listener(payload as T) };
      let list = listeners.get(token.id);
      if (!list) {
        list = [];
        listeners.set(token.id, list);
      }
      list.push(slot);
      return () => { slot.active = false; };
    },
    emit<T>(token: EventToken<T>, payload: T) {
      if (disposed) throw new Error('Event bus is disposed');
      if (size === EVENT_CAPACITY) throw new Error('Fixed phase event queue is full');
      tokens[size] = token.id;
      payloads[size] = payload;
      size++;
    },
  };

  return {
    bus,
    flush() {
      if (size === 0) return;
      const batchSize = size;
      const batchTokens = tokens;
      const batchPayloads = payloads;
      tokens = spareTokens;
      payloads = sparePayloads;
      spareTokens = batchTokens;
      sparePayloads = batchPayloads;
      size = 0;

      for (let index = 0; index < batchSize; index++) {
        const id = batchTokens[index]!;
        const payload = batchPayloads[index];
        batchTokens[index] = undefined;
        batchPayloads[index] = undefined;
        const list = listeners.get(id);
        if (!list) continue;
        const count = list.length;
        for (let listener = 0; listener < count; listener++) {
          const slot = list[listener]!;
          if (slot.active) slot.deliver(payload);
        }
      }
    },
    dispose() {
      disposed = true;
      listeners.clear();
      tokens.fill(undefined);
      payloads.fill(undefined);
      spareTokens.fill(undefined);
      sparePayloads.fill(undefined);
      size = 0;
    },
  };
}
