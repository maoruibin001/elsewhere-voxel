import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleDef } from '../contracts/kernel.ts';
import { waterDownhillPlusZ } from '../contracts/services/water-world.ts';
import { bootstrap, hashWorldState } from '../kernel/index.ts';
import { createWaterField, installWaterField, maxQueuedWaterEdits, type WaterEdit } from './internal/water-field.ts';

test('fixed-step accounting preserves mass through saturation, barriers and excess drainage', () => {
  const field = createWaterField({ width: 1, height: 1, floor: new Int32Array(1), depth: Uint16Array.of(65_530) });
  field.enqueue({ kind: 'add', x: 0, z: 0, units: 10 });
  field.enqueue({ kind: 'drain', x: 0, z: 0, units: 3 });
  assert.equal(field.depthAt(0, 0), 65_530);
  field.step(1);
  assert.deepEqual(field.account(), {
    simTick: 1, totalUnits: 65_532, addedUnits: 5, drainedUnits: 3, unfulfilledAddUnits: 5,
    unfulfilledDrainUnits: 0, transferredUnits: 0, edgesProcessed: 0, pendingEdges: 0,
  });

  field.enqueue({ kind: 'barrier', x: 0, z: 0, closed: true });
  field.enqueue({ kind: 'add', x: 0, z: 0, units: 9 });
  field.step(2);
  assert.equal(field.depthAt(0, 0), 65_532);
  assert.equal(field.account().unfulfilledAddUnits, 9);
  field.enqueue({ kind: 'drain', x: 0, z: 0, units: 65_535 });
  field.step(3);
  assert.equal(field.totalUnits, 0);
  assert.equal(field.account().drainedUnits, 65_532);
  assert.equal(field.account().unfulfilledDrainUnits, 3);
  field.step(4);
  assert.equal(field.account().drainedUnits, 0);
  assert.equal(field.account().unfulfilledDrainUnits, 0);
});

test('opening a barrier lets water enter low ground while high ground blocks the route', () => {
  const field = createWaterField({ width: 5, height: 1, floor: Int32Array.of(0, 0, -20, 90, 0),
    barriers: Uint8Array.of(0, 0, 1, 0, 0) });
  field.enqueue({ kind: 'add', x: 1, z: 0, units: 64 });
  for (let tick = 1; tick <= 4; tick++) field.step(tick);
  assert.equal(field.depthAt(2, 0), 0);
  assert.equal(field.totalUnits, 64);
  assert.equal(field.account().pendingEdges, 0);
  field.enqueue({ kind: 'barrier', x: 2, z: 0, closed: false });
  field.step(5);
  assert.ok(field.depthAt(2, 0) > 0);
  assert.equal(field.account().addedUnits, 0);
  assert.equal(field.account().drainedUnits, 0);
  assert.ok(field.account().transferredUnits > 0);
  for (let tick = 6; tick <= 24; tick++) field.step(tick);
  assert.ok(field.depthAt(2, 0) > field.depthAt(1, 0));
  assert.equal(field.depthAt(3, 0), 0);
  assert.equal(field.depthAt(4, 0), 0);
  assert.equal(field.snapshot().depth.reduce((sum, value) => sum + value, 0), 64);
  assert.equal(field.totalUnits, 64);
});

test('row boundaries and diagonal corners are sealed and initial arrays are copied', () => {
  const floor = new Int32Array(4);
  const depth = Uint16Array.of(0, 32, 0, 0);
  const barriers = Uint8Array.of(1, 0, 0, 1);
  const field = createWaterField({ width: 2, height: 2, floor, depth, barriers });
  floor[2] = -200;
  depth[1] = 0;
  barriers.fill(0);
  field.step(1);
  assert.deepEqual(field.snapshot().depth, [0, 32, 0, 0]);
  assert.deepEqual(field.snapshot().barriers, [1, 0, 0, 1]);
  assert.equal(field.account().pendingEdges, 0);
  field.step(2);
  assert.equal(field.edgesProcessed, 0);
});

test('the edge budget retains deterministic pending work without discarding water', () => {
  const field = createWaterField({ width: 3, height: 3, floor: new Int32Array(9), edgesPerTick: 1, unitsPerEdge: 2 });
  field.enqueue({ kind: 'add', x: 1, z: 1, units: 32 });
  field.step(1);
  assert.equal(field.edgesProcessed, 1);
  assert.equal(field.account().transferredUnits, 2);
  assert.ok(field.account().pendingEdges > 0);
  for (let tick = 2; tick <= 64; tick++) {
    field.step(tick);
    assert.ok(field.edgesProcessed <= 1);
    assert.equal(field.totalUnits, 32);
    assert.equal(field.snapshot().depth.reduce((sum, value) => sum + value, 0), 32);
  }
  assert.ok(field.depthAt(0, 0) > 0);
});

test('internal transfers stop at receiver capacity and retry when a drain makes room', () => {
  const field = createWaterField({ width: 2, height: 1, floor: Int32Array.of(1_000_000, 0),
    depth: Uint16Array.of(32, 65_532) });
  field.step(1);
  assert.deepEqual(field.snapshot().depth, [29, 65_535]);
  assert.equal(field.account().transferredUnits, 3);
  assert.equal(field.totalUnits, 65_564);
  field.step(2);
  assert.equal(field.account().pendingEdges, 0);
  field.enqueue({ kind: 'drain', x: 1, z: 0, units: 10 });
  field.step(3);
  assert.deepEqual(field.snapshot().depth, [19, 65_535]);
  assert.equal(field.totalUnits, 65_554);
  assert.equal(field.account().drainedUnits, 10);
  assert.equal(field.account().transferredUnits, 10);
});

test('invalid setup, commands, skipped ticks and a full input queue leave valid state intact', () => {
  const one = { width: 1, height: 1, floor: new Int32Array(1) };
  assert.throws(() => createWaterField({ ...one, width: 1001, height: 100 }), RangeError);
  assert.throws(() => createWaterField({ ...one, edgesPerTick: 16_385 }), RangeError);
  assert.throws(() => createWaterField({ ...one, barriers: Uint8Array.of(2) }), TypeError);
  assert.throws(() => createWaterField({ ...one, floor: new Int32Array(2) }), TypeError);
  const field = createWaterField({ ...one, initialTick: 17 });
  assert.throws(() => field.enqueue({ kind: 'add', x: 1, z: 0, units: 1 }), RangeError);
  assert.throws(() => field.enqueue({ kind: 'add', x: 0, z: 0, units: 0.5 }), RangeError);
  assert.throws(() => field.enqueue({ kind: 'barrier', x: 0, z: 0, closed: 1 } as unknown as WaterEdit), TypeError);
  assert.throws(() => field.enqueue({ kind: 'unknown', x: 0, z: 0 } as unknown as WaterEdit), TypeError);
  for (let index = 0; index < maxQueuedWaterEdits; index++) {
    assert.equal(field.enqueue({ kind: 'add', x: 0, z: 0, units: 1 }), true);
  }
  assert.equal(field.enqueue({ kind: 'add', x: 0, z: 0, units: 100 }), false);
  const before = field.snapshot();
  assert.throws(() => field.step(17), RangeError);
  assert.throws(() => field.step(19), RangeError);
  assert.deepEqual(field.snapshot(), before);
  field.step(18);
  assert.equal(field.totalUnits, maxQueuedWaterEdits);
  assert.equal(field.account().addedUnits, maxQueuedWaterEdits);
});

test('two real kernel runs with identical seeded inputs match all 91 full-state hashes', async () => {
  async function run(reordered: boolean, seed: number) {
    const hashes: string[] = [];
    let state: ReturnType<typeof createWaterField> | undefined;
    let previousMass = 0;
    const fixture: ModuleDef = { id: 'water-fixture', deterministic: true, install(ctx) {
      const field = installWaterField(ctx, { width: 8, height: 6, floor: new Int32Array(48), edgesPerTick: 5 });
      const random = ctx.rng('water-fixture-input');
      state = field;
      ctx.schedule({ id: 'water-fixture.input', phase: 'input', run({ simTick }) {
        if (simTick % 3 === 0) {
          const kind = simTick % 2 ? 'add' : 'drain';
          assert.ok(field.enqueue({ kind, x: random.nextUint32() % 8, z: random.nextUint32() % 6,
            units: random.nextUint32() % 20 + 1 }));
        }
        if (simTick % 5 === 0) {
          assert.ok(field.enqueue({ kind: 'barrier', x: simTick % 8, z: 3, closed: simTick % 2 === 0 }));
        }
      } });
      ctx.schedule({ id: 'water-fixture.account', phase: 'record', run() {
        const account = field.account();
        assert.equal(account.totalUnits, previousMass + account.addedUnits - account.drainedUnits);
        previousMass = account.totalUnits;
      } });
    } };
    const other: ModuleDef = { id: 'water-unrelated', install(ctx) {
      const random = ctx.rng('unrelated');
      ctx.schedule({ id: 'water-unrelated.input', phase: 'input', run() { random.nextUint32(); } });
    } };
    const host = await bootstrap(reordered ? [other, fixture] : [fixture, other], { seed });
    try {
      for (let tick = 0; tick <= 90; tick++) {
        host.stepTo(tick);
        const snapshot = state!.snapshot();
        assert.equal(snapshot.depth.reduce((sum, depth) => sum + depth, 0), snapshot.totalUnits);
        hashes.push(await hashWorldState(snapshot, 0));
      }
      return hashes;
    } finally {
      host.dispose();
    }
  }

  const first = await run(false, 1931);
  const second = await run(true, 1931);
  assert.equal(new Set(first).size, 91);
  assert.deepEqual(first, second);
  const changed = await run(false, 1932);
  assert.equal(changed[0], first[0]);
  assert.notEqual(changed[90], first[90]);
});
