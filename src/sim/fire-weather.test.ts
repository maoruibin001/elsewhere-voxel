import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { FireWeatherService, type FireWeatherSession } from '../contracts/services/fire-weather.ts';
import { WaterWorldService, type WaterColumnSample } from '../contracts/services/water-world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as sim } from './index.ts';
import { createFireWeatherField } from './internal/fire-weather.ts';

const cells = 625;
const center = 12;
const centerIndex = 312;
const flat = () => ({ groundMeters: new Float64Array(cells), present: new Uint8Array(cells).fill(1) });
const fire = { id: 'fire-1', originMeters: [0, 0, 0] as const, radiusMeters: 12, depthMeters: 1, speedMetersPerSecond: 3 };
const dry = () => -Infinity;
type Field = ReturnType<typeof createFireWeatherField>;
type Column = Parameters<FireWeatherSession['sampleSource']>[3];
type Point = Parameters<Field['sampleAt']>[3];

function cell(field: FireWeatherSession, x: number, z = center) {
  const out = {} as Column;
  assert.ok(field.sampleSource(fire.id, x, z, out));
  return out;
}

function admit(field: Field, change: Parameters<Field['prepare']>[0], simTick: number) {
  const next = field.prepare(change);
  assert.ok(next.ok);
  assert.deepEqual(field.publish(next.prepared, simTick), { ok: true });
  assert.equal(field.exportState(), null);
}

test('fixed fire reverses directional advance and exact rain threshold without resetting its age', () => {
  let tick = 1;
  const field = createFireWeatherField({
    worldRevision: 0, weather: { windSpeedMetersPerSecond: 20 }, sources: [{ source: fire, terrain: flat() }],
    readWaterSurface: dry,
  }, undefined, () => tick);
  for (; tick <= 60; tick++) field.step();
  assert.equal(cell(field, center + 5).burning, true);
  assert.equal(cell(field, center - 5).burning, false);
  assert.equal(cell(field, center, center + 3).burning, true);
  assert.equal(cell(field, center, center + 4).burning, false);

  admit(field, { expectedRevision: 0, worldRevision: 1, weather: { windYawDegrees: 180, rainRate: 0.64 } }, tick);
  assert.equal(cell(field, center + 5).burning, true);
  field.step();
  tick++;
  assert.equal(cell(field, center + 5).burning, false);
  assert.equal(cell(field, center - 5).burning, true);
  assert.deepEqual(field.read()?.weather, { rainRate: 0.64, windSpeedMetersPerSecond: 20, windYawDegrees: 180 });

  admit(field, { expectedRevision: 1, worldRevision: 2, weather: { rainRate: 0.65 } }, tick);
  field.step();
  tick++;
  assert.equal(field.read()?.sources[0]?.burningCells, 0);
  assert.equal(field.read()?.sources[0]?.ageTicks, 62);
  admit(field, { expectedRevision: 2, worldRevision: 3, weather: { rainRate: 0 } }, tick);
  field.step();
  assert.equal(cell(field, center - 5).burning, true);
  assert.equal(field.read()?.sources[0]?.ageTicks, 63);
  assert.deepEqual(field.read()?.weather, { rainRate: 0, windSpeedMetersPerSecond: 20, windYawDegrees: 180 });
});

test('actual water-world sim suppresses fire from the same tick and uses surface height rather than visual labels', async () => {
  let field: FireWeatherSession | undefined;
  const waterSample = {} as WaterColumnSample;
  const host = await bootstrap([sim, {
    id: 'test-authoritative-fire-water',
    requires: [FireWeatherService, WaterWorldService],
    install(ctx) {
      const water = ctx.use(WaterWorldService).open({
        regionId: 'fire-lake', worldRevision: 0, originCellX: 0, originCellZ: 0,
        metersPerCell: 1, metersPerHeightUnit: 0.01, seed: 7, width: 2, height: 1, floor: new Int32Array([0, 0]),
        sources: [{ id: 'wet-source', cellX: 0, cellZ: 0, targetDepthUnits: 8, maxUnitsPerTick: 4 }],
      });
      field = ctx.use(FireWeatherService).open({
        worldRevision: 0,
        sources: [{ source: fire, terrain: flat() }],
        readWaterSurface(x, z) {
          return water.sampleColumn(Math.floor(x), Math.floor(z), waterSample) && waterSample.wet
            ? waterSample.surfaceMeters : -Infinity;
        },
      });
    },
  }], { seed: 5 });
  try {
    assert.ok(field);
    assert.equal(cell(field, center).burning, true);
    host.stepTo(1);
    assert.equal(cell(field, center).simTick, waterSample.simTick);
    assert.equal(cell(field, center).burning, false);
    assert.equal(cell(field, center).waterCovered, true);
    const point = {} as Point;
    assert.equal(field.sampleAt(0, 0, 0, point), true);
    assert.ok(point.waterDepthMeters > 0);
    assert.equal(point.burning, false);
    const higherGround = flat();
    higherGround.groundMeters[centerIndex] = 1;
    const above = createFireWeatherField({
      worldRevision: 0, sources: [{ source: fire, terrain: higherGround }],
      readWaterSurface: () => point.waterDepthMeters,
    }, undefined, () => 1);
    assert.equal(cell(above, center).burning, true);
    assert.equal(cell(above, center).waterCovered, false);
  } finally { host.dispose(); }
});

test('holes and the radius bound constrain spread and dirty terrain retains age', () => {
  const terrain = flat();
  for (let z = 0; z < 25; z++) terrain.present[z * 25 + center + 1] = 0;
  const field = createFireWeatherField({
    worldRevision: 0, sources: [{ source: fire, terrain }], readWaterSurface: dry,
  }, undefined, () => 361);
  for (let tick = 0; tick < 360; tick++) field.step();
  assert.equal(cell(field, center + 1).present, false);
  assert.equal(cell(field, center + 2).burning, false);
  assert.equal(cell(field, 0, 0).burning, false);
  assert.equal(cell(field, center - 11).burning, true);
  admit(field, { expectedRevision: 0, worldRevision: 1, sources: [{ kind: 'terrain', id: fire.id, terrain: flat() }] }, 361);
  field.step();
  assert.equal(field.read()?.sources[0]?.ageTicks, 361);
  assert.equal(cell(field, center + 2).burning, true);
  assert.equal(cell(field, 0, 0).burning, false);

  const point = {} as Point;
  field.sampleAt(0, 2, 0, point);
  assert.equal(point.burning, false);
  field.sampleAt(0, 0.5, 0, point);
  assert.equal(point.burning, true);
});

test('commit rejects stale, invalid, duplicate, out-of-phase and missing source requests', () => {
  const field = createFireWeatherField({ worldRevision: 2, readWaterSurface: dry }, undefined, () => 60);
  assert.deepEqual(field.prepare({ expectedRevision: 1, worldRevision: 3 }), { ok: false, reason: 'stale' });
  assert.deepEqual(field.prepare({ expectedRevision: 2, worldRevision: 3, weather: { rainRate: 1.1 } }),
    { ok: false, reason: 'invalid' });
  assert.deepEqual(field.prepare({ expectedRevision: 2, worldRevision: 3, sources: [{ kind: 'remove', id: fire.id }] }),
    { ok: false, reason: 'missing-source' });
  const duplicate = { kind: 'set', source: fire, terrain: flat() } as const;
  assert.deepEqual(field.prepare({ expectedRevision: 2, worldRevision: 3, sources: [duplicate, duplicate] }),
    { ok: false, reason: 'invalid' });
  const valid = field.prepare({ expectedRevision: 2, worldRevision: 3, sources: [duplicate] });
  assert.ok(valid.ok);
  assert.deepEqual(field.publish(valid.prepared, 59), { ok: false, reason: 'stale' });
  assert.deepEqual(field.publish({ worldRevision: 3 }, 60), { ok: false, reason: 'stale' });
  assert.deepEqual(field.publish(valid.prepared, 60), { ok: true });
  assert.deepEqual(field.publish(valid.prepared, 60), { ok: false, reason: 'busy' });
  field.step();
  assert.equal(field.read()?.worldRevision, 3);
  assert.deepEqual(field.publish(valid.prepared, 60), { ok: false, reason: 'stale' });
  field.close();
  assert.equal(field.read(), null);
  assert.equal(field.exportState(), null);
});

function stateDigest(field: Field): string {
  const hash = createHash('sha256').update(JSON.stringify(field.read()));
  const sample = {} as Column;
  const flags = new Uint8Array(cells);
  for (let z = 0; z < 25; z++) {
    for (let x = 0; x < 25; x++) {
      field.sampleSource(fire.id, x, z, sample);
      flags[x + z * 25] = Number(sample.burning) + Number(sample.waterCovered) * 2;
    }
  }
  return hash.update(flags).digest('hex');
}

test('two restarts match the complete live field and replacing/releasing a source resets only the intended source', () => {
  let tick = 0;
  const base = { worldRevision: 0, sources: [{ source: fire, terrain: flat() }],
    weather: { windSpeedMetersPerSecond: 12, windYawDegrees: 90 },
    readWaterSurface: (x: number, z: number) => x < 1 && z > 1 && tick >= 35 && tick < 100 ? 0.2 : -Infinity };
  const original = createFireWeatherField(base, undefined, () => tick);
  while (tick < 55) { tick++; original.step(); }
  const saved = original.exportState();
  assert.ok(saved);
  const first = createFireWeatherField(base, JSON.parse(JSON.stringify(saved)), () => tick);
  const second = createFireWeatherField(base, JSON.parse(JSON.stringify(saved)), () => tick);
  const scenes = [original, first, second];
  assert.deepEqual(scenes.map(stateDigest), [stateDigest(original), stateDigest(original), stateDigest(original)]);
  for (; tick < 140; tick++) {
    for (const field of scenes) {
      if (tick === 60) admit(field, { expectedRevision: 0, worldRevision: 1, weather: { rainRate: 0.8 } }, tick);
      if (tick === 90) admit(field, { expectedRevision: 1, worldRevision: 2, weather: { rainRate: 0 } }, tick);
      field.step();
    }
    assert.equal(stateDigest(first), stateDigest(original));
    assert.equal(stateDigest(second), stateDigest(original));
  }
  admit(original, { expectedRevision: 2, worldRevision: 3, sources: [{ kind: 'set', source: fire, terrain: flat() }] }, tick);
  original.step();
  assert.equal(original.read()?.sources[0]?.ageTicks, 1);
  admit(original, { expectedRevision: 3, worldRevision: 4, sources: [{ kind: 'remove', id: fire.id }] }, tick);
  original.step();
  assert.deepEqual(original.read()?.sources, []);
  assert.throws(() => createFireWeatherField(base, { ...saved, ages: [{ id: fire.id, ageTicks: saved.localTick + 1 }] },
    () => 0), /Invalid fire source age/u);
});

test('public session applies a single rain and wind publication after the admitting fixed step', async () => {
  let field: FireWeatherSession | undefined;
  let prepared: Parameters<FireWeatherSession['publish']>[0] | undefined;
  const timings: string[] = [];
  const host = await bootstrap([sim, {
    id: 'test-fire-weather-bookends',
    requires: [FireWeatherService],
    install(ctx) {
      field = ctx.use(FireWeatherService).open({
        worldRevision: 4, sources: [{ source: fire, terrain: flat() }], readWaterSurface: dry,
      });
      const created = field.prepare({ expectedRevision: 4, worldRevision: 6,
        weather: { rainRate: 0.7, windSpeedMetersPerSecond: 20, windYawDegrees: 180 } });
      assert.ok(created.ok);
      prepared = created.prepared;
      ctx.schedule({ id: 'test.fire-weather-too-early', phase: 'rules', run(step) {
        if (step.simTick !== 1) return;
        assert.deepEqual(field!.publish(prepared!, step.simTick), { ok: false, reason: 'stale' });
        timings.push('rules-rejected');
      } });
      ctx.schedule({ id: 'test.fire-weather-accept', phase: 'admit', run(step) {
        if (step.simTick !== 1) return;
        assert.deepEqual(field!.publish(prepared!, step.simTick), { ok: true });
        assert.equal(field!.exportState(), null);
        timings.push('admit-accepted');
      } });
      ctx.schedule({ id: 'test.fire-weather-record', phase: 'record', run(step) {
        if (step.simTick !== 1) return;
        assert.equal(field!.read()?.weather.rainRate, 0);
        assert.equal(field!.read()?.worldRevision, 4);
        timings.push('record-unchanged');
      } });
    },
  }], { seed: 5 });
  try {
    assert.ok(field);
    assert.ok(prepared);
    assert.deepEqual(field.publish(prepared, 1), { ok: false, reason: 'stale' });
    assert.equal('step' in field, false);
    host.stepTo(1);
    assert.deepEqual(timings, ['rules-rejected', 'admit-accepted', 'record-unchanged']);
    host.stepTo(2);
    assert.equal(field.read()?.simTick, 2);
    assert.equal(field.read()?.worldRevision, 6);
    assert.deepEqual(field.read()?.weather, { rainRate: 0.7, windSpeedMetersPerSecond: 20, windYawDegrees: 180 });
    assert.equal(field.read()?.sources[0]?.burningCells, 0);
    assert.ok(field.exportState());
  } finally { host.dispose(); }
});

test('close isolates a new slot, rejects old handles and restores the stored local age on re-open', async () => {
  let borrowed: Parameters<FireWeatherSession['publish']>[0] | undefined;
  let newSlot: FireWeatherSession | undefined;
  const host = await bootstrap([sim, {
    id: 'test-fire-weather-close-boundary',
    requires: [FireWeatherService],
    install(ctx) {
      ctx.schedule({ id: 'test.fire-weather-cross-slot', phase: 'admit', run(step) {
        if (!newSlot || !borrowed) return;
        assert.deepEqual(newSlot.publish(borrowed, step.simTick), { ok: false, reason: 'stale' });
      } });
    },
  }], { seed: 9 });
  try {
    const service = host.read(FireWeatherService);
    const config = { worldRevision: 4, sources: [{ source: fire, terrain: flat() }], readWaterSurface: dry };
    const origin = service.open(config);
    assert.throws(() => service.open(config), /already open/u);
    host.stepTo(90);
    const saved = origin.exportState();
    assert.ok(saved);
    const pending = origin.prepare({ expectedRevision: 4, worldRevision: 5, weather: { rainRate: 1 } });
    assert.ok(pending.ok);
    borrowed = pending.prepared;
    origin.close();
    assert.equal(origin.read(), null);
    assert.equal(origin.exportState(), null);
    const reopened = service.open(config, JSON.parse(JSON.stringify(saved)));
    assert.equal(reopened.read()?.simTick, 90);
    assert.equal(reopened.read()?.sources[0]?.ageTicks, 90);
    newSlot = reopened;
    origin.close();
    assert.throws(() => service.open(config), /already open/u);
    host.stepTo(91);
    assert.equal(reopened.read()?.simTick, 91);
    assert.equal(reopened.read()?.sources[0]?.ageTicks, 91);
    reopened.close();
    newSlot = service.open({ worldRevision: 4, readWaterSurface: dry });
    assert.equal(newSlot.read()?.simTick, 0);
    assert.deepEqual(newSlot.read()?.sources, []);
    host.stepTo(92);
    assert.equal(newSlot.read()?.simTick, 1);
  } finally { host.dispose(); }
  assert.ok(newSlot);
  assert.equal(newSlot.read(), null);
});
