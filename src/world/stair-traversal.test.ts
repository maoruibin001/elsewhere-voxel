import assert from 'node:assert/strict';
import test from 'node:test';
import type { LggModule, LggPlan } from '../contracts/command.ts';
import type { LggCompileContext, LggCompiler } from '../contracts/services/content.ts';
import type { ModelStructureResult } from '../contracts/services/planner.ts';
import type { BrowserWorldState, StoredCellFill } from '../contracts/services/world.ts';
import type { Aabb, ChunkKey } from '../contracts/world.ts';
import { inspectStoredStructureLayer, measureStructureBoxes } from '../kernel/index.ts';
import {
  MAX_STAIR_RISER_CELLS,
  MIN_STAIR_HEADROOM_CELLS,
  repairStairTraversalBounded,
  validateStairTraversal,
} from './internal/stair-traversal.ts';
import {
  legacyBrokenTwoStoreyInnFixture,
  unrepairableCrampedStairTowerFixture,
  validStraightStairLoftFixture,
  validTwoStoreyInnFixture,
} from './internal/stair-traversal-fixtures.ts';
import { storedStructures } from './internal/stored-structures.ts';

const allowedMaterials = new Set([
  'stone', 'limestone', 'brick', 'wood', 'metal', 'steel', 'bronze', 'brass',
  'plaster', 'sandstone', 'terracotta', 'slate', 'clay', 'glass', 'grass',
  'water', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
]);

function cutBox(bounds: Aabb, cutout: Aabb): Aabb[] {
  const min: [number, number, number] = [...bounds.min];
  const max: [number, number, number] = [...bounds.max];
  const pieces: Aabb[] = [];
  for (const axis of [0, 1, 2] as const) {
    if (min[axis] < cutout.min[axis]) {
      const face: [number, number, number] = [...max];
      face[axis] = cutout.min[axis];
      pieces.push({ min: [...min], max: face });
      min[axis] = face[axis];
    }
    if (cutout.max[axis] < max[axis]) {
      const face: [number, number, number] = [...min];
      face[axis] = cutout.max[axis];
      pieces.push({ min: face, max: [...max] });
      max[axis] = face[axis];
    }
  }
  return pieces;
}

function intersects(a: Aabb, b: Aabb): boolean {
  return a.min[0] < b.max[0] && b.min[0] < a.max[0] &&
    a.min[1] < b.max[1] && b.min[1] < a.max[1] &&
    a.min[2] < b.max[2] && b.min[2] < a.max[2];
}

function subtractBoxes(pieces: readonly Aabb[], cutout: Aabb): Aabb[] {
  const out: Aabb[] = [];
  for (const piece of pieces) {
    if (!intersects(piece, cutout)) {
      out.push(piece);
      continue;
    }
    const overlap: Aabb = {
      min: [
        Math.max(piece.min[0], cutout.min[0]),
        Math.max(piece.min[1], cutout.min[1]),
        Math.max(piece.min[2], cutout.min[2]),
      ],
      max: [
        Math.min(piece.max[0], cutout.max[0]),
        Math.min(piece.max[1], cutout.max[1]),
        Math.min(piece.max[2], cutout.max[2]),
      ],
    };
    for (const part of cutBox(piece, overlap)) out.push(part);
  }
  return out;
}

const localTestCompiler: LggCompiler = {
  async compile(plan: LggPlan, modules: readonly LggModule[], context: LggCompileContext) {
    const byId = new Map(plan.modules.map(m => [m.moduleId, m]));
    const ops: Array<{ type: 'fillBox'; aabb: Aabb; materialId: string }> = [];
    const moduleRanges: Array<{ moduleId: string; firstOp: number; opCount: number }> = [];
    for (const mod of modules) {
      const coarse = byId.get(mod.moduleId);
      if (!coarse) return { ok: false, code: 'INVALID_INPUT', path: mod.moduleId, message: 'Unknown module' };
      const desc = mod.description as unknown as { kind: string; materialId: string; cutout?: Aabb; cutouts?: Aabb[] };
      if (!context.allowedMaterials.has(desc.materialId)) {
        return { ok: false, code: 'INVALID_INPUT', path: mod.moduleId, message: 'Disallowed material' };
      }
      let pieces: Aabb[] = [coarse.bounds];
      const cuts = desc.cutouts ?? (desc.cutout ? [desc.cutout] : []);
      for (const cut of cuts) pieces = subtractBoxes(pieces, cut);
      if (pieces.length === 0) return { ok: false, code: 'INVALID_INPUT', path: mod.moduleId, message: 'Empty module' };
      const firstOp = ops.length;
      for (const aabb of pieces) ops.push({ type: 'fillBox', aabb, materialId: desc.materialId });
      moduleRanges.push({ moduleId: mod.moduleId, firstOp, opCount: ops.length - firstOp });
    }
    const touchedChunks = new Set<ChunkKey>();
    for (const op of ops) {
      const lo = op.aabb.min.map(n => Math.floor(n / 32));
      const hi = op.aabb.max.map(n => Math.floor((n - 1) / 32));
      for (let x = lo[0]!; x <= hi[0]!; x++) {
        for (let y = lo[1]!; y <= hi[1]!; y++) {
          for (let z = lo[2]!; z <= hi[2]!; z++) touchedChunks.add(`${x},${y},${z}`);
        }
      }
    }
    return {
      ok: true,
      moduleRanges,
      patch: { ops, touchedChunks: [...touchedChunks].sort(), touchedEntities: [], dependencies: { worldRevision: context.worldRevision } },
    };
  },
};

function hasSolidAt(ops: readonly StoredCellFill[], x: number, y: number, z: number): boolean {
  let solid = false;
  for (const op of ops) {
    if (x >= op.aabb.min[0] && x < op.aabb.max[0] &&
        y >= op.aabb.min[1] && y < op.aabb.max[1] &&
        z >= op.aabb.min[2] && z < op.aabb.max[2]) {
      solid = op.materialId !== null;
    }
  }
  return solid;
}

function emptyWorldState(): BrowserWorldState {
  return { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
}

test('negative proof: legacy broken inn fails stair traversal due to >0.25m risers and sealed 2F slab', () => {
  const { plan, modules } = legacyBrokenTwoStoreyInnFixture();
  const report = validateStairTraversal(plan, modules);
  assert.equal(report.hasStairs, true);
  assert.equal(report.ok, false);
  const codes = new Set(report.issues.map(i => i.code));
  assert.ok(codes.has('RISER_TOO_HIGH') || codes.has('UPPER_FLOOR_UNREACHABLE'));
});

test('bounded repair transforms legacy broken inn into a 0.25m-riser traversable staircase and preserves windows/doorway', async () => {
  const { plan, modules } = legacyBrokenTwoStoreyInnFixture();
  const repaired = repairStairTraversalBounded(plan, modules);
  assert.equal(repaired.ok, true);
  assert.equal(repaired.repaired, true);
  assert.equal(repaired.report.ok, true);
  assert.ok(repaired.report.maxObservedRiserCells <= MAX_STAIR_RISER_CELLS);
  assert.ok(repaired.report.minObservedHeadroomCells !== null && repaired.report.minObservedHeadroomCells >= MIN_STAIR_HEADROOM_CELLS);
  const repairedSlab = repaired.plan.modules.find(m => m.moduleId === 'wood-floor-2f');
  const repairedSlabDetail = repaired.modules.find(m => m.moduleId === 'wood-floor-2f');
  assert.deepEqual(repairedSlab?.bounds, { min: [-7, 10, -2], max: [7, 11, 5] }, 'repaired 2F slab should trim cleanly along merged stairwell opening');
  assert.equal(Object.hasOwn(repairedSlabDetail?.description ?? {}, 'cutouts'), false, 'repaired 2F slab should not fragment into per-tread cutouts');

  const placed = await storedStructures.placeModelStructure(
    emptyWorldState(),
    { kind: 'structure', plan, modules } satisfies ModelStructureResult,
    { x: 0.25, y: 0, z: 1.5 },
    {
      compiler: localTestCompiler,
      allowedMaterials,
      playerBoundsMeters: { min: [-0.2, 0, 6.2], max: [0.4, 1.0, 6.8] },
    },
  );
  assert.equal(placed.ok, true);
  if (!placed.ok) return;

  const reloaded = JSON.parse(JSON.stringify(placed.nextState)) as BrowserWorldState;
  const layer = inspectStoredStructureLayer(reloaded);
  assert.ok(layer.ops.length > 0);
  // Anchor offset in cells = [1, 0, 6]
  // Front doorway at local x:[-3,3), y:[1,9), z:[5,6) -> world cells x:[-2,4), y:[1,9), z:[11,12)
  assert.equal(hasSolidAt(layer.ops, 1, 2, 11), false, 'front doorway must stay open');
  // 1F left window at local x:[-7,-4), y:[4,8), z:[5,6) -> world cells x:[-6,-3), y:[4,8), z:[11,12)
  assert.equal(hasSolidAt(layer.ops, -5, 5, 11), false, '1F front-left window must stay open');
  // 1F right window at local x:[4,7), y:[4,8), z:[5,6) -> world cells x:[5,8), y:[4,8), z:[11,12)
  assert.equal(hasSolidAt(layer.ops, 6, 5, 11), false, '1F front-right window must stay open');
  // 2F back window at local x:[-3,3), y:[13,17), z:[-6,-5) -> world cells x:[-2,4), y:[13,17), z:[0,1)
  assert.equal(hasSolidAt(layer.ops, 1, 14, 0), false, '2F back window must stay open');
  // Solid wall beside 1F left window
  assert.equal(hasSolidAt(layer.ops, -7, 5, 11), true, 'adjacent wall beside 1F window must remain solid');
});

test('valid two-storey wood-stone inn passes without unnecessary repair', () => {
  const { plan, modules } = validTwoStoreyInnFixture();
  const report = validateStairTraversal(plan, modules);
  assert.equal(report.ok, true);
  assert.equal(report.hasStairs, true);
  assert.ok(report.maxObservedRiserCells <= MAX_STAIR_RISER_CELLS);
  assert.ok(report.minObservedHeadroomCells !== null && report.minObservedHeadroomCells >= MIN_STAIR_HEADROOM_CELLS);
  const checked = repairStairTraversalBounded(plan, modules);
  assert.equal(checked.ok, true);
  assert.equal(checked.repaired, false);
});

test('non-isomorphic straight-stair loft passes validation and placement cleanly', async () => {
  const { plan, modules } = validStraightStairLoftFixture();
  const report = validateStairTraversal(plan, modules);
  assert.equal(report.ok, true);
  assert.equal(report.hasStairs, true);
  const placed = await storedStructures.placeModelStructure(
    emptyWorldState(),
    { kind: 'structure', plan, modules },
    { x: 0, y: 0, z: 0 },
    {
      compiler: localTestCompiler,
      allowedMaterials,
      playerBoundsMeters: { min: [-2.2, 0, 5.0], max: [-1.8, 1.0, 5.5] },
    },
  );
  assert.equal(placed.ok, true);
  if (placed.ok) {
    const measured = measureStructureBoxes(placed.nextState.structureState!.structures[0]!.ops);
    assert.ok(measured.ops.length > 0);
  }
});

test('unrepairable cramped stair tower is explicitly rejected with STAIR_UNWALKABLE without mutating scene', async () => {
  const { plan, modules } = unrepairableCrampedStairTowerFixture();
  const repaired = repairStairTraversalBounded(plan, modules);
  assert.equal(repaired.ok, false);

  const before = emptyWorldState();
  const placed = await storedStructures.placeModelStructure(
    before,
    { kind: 'structure', plan, modules },
    { x: 0.25, y: 0, z: 1.5 },
    {
      compiler: localTestCompiler,
      allowedMaterials,
      playerBoundsMeters: { min: [-0.2, 0, 6.2], max: [0.4, 1.0, 6.8] },
    },
  );
  assert.equal(placed.ok, false);
  if (!placed.ok) {
    assert.equal(placed.reason, 'STAIR_UNWALKABLE');
    assert.match(placed.message, /无法正常步行上楼/);
  }
  assert.equal(before.structureState, undefined);
});

test('inner-corner pinch detection catches flush L-turn corner and bounded repair adds 1-cell corner clearance', () => {
  const { plan, modules } = validTwoStoreyInnFixture();
  const flushCornerPlan: LggPlan = {
    ...plan,
    planId: 'flush-inner-corner-inn-2f',
    modules: plan.modules.map(mod => {
      if (mod.moduleId === 'stair-landing-4') return { ...mod, bounds: { min: [4, 1, -5], max: [7, 5, -2] } };
      if (mod.moduleId === 'stair-tread-5') return { ...mod, bounds: { min: [2, 1, -5], max: [4, 6, -2] } };
      if (mod.moduleId === 'stair-tread-6') return { ...mod, bounds: { min: [0, 1, -5], max: [2, 7, -2] } };
      if (mod.moduleId === 'stair-tread-7') return { ...mod, bounds: { min: [-2, 1, -5], max: [0, 8, -2] } };
      if (mod.moduleId === 'stair-tread-8') return { ...mod, bounds: { min: [-4, 1, -5], max: [-2, 9, -2] } };
      if (mod.moduleId === 'stair-landing-9') return { ...mod, bounds: { min: [-7, 1, -5], max: [-4, 10, -2] } };
      return mod;
    }),
  };

  const report = validateStairTraversal(flushCornerPlan, modules);
  assert.equal(report.ok, false);
  assert.ok(report.issues.some(i => i.code === 'RISER_TOO_HIGH' && i.moduleId === 'stair-tread-5'));

  const repaired = repairStairTraversalBounded(flushCornerPlan, modules);
  assert.equal(repaired.ok, true);
  assert.equal(repaired.repaired, true);
  if (!repaired.ok) return;
  const cornerLanding = repaired.plan.modules.find(m => m.bounds.max[1] === 5 && m.bounds.min[2] === -5);
  const flight2First = repaired.plan.modules.find(m => m.bounds.max[1] === 6 && m.bounds.min[2] === -5);
  assert.deepEqual(cornerLanding?.bounds, { min: [3, 1, -5], max: [7, 5, -2] });
  assert.deepEqual(flight2First?.bounds, { min: [1, 1, -5], max: [3, 6, -2] });
});
