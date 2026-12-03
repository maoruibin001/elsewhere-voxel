import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { type EntityHandle, World } from '@forgeax/engine/ecs';
import { Instances, Visibility, VisibilityStateValue } from '@forgeax/engine/render';
import { defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import type { FireSourceSample, FireWeatherReadback } from '../contracts/services/fire-weather.ts';
import { createInstanceRows, createRainDrops, fireSide, instanceStride, rainLimit } from './internal/fire-weather-visuals.ts';
import { fireWeatherRender } from './internal/fire-weather-render.ts';

const origin = [0, 0, 0] as const;

test('native instance rows mirror wet suppression, real active cells, wind reversal, and stop', () => {
  const world = new World();
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) {
    assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
  }
  world.bindAssets(assets).unwrap();
  let count = 1;
  let wetCenter = false;
  let staleCell = false;
  let sourcePresent = true;
  let state: FireWeatherReadback | null = {
    simTick: 8, worldRevision: 3, weather: { rainRate: .25, windSpeedMetersPerSecond: 8, windYawDegrees: 0 }, sources: [],
  };
  const renderer = fireWeatherRender.bind({ world, assets }, {
    read() {
      return state && { ...state, sources: sourcePresent ? [{ id: 'grass', ageTicks: 70,
        burningCells: count, seedHasTerrain: true, waterCoveredCells: wetCenter ? 1 : 0 }] : [] };
    },
    sampleSource(id, x, z, out: FireSourceSample) {
      if (!state || id !== 'grass') return false;
      const center = x === 12 && z === 12;
      const active = count !== 0 && (wetCenter ? x === 13 && z === 12 : center);
      Object.assign(out, { simTick: state.simTick + Number(staleCell), worldRevision: state.worldRevision,
        xMeters: x - 12, zMeters: z - 12, groundMeters: 0, present: true,
        burning: active, waterCovered: wetCenter && center });
      return true;
    },
  }, 17);
  const rows = (entity: number) => world.get(entity as EntityHandle, Instances).unwrap().transforms;
  try {
    const started = renderer.sync(origin);
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.deepEqual([started.frame.burningCells, started.frame.rainDrops], [1, 40]);
    const [flame, rain] = renderer.bindings();
    assert.equal(flame?.semanticClass, 'environment/fire');
    assert.equal(rain?.semanticClass, 'environment/rain');
    const fireEntity = flame!.entity, rainEntity = rain!.entity;
    const center = (12 * fireSide + 12) * instanceStride;
    assert.ok(rows(fireEntity)[center]! > .9);
    assert.equal(rows(fireEntity)[center + instanceStride], 0);
    assert.ok(rows(rainEntity)[4]! > 0);
    assert.equal(rows(rainEntity)[40 * instanceStride], 0);
    assert.deepEqual(renderer.sync(origin), { ...started, changed: false });

    wetCenter = true;
    state = { ...state, simTick: 9, worldRevision: 4, weather: { ...state.weather, windYawDegrees: 180 } };
    assert.equal(renderer.sync(origin).ok, true);
    assert.equal(rows(fireEntity)[center], 0);
    assert.ok(rows(fireEntity)[center + instanceStride]! > .9);
    assert.ok(rows(rainEntity)[4]! < 0);
    assert.deepEqual(renderer.bindings().map(row => row.entity), [fireEntity, rainEntity]);

    staleCell = true;
    state = { ...state, simTick: 10 };
    const stale = renderer.sync(origin);
    assert.equal(stale.ok ? '' : stale.reason, 'STALE_FIELD');
    assert.deepEqual(renderer.bindings(), []);
    staleCell = false;
    count = 0;
    state = { ...state, simTick: 11, weather: { ...state.weather, rainRate: 0 } };
    const stopped = renderer.sync(origin);
    assert.equal(stopped.ok && stopped.frame.rainDrops, 0);
    assert.equal(world.get(rainEntity as EntityHandle, Visibility).unwrap().state, VisibilityStateValue.hidden);
    assert.equal(world.get(fireEntity as EntityHandle, Visibility).unwrap().state, VisibilityStateValue.hidden);
    sourcePresent = false;
    state = { ...state, simTick: 12 };
    assert.equal(renderer.sync(origin).ok, true);
    assert.equal(world.get(fireEntity as EntityHandle, Visibility).ok, false);
    state = null;
    const ended = renderer.sync(origin);
    assert.equal(ended.ok ? '' : ended.reason, 'NO_FIELD');
  } finally { renderer.dispose(); }
});

test('rain rows use fixed tick and deterministic focus/seed without changing stable slots', () => {
  const drop = createRainDrops(17), sameDrop = createRainDrops(17), otherDrop = createRainDrops(18);
  const rows = createInstanceRows(rainLimit), repeated = createInstanceRows(rainLimit), other = createInstanceRows(rainLimit);
  drop(rows, 40, 80, [1, .5, 3], 12, 22);
  sameDrop(repeated, 40, 80, [1, .5, 3], 12, 22);
  otherDrop(other, 40, 80, [1, .5, 3], 12, 22);
  assert.deepEqual(rows, repeated);
  assert.notDeepEqual(rows, other);
  drop(rows, 20, 81, [1, .5, 3], 12, 22);
  assert.notDeepEqual(rows, repeated);
  assert.equal(rows[19 * instanceStride]! > 0, true);
  assert.equal(rows[20 * instanceStride], 0);
  assert.equal(rows[20 * instanceStride + 15], 1);
});
