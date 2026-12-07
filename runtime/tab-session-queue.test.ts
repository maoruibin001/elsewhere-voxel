import assert from 'node:assert/strict';
import test from 'node:test';
import { createTabSessionQueue, type BroadcastChannelLike, type PeerDisconnectScope } from './tab-session-queue.ts';

function createMemoryBus() {
  const listeners = new Map<string, Set<(event: { data: unknown }) => void>>();
  return (name: string): BroadcastChannelLike => {
    let bucket = listeners.get(name);
    if (!bucket) {
      bucket = new Set();
      listeners.set(name, bucket);
    }
    const localListeners = new Set<(event: { data: unknown }) => void>();
    return {
      postMessage(data: unknown) {
        for (const fn of [...bucket!]) {
          if (!localListeners.has(fn)) fn({ data });
        }
      },
      addEventListener(_type, listener) {
        localListeners.add(listener);
        bucket!.add(listener);
      },
      removeEventListener(_type, listener) {
        localListeners.delete(listener);
        bucket!.delete(listener);
      },
      close() {
        for (const fn of localListeners) bucket!.delete(fn);
        localListeners.clear();
      },
    };
  };
}

test('tab session queue tracks active/queued peers equally, supports disconnect-others/self/all, and releases on dispose', () => {
  const bus = createMemoryBus();
  let clock = 1000;
  const now = () => clock;
  const disconnectedA: PeerDisconnectScope[] = [];
  const disconnectedB: PeerDisconnectScope[] = [];

  const tabA = createTabSessionQueue({
    slot: 'prairie',
    tabId: 'tab-a',
    channelFactory: bus,
    now,
    heartbeatMs: 60_000,
    onDisconnectRequested: ({ scope }) => {
      disconnectedA.push(scope);
      tabA.setStatus('disconnected');
    },
  });
  tabA.setStatus('active');

  clock = 2000;
  const tabB = createTabSessionQueue({
    slot: 'prairie',
    tabId: 'tab-b',
    channelFactory: bus,
    now,
    heartbeatMs: 60_000,
    onDisconnectRequested: ({ scope }) => {
      disconnectedB.push(scope);
      tabB.setStatus('disconnected');
    },
  });

  // Both tabs see each other in FIFO order.
  assert.deepEqual(tabA.listPeers().map(p => `${p.tabId}:${p.status}`), ['tab-a:active', 'tab-b:queued']);
  assert.deepEqual(tabB.listPeers().map(p => `${p.tabId}:${p.status}`), ['tab-a:active', 'tab-b:queued']);

  // Equal peer control: queued tabB disconnects other tabs (tabA).
  tabB.disconnectOthers();
  assert.deepEqual(disconnectedA, ['others']);
  assert.deepEqual(disconnectedB, []);
  tabB.setStatus('active');
  assert.deepEqual(tabB.listPeers().map(p => `${p.tabId}:${p.status}`), ['tab-a:disconnected', 'tab-b:active']);

  // Any tab can disconnect all tabs.
  tabA.disconnectAll();
  assert.deepEqual(disconnectedA, ['others', 'all']);
  assert.deepEqual(disconnectedB, ['all']);

  // Disposing tabA notifies tabB immediately (simulating unload).
  tabA.dispose();
  assert.deepEqual(tabB.listPeers().map(p => p.tabId), ['tab-b']);
  tabB.dispose();
});
