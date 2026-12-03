import assert from 'node:assert/strict';
import test from 'node:test';
import { WaterAuthoringService, type WaterAuthoringContext } from '../contracts/services/water-authoring.ts';
import type { WaterTerrainChange } from '../contracts/services/water-world.ts';
import { bootstrap, storedWater } from '../kernel/index.ts';
import { module } from './index.ts';

const initial: WaterAuthoringContext = { state: { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] },
  worldSeed: 73, playerFeetMeters: [-0.01, 0.15, -4] };

function ground(cellX: number, cellZ: number): WaterTerrainChange { return { cellX, cellZ, floorUnits: 5, blocked: false }; }

test('ordinary here placement snaps actual feet to negative absolute cells and derives a finite deterministic region', async () => {
  const runtime = await bootstrap([module]);
  try {
    const water = runtime.read(WaterAuthoringService);
    const region = water.resolveRegion(initial);
    assert.ok(region.ok);
    assert.deepEqual(region.region, { regionId: 'water-49--32--32', seed: 73, width: 48, height: 48,
      originCellX: -32, originCellZ: -32, metersPerCell: 0.25, metersPerHeightUnit: 0.01 });
    assert.deepEqual(water.resolveRegion({ ...initial, playerFeetMeters: [-0.15, 0.14, -3.99] }),
      { ok: true, region: { ...region.region, regionId: 'water-49--32--32' } });
    const asked = { kind: 'place-here', requestId: 'UI-test-0182' } as const;
    const calls: [number, number][] = [];
    const planned = water.planSource(asked, initial, (x, z) => { calls.push([x, z]); return ground(x, z); });
    assert.ok(planned.ok);
    assert.equal(planned.sourceId, 'water-UI-test-0182');
    assert.deepEqual(calls, [[-1, -16]]);
    assert.deepEqual(planned.request.sources, [{ kind: 'set', source: { id: 'water-UI-test-0182', cellX: -1, cellZ: -16,
      targetDepthUnits: 50, maxUnitsPerTick: 2 } }]);
    const persisted = storedWater.planEdit(initial.state, planned.request);
    assert.ok(persisted.ok);
    assert.equal(persisted.nextState.waterState?.sources[0]?.id, planned.sourceId);
  } finally { runtime.dispose(); }
});

test('authorized source edits retain the same ID and do not move without verified ground', async () => {
  const runtime = await bootstrap([module]);
  try {
    const water = runtime.read(WaterAuthoringService);
    const added = water.planSource({ kind: 'place-here', requestId: 'wet-1' }, initial, ground);
    assert.ok(added.ok && added.sourceId);
    const saved = storedWater.planEdit(initial.state, added.request);
    assert.ok(saved.ok);
    const sourceId = added.sourceId;
    const actual = { ...initial, state: saved.nextState, authorizedSourceIds: [sourceId] };
    assert.deepEqual(water.planSource({ kind: 'remove', sourceId }, { ...actual, authorizedSourceIds: [] }, ground),
      { ok: false, code: 'NOT_AUTHORIZED', message: '请先选中有权编辑的水源。' });
    const update = water.planSource({ kind: 'update', sourceId, depthMeters: 0.7, moveHere: true },
      { ...actual, playerFeetMeters: [0.2, 0.1, -4.5] }, ground);
    assert.ok(update.ok);
    assert.deepEqual(update.request.sources, [{ kind: 'set', source: { id: sourceId, cellX: 0, cellZ: -18, targetDepthUnits: 70, maxUnitsPerTick: 2 } }]);
    const remove = water.planSource({ kind: 'remove', sourceId }, actual, () => { throw new Error('removal should not probe terrain'); });
    assert.ok(remove.ok);
    assert.deepEqual(remove.request.sources, [{ kind: 'remove', id: sourceId }]);
    assert.ok(storedWater.planEdit(actual.state, remove.request).ok);
    const retained = water.resolveRegion({ ...initial, activeRegion: added.request.region, playerFeetMeters: [50, 0, 50] });
    assert.deepEqual(retained, { ok: true, region: added.request.region });
  } finally { runtime.dispose(); }
});

test('ground failure, blocked columns, player height and unrepresentable rates yield distinct safe refusals', async () => {
  const runtime = await bootstrap([module]);
  try {
    const water = runtime.read(WaterAuthoringService);
    const intent = { kind: 'place-here', requestId: 'normal' } as const;
    const code = (result: ReturnType<WaterAuthoringService['planSource']>) => result.ok ? 'unexpected success' : result.code;
    assert.equal(code(water.planSource(intent, initial, () => null)), 'NO_TERRAIN');
    assert.equal(code(water.planSource(intent, initial, (x, z) => ({ ...ground(x, z), blocked: true }))), 'BLOCKED');
    assert.equal(code(water.planSource(intent, { ...initial, playerFeetMeters: [-0.01, 9, -4] }, ground)), 'UNSAFE_HEIGHT');
    assert.equal(code(water.planSource({ ...intent, inletMetersPerSecond: 0.1 }, initial, ground)), 'INVALID_AMOUNT');
    const resolved = water.resolveRegion(initial);
    assert.ok(resolved.ok);
    assert.equal(code(water.planSource(intent, { ...initial, activeRegion: resolved.region, playerFeetMeters: [50, 1, -4] }, ground)), 'OUTSIDE_REGION');
    const clipped = water.planTerrain(initial, [ground(-1, -16), ground(-1, -16)]);
    assert.equal(clipped.ok ? 'unexpected success' : clipped.code, 'INVALID_TERRAIN');
    const actual = water.planTerrain(initial, [{ ...ground(-1, -15), blocked: true }, ground(-1, -16)]);
    assert.ok(actual.ok && storedWater.planEdit(initial.state, actual.request).ok);
    assert.deepEqual(actual.request.terrain, [ground(-1, -16), { ...ground(-1, -15), blocked: true }]);
  } finally { runtime.dispose(); }
});
