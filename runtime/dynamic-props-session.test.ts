import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrowserWorldState, DynamicPropsArchive, StoredStructure } from '../src/contracts/services/world.ts';
import { createDynamicPropsPersistenceCoordinator, type DynamicPropsHandoffStorage } from './dynamic-props-session.ts';

function makeCrate(id: `structure-${number}` = 'structure-2'): StoredStructure {
  return {
    id,
    houseUndoDepth: 0,
    name: '小木箱',
    mobility: 'pushable',
    massKg: 18,
    ops: [{ type: 'fillBox', aabb: { min: [-2, 0, -2], max: [2, 4, 2] }, materialId: 'wood' }],
  };
}

function makeState(revision: number, structures: readonly StoredStructure[] = [makeCrate('structure-1')]): BrowserWorldState {
  return {
    schemaVersion: 1,
    revision,
    houses: [],
    lastHouseId: null,
    undo: [],
    ...(structures.length ? { structureState: { schemaVersion: 1, structures } } : {}),
  };
}

function makeArchive(worldRevision: number, z: number, crate: StoredStructure = makeCrate('structure-1')): DynamicPropsArchive {
  return {
    schemaVersion: 1,
    worldRevision,
    props: [{
      id: crate.id,
      opsKey: JSON.stringify(crate.ops),
      position: [0.25, 0.5, z],
      rotation: [0, 0, 0, 1],
    }],
  };
}

function createMemoryStorage(): DynamicPropsHandoffStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); },
  };
}

test('dynamic-props coordinator blocks writes after lease loss (STALE_WRITER), close (STORE_CLOSED), cancel, or slot switch', async () => {
  const storage = createMemoryStorage();
  const coordinator = createDynamicPropsPersistenceCoordinator(storage);
  const writtenBySlot = new Map<string, DynamicPropsArchive[]>();

  let activeSlot = 'slot-A';
  let activeEpoch = 1;
  let running = true;

  // 1. Normal write succeeds on active slot and never writes sync handoff during gameplay
  let markedSaved = 0;
  const storeA = {
    state: makeState(1),
    async saveSettledDynamicProps(archive: DynamicPropsArchive) {
      const list = writtenBySlot.get('slot-A') ?? [];
      list.push(archive);
      writtenBySlot.set('slot-A', list);
      return { ok: true as const };
    },
  };
  const sceneA = {
    snapshotDynamicProps: (rev: number) => makeArchive(rev, 1.25),
    markDynamicPropsSaved: () => { markedSaved++; },
  };
  const okRes = await coordinator.save({
    store: storeA,
    scene: sceneA,
    slot: 'slot-A',
    writerEpoch: 1,
    isCurrent: () => running && activeSlot === 'slot-A' && activeEpoch === 1,
  });
  assert.equal(okRes.saved, true);
  assert.equal(markedSaved, 1);
  assert.equal(writtenBySlot.get('slot-A')?.length, 1);
  assert.equal(storage.map.size, 0, 'normal gameplay save must stay on async IndexedDB path only');

  // 2. Queued save from slot-A is cancelled when switching to slot-B
  let releaseBlocker!: () => void;
  const blocker = new Promise<void>(resolve => { releaseBlocker = resolve; });
  const slowStoreA = {
    state: makeState(1),
    async saveSettledDynamicProps(archive: DynamicPropsArchive) {
      await blocker;
      const list = writtenBySlot.get('slot-A-slow') ?? [];
      list.push(archive);
      writtenBySlot.set('slot-A-slow', list);
      return { ok: true as const };
    },
  };
  const firstPending = coordinator.save({
    store: slowStoreA,
    scene: sceneA,
    slot: 'slot-A',
    writerEpoch: 1,
    isCurrent: () => running && activeSlot === 'slot-A' && activeEpoch === 1,
  });
  const secondQueued = coordinator.save({
    store: {
      state: makeState(1),
      async saveSettledDynamicProps(archive: DynamicPropsArchive) {
        const list = writtenBySlot.get('slot-B') ?? [];
        list.push(archive);
        writtenBySlot.set('slot-B', list);
        return { ok: true as const };
      },
    },
    scene: sceneA,
    slot: 'slot-A',
    writerEpoch: 1,
    isCurrent: () => running && activeSlot === 'slot-A' && activeEpoch === 1,
  });

  activeSlot = 'slot-B';
  coordinator.invalidate();
  releaseBlocker();

  await firstPending;
  const secondRes = await secondQueued;
  assert.equal(secondRes.saved, false);
  assert.equal(secondRes.reason, 'INVALIDATED');
  assert.equal(writtenBySlot.get('slot-B'), undefined, 'old slot-A crate pose must never be written into slot-B');

  // 3. Lease loss (STALE_WRITER) returns saved: false and does not mark saved
  const staleLeaseStore = {
    state: makeState(1),
    async saveSettledDynamicProps() {
      return { ok: false as const, reason: 'STALE_WRITER', message: '世界已由另一个会话接管。请重新打开。' };
    },
  };
  const leaseRes = await coordinator.save({
    store: staleLeaseStore,
    scene: sceneA,
    slot: 'slot-B',
    writerEpoch: 1,
    isCurrent: () => running && activeSlot === 'slot-B',
  });
  assert.equal(leaseRes.saved, false);
  assert.equal(leaseRes.reason, 'STALE_WRITER');
  assert.equal(markedSaved, 1);

  // 4. Page close (running = false) rejects writes immediately
  running = false;
  const closeRes = await coordinator.save({
    store: storeA,
    scene: sceneA,
    slot: 'slot-B',
    writerEpoch: 1,
    isCurrent: () => running,
  });
  assert.equal(closeRes.saved, false);
  assert.equal(closeRes.reason, 'STALE_CONTEXT');

  // 5. Store closed rejects cleanly
  running = true;
  const closedStore = {
    state: makeState(1),
    async saveSettledDynamicProps() {
      throw Object.assign(new Error('closed'), { code: 'STORE_CLOSED' });
    },
  };
  const closedRes = await coordinator.save({
    store: closedStore,
    scene: sceneA,
    slot: 'slot-B',
    writerEpoch: 1,
    isCurrent: () => running,
  });
  assert.equal(closedRes.saved, false);
  assert.equal(closedRes.reason, 'STORE_CLOSED');
});

test('P0-PUSH V4 quick-refresh: aborted IDB on pagehide is recovered by sync handoff with exact slot/epoch/revision verification and one-shot cleanup', async () => {
  const storage = createMemoryStorage();
  const crate = makeCrate('structure-2');
  const worldState = makeState(2, [crate]);

  // Session epoch 2 pushes crate to z = 1.2378021478652954 and immediately reloads; IDB aborts during teardown!
  const session2 = createDynamicPropsPersistenceCoordinator(storage);
  let running = true;
  const abortedIdbStore = {
    state: worldState,
    saveSettledDynamicProps() {
      // Simulate Chromium aborting the async IDB transaction on pagehide teardown
      return Promise.reject(Object.assign(new Error('Transaction aborted on unload'), { code: 'STORAGE_TRANSACTION_FAILED' }));
    },
  };
  const flushRes = await session2.flushFinal({
    store: abortedIdbStore,
    scene: { snapshotDynamicProps: (rev: number) => makeArchive(rev, 1.2378021478652954, crate) },
    slot: 'prairie',
    writerEpoch: 2,
    isCurrent: () => running,
  });
  running = false;
  assert.equal(flushRes.handoffWritten, true, 'sync exit handoff must succeed even when IDB aborts');
  assert.equal(storage.map.size, 1);

  // Wrong slot cannot read prairie's handoff
  const otherSlotSession = createDynamicPropsPersistenceCoordinator(storage);
  assert.equal(otherSlotSession.consumeHandoff({
    slot: 'slot-B',
    currentWriterEpoch: 3,
    worldState,
  }), null, 'different slot must not consume prairie handoff');
  assert.equal(storage.map.size, 1, 'wrong-slot probe must not delete prairie handoff');

  // Reload session epoch 3 on prairie consumes handoff once and recovers exact displaced pose
  const session3 = createDynamicPropsPersistenceCoordinator(storage);
  const recovered = session3.consumeHandoff({
    slot: 'prairie',
    currentWriterEpoch: 3,
    worldState,
  });
  assert.ok(recovered !== null, 'adjacent epoch 2 -> 3 reload must recover exact handoff');
  assert.equal(recovered.props[0]!.id, 'structure-2');
  assert.equal(recovered.props[0]!.position[2], 1.2378021478652954);
  assert.equal(storage.map.size, 0, 'handoff must be deleted after one-shot consume');

  // Stale epoch jump (epoch 2 -> epoch 4, another session intervened) is rejected and cleaned up
  await session2.flushFinal({
    store: abortedIdbStore,
    scene: { snapshotDynamicProps: (rev: number) => makeArchive(rev, 0.99, crate) },
    slot: 'prairie',
    writerEpoch: 2,
    isCurrent: () => true,
  });
  assert.equal(session3.consumeHandoff({
    slot: 'prairie',
    currentWriterEpoch: 4,
    worldState,
  }), null, 'non-adjacent epoch jump must be rejected');
  assert.equal(storage.map.size, 0, 'rejected stale handoff must still be cleaned up');

  // Undo / revision advance invalidates handoff
  await session2.flushFinal({
    store: abortedIdbStore,
    scene: { snapshotDynamicProps: (rev: number) => makeArchive(rev, 0.88, crate) },
    slot: 'prairie',
    writerEpoch: 2,
    isCurrent: () => true,
  });
  assert.equal(session3.consumeHandoff({
    slot: 'prairie',
    currentWriterEpoch: 3,
    worldState: makeState(3, [crate]),
  }), null, 'revision mismatch must reject handoff');
  assert.equal(storage.map.size, 0);
});

test('P0-PUSH V5 CAS cleanup: older in-flight save resolving after newer flushFinal cannot delete the newer emergency handoff', async () => {
  const storage = createMemoryStorage();
  const controller = createDynamicPropsPersistenceCoordinator(storage);
  const crate = makeCrate('structure-1');
  const state = makeState(7, [crate]);

  let finishOlderWrite!: (res: { ok: true }) => void;
  let announceOlderWrite!: () => void;
  const olderWriteStarted = new Promise<void>(resolve => { announceOlderWrite = resolve; });
  const olderWrite = new Promise<{ ok: true }>(resolve => { finishOlderWrite = resolve; });

  let posZ = 1.45;
  const writes: number[] = [];
  const context = {
    slot: 'prairie',
    writerEpoch: 2,
    isCurrent: () => true,
    scene: { snapshotDynamicProps: () => makeArchive(7, posZ, crate) },
    store: {
      state,
      saveSettledDynamicProps(archive: DynamicPropsArchive) {
        writes.push(archive.props[0]!.position[2]);
        if (writes.length === 1) {
          announceOlderWrite();
          return olderWrite;
        }
        return Promise.resolve({ ok: false as const, reason: 'ABORTED', message: 'aborted on unload' });
      },
    },
  };

  const inFlight = controller.save(context);
  await olderWriteStarted;
  posZ = 1.2378;
  const final = controller.flushFinal(context);
  assert.equal(storage.map.size, 1);

  // Older in-flight save resolves AFTER flushFinal wrote newer emergency handoff
  finishOlderWrite({ ok: true });
  const [oldResult, exitResult] = await Promise.all([inFlight, final]);
  assert.deepEqual(writes, [1.45, 1.2378]);
  assert.equal(oldResult.saved, true);
  assert.deepEqual(exitResult, { saved: false, handoffWritten: true, reason: 'ABORTED' });

  // Newer emergency handoff MUST survive and be recovered by adjacent epoch 3
  assert.equal(storage.map.size, 1, 'older save must not delete newer flushFinal handoff');
  const recovered = createDynamicPropsPersistenceCoordinator(storage)
    .consumeHandoff({ slot: 'prairie', currentWriterEpoch: 3, worldState: state });
  assert.ok(recovered !== null, 'reload must recover newer handoff');
  assert.equal(recovered.props[0]!.position[2], 1.2378);
  assert.equal(storage.map.size, 0, 'handoff is cleaned up after one-shot consume');
});
