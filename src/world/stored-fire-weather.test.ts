import assert from 'node:assert/strict';
import test from 'node:test';
import { StoredEnvironmentService } from '../contracts/services/environment.ts';
import type { FireSource, FireWeatherArchive } from '../contracts/services/fire-weather.ts';
import { StoredFireWeatherService } from '../contracts/services/stored-fire-weather.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import { StoredWaterService } from '../contracts/services/stored-water.ts';
import type { BrowserWorldState, CheckpointPlan } from '../contracts/services/world.ts';
import { bootstrap, createStoredWorldEpisodeRecorder, isStoredFireWeatherSnapshot, normalizeStoredFireWeatherArchive,
  replayStoredWorldEpisode, validStoredFireWeatherTransition } from '../kernel/index.ts';
import { module } from './index.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const fire: FireSource = { id: 'garden-fire', originMeters: [1, 0, 2], radiusMeters: 8, depthMeters: 1, speedMetersPerSecond: 3 };
const set = { kind: 'set', source: fire } as const;
const terrain = () => ({ groundMeters: new Float64Array(625), present: new Uint8Array(625).fill(1) });

function checked(before: BrowserWorldState, plan: CheckpointPlan | null) {
  assert.ok(plan?.ok);
  assert.equal(isStoredFireWeatherSnapshot(plan.nextState), true);
  assert.equal(validStoredFireWeatherTransition(before, plan.nextState, plan.receipt), true);
  return plan;
}

test('fire weather writes rain and wind together, skips noop requests and restarts an explicitly replaced ID', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredFireWeatherService);
    assert.equal(Object.hasOwn(initial, 'fireWeatherState'), false);
    assert.equal(service.planEdit(initial, { expectedRevision: 0, weather: { rainRate: 0 } }).ok, false);
    const one = checked(initial, service.planEdit(initial, { expectedRevision: 0,
      weather: { rainRate: 0.75, windSpeedMetersPerSecond: 5, windYawDegrees: 90 }, sources: [set] })).nextState;
    const stopped = checked(one, service.planEdit(one, { expectedRevision: 1, weather: { rainRate: 0 } })).nextState;
    assert.deepEqual(stopped.fireWeatherState?.weather, { rainRate: 0, windSpeedMetersPerSecond: 5, windYawDegrees: 90 });
    assert.deepEqual(service.planEdit(stopped, { expectedRevision: 2, weather: { rainRate: -0 } }),
      { ok: false, reason: 'NO_CHANGE', message: '天气没有变化。' });
    const replaced = checked(stopped, service.planEdit(stopped, { expectedRevision: 2, sources: [set] })).nextState;
    assert.equal(replaced.fireWeatherState?.sources[0]?.generation, 3);
    const reset = service.projectDelta(stopped, replaced, 2, terrain);
    assert.ok(reset.ok);
    assert.deepEqual(reset.change.sources?.map(change => change.kind), ['set']);
    const removed = checked(replaced, service.planEdit(replaced, { expectedRevision: 3,
      sources: [{ kind: 'remove', id: fire.id }] })).nextState;
    assert.equal(removed.fireWeatherState?.sources.length, 0);
    const restore = checked(removed, service.planUndo(removed)).nextState;
    assert.deepEqual(restore.fireWeatherState, replaced.fireWeatherState);
    const undoReplacement = checked(restore, service.planUndo(restore)).nextState;
    assert.equal(undoReplacement.fireWeatherState?.sources[0]?.generation, 1);
    const undoStop = checked(undoReplacement, service.planUndo(undoReplacement)).nextState;
    const undoAll = checked(undoStop, service.planUndo(undoStop)).nextState;
    assert.equal(JSON.stringify({ ...undoAll, revision: 0 }), JSON.stringify(initial));
  } finally { runtime.dispose(); }
});

test('fire weather rejects stale, forged and malformed edits and projects safe detached terrain', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredFireWeatherService);
    for (const request of [
      { expectedRevision: 1, sources: [set] },
      { expectedRevision: 0, sources: [set, set] },
      { expectedRevision: 0, sources: [{ kind: 'remove', id: fire.id } as const] },
      { expectedRevision: 0, weather: { windSpeedMetersPerSecond: 51 } },
      { expectedRevision: 0, sources: [{ ...set, source: { ...fire, radiusMeters: 101 } }] },
    ]) assert.equal(service.planEdit(initial, request).ok, false);
    const plan = checked(initial, service.planEdit(initial, { expectedRevision: 0, sources: [set] }));
    const state = plan.nextState;
    const saved = structuredClone(state.fireWeatherState!);
    assert.equal(isStoredFireWeatherSnapshot({ ...state, fireWeatherState: { ...saved, sources: [{ source: fire, generation: 0 }] } }), false);
    assert.equal(isStoredFireWeatherSnapshot({ ...state, fireWeatherState: { ...saved, ages: [9] } }), false);
    assert.equal(validStoredFireWeatherTransition(initial, state, { ...plan.receipt, type: 'build' }), false);
    assert.equal(validStoredFireWeatherTransition(initial, { ...state, lastHouseId: 'unexpected' }, plan.receipt), false);
    const column = terrain();
    const normal = service.projectConfig(state, () => column, () => -Infinity);
    assert.ok(normal.ok);
    column.present[312] = 0;
    assert.equal(normal.config.sources?.[0]?.terrain.present[312], 1);
    assert.equal(service.projectDelta(initial, state, 0, () => column).ok, false);
    const next = { ...state, revision: 2 };
    const dirty = service.projectDelta(state, next, 1, () => column, [fire.id]);
    assert.ok(dirty.ok);
    assert.deepEqual(dirty.change.sources?.map(change => change.kind), ['terrain']);
    assert.deepEqual(service.projectDelta(state, next, 1, () => null), { ok: true, change: { expectedRevision: 1, worldRevision: 2 } });
  } finally { runtime.dispose(); }
});

test('fire, water, environment and structure undo follow their durable revision and older house depth', async () => {
  const runtime = await bootstrap([module]);
  try {
    const fires = runtime.read(StoredFireWeatherService);
    const water = runtime.read(StoredWaterService);
    const environment = runtime.read(StoredEnvironmentService);
    const structures = runtime.read(StoredStructureService);
    const lighting = environment.planEdit(initial, { expectedRevision: 0, kind: 'apply', environment: {
      preset: 'custom', sunAzimuth: 0, sunElevation: 0.7, fog: { density: 0, height: 0 }, exposure: 0.7, sky: 'clear',
    } });
    assert.ok(lighting.ok);
    const pond = water.planEdit(lighting.nextState, { expectedRevision: 1, region: { regionId: 'garden', seed: 7,
      originCellX: 0, originCellZ: 0, width: 4, height: 4, metersPerCell: 0.25, metersPerHeightUnit: 0.05 },
      sources: [{ kind: 'set', source: { id: 'spring', cellX: 0, cellZ: 0, targetDepthUnits: 1, maxUnitsPerTick: 1 } }] });
    assert.ok(pond.ok);
    const block = structures.planAdd(pond.nextState, { dependencies: { worldRevision: 2 }, touchedChunks: ['0,0,0'], touchedEntities: [],
      ops: [{ type: 'fillBox', aabb: { min: [0, 0, 0], max: [2, 2, 2] }, materialId: 'stone' }] });
    assert.ok(block.ok);
    const weather = checked(block.nextState, fires.planEdit(block.nextState,
      { expectedRevision: 3, weather: { rainRate: 0.8 }, sources: [set] })).nextState;
    assert.equal(structures.planUndo(weather), null);
    assert.equal(water.planUndo(weather), null);
    assert.equal(environment.planUndo(weather), null);
    const house = { ...weather, revision: 5, undo: ['house edit'] };
    assert.equal(fires.planUndo(house), null);
    assert.equal(validStoredFireWeatherTransition(house, { ...weather, revision: 6 }, { type: 'undo', revision: 6 }), true);
    assert.equal(validStoredFireWeatherTransition(weather, { ...weather, revision: 5 }, { type: 'undo', revision: 5 }), false);
    const inverse = checked(weather, fires.planUndo(weather));
    assert.deepEqual(inverse.nextState, { ...block.nextState, revision: 5 });
    assert.ok(structures.planUndo(inverse.nextState)?.ok);
  } finally { runtime.dispose(); }
});

test('there is a replayable authoritative fire edit and two matching hashes through a saved checkpoint', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredFireWeatherService);
    const on = checked(initial, service.planEdit(initial, { expectedRevision: 0, weather: { rainRate: 0.6 }, sources: [set] }));
    const reverted = checked(on.nextState, service.planUndo(on.nextState));
    const recorder = createStoredWorldEpisodeRecorder({ candidateId: 'fire-durable-fixture', seed: 7, tickRateHz: 60, firstTick: 1, endTick: 2 },
      { state: initial, head: { slot: 'fixture', schemaVersion: 2, writerEpoch: 1, worldRevision: 0, checkpointId: null, logTail: 0, seed: 7 },
        checkpoints: [] });
    recorder.recordCommit({ admittedTick: 1, requestId: 'fire-edit', origin: 'fixture', result: {
      duplicate: false, receipt: on.receipt, state: on.nextState,
    } });
    recorder.recordCheckpoint({ admittedTick: 1, requestId: 'fire-save', checkpoint: { revision: 1, name: '火场' } });
    recorder.recordCommit({ admittedTick: 2, requestId: 'undo-fire', origin: 'fixture', result: {
      duplicate: false, receipt: reverted.receipt, state: reverted.nextState,
    } });
    const blob = await recorder.finish({ schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: [1, 2].map(simTick => ({ simTick, paused: false, buttons: 0, look: [] })) });
    const rows = await replayStoredWorldEpisode(blob);
    assert.deepEqual(await replayStoredWorldEpisode(blob), rows);
    assert.equal(new Set(rows.map(row => row.sha256)).size, 3);
  } finally { runtime.dispose(); }
});

test('settled fire snapshots require the exact revision and source roster, and keep solver ages separate', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(StoredFireWeatherService);
    const added = checked(initial, service.planEdit(initial, { expectedRevision: 0, sources: [set] })).nextState;
    const archive: FireWeatherArchive = { schemaVersion: 1, worldRevision: 1, localTick: 10, ages: [{ id: fire.id, ageTicks: 6 }] };
    assert.deepEqual(normalizeStoredFireWeatherArchive(archive, added), archive);
    assert.notEqual(normalizeStoredFireWeatherArchive(archive, added)?.ages, archive.ages);
    assert.equal(normalizeStoredFireWeatherArchive(archive, { ...added, revision: 2 }), null);
    for (const wrong of [
      { ...archive, ages: [] },
      { ...archive, ages: [{ id: 'unregistered', ageTicks: 6 }] },
      { ...archive, ages: [{ id: fire.id, ageTicks: 11 }] },
      { ...archive, ages: [{ id: fire.id, ageTicks: 6 }, { id: fire.id, ageTicks: 3 }] },
      { ...archive, terrain: [] },
    ]) assert.equal(normalizeStoredFireWeatherArchive(wrong, added), null);
    assert.equal(Object.hasOwn(added.fireWeatherState!, 'localTick'), false);
  } finally { runtime.dispose(); }
});
