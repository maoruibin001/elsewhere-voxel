import assert from 'node:assert/strict';
import test from 'node:test';
import { StoredEnvironmentService } from '../contracts/services/environment.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import { StoredWaterService, type StoredWaterRegion } from '../contracts/services/stored-water.ts';
import type { WaterWorldArchive } from '../contracts/services/water-world.ts';
import type { BrowserWorldState, CheckpointPlan } from '../contracts/services/world.ts';
import {
  bootstrap, createStoredWorldEpisodeRecorder, decodeStoredWaterEpisodeCompanion, encodeStoredWaterEpisodeCompanion,
  isStoredWaterSnapshot, normalizeStoredWaterArchive, replayStoredWorldEpisode,
  validStoredEnvironmentTransition, validStoredStructureTransition, validStoredWaterTransition,
} from '../kernel/index.ts';
import { module } from './index.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const garden: StoredWaterRegion = { regionId: 'water-garden', seed: 7, width: 8, height: 8, originCellX: -2, originCellZ: -2,
  metersPerCell: 0.25, metersPerHeightUnit: 0.05 };
const spring = { id: 'garden-spring', cellX: 0, cellZ: 0, targetDepthUnits: 10, maxUnitsPerTick: 2 };
const lowered = { cellX: 1, cellZ: 1, floorUnits: -12, blocked: false };

function checked(before: BrowserWorldState, plan: CheckpointPlan | null) {
  assert.ok(plan?.ok);
  assert.ok(validStoredWaterTransition(before, plan.nextState, plan.receipt));
  assert.ok(validStoredStructureTransition(before, plan.nextState, plan.receipt));
  assert.ok(validStoredEnvironmentTransition(before, plan.nextState, plan.receipt));
  return plan;
}

test('water source and terrain edits are reversible through the registered world service', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredWaterService);
    const original = JSON.stringify(initial);
    const added = checked(initial, service.planEdit(initial, { expectedRevision: 0, region: garden, terrain: [lowered],
      sources: [{ kind: 'set', source: spring }] })).nextState;
    assert.deepEqual(added.waterState?.sources, [spring]);
    const sealed = checked(added, service.planEdit(added, { expectedRevision: 1, region: garden,
      terrain: [{ ...lowered, blocked: true }], sources: [{ kind: 'remove', id: spring.id }] })).nextState;
    assert.deepEqual(sealed.waterState?.sources, []);
    const reopened = JSON.parse(JSON.stringify(sealed)) as BrowserWorldState;
    assert.ok(isStoredWaterSnapshot(reopened));
    const first = checked(sealed, service.planUndo(reopened)).nextState;
    assert.deepEqual(first, { ...added, revision: 3 });
    const second = checked(first, service.planUndo(first)).nextState;
    assert.equal(JSON.stringify({ ...second, revision: 0 }), original);
    const projected = service.projectDelta(first, second, 3, (cellX, cellZ) => ({ cellX, cellZ, floorUnits: 16, blocked: false }));
    assert.deepEqual(projected, { ok: true, change: { expectedRevision: 3, worldRevision: 4,
      sources: [{ kind: 'remove', id: spring.id }], terrain: [{ ...lowered, floorUnits: 16 }] } });
    assert.deepEqual(service.projectDelta(first, second, 3, () => null).ok, false);
    assert.deepEqual(service.projectDelta(added, sealed, 0, () => null).ok, false);
  } finally { runtime.dispose(); }
});

test('water, environment, structure and legacy house edits share one undo order', async () => {
  const runtime = await bootstrap([module]);
  try {
    const water = runtime.read(StoredWaterService);
    const environment = runtime.read(StoredEnvironmentService);
    const structures = runtime.read(StoredStructureService);
    const springWorld = checked(initial, water.planEdit(initial, { expectedRevision: 0, region: garden,
      sources: [{ kind: 'set', source: spring }] })).nextState;
    const lantern = environment.planEdit(springWorld, { expectedRevision: 1, kind: 'apply', environment: {
      preset: 'custom', sunAzimuth: 0, sunElevation: 0.7, fog: { density: 0, height: 0 }, exposure: 0.7, sky: 'clear',
    } });
    assert.ok(lantern.ok);
    assert.equal(water.planUndo(lantern.nextState), null);
    const block = structures.planAdd(lantern.nextState, { dependencies: { worldRevision: 2 }, touchedChunks: ['0,0,0'], touchedEntities: [],
      ops: [{ type: 'fillBox', aabb: { min: [0, 0, 0], max: [2, 2, 2] }, materialId: 'stone' }] });
    assert.ok(block.ok);
    const loweredWorld = checked(block.nextState, water.planEdit(block.nextState, { expectedRevision: 3, region: garden,
      terrain: [lowered] })).nextState;
    assert.equal(environment.planUndo(loweredWorld), null);
    assert.equal(structures.planUndo(loweredWorld), null);
    assert.equal(validStoredWaterTransition(loweredWorld, { ...loweredWorld, revision: 5 }, { type: 'undo', revision: 5 }), false);
    const houseWorld = { ...loweredWorld, revision: 5, undo: ['house-edit'] };
    assert.equal(water.planUndo(houseWorld), null);
    const inverse = checked(loweredWorld, water.planUndo(loweredWorld));
    assert.deepEqual(inverse.nextState.waterState, springWorld.waterState);
    assert.ok(structures.planUndo(inverse.nextState)?.ok);
  } finally { runtime.dispose(); }
});

test('stale, duplicate, cross-region and forged water data fail closed', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredWaterService);
    const plan = checked(initial, service.planEdit(initial, { expectedRevision: 0, region: garden, terrain: [lowered],
      sources: [{ kind: 'set', source: spring }] }));
    assert.equal(service.planEdit(plan.nextState, { expectedRevision: 0, region: garden, terrain: [lowered] }).ok, false);
    assert.equal(service.planEdit(plan.nextState, { expectedRevision: 1, region: { ...garden, seed: 19 }, terrain: [lowered] }).ok, false);
    assert.equal(service.planEdit(initial, { expectedRevision: 0, region: garden, terrain: [lowered, { ...lowered, floorUnits: -2 }] }).ok, false);
    assert.equal(service.planEdit(initial, { expectedRevision: 0, region: garden, sources: [{ kind: 'remove', id: spring.id }] }).ok, false);
    const forged = { ...plan.nextState, waterState: { ...plan.nextState.waterState!, sources: [{ ...spring, cellX: 1 }] } };
    assert.equal(isStoredWaterSnapshot(forged), false);
    assert.equal(validStoredWaterTransition(initial, forged, plan.receipt), false);
    assert.equal(validStoredWaterTransition(initial, plan.nextState, { type: 'build', revision: 1 }), false);
  } finally { runtime.dispose(); }
});

test('water configuration is hashed by authoritative episodes; prior water checkpoints remain reproducible', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredWaterService);
    const added = checked(initial, service.planEdit(initial, { expectedRevision: 0, region: garden,
      sources: [{ kind: 'set', source: spring }], terrain: [lowered] }));
    const reverted = checked(added.nextState, service.planUndo(added.nextState));
    const recorder = createStoredWorldEpisodeRecorder({ candidateId: 'water-durable-fixture', seed: 7, tickRateHz: 60, firstTick: 1, endTick: 2 },
      { state: initial, head: { slot: 'fixture', schemaVersion: 2, writerEpoch: 1, worldRevision: 0, checkpointId: null, logTail: 0, seed: 7 },
        checkpoints: [] });
    recorder.recordCommit({ admittedTick: 1, requestId: 'water-edit', origin: 'panel', result: {
      duplicate: false, receipt: added.receipt, state: added.nextState,
    } });
    recorder.recordCheckpoint({ admittedTick: 1, requestId: 'water-checkpoint', checkpoint: { revision: 1, name: '水源' } });
    recorder.recordCommit({ admittedTick: 2, requestId: 'undo-water', origin: 'panel', result: {
      duplicate: false, receipt: reverted.receipt, state: reverted.nextState,
    } });
    const blob = await recorder.finish({ schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: [1, 2].map(simTick => ({ simTick, paused: false, buttons: 0, look: [] })) });
    const rows = await replayStoredWorldEpisode(blob);
    assert.deepEqual(await replayStoredWorldEpisode(blob), rows);
    assert.equal(new Set(rows.map(row => row.sha256)).size, 3);
  } finally { runtime.dispose(); }
});

test('settled water archives verify the durable roster and terrain, and encode as a separate candidate-bound part', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredWaterService);
    const added = checked(initial, service.planEdit(initial, { expectedRevision: 0, region: garden,
      sources: [{ kind: 'set', source: spring }], terrain: [lowered] }));
    const floor = new Array<number>(64).fill(0);
    floor[27] = lowered.floorUnits;
    const archive: WaterWorldArchive = { schemaVersion: 1, ...garden, worldRevision: 1, localTick: 12, edgesPerTick: 5,
      unitsPerEdge: 2, sources: [spring], floor, barriers: new Array<number>(64).fill(0), depth: new Array<number>(64).fill(0),
      firstWetTicks: new Array<number>(64).fill(-1), pendingEdges: [0, 3] };
    const exact = normalizeStoredWaterArchive(archive, added.nextState);
    assert.ok(exact);
    floor[27] = 17;
    assert.equal(exact.floor[27], lowered.floorUnits);
    assert.equal(normalizeStoredWaterArchive(archive, added.nextState), null);
    assert.equal(normalizeStoredWaterArchive(exact, initial), null);
    assert.equal(normalizeStoredWaterArchive({ ...exact, pendingEdges: [0, 0] }, added.nextState), null);
    assert.equal(normalizeStoredWaterArchive({ ...exact, pendingEdges: [14] }, added.nextState), null);
    assert.equal(normalizeStoredWaterArchive({ ...exact, sources: [{ ...spring, targetDepthUnits: 5 }] }, added.nextState), null);
    const companion = { schemaVersion: 1 as const, episodeId: 'session-042', candidateId: 'game-cut', firstTick: 1, endTick: 6000,
      initial: null, final: exact };
    assert.deepEqual(await decodeStoredWaterEpisodeCompanion(encodeStoredWaterEpisodeCompanion(companion)), companion);
    assert.throws(() => encodeStoredWaterEpisodeCompanion({ ...companion, final: null }), /Invalid water episode endpoints/u);
  } finally { runtime.dispose(); }
});
