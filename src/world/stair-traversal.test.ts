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

test('multi-tier creature/monster and monument sculptures never false-positive as broken stairs', async () => {
  const monsterPlan: LggPlan = {
    planId: 'tiananmen-monster-v1',
    title: '天安门怪兽',
    mobility: 'static',
    bounds: { min: [-8, 0, -5], max: [8, 18, 5] },
    modules: [
      { moduleId: 'base-pad', bounds: { min: [-8, 0, -5], max: [8, 1, 5] }, dependsOn: [] },
      { moduleId: 'left-leg', bounds: { min: [-6, 1, -3], max: [-2, 9, 2] }, dependsOn: ['base-pad'] },
      { moduleId: 'right-leg', bounds: { min: [2, 1, -3], max: [6, 9, 2] }, dependsOn: ['base-pad'] },
      { moduleId: 'jaw-lower', bounds: { min: [-2, 3, 2], max: [2, 5, 5] }, dependsOn: ['base-pad'] },
      { moduleId: 'claw-left', bounds: { min: [-8, 4, 2], max: [-5, 7, 5] }, dependsOn: ['left-leg'] },
      { moduleId: 'glow-eyes', bounds: { min: [-3, 7, 2], max: [3, 9, 5] }, dependsOn: ['left-leg', 'right-leg'] },
      { moduleId: 'upper-torso-deck', bounds: { min: [-8, 9, -5], max: [8, 11, 5] }, dependsOn: ['left-leg', 'right-leg'] },
      { moduleId: 'rostrum-crown', bounds: { min: [-7, 11, -4], max: [7, 18, 4] }, dependsOn: ['upper-torso-deck'] },
    ],
  };
  const monsterModules: LggModule[] = monsterPlan.modules.map(m => ({
    moduleId: m.moduleId,
    revision: 1,
    description: { kind: 'grid-box-v1', materialId: m.moduleId === 'glow-eyes' ? 'emissive' : 'brick' },
  }));

  const monsterReport = validateStairTraversal(monsterPlan, monsterModules);
  assert.equal(monsterReport.hasStairs, false);
  assert.equal(monsterReport.ok, true);

  const placedMonster = await storedStructures.placeModelStructure(
    emptyWorldState(),
    { kind: 'structure', plan: monsterPlan, modules: monsterModules },
    { x: 0, y: 0, z: 0 },
    {
      compiler: localTestCompiler,
      allowedMaterials,
      playerBoundsMeters: { min: [-0.2, 0, 8.2], max: [0.4, 1.0, 8.8] },
    },
  );
  assert.equal(placedMonster.ok, true);

  // Even without monster/creature keywords, an architectural monument with disconnected intermediate
  // decorative blocks (arches/emblems/pillars) beneath an upper terrace must NOT trigger STAIR_UNWALKABLE.
  const monumentPlan: LggPlan = {
    planId: 'grand-rostrum-gate',
    title: '天安门城楼',
    mobility: 'static',
    bounds: { min: [-8, 0, -5], max: [8, 18, 5] },
    modules: [
      { moduleId: 'plinth-base', bounds: { min: [-8, 0, -5], max: [8, 1, 5] }, dependsOn: [] },
      { moduleId: 'pier-west', bounds: { min: [-7, 1, -4], max: [-3, 10, 4] }, dependsOn: ['plinth-base'] },
      { moduleId: 'pier-east', bounds: { min: [3, 1, -4], max: [7, 10, 4] }, dependsOn: ['plinth-base'] },
      { moduleId: 'center-emblem', bounds: { min: [-2, 4, 3], max: [2, 7, 5] }, dependsOn: ['plinth-base'] },
      { moduleId: 'side-plaque', bounds: { min: [-7, 2, 4], max: [-4, 5, 5] }, dependsOn: ['plinth-base'] },
      { moduleId: 'upper-terrace', bounds: { min: [-8, 10, -5], max: [8, 11, 5] }, dependsOn: ['pier-west', 'pier-east'] },
      { moduleId: 'upper-pavilion', bounds: { min: [-7, 11, -4], max: [7, 18, 4] }, dependsOn: ['upper-terrace'] },
    ],
  };
  const monumentModules: LggModule[] = monumentPlan.modules.map(m => ({
    moduleId: m.moduleId,
    revision: 1,
    description: { kind: 'grid-box-v1', materialId: 'brick' },
  }));

  const monumentReport = validateStairTraversal(monumentPlan, monumentModules);
  assert.equal(monumentReport.hasStairs, false);
  assert.equal(monumentReport.ok, true);

  // Stepped terrain / hill with trees must never trigger STAIR_UNWALKABLE even if its layers ascend like steps.
  const hillPlan: LggPlan = {
    planId: 'green-hill-with-trees',
    title: '长满树木的小山',
    mobility: 'static',
    bounds: { min: [-10, 0, -10], max: [10, 18, 10] },
    modules: [
      { moduleId: 'hill-tier-1', bounds: { min: [-10, 0, -10], max: [10, 2, 10] }, dependsOn: [] },
      { moduleId: 'hill-tier-2', bounds: { min: [-8, 2, -8], max: [8, 4, 8] }, dependsOn: ['hill-tier-1'] },
      { moduleId: 'hill-tier-3', bounds: { min: [-6, 4, -6], max: [6, 6, 6] }, dependsOn: ['hill-tier-2'] },
      { moduleId: 'hill-top-plateau', bounds: { min: [-4, 6, -4], max: [4, 8, 4] }, dependsOn: ['hill-tier-3'] },
      { moduleId: 'tree-trunk-1', bounds: { min: [-1, 8, -1], max: [1, 13, 1] }, dependsOn: ['hill-top-plateau'] },
      { moduleId: 'tree-canopy-1', bounds: { min: [-3, 13, -3], max: [3, 18, 3] }, dependsOn: ['tree-trunk-1'] },
    ],
  };
  const hillModules: LggModule[] = hillPlan.modules.map(m => ({
    moduleId: m.moduleId,
    revision: 1,
    description: { kind: 'grid-box-v1', materialId: m.moduleId.includes('trunk') ? 'wood' : 'grass' },
  }));
  const hillReport = validateStairTraversal(hillPlan, hillModules);
  assert.equal(hillReport.hasStairs, false);
  assert.equal(hillReport.ok, true);

  // Open-air soccer stadium with stepped spectator bleachers must never trigger STAIR_UNWALKABLE.
  const stadiumPlan: LggPlan = {
    planId: 'community-arena-v1',
    title: '露天竞技场',
    mobility: 'static',
    bounds: { min: [-24, 0, -16], max: [24, 14, 16] },
    modules: [
      { moduleId: 'turf-field', bounds: { min: [-24, 0, -12], max: [24, 1, 12] }, dependsOn: [] },
      { moduleId: 'bleacher-step-1', bounds: { min: [-16, 1, -14], max: [16, 3, -12] }, dependsOn: ['turf-field'] },
      { moduleId: 'bleacher-step-2', bounds: { min: [-16, 1, -16], max: [16, 5, -14] }, dependsOn: ['bleacher-step-1'] },
      { moduleId: 'press-deck', bounds: { min: [-6, 5, -16], max: [6, 6, -12] }, dependsOn: ['bleacher-step-2'] },
    ],
  };
  const stadiumModules: LggModule[] = stadiumPlan.modules.map(m => ({
    moduleId: m.moduleId,
    revision: 1,
    description: { kind: 'grid-box-v1', materialId: m.moduleId === 'turf-field' ? 'grass' : 'concrete' },
  }));
  const stadiumReport = validateStairTraversal(stadiumPlan, stadiumModules);
  assert.equal(stadiumReport.hasStairs, false);
  assert.equal(stadiumReport.ok, true);
});

test('geometric fallback still detects and repairs an unnamed connected ascending interior staircase', () => {
  const { plan, modules } = legacyBrokenTwoStoreyInnFixture();
  const renameMap = new Map([
    ['stair-step-1', 'wood-climb-a'],
    ['stair-step-2', 'wood-climb-b'],
    ['stair-step-3', 'wood-climb-c'],
    ['stair-step-4', 'wood-climb-d'],
  ]);
  const unnamedPlan: LggPlan = {
    ...plan,
    planId: 'unnamed-flight-inn-2f',
    modules: plan.modules.map(m => ({
      ...m,
      moduleId: renameMap.get(m.moduleId) ?? m.moduleId,
      dependsOn: m.dependsOn.map(d => renameMap.get(d) ?? d),
    })),
  };
  const unnamedModules: LggModule[] = modules.map(m => ({
    ...m,
    moduleId: renameMap.get(m.moduleId) ?? m.moduleId,
  }));

  const report = validateStairTraversal(unnamedPlan, unnamedModules);
  assert.equal(report.hasStairs, true);
  assert.equal(report.ok, false);

  const repaired = repairStairTraversalBounded(unnamedPlan, unnamedModules);
  assert.equal(repaired.ok, true);
  assert.equal(repaired.repaired, true);
});
