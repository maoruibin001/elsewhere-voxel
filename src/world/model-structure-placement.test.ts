import assert from 'node:assert/strict';
import test from 'node:test';
import type { LggCompileContext, LggCompiler } from '../contracts/services/content.ts';
import type { ModelStructureResult } from '../contracts/services/planner.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import type { BrowserWorldState, StoredStructureFill } from '../contracts/services/world.ts';
import type { Aabb } from '../contracts/world.ts';
import { bootstrap, measureStructureBoxes } from '../kernel/index.ts';
import { module } from './index.ts';
import { storedStructures } from './internal/stored-structures.ts';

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
    assert.deepEqual(result.receipt, { type: 'build-structure', revision: 8, structureId: 'structure-8' });
    assert.deepEqual(result.nextState.structureState?.structures[0]?.ops[0]?.aabb, {
      min: [-1, 0, -3], max: [0, 3, -1],
    });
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
