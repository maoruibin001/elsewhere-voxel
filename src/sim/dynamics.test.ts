import assert from 'node:assert/strict';
import test from 'node:test';
import { DynamicsService } from '../contracts/services/dynamics.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as simModule } from './index.ts';

test('DY-01..05 elastic ribbon pool, 3-tier pool buoyancy, shell softening, moving emitter afterglow, and dual particle recall', async () => {
  const rt = await bootstrap([simModule], { seed: 9 });
  const dyn = rt.read(DynamicsService);

  // DY-01: Elastic ribbon & wave energy
  dyn.configureRibbonPool({
    id: 'pool-ribbon',
    anchorAMeters: [0, 1, 0],
    anchorBMeters: [10, 1, 0],
    nodeCount: 9,
    stiffness: 40,
    damping: 0.4,
    poolSurfaceY: 1,
  });
  dyn.pluckRibbon('pool-ribbon', 4, 3.0);
  rt.stepTo(15);
  const rib = dyn.readRibbonPool('pool-ribbon')!;
  assert.equal(rib.nodeHeightsY[0], 1);
  assert.equal(rib.nodeHeightsY[8], 1);
  assert.ok(rib.waveEnergy > 0);

  // DY-02: 3-tier pool dry / shallow / deep
  assert.equal(dyn.sampleThreeTierPool(-2, 0, 0, -3).tier, 'dry');
  assert.equal(dyn.sampleThreeTierPool(4, 0, 0, -3).tier, 'shallow');
  const deep = dyn.sampleThreeTierPool(12, 0, 0, -3);
  assert.equal(deep.tier, 'deep');
  assert.ok(deep.buoyancyForceNewtons > 500);

  // DY-03: Elastic shell softening doubles compression
  dyn.upsertElasticShell('shell-1', [200, 400, 200]);
  const stiff = dyn.compressShell('shell-1', [100, 0, 0])!;
  dyn.setShellSoftened('shell-1', true);
  const soft = dyn.compressShell('shell-1', [100, 0, 0])!;
  assert.ok(soft.localCompressionMeters[0] > stiff.localCompressionMeters[0] * 1.9);

  // DY-04: Emitter move & extinguish afterglow
  dyn.upsertEmitter('torch-1', [0, 1, 0], 30);
  rt.stepTo(30);
  dyn.moveEmitter('torch-1', [5, 1, 0]);
  dyn.extinguishEmitter('torch-1');
  const emAfter = dyn.readEmitter('torch-1')!;
  assert.equal(emAfter.active, false);
  assert.ok(emAfter.afterglowTicksRemaining > 0);

  // DY-05: Seeking particles & independent recall #1 and recall #2
  dyn.updateSeekingTarget('player-target', [10, 2, 0]);
  const p1 = dyn.emitSeekingParticle('seeker-src', [0, 2, 0], 'player-target', [1, 0, 0]);
  const p2 = dyn.emitSeekingParticle('seeker-src', [0, 2, 2], 'player-target', [1, 0, 0]);
  assert.ok(p2 > p1);
  assert.equal(dyn.recallParticle(1, [-5, 1, 0]), true);
  assert.equal(dyn.recallParticle(2, [-5, 1, 4]), true);
  rt.stepTo(90);
  const listed = dyn.listParticles('seeker-src');
  assert.equal(listed.find((p) => p.particleId === p1)?.recalledSlot, 1);
  assert.equal(listed.find((p) => p.particleId === p2)?.recalledSlot, 2);
});
