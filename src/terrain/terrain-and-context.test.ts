import assert from 'node:assert/strict';
import test from 'node:test';
import { TerrainGeneratorService } from '../contracts/services/terrain-context.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as terrainModule } from './index.ts';

test('FX-01 seeded prairie terrain generates identical RLE chunks and flat spawn safety', async () => {
  const rt = await bootstrap([terrainModule], { seed: 42 });
  const terrain = rt.read(TerrainGeneratorService);
  assert.equal(terrain.sampleGroundMeters(0.125, 6.5, 42), 0);
  const c1 = terrain.generateChunk('0,-1,0', { seed: 42 });
  const c2 = terrain.generateChunk('0,-1,0', { seed: 42 });
  assert.deepEqual(c1.runs.runs, c2.runs.runs);
  assert.ok(c1.solidCellCount > 0);

  const farA = terrain.generateChunk('3,0,3', { seed: 42 });
  const farB = terrain.generateChunk('3,0,3', { seed: 999 });
  assert.ok(farA.maxSurfaceCellY >= 0);
  assert.notDeepEqual(farA.runs.runs, farB.runs.runs);
});
