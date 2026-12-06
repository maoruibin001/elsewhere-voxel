import type { WorldPatch } from '../../src/contracts/command.ts';
import type { PerfScenario } from '../runner/scenario.ts';
import type { PlayerInputLog } from '../../src/contracts/services/player-input.ts';
import type {
  BrowserWorldState, BrowserWorldStore, CheckpointPlan, StoredWorldHead, WorldStoreFailure,
} from '../../src/contracts/services/world.ts';
import type { PlayerInputEpisodeMetadata } from '../../src/kernel/index.ts';

export const scenario: PerfScenario = {
  id: 'C-idb-store',
  timeoutMs: 20_000,
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    const candidate = await page.request.get(origin + '/candidate-manifest.json');
    if (!candidate.ok()) throw new Error('Could not read the staged player input episode candidate');
    const { gameSha, trackedClean } = await candidate.json();
    if (!trackedClean || typeof gameSha !== 'string' || !gameSha) {
      throw new Error('Player input episode diagnostic requires a pinned clean candidate');
    }
    const metadata: PlayerInputEpisodeMetadata = {
      candidateId: gameSha, seed: 987654321, tickRateHz: 60, firstTick: 1, endTick: 36_000,
    };
    const buttonCycle = [1, 2, 4, 8, 16, 33, 68, 96, 127];
    const log: PlayerInputLog = {
      schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: Array.from({ length: metadata.endTick }, (_, index) => {
        const paused = index % 41 === 0;
        return {
          simTick: index + 1,
          buttons: paused ? 0 : buttonCycle[index % buttonCycle.length]!,
          paused,
          look: !paused && index % 113 === 0 ? [-0, index / 8, index / 4, -0.375] : [],
        };
      }),
    };
    const episodeKey = 'C-player-input-episode-v1';
    const diagnostic = await page.evaluate(async ({ episodeKey, metadata, log }) => {
      const kernelPath = '/src/kernel/index.js';
      const storePath = '/src/store/index.js';
      const contractPath = '/src/contracts/services/world.js';
      const worldModulePath = '/src/world/index.js';
      const structuresPath = '/src/contracts/services/stored-structures.js';
      const environmentPath = '/src/contracts/services/environment.js';
      const statePath = '/world-state.mjs';
      const legacyStorePath = '/world-store.mjs';
      const [{ bootstrap, encodePlayerInputEpisode }, { module }, { StoreService },
        { module: worldModule }, { StoredStructureService }, { StoredEnvironmentService }, stateApi, legacyStore] = await Promise.all([
        import(kernelPath) as Promise<typeof import('../../src/kernel/index.ts')>,
        import(storePath) as Promise<typeof import('../../src/store/index.ts')>,
        import(contractPath) as Promise<typeof import('../../src/contracts/services/world.ts')>,
        import(worldModulePath) as Promise<typeof import('../../src/world/index.ts')>,
        import(structuresPath) as Promise<typeof import('../../src/contracts/services/stored-structures.ts')>,
        import(environmentPath) as Promise<typeof import('../../src/contracts/services/environment.ts')>,
        import(statePath) as Promise<typeof import('../../world-state.mjs')>,
        import(legacyStorePath) as Promise<{ openWorldStore(): Promise<Pick<BrowserWorldStore, 'state' | 'commit' | 'close'>> }>,
      ]);

      function assert(condition: unknown, message: string): asserts condition {
        if (!condition) throw new Error(message);
      }

      function request<T>(operation: IDBRequest<T>): Promise<T> {
        return new Promise((resolve, reject) => {
          operation.onsuccess = () => resolve(operation.result);
          operation.onerror = () => reject(operation.error);
        });
      }

      function finished(transaction: IDBTransaction): Promise<void> {
        return new Promise((resolve, reject) => {
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => reject(transaction.error);
        });
      }

      async function expectError(operation: Promise<unknown>, code: string) {
        try { await operation; } catch (error) {
          assert(error instanceof Error && 'code' in error && error.code === code, 'unexpected error for ' + code);
          return;
        }
        throw new Error('expected ' + code);
      }

      function expectFailure(result: { ok: true } | WorldStoreFailure, code: string) {
        assert(!result.ok && result.reason === code, 'unexpected result for ' + code);
      }

      const database = 'elsewhere-voxel-world';
      const slot = 'prairie';
      const initialState = stateApi.initialWorldState();
      const options = { slot, initialState, validateState: stateApi.validateWorldState, seed: 42 };

      const build = stateApi.planWorldCommand(initialState, { type: 'build' }, { anchor: { x: 8, z: 8 } });
      assert(build.ok, 'could not create the legacy world');
      const legacyRequest = { requestId: 'legacy-edit', fingerprint: 'old-build', revision: 1, receipt: build.receipt };
      const legacyOpen = indexedDB.open(database, 1);
      legacyOpen.onupgradeneeded = () => {
        const db = legacyOpen.result;
        db.createObjectStore('worlds').put({ writerEpoch: 7, state: build.nextState }, slot);
        db.createObjectStore('requests').put(legacyRequest, [slot, legacyRequest.requestId]);
      };
      (await request(legacyOpen)).close();

      const runtime = await bootstrap([module, worldModule]);
      let world: BrowserWorldStore | undefined;
      const checks: string[] = [];
      const commitMs: number[] = [];
      try {
        const store = runtime.read(StoreService);
        world = await store.openWorld(options);
        const head = await store.head(slot);
        assert(head?.writerEpoch === 8 && head.worldRevision === 1 && head.seed === 42, 'legacy world head was not migrated');
        assert(JSON.stringify(world.state) === JSON.stringify(build.nextState), 'legacy world state changed during migration');
        assert(JSON.stringify(await world.lookup(legacyRequest.requestId)) === JSON.stringify(legacyRequest),
          'legacy request receipt not preserved');
        const migratedBase = await world.readAuthoritativeReplayBase();
        assert(JSON.stringify(migratedBase.state) === JSON.stringify(build.nextState) &&
          JSON.stringify(migratedBase.head) === JSON.stringify(head) && migratedBase.checkpoints.length === 0,
        'replay base differs from the migrated v1 state and v2 head');
        await expectError(store.openWorld({ ...options, lockWaitTimeoutMs: 150 }), 'WORLD_IN_USE');
        checks.push('legacy save and request preserved', 'migrated v1 replay base reads the v2 head',
          'second writer rejected by Web Locks');

        const legacyAttempt = { ...legacyRequest, expectedRevision: 0, nextState: build.nextState };
        const duplicate = await world.commit(legacyAttempt);
        assert(duplicate.ok && duplicate.duplicate && duplicate.state.revision === 1, 'legacy retry repeated the edit');
        expectFailure(await world.commit({ ...legacyAttempt, fingerprint: 'different-command' }), 'REQUEST_MISMATCH');
        expectFailure(await world.commit({ ...legacyAttempt, requestId: 'other-stale-revision' }), 'CONFLICT');
        checks.push('duplicate returned original receipt', 'mismatched and stale requests rejected');

        async function edit(
          target: Pick<BrowserWorldStore, 'state' | 'commit'>,
          plan: CheckpointPlan, requestId: string, tick?: number,
        ) {
          assert(plan.ok, requestId + ' could not be planned');
          return target.commit({
            requestId, fingerprint: requestId, expectedRevision: target.state.revision,
            nextState: plan.nextState, receipt: plan.receipt, admittedTick: tick,
          });
        }

        const save = await world.saveCheckpoint('  小屋  ');
        assert(save.ok && save.checkpoint.revision === 1 && save.checkpoint.name === '小屋', 'checkpoint save failed');
        expectFailure(await world.saveCheckpoint('小屋'), 'CHECKPOINT_EXISTS');
        const checkpoints = await world.listCheckpoints();
        assert(checkpoints.length === 1 && checkpoints[0]?.name === '小屋', 'checkpoint list differs from saved data');
        expectFailure(await world.planCheckpointRestore('不存在'), 'CHECKPOINT_NOT_FOUND');
        const floor = stateApi.planWorldCommand(world.state, { type: 'add-floor' });
        const snapshotBeforeFloor = world.readAuthoritativeReplayBase();
        const floorCommit = edit(world, floor, 'add-floor', 20);
        const secondCheckpoint = world.saveCheckpoint('二层');
        const snapshotAfterFloor = world.readAuthoritativeReplayBase();
        const [beforeFloorBase, floorResult, secondSaved, afterFloorBase] = await Promise.all([
          snapshotBeforeFloor, floorCommit, secondCheckpoint, snapshotAfterFloor,
        ]);
        assert(floorResult.ok && secondSaved.ok && secondSaved.checkpoint.revision === 2,
          'queued floor commit or second checkpoint failed');
        assert(beforeFloorBase.state.revision === 1 && beforeFloorBase.head.worldRevision === 1 &&
          beforeFloorBase.checkpoints.length === 1 && beforeFloorBase.checkpoints[0]?.state.revision === 1,
          'replay base before a queued commit mixed future authority');
        assert(afterFloorBase.state.revision === 2 && afterFloorBase.head.worldRevision === 2 &&
          afterFloorBase.head.logTail === 2 &&
          JSON.stringify(afterFloorBase.checkpoints) === JSON.stringify([
            { name: '二层', state: floorResult.state }, { name: '小屋', state: build.nextState },
          ]), 'replay base after a queued commit and checkpoint lost durable snapshots or mixed revisions');
        checks.push('queued replay base reads bracket an atomic v2 commit and checkpoint save');
        expectFailure(await world.planCheckpointRestore('小屋', { x: 8, z: 8 }), 'UNSAFE_PLAYER_POSITION');
        const restored = await edit(world, await world.planCheckpointRestore('小屋', { x: 0, z: 0 }), 'restore', 21);
        assert(restored.ok && restored.state.revision === 3 && restored.state.houses[0]?.floors === 1,
          'restore did not reinstate the saved snapshot at a new revision');
        assert((await store.head(slot))?.checkpointId === '小屋', 'restore did not advance checkpoint head');

        await world.close();
        await expectError(world.readAuthoritativeReplayBase(), 'STORE_CLOSED');
        world = await store.openWorld(options);
        const reopenedBase = await world.readAuthoritativeReplayBase();
        assert(reopenedBase.head.checkpointId === '小屋' && reopenedBase.head.worldRevision === 3 &&
          reopenedBase.head.writerEpoch > afterFloorBase.head.writerEpoch &&
          JSON.stringify(reopenedBase.state) === JSON.stringify(restored.state) &&
          JSON.stringify(reopenedBase.checkpoints) === JSON.stringify(afterFloorBase.checkpoints),
          'reopened replay base lost checkpoint contents or persisted head identity');
        checks.push('reopened v2 replay base preserves both checkpoint snapshots and restored head');
        const restoreUndo = await world.planUndoCheckpointRestore({ x: 0, z: 0 });
        assert(restoreUndo !== null, 'restore undo was missing after reopen');
        const undone = await edit(world, restoreUndo, 'undo-restore', 22);
        assert(undone.ok && undone.state.revision === 4 && undone.state.houses[0]?.floors === 2, 'restore undo changed the snapshot');
        assert((await store.head(slot))?.checkpointId === null && await world.planUndoCheckpointRestore() === null,
          'restore undo did not reset the checkpoint head and pending action');
        checks.push('checkpoint name and list validated', 'unsafe restore rejected', 'restore and undo survive reopen');

        const fixture = await request(indexedDB.open(database));
        try {
          assert(fixture.version === 2, 'database was not upgraded to v2');
          const blockedRevision = world.state.revision + 1;
          const conflict = fixture.transaction('log', 'readwrite');
          const conflictDone = finished(conflict);
          conflict.objectStore('log').add({ fixture: true }, [slot, blockedRevision]);
          await conflictDone;

          const paint = stateApi.planWorldCommand(world.state, { type: 'paint-door', color: '#112233' });
          const failed = await edit(world, paint, 'forced-log-conflict', 24);
          assert(!failed.ok, 'duplicate log key did not abort the transaction');
          assert(world.state.revision === blockedRevision - 1 && (await store.head(slot))?.worldRevision === world.state.revision,
            'aborted transaction advanced the in-memory world or head');
          assert(await world.lookup('forced-log-conflict') === null, 'aborted transaction persisted a request receipt');
          const readback = await request(fixture.transaction('worlds').objectStore('worlds').get(slot)) as { state: BrowserWorldState };
          assert(readback.state.revision === world.state.revision && readback.state.houses[0]?.doorColor !== '#112233',
            'aborted transaction persisted a world edit');
          const abortedBase = await world.readAuthoritativeReplayBase();
          assert(abortedBase.head.worldRevision === blockedRevision - 1 &&
            JSON.stringify(abortedBase.state) === JSON.stringify(readback.state) && abortedBase.checkpoints.length === 2,
            'replay base published a partial aborted commit');
          const clearConflict = fixture.transaction('log', 'readwrite');
          const clearConflictDone = finished(clearConflict);
          clearConflict.objectStore('log').delete([slot, blockedRevision]);
          await clearConflictDone;
          assert((await edit(world, paint, 'forced-log-conflict', 24)).ok, 'rolled-back request could not be retried');
          checks.push('late IDB constraint error rolled back all writes and allowed retry');

          for (let index = 0; index < 30; index++) {
            const color = index % 2 ? '#224466' : '#884422';
            const plan = stateApi.planWorldCommand(world.state, { type: 'paint-door', color });
            const start = performance.now();
            const commit = await edit(world, plan, 'paint-' + index, 25 + index);
            commitMs.push(performance.now() - start);
            assert(commit.ok && !commit.duplicate && commit.state.houses[0]?.doorColor === color, 'timed commit did not paint the door');
          }

          const takeover = fixture.transaction(['worlds', 'heads'], 'readwrite');
          const takeoverDone = finished(takeover);
          const worlds = takeover.objectStore('worlds');
          const heads = takeover.objectStore('heads');
          const [record, prior] = await Promise.all([
            request(worlds.get(slot)) as Promise<{ writerEpoch: number; state: BrowserWorldState }>,
            request(heads.get(slot)) as Promise<StoredWorldHead>,
          ]);
          worlds.put({ ...record, writerEpoch: record.writerEpoch + 1 }, slot);
          heads.put({ ...prior, writerEpoch: prior.writerEpoch + 1 }, slot);
          await takeoverDone;
          const stalePaint = stateApi.planWorldCommand(world.state, { type: 'paint-door', color: '#112233' });
          expectFailure(await edit(world, stalePaint, 'stale-writer'), 'STALE_WRITER');
          await expectError(world.lookup('paint-0'), 'STALE_WRITER');
          await expectError(world.readAuthoritativeReplayBase(), 'STALE_WRITER');
          checks.push('stale writer, lookup and replay base rejected by writer epoch');
        } finally {
          fixture.close();
        }

        await world.close();
        world = undefined;
        const legacy = await legacyStore.openWorldStore();
        let legacyRevision: number;
        try {
          const paint = stateApi.planWorldCommand(legacy.state, { type: 'paint-door', color: '#aabbcc' });
          assert((await edit(legacy, paint, 'legacy-after-v2')).ok, 'legacy launcher could not commit against v2');
          legacyRevision = legacy.state.revision;
        } finally {
          await legacy.close();
        }
        world = await store.openWorld(options);
        assert(world.state.revision === legacyRevision && world.state.houses[0]?.doorColor === '#aabbcc' &&
          (await store.head(slot))?.logTail === legacyRevision && (await world.lookup('legacy-after-v2'))?.revision === legacyRevision,
          'modern store could not recover a legacy launcher write');
        checks.push('legacy launcher can write after v2 and modern store can resume');

        const beforePlacement = world.state;
        const recipePlan = stateApi.planWorldCommand(beforePlacement, {
          type: 'build', appearance: { floors: 2, doorColor: '#22AA66' },
        }, { anchor: { x: -8, z: 0 }, player: { x: 0, z: 0 } });
        const placement = await edit(world, recipePlan, 'recipe-placement', 55);
        assert(placement.ok && placement.state.revision === beforePlacement.revision + 1 &&
          placement.state.undo.length === beforePlacement.undo.length + 1, 'recipe placement did not use one commit');
        await world.close();
        world = await store.openWorld(options);
        const placedHouse = world.state.houses.find(house => house.id === placement.receipt.houseId);
        assert(placedHouse?.doorColor === '#22aa66' && placedHouse.floors === 2 && placedHouse.x === -8 &&
          placedHouse.id !== beforePlacement.lastHouseId, 'reopened recipe placement did not retain independent identity and appearance');
        const undoRecipe = stateApi.planWorldCommand(world.state, { type: 'undo' }, { player: { x: 0, z: 0 } });
        const undoPlacement = await edit(world, undoRecipe, 'undo-recipe-placement', 56);
        assert(undoPlacement.ok && JSON.stringify(undoPlacement.state.houses) === JSON.stringify(beforePlacement.houses),
          'undo did not restore the houses preceding recipe placement');
        checks.push('recipe appearance, identity and undo persisted in the normal world store');

        const structureOptions = { ...options, slot: 'C-structure-recovery' };
        const structures = runtime.read(StoredStructureService);
        let mixed = await store.openWorld(structureOptions);
        const structurePatch = (state: BrowserWorldState, id: 'a' | 'b'): WorldPatch => ({
          ops: [{ type: 'fillBox', materialId: id === 'a' ? 'stone' : 'clay', aabb: { min: [0, 0, 0], max: [2, 2, 2] } }],
          touchedChunks: ['0,0,0'], touchedEntities: [], dependencies: { worldRevision: state.revision },
        });
        const count = (state: BrowserWorldState) => state.structureState?.structures.length ?? 0;
        try {
          assert((await edit(mixed, build, 'mixed-house')).ok, 'old house did not persist in the mixed world');
          assert((await mixed.saveCheckpoint('legacy')).ok, 'old checkpoint could not be saved');
          const addA = await edit(mixed, structures.planAdd(mixed.state, structurePatch(mixed.state, 'a')), 'structure-a');
          assert(addA.ok && count(addA.state) === 1 && (await mixed.saveCheckpoint('structure-a')).ok,
            'structure A or its checkpoint did not persist');
          for (const [id, command] of [
            ['floor', { type: 'add-floor' }], ['door', { type: 'paint-door', color: '#112233' }],
          ] as const) {
            assert((await edit(mixed, stateApi.planWorldCommand(mixed.state, command), id)).ok, id + ' failed');
          }
          assert((await edit(mixed, structures.planAdd(mixed.state, structurePatch(mixed.state, 'b')), 'structure-b')).ok,
            'structure B did not persist');
          const prematureHouseUndo = stateApi.planWorldCommand(mixed.state, { type: 'undo' });
          expectFailure(await edit(mixed, prematureHouseUndo, 'skip-structure'), 'INVALID_STATE');
          for (const [index, expected] of ['undo-structure', 'undo', 'undo', 'undo-structure'].entries()) {
            const plan = structures.planUndo(mixed.state) ?? stateApi.planWorldCommand(mixed.state, { type: 'undo' });
            const result = await edit(mixed, plan, 'mixed-undo-' + index);
            assert(result.ok && result.receipt.type === expected, 'wrong mixed undo order');
          }
          assert(!Object.hasOwn(mixed.state, 'structureState') &&
            JSON.stringify(mixed.state.houses) === JSON.stringify(build.nextState.houses), 'mixed undo changed the old house');
          checks.push('structure and legacy house edits share one undo order, with bypass rejected');

          const restoreA = await edit(mixed, await mixed.planCheckpointRestore('structure-a'), 'restore-a');
          assert(restoreA.ok && count(restoreA.state) === 1, 'structure checkpoint could not be restored');
          const againB = await edit(mixed, structures.planAdd(mixed.state, structurePatch(mixed.state, 'b')), 'structure-b-again');
          assert(againB.ok && count(againB.state) === 2, 'second structure candidate did not persist');
          const restoreAgain = await edit(mixed, await mixed.planCheckpointRestore('structure-a'), 'restore-a-again');
          assert(restoreAgain.ok && count(restoreAgain.state) === 1, 'restore did not select one known structure');
          const skippedRestore = structures.planUndo(mixed.state);
          assert(skippedRestore?.ok, 'expected a structure undo underneath the latest restore');
          expectFailure(await edit(mixed, skippedRestore, 'skip-checkpoint-undo'), 'UNDO_CHECKPOINT_RESTORE_FIRST');
          await mixed.close();
          mixed = await store.openWorld(structureOptions);
          const plan = await mixed.planUndoCheckpointRestore();
          assert(plan !== null, 'restore undo was not recovered after reopen');
          const undoRestore = await edit(mixed, plan, 'mixed-undo-restore');
          assert(undoRestore.ok && JSON.stringify(undoRestore.state.structureState) === JSON.stringify(againB.state.structureState),
            'undo restore lost durable structure bodies');
          await mixed.close();
          mixed = await store.openWorld(structureOptions);
          const recovered = await mixed.readAuthoritativeReplayBase();
          assert(JSON.stringify(recovered.state) === JSON.stringify(undoRestore.state) &&
            recovered.checkpoints.find(row => row.name === 'legacy')?.state.structureState === undefined &&
            count(recovered.checkpoints.find(row => row.name === 'structure-a')!.state) === 1,
          'recovered base or old/new checkpoints differ after reopening');
          checks.push('structured checkpoint restore, undo and authoritative readback survive reopen');
        } finally {
          await mixed.close();
        }

        const level = {
          schemaVersion: 1 as const, id: 'store-lab', revision: 1, title: 'Store Lab',
          spawn: { origin: [0, 2, 0] as const, yawQuarter: 1 as const }, requires: [], rules: [], panels: [],
        };
        const terrain = structures.prepareLevelInitialState(initialState, level, structurePatch(initialState, 'a'));
        assert(terrain.ok && terrain.state.levelBase, 'could not prepare level storage fixture');
        const terrainOptions = { ...options, slot: 'level:store-lab@1:a', initialState: terrain.state };
        let branch = await store.openWorld(terrainOptions);
        let spare: BrowserWorldStore | undefined;
        try {
          const baseline = await branch.readAuthoritativeReplayBase();
          assert(baseline.head.worldRevision === 0 && baseline.head.logTail === 0 && baseline.state.undo.length === 0,
            'level terrain created an ordinary edit');
          assert((await branch.saveCheckpoint('initial terrain')).ok, 'could not save the level baseline');
          spare = await store.openWorld({ ...terrainOptions, slot: 'level:store-lab@1:b' });
          const overlap = structures.planAdd(branch.state, structurePatch(branch.state, 'b'));
          assert((await edit(branch, overlap, 'level-overlay')).ok, 'overlapping player edit failed');
          assert(spare.state.revision === 0 && (await spare.listCheckpoints()).length === 0, 'level slots shared an edit');
          const restore = await edit(branch, await branch.planCheckpointRestore('initial terrain'), 'level-restore');
          assert(restore.ok && !restore.state.structureState && restore.state.levelBase?.id === level.id,
            'checkpoint restore lost revision-zero terrain');
          await branch.close();
          const foreign = structures.prepareLevelInitialState(initialState, { ...level, id: 'foreign-lab' }, null);
          assert(foreign.ok && foreign.state.levelBase, 'foreign terrain fixture is invalid');
          await expectError(store.openWorld({ ...terrainOptions, initialState: foreign.state }), 'LEVEL_BASE_MISMATCH');
          branch = await store.openWorld(terrainOptions);
          const recovered = await branch.readAuthoritativeReplayBase();
          assert(recovered.head.worldRevision === 2 && recovered.head.writerEpoch === baseline.head.writerEpoch + 1 &&
            JSON.stringify(recovered.state.levelBase) === JSON.stringify(terrain.state.levelBase) &&
            JSON.stringify(recovered.checkpoints[0]?.state.levelBase) === JSON.stringify(terrain.state.levelBase),
          'reopen did not retain the same level base and checkpoint after the mismatched open');
          const undo = await branch.planUndoCheckpointRestore();
          assert(undo, 'reopened level restore is missing its undo');
          const undone = await edit(branch, undo, 'level-undo-restore');
          assert(undone.ok && undone.state.structureState?.structures.length === 1 && undone.state.levelBase?.id === level.id,
            'reopened restore undo did not retain both terrain and player edit');
          const tampered = { ...undone.state, revision: 4, levelBase: foreign.state.levelBase };
          expectFailure(await branch.commit({ requestId: 'change-terrain', fingerprint: 'change-terrain',
            expectedRevision: 3, nextState: tampered }), 'INVALID_STATE');
          checks.push('revision-zero level terrain, independent save slots, checkpoint restore, reopen and immutable base');

          assert(structures.readPose && structures.planEdit, 'structure edit service is unavailable');
          const source = undone.state.structureState!.structures[0]!;
          const pose = structures.readPose(branch.state, source.id);
          assert(pose, 'stored structure has no readable pivot');
          const moved = await edit(branch, structures.planEdit(branch.state, {
            ok: true, kind: 'pose', expectedRevision: 3, before: source,
            pivotBeforeCells: pose.pivotCells, pivotAfterCells: [0, 0, 2], quarterTurns: 0,
            after: { ...source, ops: [{ ...source.ops[0]!, aabb: { min: [0, 0, 2], max: [2, 2, 4] } }] },
          }), 'level-move');
          assert(moved.ok && moved.receipt.type === 'edit-structure-pose', 'failed to move the stored structure');
          assert((await branch.saveCheckpoint('after-move')).ok, 'could not persist the moved structure checkpoint');
          const target = moved.state.structureState!.structures[0]!;
          const removed = await edit(branch, structures.planEdit(branch.state, {
            ok: true, kind: 'delete', expectedRevision: 4, before: target, after: null,
          }), 'level-delete');
          assert(removed.ok && removed.state.structureState?.structures.length === 0 &&
            removed.state.structureState.edits?.length === 2, 'delete did not retain the durable inverse');
          await branch.close();
          branch = await store.openWorld(terrainOptions);
          const inverse = structures.planUndo(branch.state);
          assert(inverse, 'reopened deletion lost its undo');
          const restored = await edit(branch, inverse, 'level-undo-delete');
          assert(restored.ok && restored.receipt.structureId === source.id &&
            JSON.stringify(restored.state.structureState?.structures[0]) === JSON.stringify(target) &&
            restored.state.levelBase?.id === level.id, 'reopened undo lost the move, ID or terrain');
          const movedBase = await branch.readAuthoritativeReplayBase();
          assert(movedBase.checkpoints.find(entry => entry.name === 'after-move')?.state.structureState?.edits?.length === 1,
            'checkpoint lost its structure edit history');
          checks.push('atomic structure move and delete, checkpoint and stable-ID undo after reopening');

          assert(structures.planRename, 'structure rename service is unavailable');
          const displayName = '院内灯架';
          const renamed = await edit(branch, structures.planRename(branch.state, {
            expectedRevision: branch.state.revision, structureId: target.id, name: displayName,
          }), 'level-rename');
          assert(renamed.ok && (await branch.saveCheckpoint('after-rename')).ok, 'could not persist the display name');
          await branch.close();
          branch = await store.openWorld(terrainOptions);
          const namedBase = await branch.readAuthoritativeReplayBase();
          assert(namedBase.state.structureState?.structures[0]?.name === displayName &&
            namedBase.checkpoints.find(entry => entry.name === 'after-rename')?.state.structureState?.structures[0]?.id === target.id &&
            (await branch.lookup('level-rename'))?.receipt.type === 'rename-structure', 'reopened save lost name, ID or receipt');
          const undoName = structures.planUndo(branch.state);
          assert(undoName?.ok, 'reopened rename lost its undo');
          const unnamed = await edit(branch, undoName, 'level-undo-rename');
          assert(unnamed.ok && unnamed.receipt.structureId === target.id &&
            JSON.stringify(unnamed.state.structureState?.structures[0]) === JSON.stringify(target),
          'undo rename did not restore the exact original record');
          checks.push('display name and request receipt survive reopen, undo retains the same ID and original geometry');

          assert(structures.planScale, 'structure scale service is unavailable');
          const grown = await edit(branch, structures.planScale(branch.state, {
            expectedRevision: branch.state.revision, structureId: target.id, factor: { numerator: 2, denominator: 1 },
            playerBoundsMeters: { min: [10, 0, 10], max: [11, 2, 11] },
          }), 'level-scale');
          assert(grown.ok && grown.receipt.type === 'scale-structure', 'could not persist exact uniform scale');
          await branch.close();
          branch = await store.openWorld(terrainOptions);
          const scaleUndo = structures.planUndo(branch.state);
          assert(scaleUndo?.ok && JSON.stringify(branch.state.structureState) === JSON.stringify(grown.state.structureState),
            'reopened scale lost new boxes or undo provenance');
          const original = await edit(branch, scaleUndo, 'level-undo-scale');
          assert(original.ok && original.receipt.structureId === target.id &&
            JSON.stringify(original.state.structureState?.structures[0]) === JSON.stringify(target), 'undo scale lost original geometry');
          checks.push('exact scale and undo preserve original boxes after reopening');

          const environments = runtime.read(StoredEnvironmentService);
          const lighting = { preset: 'custom', sky: 'atmosphere', sunAzimuth: 1, sunElevation: 0.2,
            exposure: -1, fog: { density: 0.02, height: 3 } };
          const lit = await edit(branch, environments.planEdit(branch.state, { kind: 'apply', expectedRevision: branch.state.revision,
            environment: lighting, saveAs: '保存的夜空' }), 'level-environment');
          assert(lit.ok && (await branch.saveCheckpoint('environment-approved')).ok, 'environment save failed');
          await branch.close();
          branch = await store.openWorld(terrainOptions);
          const loadedEnvironment = await branch.readAuthoritativeReplayBase();
          assert(loadedEnvironment.state.environmentState?.current.exposure === -1 &&
            loadedEnvironment.state.environmentState?.presets[0]?.name === '保存的夜空' &&
            loadedEnvironment.checkpoints.find(item => item.name === 'environment-approved')?.state.environmentState?.current.fog.height === 3,
          'reopened environment or checkpoint lost settings');
          const undoLighting = environments.planUndo(branch.state);
          assert(undoLighting?.ok, 'reopened environment lost its undo');
          const recoveredLighting = await edit(branch, undoLighting, 'level-undo-environment');
          assert(recoveredLighting.ok && recoveredLighting.state.environmentState === undefined &&
            recoveredLighting.state.levelBase?.id === level.id, 'environment undo changed original level terrain');
          checks.push('named environment, checkpoint and undo survive reopen');
        } finally {
          await Promise.all([branch.close(), spare?.close()]);
        }

        await store.saveEpisode(slot, 'C-fixture', new Blob(['episode fixture']));
        assert(await (await store.loadEpisode(slot, 'C-fixture'))?.text() === 'episode fixture' &&
          await store.loadEpisode(slot, 'missing') === null, 'episode readback did not match');
        checks.push('episode blob round trip');
        const archive = encodePlayerInputEpisode(metadata, log);
        await store.saveEpisode(slot, episodeKey, archive);
        return { samples: { commitMs }, details: { checks, finalRevision: world.state.revision, episodeBytes: archive.size } };
      } finally {
        await world?.close();
        runtime.dispose();
      }
    }, { episodeKey, metadata, log });

    // A fresh document opens IndexedDB with a new runtime on the same origin.
    await page.reload();
    const episode = await page.evaluate(async ({ episodeKey, metadata, log, size }) => {
      const kernelPath = '/src/kernel/index.js';
      const storePath = '/src/store/index.js';
      const contractPath = '/src/contracts/services/world.js';
      const [{ bootstrap, decodePlayerInputEpisode, hashWorldState }, { module }, { StoreService }] = await Promise.all([
        import(kernelPath) as Promise<typeof import('../../src/kernel/index.ts')>,
        import(storePath) as Promise<typeof import('../../src/store/index.ts')>,
        import(contractPath) as Promise<typeof import('../../src/contracts/services/world.ts')>,
      ]);
      const runtime = await bootstrap([module]);
      try {
        const blob = await runtime.read(StoreService).loadEpisode('prairie', episodeKey);
        if (!blob || blob.size !== size) throw new Error('Persisted player input episode is missing or has the wrong size');
        const restored = await decodePlayerInputEpisode(blob);
        if (JSON.stringify(restored.metadata) !== JSON.stringify(metadata) ||
            restored.log.samples.length !== log.samples.length || restored.log.schemaVersion !== log.schemaVersion ||
            restored.log.discardedTicks !== 0 || restored.log.discardedLookEvents !== 0) {
          throw new Error('Persisted player input episode metadata or sample range changed');
        }
        for (const [index, expected] of log.samples.entries()) {
          const actual = restored.log.samples[index];
          if (!actual || actual.simTick !== expected.simTick || actual.buttons !== expected.buttons ||
              actual.paused !== expected.paused || actual.look.length !== expected.look.length ||
              !actual.look.every((value, offset) => Object.is(value, expected.look[offset]))) {
            throw new Error('Persisted player input changed at tick ' + expected.simTick);
          }
        }
        let rejectedTruncation = false;
        try { await decodePlayerInputEpisode(blob.slice(0, blob.size - 1)); }
        catch (error) { rejectedTruncation = error instanceof RangeError; }
        if (!rejectedTruncation) throw new Error('Truncated player input episode was accepted');

        const projection = (input: PlayerInputLog) => input.samples.map(sample =>
          [sample.simTick, sample.buttons, sample.paused, [...sample.look]]);
        const [expectedHash, actualHash] = await Promise.all([
          hashWorldState(projection(log), metadata.seed), hashWorldState(projection(restored.log), restored.metadata.seed),
        ]);
        if (actualHash !== expectedHash) throw new Error('Input projection hash changed after reload');
        return { ...metadata, ticksRead: restored.log.samples.length, archiveBytes: blob.size, inputHash: actualHash,
          source: 'synthetic input diagnostic', rejectedTruncation };
      } finally {
        runtime.dispose();
      }
    }, { episodeKey, metadata, log, size: diagnostic.details.episodeBytes });
    return { samples: diagnostic.samples, details: { ...diagnostic.details, playerInputEpisode: episode } };
  },
};
