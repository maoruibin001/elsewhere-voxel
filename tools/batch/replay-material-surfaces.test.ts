import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SurfaceAppearance } from '../../src/contracts/services/material.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import { materialReplayTransitions, openReplayMaterialSurfaces, replayMaterialScope } from './replay-material-surfaces.ts';
import { checkStructurePreparationGap, noteMaterialPreparation } from './replay-structure-preparation.ts';
import type { WorldRenderTimelineInput } from './replay-world-timeline.ts';

const empty: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
const input: WorldRenderTimelineInput = {
  metadata: { candidateId: 'fixture', projection: 'authoritative-world', initialRevision: 0, firstTick: 1, endTick: 8, seed: 0, tickRateHz: 60 },
  initialState: { world: empty, checkpoints: [] }, transactions: [],
};
const appearance: SurfaceAppearance = { preset: { id: 'metal-brass', revision: 1 }, category: 'metal', tint: [.4, .3, .2],
  roughness: .4, metallic: .9, emissive: 0, normalStrength: 0, wetness: 0 };
const painted = (worldId: string): BrowserWorldState => ({ ...empty, revision: 1, surfaceState: {
  schemaVersion: 1, edits: [{ revision: 1, houseUndoDepth: 0, changes: [{ ref: { worldId, entityId: 'prairie/ground' }, appearance }] }],
} });

test('dry old stages omit material render assembly, while active overrides fail closed on a missing stage host', async () => {
  const runtime = { read(): never { throw new Error('A dry old stage should not ask for surface modules'); } };
  const checkpointOnly = { ...input, initialState: { world: empty, checkpoints: [{ name: 'unused', state: painted('other') }] } };
  assert.deepEqual(replayMaterialScope(checkpointOnly), { usesMaterials: false, worldId: 'prairie', sessionEpoch: 1 });
  assert.equal(await openReplayMaterialSurfaces({}, runtime, replayMaterialScope(checkpointOnly)), undefined);

  const changed = { ...input, transactions: [{kind: 'commit', sequence: 0, admittedTick: 5, requestId: 'paint',
    baseRevision: 0, worldRevision: 1, payload: { state: painted('sandbox-b'), origin: 'test', receipt: { revision: 1 } } }] } as const;
  assert.deepEqual(replayMaterialScope(changed), { usesMaterials: true, worldId: 'sandbox-b', sessionEpoch: 1 });
  assert.deepEqual(replayMaterialScope(changed, { worldId: 'sandbox-b', sessionEpoch: 47 }),
    { usesMaterials: true, worldId: 'sandbox-b', sessionEpoch: 47 });
  assert.throws(() => replayMaterialScope(changed, { worldId: 'sandbox-a', sessionEpoch: 47 }), /cross the recorded world slot/);
  await assert.rejects(openReplayMaterialSurfaces({}, runtime, replayMaterialScope(changed)), /cannot render the recorded durable material slots/);
  assert.equal(materialReplayTransitions(checkpointOnly).requiresPreparationHost, false);
  assert.equal(materialReplayTransitions({ ...input, initialState: { world: painted('sandbox-b'), checkpoints: [] } }).requiresPreparationHost, false);
  assert.deepEqual(materialReplayTransitions(changed), { requiresPreparationHost: true,
    transitions: new Map([[1, { transitionRevision: 1, admittedTick: 5, requestId: 'paint' }]]) });
});

test('surface and structure draw receipts explain one ordered gap, with an exact material transition and a ready receipt', () => {
  const raw = (frameId: number, deviceGeneration = 2) => ({ frameId, graphGeneration: 3, deviceGeneration });
  const structure = { transitionRevision: 9, admittedTick: 7, requestId: 'structure' };
  const material = { transitionRevision: 9, admittedTick: 7, requestId: 'same-transaction' };
  const structureFrames = [{ ...raw(9), ...structure }];
  const order = new Map([[9, structure]]);
  const compose = (presentation: 'pending' | 'ready', frameId: number, deviceGeneration?: number) =>
    noteMaterialPreparation({ ...raw(frameId, deviceGeneration), presentation }, material);
  const materials = { proofs: [compose('pending', 10), compose('ready', 11)], transitions: new Map([[9, material]]) };
  assert.doesNotThrow(() => checkStructurePreparationGap(raw(8), 6, raw(12), 8, structureFrames, order, materials));
  assert.throws(() => checkStructurePreparationGap(raw(8), 6, raw(12), 8, structureFrames, order,
    { ...materials, proofs: [compose('pending', 10), compose('pending', 11)] }), /end in a ready draw/);
  assert.throws(() => checkStructurePreparationGap(raw(8), 6, raw(12), 8, structureFrames, order,
    { ...materials, proofs: [compose('pending', 10), compose('ready', 11, 4)] }), /material preparation frame/);
  assert.throws(() => checkStructurePreparationGap(raw(8), 6, raw(12), 8, structureFrames, order,
    { ...materials, proofs: [compose('ready', 11), compose('ready', 10)] }), /out-of-order/);
  assert.throws(() => checkStructurePreparationGap(raw(8), 6, raw(12), 8, structureFrames, order,
    { ...materials, transitions: new Map([[9, { ...material, requestId: 'wrong' }]]) }), /material preparation frame/);
  assert.throws(() => noteMaterialPreparation({ frameId: 11, deviceGeneration: 2, presentation: 'ready' }, material), /graph identity/);
});
