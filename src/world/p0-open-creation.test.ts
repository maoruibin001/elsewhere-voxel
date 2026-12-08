import assert from 'node:assert/strict';
import test from 'node:test';
import type { LggCompileContext, LggCompiler } from '../contracts/services/content.ts';
import type { ModelStructureResult } from '../contracts/services/planner.ts';
import type { BrowserWorldState, StoredStructureFill } from '../contracts/services/world.ts';
import type { Aabb } from '../contracts/world.ts';
import { inspectStaticStructureLayer, measureStructureBoxes } from '../kernel/index.ts';
import { orientLocalPlanAndModules, resolveCandidateAnchorOffset } from './internal/model-structure-placement.ts';
import { storedStructures } from './internal/stored-structures.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], undo: [], lastHouseId: null };
const allowedMaterials = new Set([
  'stone', 'limestone', 'brick', 'wood', 'metal', 'steel', 'bronze', 'brass',
  'plaster', 'sandstone', 'terracotta', 'slate', 'clay', 'glass', 'grass',
  'water', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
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
