import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { World } from '@forgeax/engine/ecs';
import { PhysicsWorldResource } from '@forgeax/engine/physics';
import { editorAssistance, readEditorAssistance, type EditorAssistancePrimitive } from '@forgeax/engine/render';
import { Transform } from '@forgeax/engine/scene';
import type { ConstructionPhase } from '../contracts/services/presenter.ts';
import { ConstructionPreviewRenderService } from '../contracts/services/render.ts';
import type { Aabb } from '../contracts/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as renderModule } from './index.ts';
import { createConstructionPreviewRenderer } from './internal/construction-preview.ts';

const bounds: Aabb = { min: [-2, 0, -2], max: [6, 12, 2] };
const parts: readonly Aabb[] = [
  { min: [-2, 0, -1], max: [0, 9, 0] },
  { min: [4, 0, -1], max: [6, 9, 0] },
  { min: [-2, 9, -1], max: [6, 12, 0] },
];

test('the render ModuleDef provides the construction preview token', async () => {
  const runtime = await bootstrap([renderModule]);
  const assets = new AssetRegistry();
  try {
    const world = new World();
    world.bindAssets(assets).unwrap();
    const renderer = runtime.read(ConstructionPreviewRenderService).create({ world, assets });
    const view = { planId: 'fixture', phase: 'preview' as const, tick: 0, bounds,
      modules: [{ moduleId: 'arch', bounds, progress: 0, startTick: null, finishTick: null }] };
    const lease = renderer.open(view, [0, 0, 0]);
    assert.equal(readEditorAssistance(world)?.snapshot()?.primitives.length, 12);
    lease.close();
    renderer.dispose();
  } finally {
    runtime.dispose();
    assets.dispose();
  }
});

function fixture() {
  const world = new World();
  const assets = new AssetRegistry();
  world.bindAssets(assets).unwrap();
  const renderer = createConstructionPreviewRenderer({ world, assets });
  const module = { moduleId: 'arch', startTick: null, finishTick: null, bounds, progress: 0 };
  const view = { planId: 'preview-fixture', bounds, phase: 'preview' as ConstructionPhase, tick: 0, modules: [module] };
  const lease = renderer.open(view, [-.13, .24, 2.14]);
  return {
    world, assets, renderer, module, view, lease,
    snapshot() { return readEditorAssistance(world)?.snapshot(); },
    close() { renderer.dispose(); assets.dispose(); },
  };
}

test('publishes 12 world-space edges on the resolved grid and keeps unrelated contributions on cancel', () => {
  const state = fixture();
  try {
    const outlines = state.snapshot()?.primitives;
    assert.equal(outlines?.length, 12);
    assert.ok(outlines?.every(shape => shape.kind === 'line' && shape.depth === 'always'));
    assert.deepEqual(outlines?.[0], {
      kind: 'line', start: [-.75, .25, 1.75], end: [1.25, .25, 1.75], depth: 'always', color: [.08, .82, .95, 1],
    });
    assert.equal([...state.world.query({ read: [Transform] }).unwrap()].length, 0);
    assert.equal(state.world.hasResource(PhysicsWorldResource), false);
    const otherOwner = {};
    const other: EditorAssistancePrimitive = {
      kind: 'line', start: [0, 0, 0], end: [0, 1, 0], depth: 'occluded', color: [0, 0, 0, 1],
    };
    editorAssistance(state.world).contribute(otherOwner, [other]).unwrap();
    state.view.phase = 'cancelled';
    assert.equal(state.lease.sync(), true);
    assert.deepEqual(state.snapshot()?.primitives, [other]);
    assert.equal(state.lease.sync(), false);
    assert.throws(() => state.lease.setModuleBoxes('arch', []), /closed/);
    editorAssistance(state.world).release(otherOwner);
  } finally { state.close(); }
});

test('a module reveals clipped occupied boxes from anchored bottoms and preserves the empty passage', () => {
  const state = fixture();
  try {
    state.view.phase = 'building';
    state.view.tick = 12;
    state.module.progress = .5;
    assert.equal(state.lease.sync(), false);
    assert.equal(state.snapshot()?.primitives.length, 12);

    state.lease.setModuleBoxes('arch', parts);
    assert.equal(state.lease.sync(), true);
    const first = state.snapshot();
    const firstMeshes = first?.primitives.filter(shape => shape.kind === 'mesh');
    assert.equal(firstMeshes?.length, 2);
    assert.ok(firstMeshes?.every(shape => shape.depth === 'occluded'));
    assert.deepEqual(firstMeshes?.map(({ transform }) => [transform[12], transform[13], transform[5]]),
      [[-.5, 1, 1.5], [1, 1, 1.5]]);
    assert.equal(state.lease.sync(), false);
    assert.equal(state.snapshot()?.revision, first?.revision);

    state.view.tick = 18;
    state.module.progress = 1;
    state.view.phase = 'completed';
    assert.equal(state.lease.sync(), true);
    const complete = state.snapshot()?.primitives.filter(shape => shape.kind === 'mesh');
    assert.equal(complete?.length, 3);
    assert.deepEqual(complete?.map(({ transform }) => [transform[12], transform[13] - transform[5] * .5,
      transform[13] + transform[5] * .5]), [[-.5, .25, 2.5], [1, .25, 2.5], [.25, 2.5, 3.25]]);
    assert.equal(new Set(complete?.map(shape => shape.mesh)).size, 1);
    const [unit] = complete!;
    assert.equal(unit.mesh, firstMeshes?.[0].mesh);
    assert.equal(state.assets.validate(unit.mesh, 'mesh').ok, true);
    state.lease.close();
    assert.deepEqual(state.snapshot()?.primitives, []);
    state.renderer.dispose();
    assert.equal(state.assets.validate(unit.mesh, 'mesh').ok, false);
  } finally { state.close(); }
});

test('rejects unknown modules, out-of-bounds solids and oversized overlays before publishing any mesh', () => {
  const state = fixture();
  try {
    const original = state.snapshot();
    assert.throws(() => state.lease.setModuleBoxes('unknown', parts), /Unknown construction preview module/);
    assert.throws(() => state.lease.setModuleBoxes('arch', [ { min: [-3, 0, 0], max: [0, 1, 1] } ]), /Invalid.*bounds/);
    assert.throws(() => state.lease.setModuleBoxes('arch', Array<Aabb>(257).fill(parts[0])), /box limit/);
    assert.equal(state.snapshot(), original);
    assert.throws(() => state.renderer.open(state.view, [0, 0, 0]), /active plan/);
  } finally { state.close(); }
});
