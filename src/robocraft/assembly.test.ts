import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { CellCoord, Vec3 } from '../contracts/world.ts';
import { validateAssembly, type AssemblyPart } from './internal/assembly.ts';

const gridSize = 0.25;
const point: readonly CellCoord[] = [[0, 0, 0]];

function part(partId: string, origin: CellCoord, cells = point, orientation: Vec3 = [1, 2, 3], density = 64): AssemblyPart {
  return {
    definition: { partId, semanticClass: 'building-component', occupancy: { cellSizeMeters: gridSize, cells } },
    material: { id: 'fixture-material', semanticClass: 'fixture', density },
    origin,
    orientation,
  };
}

test('enumerates all 24 proper rotations and rejects all 24 reflections', () => {
  const axes: readonly Vec3[] = [[1, 2, 3], [2, 3, 1], [3, 1, 2], [2, 1, 3], [3, 2, 1], [1, 3, 2]];
  const local: CellCoord = [-3, 7, 11];
  let accepted = 0;
  for (const [index, axis] of axes.entries()) {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const orientation: Vec3 = [axis[0] * sx, axis[1] * sy, axis[2] * sz];
          const result = validateAssembly([part('probe', [0, 0, 0], [local], orientation)], gridSize);
          if (sx * sy * sz !== (index < 3 ? 1 : -1)) {
            assert.deepEqual(result, { ok: false, code: 'INVALID_ORIENTATION', partId: 'probe' });
            continue;
          }
          assert(result.ok);
          assert.deepEqual(result.centerOfMassMeters, [sx, sy, sz].map((sign, outputAxis) =>
            sign * (local[axis[outputAxis] - 1] + 0.5) * gridSize));
          accepted++;
        }
      }
    }
  }
  assert.equal(accepted, 24);
});

test('rotates asymmetric occupancy around the vertex and resolves the transformed overlap', () => {
  const turning = part('a', [2, 1, 0], [[0, 0, 0], [1, 0, 0]], [-2, 1, 3]);
  const rotated = validateAssembly([turning], gridSize);
  assert(rotated.ok);
  assert.deepEqual(rotated.boundsInCells, { min: [1, 1, 0], max: [2, 3, 1] });
  const collided = part('b', [1, 1, 0], [[0, 1, 0], [0, 0, 0]]);
  assert.deepEqual(validateAssembly([collided, turning], gridSize), {
    ok: false, code: 'OVERLAP', cell: [1, 1, 0], partId: 'b', otherPartId: 'a',
  });
  assert.deepEqual(validateAssembly([part('duplicate', [0, 0, 0], [[0, 0, 0], [0, 0, 0]])], gridSize), {
    ok: false, code: 'OVERLAP', cell: [0, 0, 0], partId: 'duplicate', otherPartId: 'duplicate',
  });
});

test('uses face contact on all three axes and reports parts disconnected by a missing bridge', () => {
  const a = part('a', [-1, 0, 0]);
  const bridge = part('bridge', [0, 0, 0]);
  const y = part('y', [0, 1, 0]);
  const z = part('z', [0, 1, 1]);
  const connected = validateAssembly([z, y, bridge, a], gridSize);
  assert(connected.ok);
  assert.deepEqual(connected.partIds, ['a', 'bridge', 'y', 'z']);
  assert.deepEqual(validateAssembly([z, y, a], gridSize), {
    ok: false, code: 'DISCONNECTED', unreachablePartIds: ['y', 'z'],
  });
});

test('checks coordinate boundaries without connecting packed keys across wrapped axes', () => {
  const corners: readonly [CellCoord, CellCoord][] = [
    [[32767, 0, 0], [-32768, 1, 0]],
    [[0, 32767, 0], [0, -32768, 1]],
    [[0, 0, 32767], [0, 0, -32768]],
  ];
  for (const [a, b] of corners) {
    assert.deepEqual(validateAssembly([part('a', a), part('b', b)], gridSize), {
      ok: false, code: 'DISCONNECTED', unreachablePartIds: ['b'],
    });
  }
  const edge = validateAssembly([part('edge', [32767, -32768, 32767])], gridSize);
  assert(edge.ok);
  assert.deepEqual(edge.boundsInCells, { min: [32767, -32768, 32767], max: [32768, -32767, 32768] });
  for (const [a, b] of [[[-32768, -32768, -32768], [-32767, -32768, -32768]],
    [[32767, 32767, 32767], [32766, 32767, 32767]]] as const) {
    assert(validateAssembly([part('a', a), part('b', b)], gridSize).ok);
  }
  assert.deepEqual(validateAssembly([part('extending', [32767, 0, 0], [[1, 0, 0]])], gridSize), {
    ok: false, code: 'OUTSIDE_GRID', partId: 'extending',
  });
});

test('reads mass and weighted centers in metres and accepts an explicitly chosen assembly grid', () => {
  const first = part('a', [0, 0, 0]);
  const other = part('b', [1, 0, 0], point, [1, 2, 3], 192);
  const expected = {
    ok: true, partIds: ['a', 'b'], occupiedCells: 2, cellSizeMeters: gridSize, massKg: 4,
    boundsInCells: { min: [0, 0, 0], max: [2, 1, 1] }, centerOfMassMeters: [0.3125, 0.125, 0.125],
  };
  assert.deepEqual(validateAssembly([other, first], gridSize), expected);
  assert.deepEqual(validateAssembly([first, other], 0.5), { ok: false, code: 'INVALID_OCCUPANCY', partId: 'a' });
  assert.deepEqual(validateAssembly([first, other].map((item) => ({ ...item, definition: {
    ...item.definition, occupancy: { cellSizeMeters: 0.5, cells: point },
  } })), 0.5), { ...expected, cellSizeMeters: 0.5, massKg: 32, centerOfMassMeters: [0.625, 0.25, 0.25] });
});

test('rejects invalid coordinates, rotation values, occupancy, material and mass', () => {
  const valid = part('sample', [0, 0, 0]);
  assert.deepEqual(validateAssembly([], gridSize), { ok: false, code: 'EMPTY_ASSEMBLY' });
  for (const size of [0, -1, NaN, Infinity, Number.MIN_VALUE]) {
    assert.deepEqual(validateAssembly([valid], size), { ok: false, code: 'INVALID_GRID' });
  }
  for (const origin of [[-32769, 0, 0], [0, 0.5, 0], [0, 0, NaN]] as const) {
    assert.deepEqual(validateAssembly([{ ...valid, origin }], gridSize), { ok: false, code: 'INVALID_ORIGIN', partId: 'sample' });
  }
  for (const orientation of [[1, -1, 3], [1, 2, 0], [1, 2, 4], [1, 2, 2.5], [1, 2, Infinity]] as const) {
    assert.deepEqual(validateAssembly([{ ...valid, orientation }], gridSize), {
      ok: false, code: 'INVALID_ORIENTATION', partId: 'sample',
    });
  }
  for (const cells of [[], [[0, Infinity, 0]], [[32768, 0, 0]]] as const) {
    assert.deepEqual(validateAssembly([part('bad', [0, 0, 0], cells)], gridSize), {
      ok: false, code: 'INVALID_OCCUPANCY', partId: 'bad',
    });
  }
  for (const density of [0, -2, Infinity, NaN]) {
    assert.deepEqual(validateAssembly([{ ...valid, material: { ...valid.material, density } }], gridSize), {
      ok: false, code: 'INVALID_MATERIAL', partId: 'sample',
    });
  }
  assert.deepEqual(validateAssembly([{ ...valid, material: { ...valid.material, density: Number.MIN_VALUE } }], gridSize), {
    ok: false, code: 'MASS_OUT_OF_RANGE', partId: 'sample',
  });
  assert.deepEqual(validateAssembly([{ ...valid, definition: { ...valid.definition, semanticClass: ' ' } }], gridSize), {
    ok: false, code: 'INVALID_PART', partId: 'sample',
  });
  assert.deepEqual(validateAssembly([valid, valid], gridSize), { ok: false, code: 'DUPLICATE_PART', partId: 'sample' });
});

test('rejects assemblies exceeding the bounded occupancy budget', () => {
  const cells = Array.from({ length: 8193 }, (_, x): CellCoord => [x, 0, 0]);
  const fits = validateAssembly([part('line', [0, 0, 0], cells.slice(0, 8192))], gridSize);
  assert(fits.ok);
  assert.equal(fits.occupiedCells, 8192);
  assert.deepEqual(validateAssembly([part('line', [0, 0, 0], cells)], gridSize), { ok: false, code: 'CELL_LIMIT' });
  assert.deepEqual(validateAssembly([part('first', [0, 0, 0], cells.slice(0, 8192)), part('second', [0, 0, 0])], gridSize), {
    ok: false, code: 'CELL_LIMIT',
  });
});

test('two edit replays and a reversed assembly produce identical per-step digests', () => {
  const anchor = part('anchor', [-1, 0, 0], [[0, 0, 0], [0, 1, 0]], [1, 2, 3], 59.7);
  const bridge = part('bridge', [0, 0, 0], point, [1, 2, 3], 62.3);
  const tip = part('tip', [1, 0, 0], [[0, 0, 0], [0, 0, 1]], [1, 2, 3], 309.2);
  const editLog = [[anchor], [anchor, bridge], [anchor, bridge, tip], [anchor, tip], [anchor, bridge, tip]];
  const replay = (reverse: boolean) => editLog.map((entry) => {
    const snapshot = reverse ? entry.toReversed().map((item) => ({ ...item, definition: {
      ...item.definition, occupancy: { cellSizeMeters: gridSize, cells: item.definition.occupancy!.cells.toReversed() },
    } })) : entry;
    const result = validateAssembly(snapshot, gridSize);
    return createHash('sha256').update(JSON.stringify(result)).digest('hex');
  });
  const first = replay(false);
  assert.deepEqual(replay(false), first);
  assert.deepEqual(replay(true), first);
  assert.equal(new Set(first).size, 4);
  assert.equal(first[2], first[4]);
});
