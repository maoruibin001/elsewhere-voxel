import assert from 'node:assert/strict';
import test from 'node:test';
import { createWaterSurfaceGrid } from './internal/water-surface-geometry.ts';

const region = { regionId: 'garden', seed: 9, originCellX: -16, originCellZ: -2, width: 17, height: 2,
  metersPerCell: 0.25, metersPerHeightUnit: 0.05 };

test('native indexed tile includes only wet tops and preserves original column height and winding', () => {
  const grid = createWaterSurfaceGrid(region);
  assert.equal(grid.tileCount, 2);
  assert.deepEqual(grid.tileOrigin(0), [-4, 0, -0.5]);
  assert.deepEqual(grid.tileOrigin(1), [0, 0, -0.5]);
  assert.equal(grid.mesh(0), null);
  assert.equal(grid.setColumn(0, true, -0.25), 0);
  assert.equal(grid.setColumn(1, true, 0.3), 0);
  assert.equal(grid.setColumn(16, true, 1), 1);
  assert.equal(grid.setColumn(16, true, 1), -1);
  const mesh = grid.mesh(0);
  assert.ok(mesh?.indices instanceof Uint16Array);
  const { position, normal } = mesh.attributes;
  assert.ok(position instanceof Float32Array && normal instanceof Float32Array);
  assert.deepEqual(Array.from(mesh.indices), [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  assert.deepEqual(Array.from(position.slice(0, 12)), [0, -0.25, 0, 0, -0.25, 0.25,
    0.25, -0.25, 0.25, 0.25, -0.25, 0]);
  assert.deepEqual(Array.from(normal.slice(0, 3)), [0, 1, 0]);
  assert.equal(position[13], Math.fround(0.3));
  assert.equal(grid.setColumn(0, false, 10), 0);
  assert.equal(grid.setColumn(1, false, 10), 0);
  assert.equal(grid.mesh(0), null);
  assert.equal(grid.mesh(1)?.indices?.length, 6);
});

test('bounded native surface rejects invalid coordinates and never rounds wet state into dry state', () => {
  assert.throws(() => createWaterSurfaceGrid({ ...region, width: 100_001 }), /surface grid/u);
  const grid = createWaterSurfaceGrid(region);
  assert.throws(() => grid.setColumn(34, true, 1), /outside/u);
  assert.throws(() => grid.setColumn(0, true, Infinity), /outside/u);
  assert.equal(grid.setColumn(0, true, 0), 0);
  assert.ok(grid.mesh(0));
  assert.equal(grid.setColumn(0, false, 0), 0);
  assert.equal(grid.mesh(0), null);
});
