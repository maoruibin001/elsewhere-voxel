import assert from 'node:assert/strict';
import test from 'node:test';
import { TurnContextService } from '../contracts/services/terrain-context.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as worldModule } from './index.ts';

test('QS-01 turn context converts Y-up to Z-up metres and enforces <= 4096 UTF-8 byte cap', async () => {
  const rt = await bootstrap([worldModule], { seed: 0 });
  const ctxSvc = rt.read(TurnContextService);
  const manyEntities = Array.from({ length: 80 }, (_, idx) => ({
    ref: { worldId: 'prairie', entityId: `house-${String(idx).padStart(3, '0')}` },
    name: `民居 ${idx}`,
    role: 'building',
    boundsYUpMeters: { min: [idx * 4, 0, -2] as const, max: [idx * 4 + 3, 6.5, 2] as const },
  }));
  const snap = ctxSvc.buildContext({
    worldId: 'prairie',
    worldRevision: 7,
    simTick: 120,
    playerFeetYUpMeters: [1.25, 0.5, 6.5],
    yawDegrees: 90,
    pitchDegrees: -5,
    waterDepthMeters: 0.35,
    entities: manyEntities,
  });
  assert.equal(snap.coordinateFrame, 'meters-z-up');
  assert.deepEqual(snap.playerFeetZUpMeters, [1.25, 6.5, 0.5]);
  assert.ok(snap.utf8ByteLength <= 4096);
  assert.ok(snap.truncatedCount > 0);
});
