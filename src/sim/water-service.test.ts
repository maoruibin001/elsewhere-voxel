import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleDef } from '../contracts/kernel.ts';
import { FieldKinds, FieldService, type WaterRegionConfig, type WaterSample } from '../contracts/services/field.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as simModule } from './index.ts';

const config = (): WaterRegionConfig => ({
  regionId: 'test-region', originCellX: -3, originCellZ: 8, width: 2, height: 1,
  floor: new Int32Array(2), depth: Uint16Array.of(40, 0), barriers: new Uint8Array(2),
  worldRevision: 7, metersPerHeightUnit: 0.125, unitsPerEdge: 10,
});

const sample = (): WaterSample => ({ simTick: -1, worldRevision: -1, depthUnits: -1, depthMeters: -1, wet: true });

test('the public service advances only in sim, with a consistent configured clock origin', async () => {
  async function run(initialTick: number, reorder: boolean) {
    const seen: Array<[string, number, number, number]> = [];
    const reader: ModuleDef = { id: 'water-reader', requires: [FieldService], install(ctx) {
      const service = ctx.use(FieldService);
      const target = sample();
      const settings = config();
      service.configureWater(initialTick ? { ...settings, initialTick } : settings);
      const observe = (phase: string, tick: number) => {
        assert.equal(service.readWater(settings.regionId, -2, 8, target), true);
        assert.equal(target.simTick, service.waterAccount(settings.regionId)!.simTick);
        seen.push([phase, tick, target.simTick, target.depthUnits]);
      };
      ctx.schedule({ id: 'fixture.before-water', phase: 'behavior', run(step) { observe('behavior', step.simTick); } });
      ctx.schedule({ id: 'fixture.after-water', phase: 'admit', run(step) { observe('admit', step.simTick); } });
    } };
    const host = await bootstrap(reorder ? [simModule, reader] : [reader, simModule]);
    try {
      host.advanceFrame(0);
      assert.deepEqual(seen, []);
      host.stepTo(2);
      assert.equal(host.read(FieldService).waterAccount('test-region')!.totalUnits, 40);
      assert.throws(() => host.read(FieldService).configureWater(config()), /first simulation step/);
      return seen;
    } finally {
      host.dispose();
    }
  }

  assert.deepEqual(await run(0, false), [
    ['behavior', 1, 0, 0], ['admit', 1, 1, 10], ['behavior', 2, 1, 10], ['admit', 2, 2, 20],
  ]);
  const shifted = await run(41, false);
  assert.deepEqual(await run(41, true), shifted);
  assert.deepEqual(shifted, [
    ['behavior', 1, 41, 0], ['admit', 1, 42, 10], ['behavior', 2, 42, 10], ['admit', 2, 43, 20],
  ]);
});

test('configuration owns its seed and metadata, and rejected replacement preserves both', async () => {
  const host = await bootstrap([simModule]);
  try {
    const field = host.read(FieldService);
    const settings = { ...config() };
    const target = sample();
    assert.equal(field.waterAccount(settings.regionId), null);
    assert.equal(field.readWater(settings.regionId, -3, 8, target), false);
    assert.deepEqual(target, sample());
    field.configureWater(settings);
    settings.floor.fill(100);
    settings.depth!.fill(0);
    settings.barriers!.fill(1);
    settings.originCellX = 77;
    settings.worldRevision = 99;
    settings.metersPerHeightUnit = 3;

    for (const invalid of [
      { ...config(), regionId: '  ' },
      { ...config(), originCellX: Number.MAX_SAFE_INTEGER },
      { ...config(), originCellZ: 1.2 },
      { ...config(), worldRevision: -1 },
      { ...config(), metersPerHeightUnit: 0 },
      { ...config(), metersPerHeightUnit: Number.MAX_VALUE },
      { ...config(), floor: new Int32Array(1) },
    ]) assert.throws(() => field.configureWater(invalid));

    assert.equal(field.readWater('test-region', -3, 8, target), true);
    assert.deepEqual(target, { simTick: 0, worldRevision: 7, depthUnits: 40, depthMeters: 5, wet: true });
    const previous = { ...target };
    for (const [id, x, z] of [
      ['missing-region', -3, 8], ['test-region', -4, 8], ['test-region', -1, 8],
      ['test-region', -3, 9], ['test-region', -3.5, 8], ['test-region', -3, NaN],
    ] as const) {
      assert.equal(field.readWater(id, x, z, target), false);
      assert.deepEqual(target, previous);
    }
    assert.equal(field.readWater('test-region', -2, 8, target), true);
    assert.deepEqual(target, { simTick: 0, worldRevision: 7, depthUnits: 0, depthMeters: 0, wet: false });
    host.stepTo(1);
    assert.equal(field.readWater('test-region', -2, 8, target), true);
    assert.deepEqual(target, { simTick: 1, worldRevision: 7, depthUnits: 10, depthMeters: 1.25, wet: true });
  } finally {
    host.dispose();
  }
});

test('the registry creates detached solvers, and a hosted region can be replaced before sim only', async () => {
  const reader: ModuleDef = { id: 'water-detached-reader', requires: [FieldService], install(ctx) {
    const kind = ctx.registry(FieldKinds).get('water');
    assert.equal(kind?.kind, 'water');
    const options = { ...config(), initialTick: 10 };
    const first = kind!.create(options);
    const second = kind!.create(options);
    first.step(11);
    assert.equal(first.depthAt(1, 0), 10);
    assert.equal(first.account().simTick, 11);
    assert.equal(second.depthAt(1, 0), 0);
    assert.equal(second.account().simTick, 10);
    const field = ctx.use(FieldService);
    assert.equal(field.waterAccount(options.regionId), null);
    field.configureWater(options);
    field.configureWater({ ...options, regionId: 'replacement', worldRevision: 12 });
    assert.equal(field.waterAccount(options.regionId), null);
    assert.equal(field.waterAccount('replacement')!.worldRevision, 12);
  } };
  const host = await bootstrap([simModule, reader]);
  const field = host.read(FieldService);
  host.dispose();
  assert.equal(field.waterAccount('replacement'), null);
  assert.throws(() => field.configureWater(config()), /first simulation step/);
});

test('the first sim pass closes configuration even when the module has no region', async () => {
  const host = await bootstrap([simModule]);
  try {
    const field = host.read(FieldService);
    host.stepTo(1);
    assert.throws(() => field.configureWater(config()), /first simulation step/);
    assert.equal(field.waterAccount('test-region'), null);
  } finally {
    host.dispose();
  }
});
