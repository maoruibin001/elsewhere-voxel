import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { ModuleDef } from '../contracts/kernel.ts';
import { WaterWorldService, type WaterColumnSample, type WaterImmersionSample, type WaterPreparedChange,
  type WaterWorldArchive, type WaterWorldConfig, type WaterWorldSession } from '../contracts/services/water-world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

const spring = { id: 'garden-spring', cellX: -2, cellZ: 0, targetDepthUnits: 24, maxUnitsPerTick: 12 };

function config(): WaterWorldConfig {
  return { regionId: 'practice-garden', seed: 73, originCellX: -2, originCellZ: 0, worldRevision: 0,
    width: 5, height: 1, metersPerCell: 0.5, metersPerHeightUnit: 0.05, floor: Int32Array.of(0, -5, -25, 96, 0),
    barriers: Uint8Array.of(0, 0, 1, 0, 0) };
}

function targetColumn(): WaterColumnSample {
  return { blocked: false, floorMeters: 0, surfaceMeters: 0, firstWetTick: -1, depthUnits: 0,
    depthMeters: 0, wet: false, simTick: 0, worldRevision: 0 };
}

function column(session: WaterWorldSession, x: number, z = 0): WaterColumnSample {
  const target = targetColumn();
  assert.ok(session.sampleColumn(x, z, target));
  return target;
}

async function game(region: WaterWorldConfig, archive?: WaterWorldArchive) {
  let admit: ((tick: number) => void) | undefined;
  const play: ModuleDef = { id: 'water-test-game', requires: [WaterWorldService], install(ctx) {
    ctx.schedule({ id: 'water-test-admission', phase: 'admit', run(step) { admit?.(step.simTick); } });
  } };
  const runtime = await bootstrap([play, module], { seed: region.seed });
  const water = runtime.read(WaterWorldService);
  try {
    const session = water.open(region, archive);
    return { session, runtime, water, step(count = 1) { runtime.stepTo(runtime.simTick + count); },
      publish(handle: WaterPreparedChange) {
        admit = tick => { assert.deepEqual(session.publish(handle, tick), { ok: true }); };
        try { runtime.stepTo(runtime.simTick + 1); } finally { admit = undefined; }
      },
    };
  } catch (error) {
    runtime.dispose();
    throw error;
  }
}

test('source identity, terrain edits, reopening and deletion change the actual solver with conserved residual water', async () => {
  const app = await game(config());
  const { session, runtime } = app;
  try {
    const add = session.prepare({ expectedRevision: 0, worldRevision: 3, sources: [{ kind: 'set', source: spring }] });
    assert.ok(add.ok);
    assert.deepEqual(session.publish(add.prepared, 1), { ok: false, reason: 'stale' });
    assert.equal(column(session, -2).wet, false);
    app.publish(add.prepared);
    assert.equal(session.exportState(), null);
    assert.equal(column(session, -2).worldRevision, 0);
    assert.equal(column(session, -2).wet, false);
    assert.deepEqual(session.prepare({ expectedRevision: 0, worldRevision: 4 }), { ok: false, reason: 'busy' });
    app.step(8);
    assert.equal(column(session, -2).worldRevision, 3);
    assert.ok(column(session, -2).wet);
    assert.ok(column(session, -1).wet);
    assert.equal(column(session, 0).firstWetTick, -1);
    assert.equal(column(session, 0).blocked, true);
    assert.equal(column(session, 2).depthUnits, 0);
    assert.equal(session.exportState()?.sources[0]?.id, spring.id);

    const open = session.prepare({ expectedRevision: 3, worldRevision: 4, terrain: [{ cellX: 0, cellZ: 0, floorUnits: -25, blocked: false }] });
    assert.ok(open.ok);
    app.publish(open.prepared);
    app.step(12);
    const basin = column(session, 0);
    assert.ok(basin.depthUnits > 0 && basin.floorMeters === -1.25 && basin.firstWetTick > 10);
    assert.equal(column(session, 1).wet, false);
    assert.equal(column(session, 2).wet, false);
    const oldRevision = column(session, 0).worldRevision;
    const close = session.prepare({ expectedRevision: oldRevision, worldRevision: 5, terrain: [{ cellX: 0, cellZ: 0, floorUnits: -25, blocked: true }] });
    assert.ok(close.ok);
    app.publish(close.prepared);
    app.step();
    assert.equal(column(session, 0).depthUnits, 0);
    assert.equal(column(session, 0).firstWetTick, basin.firstWetTick);
    assert.ok(session.exportState()!.depth[2] > 0);

    const remove = session.prepare({ expectedRevision: 5, worldRevision: 6, sources: [{ kind: 'remove', id: spring.id }] });
    assert.ok(remove.ok);
    app.publish(remove.prepared);
    const lastSourceMass = session.account()!.totalUnits;
    app.step(12);
    assert.equal(session.account()!.addedUnits, 0);
    assert.equal(session.account()!.totalUnits, lastSourceMass);
    assert.deepEqual(session.exportState()!.sources, []);
    assert.deepEqual(session.prepare({ expectedRevision: 6, worldRevision: 7, sources: [{ kind: 'remove', id: spring.id }] }),
      { ok: false, reason: 'missing-source' });
    assert.deepEqual(session.publish(remove.prepared, runtime.simTick), { ok: false, reason: 'stale' });

    const inverse = session.prepare({ expectedRevision: 6, worldRevision: 7, sources: [{ kind: 'set', source: spring }] });
    assert.ok(inverse.ok);
    app.publish(inverse.prepared);
    app.step();
    assert.equal(session.exportState()!.sources[0]?.id, spring.id);
  } finally { runtime.dispose(); }
});

test('actual foot interval drives dry, shallow and submerged samples independently of column wetness', async () => {
  const app = await game({ ...config(), floor: new Int32Array(5), barriers: new Uint8Array(5), depth: Uint16Array.of(0, 5, 30, 0, 0) });
  const target: WaterImmersionSample = { ...targetColumn(), contact: 'dry', speedScale: 1, immersionRatio: 0, immersionMeters: 0 };
  try {
    assert.ok(app.session.sampleImmersion([-0.75, 0, 0.1], 1, target));
    assert.equal(target.contact, 'dry');
    assert.equal(target.speedScale, 1);
    assert.ok(app.session.sampleImmersion([-0.25, 0, 0.1], 1, target));
    assert.equal(target.contact, 'shallow');
    assert.equal(target.immersionMeters, 0.25);
    assert.equal(target.speedScale, 0.8625);
    assert.ok(app.session.sampleImmersion([0.1, 0, 0.1], 1, target));
    assert.equal(target.contact, 'submerged');
    assert.ok(Math.abs(target.speedScale - 0.45) < 1e-12);
    assert.ok(app.session.sampleImmersion([0.1, 2, 0.1], 1, target));
    assert.equal(target.contact, 'dry');
    assert.equal(target.wet, true);
    assert.equal(target.speedScale, 1);
    const before = { ...target };
    assert.equal(app.session.sampleImmersion([2.5, 0, 0], 1, target), false);
    assert.equal(app.session.sampleImmersion([0, 0, 0], Infinity, target), false);
    assert.deepEqual(target, before);
    const one = new Uint32Array(1);
    assert.equal(app.session.takeChangedColumns(one), 1);
    assert.equal(one[0], 1);
    assert.equal(app.session.takeChangedColumns(one), 1);
    assert.equal(one[0], 2);
    assert.equal(app.session.takeChangedColumns(one), 0);
  } finally { app.runtime.dispose(); }
});

test('lowering only the blocking ridge releases water to the lower basin without adding mass', async () => {
  const app = await game({ ...config(), width: 3, floor: Int32Array.of(0, 100, -30), barriers: new Uint8Array(3),
    depth: Uint16Array.of(48, 0, 0) });
  try {
    app.step(8);
    assert.equal(column(app.session, 0).wet, false);
    assert.equal(app.session.account()!.totalUnits, 48);
    const lower = app.session.prepare({ expectedRevision: 0, worldRevision: 1,
      terrain: [{ cellX: -1, cellZ: 0, floorUnits: -10, blocked: false }] });
    assert.ok(lower.ok);
    app.publish(lower.prepared);
    app.step(8);
    assert.equal(column(app.session, -1).floorMeters, -0.5);
    assert.ok(column(app.session, 0).depthUnits > column(app.session, -1).depthUnits);
    assert.equal(app.session.account()!.totalUnits, 48);
  } finally { app.runtime.dispose(); }
});

test('retained queue, source roster and arrival history replay exactly after JSON reopen; corrupt state is rejected', async () => {
  const sourceB = { ...spring, id: 'slope-drip', cellX: -1, maxUnitsPerTick: 3 };
  const region = { ...config(), barriers: new Uint8Array(5), edgesPerTick: 1, unitsPerEdge: 2, sources: [sourceB, spring] };
  const app = await game(region);
  try {
    app.step(8);
    const snapshot = app.session.exportState()!;
    assert.equal(snapshot.pendingEdges.length > 0, true);
    assert.deepEqual(snapshot.sources.map(source => source.id), [spring.id, sourceB.id]);
    const serialized = JSON.parse(JSON.stringify(snapshot)) as WaterWorldArchive;
    const restored = await game({ ...region, sources: [spring, sourceB] }, serialized);
    const second = await game(region, serialized);
    try {
      for (let i = 0; i < 61; i++) {
        const hash = (session: WaterWorldSession) => createHash('sha256').update(JSON.stringify(session.exportState())).digest('hex');
        assert.equal(hash(restored.session), hash(app.session), `restored step ${i}`);
        assert.equal(hash(second.session), hash(app.session), `independent step ${i}`);
        app.step(); restored.step(); second.step();
      }
    } finally { restored.runtime.dispose(); second.runtime.dispose(); }
    await assert.rejects(game(region, { ...serialized, pendingEdges: [0, 0] }), /frontier/u);
    await assert.rejects(game(region, { ...serialized, firstWetTicks: [100, ...serialized.firstWetTicks.slice(1)] }), /retained water column/u);
    await assert.rejects(game({ ...region, floor: new Int32Array(5) }, serialized), /Incompatible water world snapshot/u);
  } finally { app.runtime.dispose(); }
});

test('duplicate and invalid dirty batches do not disturb authority; later sessions reject old prepared handles', async () => {
  const app = await game(config());
  try {
    const { session } = app;
    const a = { cellX: 0, cellZ: 0, floorUnits: 2, blocked: true };
    const before = session.exportState();
    assert.deepEqual(session.prepare({ expectedRevision: 0, worldRevision: 1, terrain: [a, a] }), { ok: false, reason: 'invalid' });
    assert.deepEqual(session.prepare({ expectedRevision: 0, worldRevision: 1, terrain: [{ ...a, floorUnits: 2147483648 }] }),
      { ok: false, reason: 'invalid' });
    assert.deepEqual(session.prepare({ expectedRevision: 0, worldRevision: 1,
      sources: [{ kind: 'set', source: spring }, { kind: 'set', source: spring }] }), { ok: false, reason: 'invalid' });
    assert.deepEqual(session.exportState(), before);
    const prepared = session.prepare({ expectedRevision: 0, worldRevision: 1, terrain: [a] });
    assert.ok(prepared.ok);
    assert.throws(() => app.water.open(config()), /already open/u);
    session.close();
    const replacement = app.water.open(config());
    assert.deepEqual(session.publish(prepared.prepared, 1), { ok: false, reason: 'closed' });
    assert.deepEqual(replacement.publish(prepared.prepared, 1), { ok: false, reason: 'stale' });
    app.step();
    assert.equal(column(replacement, 0).floorMeters, -1.25);
  } finally { app.runtime.dispose(); }
});
