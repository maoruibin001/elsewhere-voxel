import assert from 'node:assert/strict';
import test from 'node:test';
import type { LggCompileContext, LggCompiler } from '../contracts/services/content.ts';
import type { ModelStructureResult } from '../contracts/services/planner.ts';
import type { BrowserWorldState, StoredStructureFill } from '../contracts/services/world.ts';
import type { Aabb } from '../contracts/world.ts';
import { inspectStaticStructureLayer, measureStructureBoxes } from '../kernel/index.ts';
import { detectSolidModuleOverlaps, orientLocalPlanAndModules, reconcileModuleOverlapsBounded, resolveCandidateAnchorOffset } from './internal/model-structure-placement.ts';
import { storedStructures } from './internal/stored-structures.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], undo: [], lastHouseId: null };
const allowedMaterials = new Set([
  'stone', 'limestone', 'brick', 'wood', 'metal', 'steel', 'bronze', 'brass',
  'plaster', 'sandstone', 'terracotta', 'slate', 'clay', 'glass', 'grass',
  'water', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
  'blue-stone', 'blue-glass',
]);

const boxCompiler: LggCompiler = {
  async compile(plan, modules, context: LggCompileContext) {
    const ops: StoredStructureFill[] = [];
    const ranges = [];
    for (const mod of plan.modules) {
      const desc = modules.find(m => m.moduleId === mod.moduleId)?.description;
      const mat = typeof desc?.materialId === 'string' ? desc.materialId : 'stone';
      const firstOp = ops.length;
      ops.push({ type: 'fillBox', aabb: mod.bounds, materialId: mat });
      ranges.push({ moduleId: mod.moduleId, firstOp, opCount: 1 });
    }
    return {
      ok: true,
      patch: {
        ops,
        touchedChunks: measureStructureBoxes(ops).touchedChunks,
        touchedEntities: [],
        dependencies: { worldRevision: context.worldRevision },
      },
      moduleRanges: ranges,
    };
  },
};

test('places multi-part static pony, ground-snapped rotated pushable bench, and rejects NO_VALID_PLACEMENT', async () => {
  const pony: ModelStructureResult = {
    kind: 'structure',
    plan: {
      planId: 'pony-01',
      title: '棕色小马',
      mobility: 'static',
      bounds: { min: [-2, 0, -3], max: [2, 7, 3] },
      modules: [
        { moduleId: 'legs', bounds: { min: [-2, 0, -2], max: [2, 3, 2] }, dependsOn: [] },
        { moduleId: 'torso', bounds: { min: [-2, 3, -2], max: [2, 5, 2] }, dependsOn: ['legs'] },
        { moduleId: 'head', bounds: { min: [-1, 5, -3], max: [1, 7, -1] }, dependsOn: ['torso'] },
      ],
    },
    modules: [
      { moduleId: 'legs', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
      { moduleId: 'torso', revision: 1, description: { kind: 'grid-box-v1', materialId: 'clay' } },
      { moduleId: 'head', revision: 1, description: { kind: 'grid-box-v1', materialId: 'terracotta' } },
    ],
  };

  const ponyPlaced = await storedStructures.placeModelStructure(
    initial,
    pony,
    { x: 0, y: 0, z: 3 },
    {
      compiler: boxCompiler,
      allowedMaterials,
      playerBoundsMeters: { min: [-0.23, 0, 7.5], max: [0.23, 0.98, 8.0] },
      playerOriginMeters: [0, 0.49, 7.75],
      lookForwardXZ: [0, -1],
      yawQuarter: 0,
      sampleGroundHeight: () => 0,
    },
  );
  assert.ok(ponyPlaced.ok);
  const ponyEntry = ponyPlaced.nextState.structureState?.structures[0];
  assert.equal(ponyEntry?.name, '棕色小马');
  assert.equal(ponyEntry?.ops.length, 3);

  const bench: ModelStructureResult = {
    kind: 'structure',
    plan: {
      planId: 'bench-01',
      title: '花园木长椅',
      mobility: 'pushable',
      massKg: 28,
      bounds: { min: [-4, 2, -2], max: [4, 6, 2] },
      modules: [
        { moduleId: 'legs', bounds: { min: [-4, 2, -2], max: [4, 4, 2] }, dependsOn: [] },
        { moduleId: 'seat', bounds: { min: [-4, 4, -2], max: [4, 5, 2] }, dependsOn: ['legs'] },
        { moduleId: 'back', bounds: { min: [-4, 5, 1], max: [4, 6, 2] }, dependsOn: ['seat'] },
      ],
    },
    modules: [
      { moduleId: 'legs', revision: 1, description: { kind: 'grid-box-v1', materialId: 'metal' } },
      { moduleId: 'seat', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
      { moduleId: 'back', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    ],
  };

  const orientedBench = orientLocalPlanAndModules(bench.plan, bench.modules, 3, true);
  assert.equal(orientedBench.plan.bounds.min[1], 0);
  const cand = resolveCandidateAnchorOffset(orientedBench.plan.bounds, { x: 4, y: 0, z: 3 }, {
    compiler: boxCompiler,
    allowedMaterials,
    playerBoundsMeters: { min: [-0.23, 0, 7.5], max: [0.23, 0.98, 8.0] },
    sampleGroundHeight: () => 0,
  });
  assert.ok(cand.ok);
  assert.deepEqual(cand.anchorMeters, [4, 0, 3]);

  const benchPlaced = await storedStructures.placeModelStructure(
    ponyPlaced.nextState,
    bench,
    { x: 4, y: 0, z: 3 },
    {
      compiler: boxCompiler,
      allowedMaterials,
      playerBoundsMeters: { min: [-0.23, 0, 7.5], max: [0.23, 0.98, 8.0] },
      playerOriginMeters: [0, 0.49, 7.75],
      lookForwardXZ: [1, 0],
      yawQuarter: 3,
      sampleGroundHeight: () => 0,
    },
  );
  assert.ok(benchPlaced.ok);
  const benchEntry = benchPlaced.nextState.structureState?.structures[1];
  assert.equal(benchEntry?.mobility, 'pushable');
  assert.equal(benchEntry?.massKg, 28);
  assert.equal(benchEntry?.pose?.yawQuarter, 3);
  assert.equal(Math.min(...(benchEntry?.ops.map(op => op.aabb.min[1]) ?? [99])), 0);

  // Pushable prop is excluded from static voxel chunk layer while static pony remains
  const staticOps = inspectStaticStructureLayer(benchPlaced.nextState);
  assert.equal(staticOps.ops.length, 3);

  // Out-of-bounds / blocked placement fails cleanly with NO_VALID_PLACEMENT
  const blocked = await storedStructures.placeModelStructure(
    benchPlaced.nextState,
    pony,
    { x: 61.25, y: 0, z: 0 },
    {
      compiler: boxCompiler,
      allowedMaterials,
      playerBoundsMeters: { min: [59.5, 0, -0.25], max: [60.0, 0.98, 0.25] },
      playerOriginMeters: [59.75, 0.49, 0],
      lookForwardXZ: [1, 0],
      yawQuarter: 3,
      worldBoundsMeters: { min: [-61.5, -0.5, -61.5], max: [61.5, 32, 61.5] },
      sampleGroundHeight: (x: number) => (Math.abs(x) <= 61.5 ? 0 : null),
    },
  );
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.reason, 'NO_VALID_PLACEMENT');
});

test('checks farther clearings, reports oversize, and allows the same plan from a new heading', () => {
  const bounds: Aabb = { min: [-8, 0, -16], max: [8, 20, 16] };
  const context = {
    compiler: boxCompiler,
    allowedMaterials,
    playerBoundsMeters: { min: [-0.23, 0, -0.23], max: [0.23, 1, 0.23] } as Aabb,
    playerOriginMeters: [0, 0, 0] as const,
    lookForwardXZ: [0, -1] as const,
    worldBoundsMeters: { min: [-60, -2, -60], max: [60, 35, 60] } as Aabb,
    sampleGroundHeight: () => 0,
  };
  const forward = { x: 0, y: 0, z: -5 };
  const clearing = resolveCandidateAnchorOffset(bounds, forward, {
    ...context, obstaclesMeters: [{ min: [-25, 0, -12], max: [25, 4, -1] }],
  });
  assert.ok(clearing.ok && clearing.anchorMeters[2] <= -16.25);

  const blocked = resolveCandidateAnchorOffset(bounds, forward, {
    ...context, obstaclesMeters: [{ min: [-25, 0, -40], max: [25, 4, -1] }],
  });
  assert.ok(!blocked.ok && blocked.reason === 'NO_VALID_PLACEMENT');
  const repositioned = resolveCandidateAnchorOffset(bounds, { ...forward, z: 5 }, {
    ...context, lookForwardXZ: [0, 1], obstaclesMeters: [{ min: [-25, 0, -40], max: [25, 4, -1] }],
  });
  assert.ok(repositioned.ok && repositioned.anchorMeters[2] === 5);
  const tooLarge = resolveCandidateAnchorOffset({ ...bounds, max: [8, 150, 16] }, forward, context);
  assert.ok(!tooLarge.ok && tooLarge.reason === 'PLACEMENT_TOO_LARGE');
});

test('a fitted detail keeps its cells while the containing hull is cut around it', () => {
  const hull: Aabb = { min: [-4, 0, -4], max: [4, 8, 4] };
  const inset: Aabb = { min: [-1, 4, -4], max: [1, 6, -3] };
  const plan = { planId: 'airship', bounds: hull, modules: [
    { moduleId: 'hull', bounds: hull, dependsOn: [] },
    { moduleId: 'inset', bounds: inset, dependsOn: ['hull'] },
  ] };
  const modules = [
    { moduleId: 'hull', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'inset', revision: 1, description: { kind: 'grid-box-v1', materialId: 'glass' } },
  ];
  assert.equal(reconcileModuleOverlapsBounded(plan, modules).ok, false);
  const fit = reconcileModuleOverlapsBounded(plan, modules, true);
  assert.ok(fit.ok);
  assert.deepEqual(fit.plan.modules[1], plan.modules[1]);
  assert.deepEqual(fit.modules[1], modules[1]);
  assert.deepEqual(fit.modules[0]?.description?.cutout, inset);
  assert.deepEqual(detectSolidModuleOverlaps(fit.plan, fit.modules), []);
});

test('flying structure is accepted only in clear air and can be restored and undone without static voxels', async () => {
  const bounds: Aabb = { min: [-3, 0, -3], max: [3, 3, 3] };
  const modelResult: ModelStructureResult = {
    kind: 'structure', plan: { planId: 'test-aircraft', mobility: 'flying', bounds, modules: [
      { moduleId: 'fuselage', bounds, dependsOn: [] },
    ] },
    modules: [{ moduleId: 'fuselage', revision: 1, description: { kind: 'grid-box-v1', materialId: 'steel' } }],
  };
  const context = {
    compiler: boxCompiler, allowedMaterials, sampleGroundHeight: () => 0,
    playerBoundsMeters: { min: [-0.2, 0, -0.2], max: [0.2, 1, 0.2] } as Aabb,
    worldBoundsMeters: { min: [-30, -1, -30], max: [30, 20, 30] } as Aabb,
  };
  const anchor = { x: 4, z: -10 };
  const placed = await storedStructures.placeModelStructure(initial, modelResult, anchor, context);
  assert.ok(placed.ok, JSON.stringify(placed));
  assert.equal(placed.preview?.anchorMeters[1], 5);
  const durable = JSON.parse(JSON.stringify(placed.nextState)) as BrowserWorldState;
  const record = durable.structureState?.structures[0];
  assert.equal(record?.mobility, 'flying');
  assert.equal(record?.ops[0]?.aabb.min[1], 20);
  assert.deepEqual(inspectStaticStructureLayer(durable).ops, []);
  const undone = storedStructures.planUndo(durable);
  assert.ok(undone?.ok);
  assert.equal(undone.nextState.structureState?.structures.length ?? 0, 0);
  const obstructed = await storedStructures.placeModelStructure(initial, modelResult, anchor, {
    ...context, obstaclesMeters: [{ min: [-2, 4, -11], max: [-1, 6, -9] }],
  });
  assert.ok(!obstructed.ok && obstructed.reason === 'NO_VALID_PLACEMENT');
});

test('blue archway preserves per-part blue-stone, blue-glass, stone, and legacy glass materialIds across save/reload and undo', async () => {
  const blueArch: ModelStructureResult = {
    kind: 'structure',
    plan: {
      planId: 'blue-arch-contrast',
      title: '蓝灰对照拱门',
      mobility: 'static',
      bounds: { min: [-5, 0, -1], max: [5, 12, 1] },
      modules: [
        { moduleId: 'left-pillar', bounds: { min: [-5, 0, -1], max: [-3, 10, 1] }, dependsOn: [] },
        { moduleId: 'right-pillar', bounds: { min: [3, 0, -1], max: [5, 10, 1] }, dependsOn: [] },
        { moduleId: 'lintel', bounds: { min: [-5, 10, -1], max: [5, 12, 1] }, dependsOn: ['left-pillar', 'right-pillar'] },
      ],
    },
    modules: [
      { moduleId: 'left-pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
      { moduleId: 'right-pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
      { moduleId: 'lintel', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-glass' } },
    ],
  };
  const legacyGlass: ModelStructureResult = {
    kind: 'structure',
    plan: {
      planId: 'legacy-glass-pillar',
      title: '蓝色玻璃对照块',
      mobility: 'static',
      bounds: { min: [-1, 0, -1], max: [1, 4, 1] },
      modules: [{ moduleId: 'pane', bounds: { min: [-1, 0, -1], max: [1, 4, 1] }, dependsOn: [] }],
    },
    modules: [{ moduleId: 'pane', revision: 1, description: { kind: 'grid-box-v1', materialId: 'glass' } }],
  };
  const ctx = {
    compiler: boxCompiler,
    allowedMaterials,
    playerBoundsMeters: { min: [-0.23, 0, 7.5], max: [0.23, 0.98, 8.0] } as Aabb,
    playerOriginMeters: [0, 0.49, 7.75] as const,
    lookForwardXZ: [0, -1] as const,
    yawQuarter: 0 as const,
    sampleGroundHeight: () => 0,
  };
  const first = await storedStructures.placeModelStructure(initial, blueArch, { x: 0, y: 0, z: 2 }, ctx);
  assert.ok(first.ok);
  const second = await storedStructures.placeModelStructure(first.nextState, legacyGlass, { x: 4, y: 0, z: 2 }, ctx);
  assert.ok(second.ok);

  const reloaded = JSON.parse(JSON.stringify(second.nextState)) as BrowserWorldState;
  const archMats = reloaded.structureState?.structures[0]?.ops.map(op => op.materialId);
  assert.deepEqual(archMats, ['blue-stone', 'stone', 'blue-glass']);
  assert.deepEqual(reloaded.structureState?.structures[1]?.ops.map(op => op.materialId), ['glass']);
  assert.equal(inspectStaticStructureLayer(reloaded).ops.length, 4);

  const undone = storedStructures.planUndo(reloaded);
  assert.ok(undone?.ok);
  assert.equal(undone.nextState.structureState?.structures.length, 1);
});
