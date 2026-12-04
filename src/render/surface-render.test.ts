import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { World } from '@forgeax/engine/ecs';
import { Materials, MeshRenderer } from '@forgeax/engine/render';
import { defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import type { SurfaceAppearance, SurfaceEditPlan } from '../contracts/services/material.ts';
import type { Ref } from '../contracts/world.ts';
import { surfaceRender } from './internal/surface-render.ts';

function fixture() {
  const world = new World();
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) {
    assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
  }
  world.bindAssets(assets).unwrap();
  const base = assets.create(Materials.standard({ baseColor: [.4, .4, .4, 1] })).unwrap();
  const alternative = assets.create(Materials.standard({ baseColor: [.2, .6, .4, 1] })).unwrap();
  const entity = world.spawn({ component: MeshRenderer, data: { materials: [base, base] } }).unwrap();
  const worldId = 'surface-test-world';
  const root: Ref = { worldId, entityId: 'test-root' };
  const left: Ref = { ...root, partId: 'left' }, right: Ref = { ...root, partId: 'right' };
  const roster = [left, right].map((ref, slot) => ({ ref, entity, slot, baseMaterial: base }));
  const steady = { worldId, sessionEpoch: 47, worldRevision: 2, bindings: roster };
  const stone: SurfaceAppearance = { preset: { id: 'stone-limestone', revision: 1 }, category: 'stone',
    tint: [.65, .58, .43], roughness: .8, metallic: 0, emissive: 0, normalStrength: .25, wetness: 0 };
  const brass: SurfaceAppearance = { ...stone, preset: { id: 'metal-brass', revision: 1 }, category: 'metal',
    tint: [.8, .52, .12], roughness: .3, metallic: 1 };
  const plan = (changes: SurfaceEditPlan['changes']): SurfaceEditPlan => ({ scope: { ...steady, selectionToken: 'scene-selection' }, changes });
  const session = surfaceRender.bind({ world, assets });
  const current = () => Array.from(world.get(entity, MeshRenderer).unwrap().materials);
  return { world, assets, entity, base, alternative, worldId, root, left, right, roster, steady, stone, brass, plan, session, current };
}

test('native material slots isolate parts, cancel, rebase, and retire owned assets', () => {
  const { world, assets, entity, base, alternative, root, left, roster, steady, stone, brass, plan, session, current } = fixture();
  try {
    assert.deepEqual(session.present({ ...steady, preview: plan([{ ref: root, appearance: stone }, { ref: left, appearance: brass }]) }),
      { ok: true, changedSlots: 2 });
    const first = current();
    assert.notEqual(first[0], first[1]);
    assert.notEqual(first[0], base);
    assert.notEqual(first[1], base);
    assert.deepEqual(session.present({ ...steady, preview: plan([{ ref: left, appearance: brass }]) }),
      { ok: true, changedSlots: 1 });
    assert.deepEqual(current(), [first[0], base]);
    assert.equal(assets.validate(first[1]!, 'material').ok, false);

    const existing = { worldId: steady.worldId, worldRevision: 3, read: (ref: Ref) => ref.partId === 'left' ? brass : null };
    assert.deepEqual(session.present({ ...steady, worldRevision: 3, committed: existing }), { ok: true, changedSlots: 0 });
    world.set(entity, MeshRenderer, { materials: [alternative, base] }).unwrap();
    const rebased = [{ ...roster[0]!, baseMaterial: alternative }, roster[1]!];
    assert.deepEqual(session.present({ ...steady, worldRevision: 3, bindings: rebased, committed: existing }),
      { ok: true, changedSlots: 1 });
    assert.deepEqual(current(), [first[0], base]);
    session.dispose();
    assert.deepEqual(current(), [alternative, base]);
    assert.equal(assets.validate(first[0]!, 'material').ok, false);
  } finally { session.dispose(); }
});

test('native presentation rejects stale, foreign, unbound, and duplicate targets atomically', () => {
  const { worldId, root, left, right, steady, stone, brass, plan, session, current } = fixture();
  try {
    assert.equal(session.present({ ...steady, preview: plan([{ ref: left, appearance: brass }]) }).ok, true);
    const previous = current();
    const bad = [
      { ...steady, worldRevision: 1 },
      { ...steady, sessionEpoch: 48 },
      { ...steady, preview: plan([{ ref: { ...root, worldId: worldId + '-other' }, appearance: stone }]) },
      { ...steady, preview: plan([{ ref: { ...root, partId: 'absent' }, appearance: stone }]) },
      { ...steady, preview: plan([{ ref: right, appearance: { ...stone, roughness: NaN } }]) },
      { ...steady, preview: plan([{ ref: left, appearance: stone }, { ref: left, appearance: brass }]) },
      { ...steady, bindings: [steady.bindings[0]!, steady.bindings[0]!] },
    ];
    for (const input of bad) {
      assert.equal(session.present(input).ok, false);
      assert.deepEqual(current(), previous);
    }
  } finally { session.dispose(); }
});
