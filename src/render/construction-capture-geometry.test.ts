import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { World, type EntityHandle } from '@forgeax/engine/ecs';
import { RigidBody, PhysicsWorldResource } from '@forgeax/engine/physics';
import { MeshRenderer, Visibility, VisibilityStateValue, readEditorAssistance } from '@forgeax/engine/render';
import { Transform } from '@forgeax/engine/scene';
import type { ConstructionPhase } from '../contracts/services/presenter.ts';
import { ConstructionCaptureGeometryService } from '../contracts/services/render.ts';
import type { Aabb } from '../contracts/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as renderModule } from './index.ts';

const bounds: Aabb = { min: [-7, 0, 0], max: [7, 12, 2] };
const solids: readonly Aabb[] = [
  { min: [-7, 0, 0], max: [-3, 9, 2] },
  { min: [3, 0, 0], max: [7, 9, 2] },
  { min: [-7, 9, 0], max: [7, 12, 2] },
];

test('registered capture-only boxes retain IDs through growth, omit editor/physics, and clear on cancel', async () => {
  const world = new World();
  const assets = new AssetRegistry();
  world.bindAssets(assets).unwrap();
  const runtime = await bootstrap([renderModule]);
  const geometry = runtime.read(ConstructionCaptureGeometryService).create({ world, assets });
  try {
    const module = { moduleId: 'frame', bounds, progress: 0, startTick: null, finishTick: null };
    const view = { planId: 'fixture', phase: 'preview' as ConstructionPhase, tick: 0, bounds, modules: [module] };
    const lease = geometry.open(view, [0, .26, .12]);
    assert.throws(() => lease.setModuleBoxes('frame', [ { min: [-8, 0, 0], max: [-3, 9, 2] } ]), /bounds/);
    assert.equal([...world.query({ read: [MeshRenderer] }).unwrap()].length, 0);
    lease.setModuleBoxes(module.moduleId, solids);
    assert.throws(() => lease.setModuleBoxes(module.moduleId, solids), /unassigned/);
    assert.equal(lease.sync(), false);
    assert.deepEqual(lease.bindings(), []);

    module.progress = .5;
    view.phase = 'building';
    view.tick = 4;
    assert.equal(lease.sync(), true);
    const half = lease.bindings();
    assert.deepEqual(half.map(part => [part.moduleId, part.boxIndex]), [['frame', 0], ['frame', 1]]);
    const left = half[0]!.visualEntity as EntityHandle;
    assert.deepEqual(Array.from(world.get(left, Transform).unwrap().pos), [-1.25, 1, .25]);
    assert.deepEqual(Array.from(world.get(left, Transform).unwrap().scale), [1, 1.5, .5]);
    assert.equal(world.get(left, Visibility).unwrap().state, VisibilityStateValue.visible);
    assert.equal(world.hasComponent(left, RigidBody), false);
    assert.equal(world.hasResource(PhysicsWorldResource), false);
    assert.equal(readEditorAssistance(world), undefined);
    assert.equal(lease.sync(), false);

    module.progress = 1;
    view.phase = 'completed';
    view.tick = 8;
    assert.equal(lease.sync(), true);
    const complete = lease.bindings();
    assert.deepEqual(complete.slice(0, 2), half);
    assert.deepEqual(Array.from(world.get(left, Transform).unwrap().scale), [1, 2.25, .5]);
    assert.equal(world.get(complete[2]!.visualEntity as EntityHandle, Transform).unwrap().scale[1], .75);
    view.phase = 'cancelled';
    assert.equal(lease.sync(), true);
    assert.equal([...world.query({ read: [MeshRenderer] }).unwrap()].length, 0);
    assert.deepEqual(lease.bindings(), []);
    assert.equal(complete.length, 3);
  } finally {
    geometry.dispose();
    runtime.dispose();
    assets.dispose();
  }
});
