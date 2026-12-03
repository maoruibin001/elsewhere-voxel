import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SurfaceAppearance } from '../../src/contracts/services/material.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import { assertStableReplayMaterials, openReplayMaterialSurfaces, replayMaterialScope } from './replay-material-surfaces.ts';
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
  assert.doesNotThrow(() => assertStableReplayMaterials(checkpointOnly));
  assert.doesNotThrow(() => assertStableReplayMaterials({ ...input, initialState: { world: painted('sandbox-b'), checkpoints: [] } }));
  assert.throws(() => assertStableReplayMaterials(changed), /tick 5 requires native preparation frame evidence/);
});
