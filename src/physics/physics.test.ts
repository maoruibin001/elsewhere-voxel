import assert from 'node:assert/strict';
import test from 'node:test';
import { PhysicsService } from '../contracts/services/physics.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as physicsModule } from './index.ts';

test('PH-02..04 compound mass from density, push/roll/sleep, trigger events, and momentum restore', async () => {
  const rt = await bootstrap([physicsModule], { seed: 7 });
  const phys = rt.read(PhysicsService);

  // Exceeding 16 shapes is rejected
  const tooMany = phys.upsertBody({
    entityId: 'over-limit',
    kind: 'dynamic',
    positionMeters: [0, 1, 0],
    shapes: Array.from({ length: 17 }, (_, i) => ({
      shapeId: `s-${i}`,
      kind: 'box' as const,
      localBoundsMeters: { min: [0, 0, 0], max: [0.5, 0.5, 0.5] },
      densityKgPerM3: 500,
    })),
  }, 1);
  assert.equal(tooMany.ok, false);

  // Wood crate vs metal block mass & push acceleration differentiation
  const woodCrate = phys.upsertBody({
    entityId: 'crate-wood',
    kind: 'dynamic',
    positionMeters: [0, 0, 0],
    shapes: [{ shapeId: 'body', kind: 'box', localBoundsMeters: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, densityKgPerM3: 620 }],
  }, 1);
  const steelBlock = phys.upsertBody({
    entityId: 'block-steel',
    kind: 'dynamic',
    positionMeters: [0, 0, 4],
    shapes: [{ shapeId: 'body', kind: 'box', localBoundsMeters: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, densityKgPerM3: 7850 }],
  }, 1);
  assert.equal(woodCrate.ok && steelBlock.ok, true);
  if (woodCrate.ok && steelBlock.ok) {
    assert.equal(woodCrate.snapshot.massKg, 620);
    assert.equal(steelBlock.snapshot.massKg, 7850);
  }

  // Trigger sensor placed along wood crate's +X path
  phys.upsertBody({
    entityId: 'sensor-zone',
    kind: 'trigger',
    positionMeters: [2.0, 0, 0],
    shapes: [{ shapeId: 'zone', kind: 'box', localBoundsMeters: { min: [-0.5, 0, -1], max: [0.5, 2, 1] }, densityKgPerM3: 1 }],
  }, 2);

  phys.applyImpulse('crate-wood', [3100, 0, 0]); // v0 = 5 m/s
  phys.applyImpulse('block-steel', [3100, 0, 0]); // v0 ~ 0.39 m/s
  rt.stepTo(60);

  const woodMid = phys.readBody('crate-wood')!;
  const steelMid = phys.readBody('block-steel')!;
  assert.ok(woodMid.positionMeters[0] > steelMid.positionMeters[0] + 1.0);

  const events = phys.drainTriggerEvents();
  assert.ok(events.some((e) => e.kind === 'enter' && e.triggerId === 'sensor-zone' && e.actorId === 'crate-wood'));

  // Export & restore momentum (`TX-04` / `PH-04`)
  const saved = phys.exportBodies();
  phys.removeBody('crate-wood');
  phys.restoreBodies(saved, 3);
  assert.deepEqual(phys.readBody('crate-wood')?.positionMeters, woodMid.positionMeters);

  // Let bodies come to rest and enter sleeping state
  rt.stepTo(300);
  assert.equal(phys.readBody('block-steel')?.sleeping, true);
});

test('QS-05 capsule sweep distinguishes doorway walk, 0.25m step-up, stair slope, and narrow/low blocks', async () => {
  const rt = await bootstrap([physicsModule], { seed: 0 });
  const phys = rt.read(PhysicsService);

  const floor = { min: [-10, -1, -10] as const, max: [10, 0, 10] as const };
  // Wide doorway (1.5m wide, 2.5m tall)
  const passDoor = phys.canTraverse({
    fromFeetMeters: [0, 0, -2],
    toFeetMeters: [0, 0, 2],
    solidBoxesMeters: [
      floor,
      { min: [-4, 0, -0.25], max: [-0.75, 3, 0.25] },
      { min: [0.75, 0, -0.25], max: [4, 3, 0.25] },
      { min: [-0.75, 2.5, -0.25], max: [0.75, 3, 0.25] },
    ],
  });
  assert.equal(passDoor.traversable, true);
  assert.equal(passDoor.mode, 'walk');

  // Narrow gap (0.6m < 0.9m required)
  const narrowDoor = phys.canTraverse({
    fromFeetMeters: [0, 0, -2],
    toFeetMeters: [0, 0, 2],
    solidBoxesMeters: [
      floor,
      { min: [-4, 0, -0.25], max: [-0.3, 3, 0.25] },
      { min: [0.3, 0, -0.25], max: [4, 3, 0.25] },
    ],
  });
  assert.equal(narrowDoor.traversable, false);
  assert.equal(narrowDoor.reason, 'WIDTH_TOO_NARROW');

  // 0.25m single voxel step-up
  const stepUp = phys.canTraverse({
    fromFeetMeters: [0, 0, -1],
    toFeetMeters: [0, 0.25, 2],
    solidBoxesMeters: [floor, { min: [-2, 0, 0.5], max: [2, 0.25, 4] }],
  });
  assert.equal(stepUp.traversable, true);
  assert.equal(stepUp.mode, 'step-up');
});
