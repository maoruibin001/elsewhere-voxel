import assert from 'node:assert/strict';
import test from 'node:test';
import { StoredEnvironmentService } from '../contracts/services/environment.ts';
import type { MaterialRegistry, SurfaceAppearance, SurfacePreset, SurfaceScope } from '../contracts/services/material.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import { StoredSurfaceService } from '../contracts/services/stored-surface.ts';
import { StoredWaterService } from '../contracts/services/stored-water.ts';
import type { BrowserWorldState, CheckpointPlan } from '../contracts/services/world.ts';
import type { Ref } from '../contracts/world.ts';
import { bootstrap, createStoredWorldEpisodeRecorder, isStoredSurfaceSnapshot, replayStoredWorldEpisode,
  validStoredEnvironmentTransition, validStoredStructureTransition, validStoredSurfaceTransition, validStoredWaterTransition } from '../kernel/index.ts';
import { module } from './index.ts';

const slot = 'surface-lab';
const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const root: Ref = { worldId: slot, entityId: 'structure-1' };
const wall: Ref = { ...root, partId: 'wall-a' };
const beam: Ref = { ...root, partId: 'beam-a' };
const customTint: [number, number, number] = [0.123456789, 0.64, 0.79876];
const bronze: SurfaceAppearance = { preset: { id: 'bronze', revision: 2 }, category: 'metal', tint: [...customTint],
  roughness: 0.21, metallic: 0.62, emissive: 0.13, normalStrength: 1.7, wetness: 0.35 };
const marble: SurfaceAppearance = { preset: { id: 'marble', revision: 1 }, category: 'stone', tint: [0.75, 0.72, 0.61],
  roughness: 0.51, metallic: 0, emissive: 0, normalStrength: 0.2, wetness: 0 };

function preset(appearance: SurfaceAppearance): SurfacePreset {
  const { id, revision } = appearance.preset;
  return { id, revision, name: id, material: { id, baseColor: '#123456', roughness: appearance.roughness, metallic: appearance.metallic,
    density: 2000, semanticClass: `surface/${appearance.category}` }, appearance };
}

const catalog: Pick<MaterialRegistry, 'read'> = { read(ref) {
  if (ref.id === 'bronze' && (ref.revision === 2 || ref.revision === 3)) return preset({ ...bronze, preset: ref, roughness: 0.92 });
  if (ref.id === 'marble' && ref.revision === 1) return preset(marble);
  return undefined;
} };

function scopeFor(state: BrowserWorldState): SurfaceScope {
  return { worldId: slot, worldRevision: state.revision, sessionEpoch: 3, selectionToken: 'test-live-selection' };
}

function confirmed(before: BrowserWorldState, plan: CheckpointPlan | null) {
  assert.ok(plan?.ok);
  const { nextState, receipt } = plan;
  assert.ok(isStoredSurfaceSnapshot(nextState, slot));
  assert.ok(validStoredSurfaceTransition(before, nextState, receipt));
  assert.ok(validStoredStructureTransition(before, nextState, receipt));
  assert.ok(validStoredEnvironmentTransition(before, nextState, receipt));
  assert.ok(validStoredWaterTransition(before, nextState, receipt));
  return plan;
}

function build(service: StoredStructureService) {
  return confirmed(initial, service.planAdd(initial, { dependencies: { worldRevision: 0 }, touchedChunks: ['0,0,0'], touchedEntities: [],
    ops: [{ type: 'fillBox', materialId: 'stone', aabb: { min: [0, 0, 0], max: [2, 2, 2] } }] })).nextState;
}

function paint(service: StoredSurfaceService, state: BrowserWorldState, changes: readonly { ref: Ref; appearance: SurfaceAppearance }[]) {
  const scope = scopeFor(state);
  return service.planEdit(state, { scope, changes }, { scope, targets: changes.map(({ ref }) => ({ ref, appearance: null })) }, catalog);
}

function project(service: StoredSurfaceService, state: BrowserWorldState, refs: readonly Ref[]) {
  const result = service.project(state, slot, refs);
  assert.ok(result.ok);
  return result.projection;
}

test('durable material retains full linear values, exact preset version and batch independence across JSON reload', async () => {
  const runtime = await bootstrap([module]);
  try {
    const surface = runtime.read(StoredSurfaceService);
    const built = build(runtime.read(StoredStructureService));
    const tint: [number, number, number] = [...customTint];
    const change = { ...bronze, tint };
    const applied = confirmed(built, paint(surface, built, [{ ref: wall, appearance: change }, { ref: beam, appearance: marble }]));
    assert.equal(Object.hasOwn(built, 'surfaceState'), false);
    assert.equal(applied.receipt.type, 'edit-surface');
    tint[0] = 0.99;
    const reopened = JSON.parse(JSON.stringify(applied.nextState)) as BrowserWorldState;
    assert.ok(isStoredSurfaceSnapshot(reopened, slot));
    const readable = project(surface, reopened, [root, beam, wall, wall]);
    assert.equal(readable.entries.length, 2);
    assert.deepEqual(readable.read(wall), bronze);
    assert.deepEqual(readable.read(beam), marble);
    assert.equal(readable.read(root), null);
    assert.equal(readable.read({ ...wall, partId: 'unknown' }), null);
    assert.ok(Object.isFrozen(readable.read(wall)?.tint));
    assert.equal(catalog.read({ id: 'bronze', revision: 3 })?.revision, 3);
    const inverse = confirmed(reopened, surface.planUndo(reopened));
    assert.equal(JSON.stringify({ ...inverse.nextState, revision: 1 }), JSON.stringify(built));
  } finally { runtime.dispose(); }
});

test('whole objects and parts project in edit order, survive moves and names, and reappear only on a restored live Ref', async () => {
  const runtime = await bootstrap([module]);
  try {
    const surface = runtime.read(StoredSurfaceService);
    const structures = runtime.read(StoredStructureService);
    assert.ok(structures.planEdit && structures.planRename);
    const built = build(structures);
    const first = confirmed(built, paint(surface, built, [{ ref: wall, appearance: bronze }])).nextState;
    const whole = confirmed(first, paint(surface, first, [{ ref: root, appearance: marble }])).nextState;
    const batch = confirmed(whole, paint(surface, whole, [{ ref: root, appearance: marble }, { ref: wall, appearance: bronze }])).nextState;
    assert.deepEqual(project(surface, whole, [wall]).read(wall), marble);
    assert.deepEqual(project(surface, batch, [wall, beam]).entries, [{ ref: beam, appearance: marble }, { ref: wall, appearance: bronze }]);
    const prior = confirmed(batch, surface.planUndo(batch)).nextState;
    assert.deepEqual(project(surface, prior, [wall]).read(wall), marble);
    const renamed = confirmed(batch, structures.planRename(batch, { expectedRevision: batch.revision, structureId: 'structure-1', name: '新门名' })).nextState;
    const pivot = [0, 0, 0] as const;
    const destination = [4, 0, 4] as const;
    const before = renamed.structureState!.structures[0]!;
    const moved = confirmed(renamed, structures.planEdit(renamed, { ok: true, kind: 'pose', expectedRevision: renamed.revision, before,
      after: { ...before, ops: [{ ...before.ops[0]!, aabb: { min: [4, 0, 4], max: [6, 2, 6] } }] }, quarterTurns: 0,
      pivotBeforeCells: pivot, pivotAfterCells: destination })).nextState;
    assert.deepEqual(project(surface, moved, [wall]).read(wall), bronze);
    const removed = confirmed(moved, structures.planEdit(moved, { ok: true, expectedRevision: moved.revision, kind: 'delete',
      before: moved.structureState!.structures[0]!, after: null })).nextState;
    assert.equal(project(surface, removed, [root, wall]).read(wall), null);
    assert.equal(surface.planUndo(removed), null);
    const restored = confirmed(removed, structures.planUndo(removed)).nextState;
    assert.deepEqual(project(surface, restored, [wall]).read(wall), bronze);
    assert.equal(project(surface, restored, []).read(wall), null);
  } finally { runtime.dispose(); }
});

test('unauthorized roster, stale fields, unknown catalog versions, oversize batches and changed unrelated state fail closed', async () => {
  const runtime = await bootstrap([module]);
  try {
    const surface = runtime.read(StoredSurfaceService);
    const state = build(runtime.read(StoredStructureService));
    const scope = scopeFor(state);
    const selection = { scope, targets: [{ ref: wall, appearance: null }] };
    const plan = { scope, changes: [{ ref: wall, appearance: bronze }] };
    assert.equal(surface.planEdit(state, plan, { ...selection, scope: { ...scope, selectionToken: 'different' } }, catalog).ok, false);
    assert.equal(surface.planEdit(state, plan, { ...selection, targets: [{ ref: beam, appearance: null }] }, catalog).ok, false);
    assert.equal(paint(surface, state, [{ ref: { ...wall, entityId: 'structure-999' }, appearance: bronze }]).ok, false);
    assert.equal(paint(surface, state, [{ ref: wall, appearance: { ...bronze, preset: { id: 'stone', revision: 1 } } }]).ok, false);
    assert.equal(paint(surface, state, [{ ref: wall, appearance: { ...bronze, category: 'glass' } }]).ok, false);
    assert.equal(paint(surface, state, [{ ref: wall, appearance: { ...bronze, normalStrength: 2.1 } }]).ok, false);
    assert.equal(paint(surface, state, new Array(16_385).fill({ ref: wall, appearance: bronze })).ok, false);
    const verified = confirmed(state, surface.planEdit(state, plan, selection, catalog));
    assert.equal(isStoredSurfaceSnapshot(verified.nextState, 'parallel-slot'), false);
    assert.equal(validStoredSurfaceTransition(state, verified.nextState, { type: 'build', revision: 2 }), false);
    assert.equal(validStoredSurfaceTransition(state, { ...verified.nextState, lastHouseId: 'house-2' }, verified.receipt), false);
    const forged = { ...verified.nextState, surfaceState: { schemaVersion: 1, edits: [verified.nextState.surfaceState!.edits[0],
      verified.nextState.surfaceState!.edits[0]] } };
    assert.equal(isStoredSurfaceSnapshot(forged, slot), false);
  } finally { runtime.dispose(); }
});

test('surface, water, environment, structure and house histories obey a shared last-edit order', async () => {
  const runtime = await bootstrap([module]);
  try {
    const surface = runtime.read(StoredSurfaceService);
    const structure = runtime.read(StoredStructureService);
    const environment = runtime.read(StoredEnvironmentService);
    const water = runtime.read(StoredWaterService);
    const added = build(structure);
    const light = confirmed(added, environment.planEdit(added, { kind: 'apply', expectedRevision: 1,
      environment: { preset: 'clear', sunAzimuth: 0, sunElevation: 0.4, fog: { density: 0, height: 0 }, exposure: 0.5, sky: 'clear' } })).nextState;
    const wet = confirmed(light, water.planEdit(light, { expectedRevision: 2, region: { regionId: 'pool', seed: 7,
      width: 3, height: 3, originCellX: -1, originCellZ: -1, metersPerCell: 0.25, metersPerHeightUnit: 0.01 },
      sources: [{ kind: 'set', source: { id: 'inlet', cellX: 0, cellZ: 0, targetDepthUnits: 9, maxUnitsPerTick: 1 } }] })).nextState;
    const plated = confirmed(wet, paint(surface, wet, [{ ref: wall, appearance: bronze }])).nextState;
    assert.equal(structure.planUndo(plated), null);
    assert.equal(environment.planUndo(plated), null);
    assert.equal(water.planUndo(plated), null);
    assert.equal(validStoredSurfaceTransition(plated, { ...plated, revision: 5 }, { type: 'undo', revision: 5 }), false);
    const house = { id: 'house-5', x: 40, z: 40, floors: 1, doorColor: '#aa3a2b' };
    const builtHouse = { ...plated, revision: 5, houses: [house], lastHouseId: house.id, undo: [{ type: 'build', houseId: house.id, before: null, lastHouseId: null }] };
    assert.equal(surface.planUndo(builtHouse), null);
    const undoHouse = { ...plated, revision: 6 };
    assert.ok(validStoredSurfaceTransition(builtHouse, undoHouse, { type: 'undo', revision: 6 }));
    const noSurface = confirmed(undoHouse, surface.planUndo(undoHouse)).nextState;
    const noWater = confirmed(noSurface, water.planUndo(noSurface)).nextState;
    const noEnv = confirmed(noWater, environment.planUndo(noWater)).nextState;
    assert.deepEqual(confirmed(noEnv, structure.planUndo(noEnv)).nextState, { ...initial, revision: 10 });
  } finally { runtime.dispose(); }
});

test('authoritative episode stores material, checkpoints and undo, with identical replay digests', async () => {
  const runtime = await bootstrap([module]);
  try {
    const surface = runtime.read(StoredSurfaceService);
    const built = build(runtime.read(StoredStructureService));
    const material = confirmed(built, paint(surface, built, [{ ref: root, appearance: bronze }]));
    const undo = confirmed(material.nextState, surface.planUndo(material.nextState));
    const recorder = createStoredWorldEpisodeRecorder({ candidateId: 'surface-fixture', seed: 7, tickRateHz: 60, firstTick: 1, endTick: 4 },
      { state: built, head: { slot, schemaVersion: 2, writerEpoch: 1, worldRevision: 1, checkpointId: null, logTail: 1, seed: 7 }, checkpoints: [] });
    const record = (tick: number, plan: Extract<CheckpointPlan, { ok: true }>) => recorder.recordCommit({
      admittedTick: tick, requestId: `surface-${tick}`, origin: 'panel', result: { duplicate: false, state: plan.nextState, receipt: plan.receipt } });
    record(1, material);
    recorder.recordCheckpoint({ admittedTick: 1, requestId: 'with-material', checkpoint: { name: '黄铜', revision: 2 } });
    record(2, undo);
    record(3, { nextState: { ...material.nextState, revision: 4 }, receipt: { revision: 4, type: 'restore-checkpoint', checkpointName: '黄铜' }, ok: true });
    record(4, { nextState: { ...undo.nextState, revision: 5 }, receipt: { revision: 5, type: 'undo-checkpoint-restore' }, ok: true });
    const blob = await recorder.finish({ schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: [1, 2, 3, 4].map(simTick => ({ simTick, buttons: 0, paused: false, look: [] })) });
    const readback = await replayStoredWorldEpisode(blob);
    assert.deepEqual(await replayStoredWorldEpisode(blob), readback);
    assert.equal(new Set(readback.map(row => row.sha256)).size, 5);
  } finally { runtime.dispose(); }
});
