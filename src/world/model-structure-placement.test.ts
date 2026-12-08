import assert from 'node:assert/strict';
import test from 'node:test';
import type { LggCompileContext, LggCompiledModuleRange, LggCompiler } from '../contracts/services/content.ts';
import type { ModelStructureResult } from '../contracts/services/planner.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import type { BrowserWorldState, StoredStructureFill } from '../contracts/services/world.ts';
import type { Aabb } from '../contracts/world.ts';
import { bootstrap, measureStructureBoxes } from '../kernel/index.ts';
import { module } from './index.ts';
import { storedStructures } from './internal/stored-structures.ts';
import { resolveCandidateAnchorOffset } from './internal/model-structure-placement.ts';

const initial: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], undo: [], lastHouseId: null };
const bounds = { min: [-2, 0, -1], max: [2, 3, 1] } as const satisfies Aabb;
const proposal: ModelStructureResult = {
  kind: 'structure',
  plan: { planId: 'frame', bounds, modules: [{ moduleId: 'post', bounds, dependsOn: [] }] },
  modules: [{ moduleId: 'post', revision: 1, description: {
    kind: 'grid-box-v1', materialId: 'stone', cutout: { min: [-1, 0, -1], max: [1, 2, 1] },
  } }],
};
const outsidePlayer: Aabb = { min: [30, 0, 30], max: [30.46, 0.98, 30.46] };

function solid(aabb: Aabb, materialId = 'stone'): StoredStructureFill {
  return { type: 'fillBox', aabb, materialId };
}

function fromOps(context: LggCompileContext, ...ops: readonly StoredStructureFill[]) {
  return {
    ok: true as const,
    patch: { ops, touchedChunks: measureStructureBoxes(ops).touchedChunks, touchedEntities: [],
      dependencies: { worldRevision: context.worldRevision } },
  };
}

function add(state: BrowserWorldState, ...ops: readonly StoredStructureFill[]): BrowserWorldState {
  const result = storedStructures.planAdd(state, fromOps({ worldRevision: state.revision, allowedMaterials: new Set() }, ...ops).patch);
  assert.ok(result.ok);
  return result.nextState;
}

test('normal placement translates plan, module and opening once and preserves the observed world version', async () => {
  const host = await bootstrap([module]);
  try {
    const structures = host.read(StoredStructureService);
    const state = { ...initial, revision: 7 };
    const original = structuredClone(proposal);
    const allowedMaterials = new Set(['stone']);
    let proceed!: () => void;
    const gate = new Promise<void>(resolve => { proceed = resolve; });
    const compiler: LggCompiler = {
      async compile(plan, modules, context) {
        await gate;
        assert.deepEqual(plan.bounds, { min: [-1, 0, -3], max: [3, 3, -1] });
        assert.deepEqual(plan.modules[0]?.bounds, plan.bounds);
        assert.deepEqual(modules[0]?.description.cutout, { min: [0, 0, -3], max: [2, 2, -1] });
        assert.deepEqual([...context.allowedMaterials], ['stone']);
        return fromOps(context, solid({ min: [-1, 0, -3], max: [0, 3, -1] }));
      },
    };
    const pending = structures.placeModelStructure(state, proposal, { x: 0.2, z: -0.51 }, {
      compiler, allowedMaterials, playerBoundsMeters: outsidePlayer,
    });
    state.revision = 8;
    allowedMaterials.clear();
    proceed();
    const result = await pending;
    assert.ok(result.ok);
    assert.equal(Object.hasOwn(result, 'preview'), false);
    assert.deepEqual(result.receipt, { type: 'build-structure', revision: 8, structureId: 'structure-8' });
    assert.deepEqual(result.nextState.structureState?.structures[0]?.ops[0]?.aabb, {
      min: [-1, 0, -3], max: [0, 3, -1],
    });
    assert.deepEqual(result.nextState.structureState?.structures[0]?.pose, { pivotCells: [1, 0, -2], yawQuarter: 0 });
    assert.deepEqual(proposal, original);
  } finally {
    host.dispose();
  }
});

test('placement rejects invalid bounds, world overflow, materials and solids intersecting the player', async () => {
  let compiled = 0;
  const compiler: LggCompiler = {
    async compile(_plan, _modules, context) {
      compiled++;
      return fromOps(context, solid({ min: [0, 0, 0], max: [1, 2, 1] }));
    },
  };
  const anchor = { x: 0, z: 0 };
  const safe = { compiler, allowedMaterials: new Set(['stone']), playerBoundsMeters: outsidePlayer };
  const invalid = await storedStructures.placeModelStructure(initial, {
    ...proposal, plan: { ...proposal.plan, bounds: { min: [-2, 0.1, -1], max: [2, 3, 1] } },
  }, anchor, safe);
  assert.ok(!invalid.ok && invalid.reason === 'INVALID_INPUT');
  const outside = await storedStructures.placeModelStructure(initial, proposal, { x: 8192, z: 0 }, safe);
  assert.ok(!outside.ok && outside.reason === 'RESOURCE_LIMIT');
  assert.equal(compiled, 0);

  const badMaterial = await storedStructures.placeModelStructure(initial, proposal, anchor, {
    ...safe, allowedMaterials: new Set(['clay']),
  });
  assert.ok(!badMaterial.ok && badMaterial.reason === 'INVALID_INPUT');
  const blocked = await storedStructures.placeModelStructure(initial, proposal, anchor, {
    ...safe, playerBoundsMeters: { min: [0.01, 0, 0.01], max: [0.47, 0.98, 0.47] },
  });
  assert.ok(!blocked.ok && blocked.reason === 'UNSAFE_PLAYER_POSITION');
  const clear = await storedStructures.placeModelStructure(initial, proposal, anchor, {
    ...safe, playerBoundsMeters: { min: [0.25, 0, 0.01], max: [0.71, 0.98, 0.47] },
  });
  assert.ok(clear.ok);
  assert.equal(Object.hasOwn(initial, 'structureState'), false);
});

test('prepares initial and changed layers with exact changed keys plus occupied face neighbours', () => {
  const base = add(initial,
    solid({ min: [-1, 0, 0], max: [1, 1, 1] }),
    solid({ min: [128, 0, 0], max: [129, 1, 1] }),
  );
  const opened = storedStructures.prepareLayer(base);
  assert.ok(opened.ok && opened.snapshot);
  assert.equal(opened.snapshot.worldRevision, base.revision);
  assert.deepEqual(opened.changedChunkKeys, ['-1,0,0', '0,0,0', '4,0,0']);
  assert.deepEqual(opened.surfaceKeys, opened.changedChunkKeys);

  const next = add(base, solid({ min: [0, 0, 0], max: [1, 1, 1] }, 'clay'));
  const projected = storedStructures.prepareLayer(next, base);
  assert.ok(projected.ok && projected.snapshot);
  assert.equal(projected.snapshot.worldRevision, next.revision);
  assert.deepEqual(projected.changedChunkKeys, ['0,0,0']);
  assert.deepEqual(projected.surfaceKeys, ['-1,0,0', '0,0,0']);
  const copied = projected.snapshot.readChunk('0,0,0')!;
  assert.equal(copied.palette[copied.cells[0]! - 1], 'clay');
  copied.cells[0] = 0;
  assert.notEqual(projected.snapshot.readChunk('0,0,0')!.cells[0], 0);
  const older = opened.snapshot.readChunk('0,0,0')!;
  assert.equal(older.palette[older.cells[0]! - 1], 'stone');

  const restored = { ...initial, revision: next.revision + 1 };
  const cleared = storedStructures.prepareLayer(restored, next);
  assert.ok(cleared.ok && cleared.snapshot);
  assert.equal(cleared.snapshot.worldRevision, restored.revision);
  assert.deepEqual(cleared.snapshot.chunkKeys(), []);
  assert.deepEqual(cleared.changedChunkKeys, opened.changedChunkKeys);
  assert.deepEqual(cleared.surfaceKeys, cleared.changedChunkKeys);
});

test('legacy, house-only, and geometrically identical edits skip layer admission', () => {
  const empty = { ok: true, snapshot: null, changedChunkKeys: [], surfaceKeys: [] };
  assert.deepEqual(storedStructures.prepareLayer(initial), empty);

  const single = solid({ min: [0, 0, 0], max: [1, 1, 1] });
  const base = add(initial, single);
  const houseOnly = { ...base, revision: 2 };
  assert.deepEqual(storedStructures.prepareLayer(houseOnly, base), empty);
  const duplicate = add(base, single);
  assert.deepEqual(storedStructures.prepareLayer(duplicate, base), empty);

  const recolored = add(base, { ...single, materialId: 'clay' });
  const stale = storedStructures.prepareLayer(base, recolored);
  assert.ok(!stale.ok && stale.reason === 'CONFLICT');
  const sameRevision = storedStructures.prepareLayer({ ...base, revision: recolored.revision }, recolored);
  assert.ok(!sameRevision.ok && sameRevision.reason === 'CONFLICT');
});


const assembledBounds = { min: [0, 0, 0], max: [4, 4, 4] } as const satisfies Aabb;
const insetBounds = { min: [1, 1, 1], max: [2, 2, 2] } as const satisfies Aabb;
const slotted: ModelStructureResult = {
  kind: 'structure',
  plan: {
    planId: 'inset',
    bounds: assembledBounds,
    modules: [
      { moduleId: 'insert', bounds: insetBounds, dependsOn: ['shell'] },
      { moduleId: 'shell', bounds: assembledBounds, dependsOn: [] },
    ],
  },
  modules: [
    { moduleId: 'insert', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    { moduleId: 'shell', revision: 1, description: {
      kind: 'grid-box-v1', materialId: 'stone', cutout: { min: [1, 1, 1], max: [3, 3, 3] },
    } },
  ],
};

test('uses same-compile ranges to preserve per-module geometry and returns detached immutable local boxes', async () => {
  const firstMin: [number, number, number] = [-3, 0, 2];
  const emitted = [
    solid({ min: firstMin, max: [-2, 4, 6] }),
    solid({ min: [-2, 1, 3], max: [-1, 2, 4] }),
  ];
  const ranges = [
    { moduleId: 'shell', firstOp: 0, opCount: 1 },
    { moduleId: 'insert', firstOp: 1, opCount: 1 },
  ];
  let compiles = 0;
  const compiler: LggCompiler = {
    async compile(_plan, _modules, context) {
      compiles++;
      return { ...fromOps(context, ...emitted), moduleRanges: ranges };
    },
  };
  const result = await storedStructures.placeModelStructure(initial, slotted, { x: -0.76, z: 0.53 }, {
    compiler, allowedMaterials: new Set(['stone']), playerBoundsMeters: outsidePlayer,
  });

  assert.ok(result.ok && result.preview);
  assert.equal(compiles, 1);
  assert.deepEqual(result.preview.anchorMeters, [-0.75, 0, 0.5]);
  assert.deepEqual(result.preview.plan, slotted.plan);
  assert.deepEqual(result.preview.modules, [
    { moduleId: 'insert', occupiedLocalCells: [insetBounds] },
    { moduleId: 'shell', occupiedLocalCells: [{ min: [0, 0, 0], max: [1, 4, 4] }] },
  ]);
  assert.ok(Object.isFrozen(result.preview));
  assert.ok(Object.isFrozen(result.preview.anchorMeters));
  assert.ok(Object.isFrozen(result.preview.plan.modules[0]?.dependsOn));
  assert.ok(Object.isFrozen(result.preview.modules[0]?.occupiedLocalCells[0]?.min));

  firstMin[0] = 999;
  ranges[0]!.moduleId = 'altered';
  assert.equal(result.nextState.structureState?.structures[0]?.ops[0]?.aabb.min[0], -3);
  assert.equal(result.preview.modules[1]?.moduleId, 'shell');
  assert.equal(result.preview.modules[1]?.occupiedLocalCells[0]?.min[0], 0);
});

test('rejects mispartitioned or overlapping compiled boxes without producing a durable plan', async () => {
  const shell = solid({ min: [0, 0, 0], max: [1, 4, 4] });
  const insert = solid(insetBounds);
  const valid = [
    { moduleId: 'shell', firstOp: 0, opCount: 1 },
    { moduleId: 'insert', firstOp: 1, opCount: 1 },
  ] as const satisfies readonly LggCompiledModuleRange[];
  const candidates = [
    { ops: [shell, insert], ranges: [] },
    { ops: [shell, insert], ranges: [{ ...valid[0], firstOp: 1 }, valid[1]] },
    { ops: [shell, insert], ranges: [{ ...valid[0], moduleId: 'insert' }, valid[1]] },
    { ops: [shell, insert], ranges: [{ ...valid[0], opCount: 2 }, valid[1]] },
    { ops: [shell, insert, insert], ranges: valid },
    { ops: [shell, { ...insert, aabb: { min: [1, 0, 1], max: [2, 2, 2] } }], ranges: valid },
    { ops: [solid(assembledBounds), insert], ranges: valid },
  ] satisfies readonly { ops: readonly StoredStructureFill[]; ranges: readonly LggCompiledModuleRange[] }[];

  for (const { ops, ranges } of candidates) {
    const result = await storedStructures.placeModelStructure(initial, slotted, { x: 0, z: 0 }, {
      compiler: { async compile(_plan, _modules, context) { return { ...fromOps(context, ...ops), moduleRanges: ranges }; } },
      allowedMaterials: new Set(['stone']), playerBoundsMeters: outsidePlayer,
    });
    assert.ok(!result.ok && result.reason === 'INVALID_INPUT');
  }
});

test('4-tier placement solver nudges around blocked primaryAnchor and falls back to open map space when forward strip is blocked', () => {
  const worldBounds: Aabb = { min: [-40, -4, -40], max: [40, 48, 40] };
  const localBox: Aabb = { min: [-8, 0, -8], max: [8, 8, 8] }; // 4m x 2m x 4m
  const stubCompiler = {} as unknown as LggCompiler;

  // Case 1: primaryAnchor on player's left (-6, 0) clips an obstacle -> Tier 2 tight spiral stays near (-6, 0) on the left.
  const leftNudge = resolveCandidateAnchorOffset(
    localBox,
    { x: -6, z: 0 },
    {
      compiler: stubCompiler,
      allowedMaterials: new Set(['stone']),
      playerBoundsMeters: { min: [-0.23, 0, -0.23], max: [0.23, 0.98, 0.23] },
      playerOriginMeters: [0, 0, 0],
      lookForwardXZ: [0, -1],
      obstaclesMeters: [{ min: [-7, 0, -1], max: [-5, 4, 1] }],
      worldBoundsMeters: worldBounds,
      sampleGroundHeight: () => 0,
    },
    false,
  );
  assert.equal(leftNudge.ok, true);
  if (leftNudge.ok) {
    const distFromIntent = Math.hypot(leftNudge.anchorMeters[0] - (-6), leftNudge.anchorMeters[2] - 0);
    assert.ok(distFromIntent <= 5.5, `expected tight nudge near (-6, 0), got ${JSON.stringify(leftNudge.anchorMeters)}`);
  }

  // Case 2: Player stands at north edge facing outward (-Z) with forward view outside map -> Tier 4 finds open map space cleanly.
  const edgeFallback = resolveCandidateAnchorOffset(
    { min: [0, 0, 0], max: [24, 12, 24] }, // Asymmetric 6m x 3m x 6m local bounds!
    { x: 0, z: -42 },
    {
      compiler: stubCompiler,
      allowedMaterials: new Set(['grass']),
      playerBoundsMeters: { min: [-0.23, 0, -38.23], max: [0.23, 0.98, -37.77] },
      playerOriginMeters: [0, 0, -38],
      lookForwardXZ: [0, -1],
      obstaclesMeters: [{ min: [-12, 0, -36], max: [12, 6, -24] }],
      worldBoundsMeters: worldBounds,
      sampleGroundHeight: () => 0,
    },
    false,
  );
  assert.equal(edgeFallback.ok, true, 'edge/asymmetric placement should find nearest open space inside worldBounds');
});
