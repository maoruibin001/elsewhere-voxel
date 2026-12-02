import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, FixedTime, World, type EntityHandle } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { PhysicsWorldResource, RigidBody } from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { DynamicGeometryError, Materials, MeshFilter, MeshRenderer, Visibility, VisibilityStateValue,
  type DynamicGeometryCandidate } from '@forgeax/engine/render';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import { err, ok, type AssetHandle } from '@forgeax/engine/types';
import { ChunkSurfaceAdmissionService, type ChunkSurfaceAdmissionHost, type ChunkSurfaceArtifact,
  type StagedChunkSurfaceAdmission } from '../contracts/services/render.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

const key = '0,0,0';
const dt = 1 / 60;

function sdkEntity(entity: number | undefined): EntityHandle {
  assert.equal(typeof entity, 'number');
  return entity as EntityHandle;
}

async function fixture() {
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const releasePhysics = registerPhysicsSystems(world);
  const assets = new AssetRegistry();
  world.bindAssets(assets).unwrap();
  const materials = {
    clay: assets.create(Materials.standard({ baseColor: [.6, .2, .1, 1] })).unwrap(),
    stone: assets.create(Materials.standard({ baseColor: [.4, .5, .5, 1] })).unwrap(),
  };
  const latest = new Map<number, DynamicGeometryCandidate>();
  const acceptedByEntity = new Map<number, DynamicGeometryCandidate>();
  const previousMeshes = new Map<string, AssetHandle<'mesh'>>();
  const rendererOwner = {};
  let counter = 0;
  let failGeometry = false;
  let applied = 0;
  let scheduled: StagedChunkSurfaceAdmission | undefined;
  function releasePreparation(candidate: DynamicGeometryCandidate) {
    const prior = previousMeshes.get(candidate.candidateId);
    if (prior !== undefined) assets.release(prior).unwrap();
    previousMeshes.delete(candidate.candidateId);
  }
  const renderer: ChunkSurfaceAdmissionHost['renderer'] = {
    prepareDynamicGeometryCandidates(inputs) {
      return ok(inputs.map(input => {
        assert.equal(input.world, world);
        const candidate: DynamicGeometryCandidate = {
          ...input, owner: rendererOwner, candidateId: 'test-render-' + ++counter, state: 'prepared',
          generation: 0, gpuReady: true, meshBytes: 0, topologyRevision: input.revision,
        };
        const prior = world.get(sdkEntity(input.entity), MeshFilter).unwrap().assetHandle;
        assets.retain(prior, 'mesh').unwrap();
        previousMeshes.set(candidate.candidateId, prior);
        latest.set(input.entity!, candidate);
        return candidate;
      }));
    },
    async prepareDynamicGeometryPipelines() { return ok(undefined); },
    acceptDynamicGeometryCandidates(candidates, ordering) {
      assert.equal(ordering.fixedStep, world.getResource(FixedTime).tick);
      for (const candidate of candidates) {
        assert.equal(physics.getDerivedAdmission?.(candidate.physicsEntity)?.revision, candidate.revision);
      }
      if (failGeometry) return err(new DynamicGeometryError(
        'dynamic-geometry-invalid', 'fixture deliberately refuses geometry', 'keep the previous mesh',
      ));
      applied += candidates.length;
      return ok(candidates.map(candidate => {
        world.set(sdkEntity(candidate.entity), MeshFilter, { assetHandle: candidate.meshHandle! }).unwrap();
        const accepted = { ...candidate, state: 'accepted' as const };
        const superseded = acceptedByEntity.get(candidate.entity!);
        if (superseded) releasePreparation(superseded);
        acceptedByEntity.set(candidate.entity!, accepted);
        latest.set(candidate.entity!, accepted);
        return accepted;
      }));
    },
    cancelDynamicGeometry(candidate) {
      const prior = previousMeshes.get(candidate.candidateId);
      if (candidate.state === 'accepted' && prior !== undefined) {
        world.set(sdkEntity(candidate.entity), MeshFilter, { assetHandle: prior }).unwrap();
      }
      if (acceptedByEntity.get(candidate.entity!)?.candidateId === candidate.candidateId) {
        acceptedByEntity.delete(candidate.entity!);
      }
      releasePreparation(candidate);
      return ok(undefined);
    },
    retireDynamicGeometry() { assert.fail('The substitute renderer did not submit a real frame'); },
    retireSupersededDynamicGeometry() { assert.fail('The substitute renderer did not submit a real frame'); },
    dynamicGeometryReceipt() { return undefined; },
  };

  const app = await bootstrap([module, {
    id: 'native-chunk-admission-fixture',
    requires: [ChunkSurfaceAdmissionService],
    install(ctx) {
      ctx.schedule({ id: 'native-chunk-admission-fixture.admit', phase: 'admit', run() { scheduled?.enqueue(); } });
    },
  }], { clock: () => 0 });
  const layer = app.read(ChunkSurfaceAdmissionService).create({
    world, renderer, assets,
    resolveMaterial(id) {
      if (id !== 'clay' && id !== 'stone') throw new Error('Unknown fixture material');
      return materials[id];
    },
    async waitForPhysicsBodies(entities) {
      assert.ok(entities.every(entity => !physics.hasBody(entity)));
      world.update(dt).unwrap();
      assert.ok(entities.every(entity => physics.hasBody(entity)));
    },
  });
  return {
    world, physics, assets, layer, latest, materials,
    get applied() { return applied; },
    rejectGeometry() { failGeometry = true; },
    enqueue(handle: StagedChunkSurfaceAdmission) {
      scheduled = handle;
      try { app.stepTo(app.simTick + 1); }
      finally { scheduled = undefined; }
    },
    update() { world.update(dt).unwrap(); },
    close() {
      try { layer.dispose(); }
      finally {
        app.dispose();
        releasePhysics();
        assets.dispose();
      }
    },
  };
}

function artifact(revision: number, mode: 'clay' | 'stone' | 'occluded' | 'clear' = 'clay'): ChunkSurfaceArtifact {
  const visible = mode === 'stone' || mode === 'clay';
  const mesh = visible ? {
    ...createBoxGeometry(.25, .25, .25).unwrap(),
    materialSlots: [{ slotName: mode, sourceKey: mode }],
  } : null;
  return {
    key, worldRevision: revision, originMeters: [0, 0, 0], voxelSize: [.25, .25, .25], mesh,
    materialIds: visible ? [mode] : [],
    collisionRegions: mode === 'clear' ? new Int32Array(0) : Int32Array.of(0, 0, 0, 1, 1, 1),
  };
}

function acknowledge(scene: Awaited<ReturnType<typeof fixture>>, handle: StagedChunkSurfaceAdmission) {
  scene.enqueue(handle);
  assert.equal(handle.inspect().status, 'queued');
  scene.update();
  const state = handle.inspect();
  assert.equal(state.status, 'native-ready');
  if (state.status !== 'native-ready') throw new Error('Native fixture did not publish');
  const [row] = state.chunks;
  assert.equal(row.key, key);
  const publication = scene.physics.getDerivedPublication?.(row.entity);
  assert.ok(publication);
  assert.equal(publication.revision, state.revision);
  assert.equal(publication.fixedStep, row.fixedStep);
  assert.equal(publication.candidateId, row.candidateId);
  assert.equal(row.sourceKey, 'chunk:' + key);
  return row;
}

test('normal module pairs queued Rapier publication with mesh replacement, occlusion and clear', async () => {
  const scene = await fixture();
  try {
    const first = await scene.layer.stage([artifact(1)]);
    assert.deepEqual(first.inspect(), { status: 'prepared', revision: 1 });
    const initial = Array.from(scene.latest.values())[0]!;
    assert.equal(scene.world.get(sdkEntity(initial.entity), Visibility).unwrap().state, VisibilityStateValue.hidden);
    assert.equal(scene.physics.getDerivedPublication?.(initial.physicsEntity!), undefined);
    assert.throws(() => first.finalize(), /native-ready/);
    const live = acknowledge(scene, first);
    assert.equal(live.visualEntity, initial.entity);
    first.finalize();
    assert.equal(scene.world.get(sdkEntity(live.visualEntity), Visibility).unwrap().state, VisibilityStateValue.visible);
    assert.equal(scene.physics.getDerivedShapes?.(live.entity)[0].kind, 'voxels');

    const update = await scene.layer.stage([artifact(2)]);
    const same = acknowledge(scene, update);
    assert.equal(same.entity, live.entity);
    assert.equal(same.visualEntity, live.visualEntity);
    assert.equal(scene.assets.validate(initial.meshHandle!, 'mesh').ok, true);
    update.finalize();

    const replaceMaterial = await scene.layer.stage([artifact(3, 'stone')]);
    const assigned = acknowledge(scene, replaceMaterial);
    assert.equal(assigned.entity, live.entity);
    assert.notEqual(assigned.visualEntity, live.visualEntity);
    assert.equal(scene.world.get(sdkEntity(live.visualEntity), Visibility).unwrap().state, VisibilityStateValue.hidden);
    assert.deepEqual(Array.from(scene.world.get(sdkEntity(assigned.visualEntity), MeshRenderer).unwrap().materials), [scene.materials.stone]);
    replaceMaterial.finalize();
    assert.equal(scene.assets.validate(initial.meshHandle!, 'mesh').ok, false);
    assert.equal(scene.world.hasComponent(sdkEntity(live.visualEntity), Transform), false);

    const occlude = await scene.layer.stage([artifact(4, 'occluded')]);
    assert.equal(acknowledge(scene, occlude).visualEntity, undefined);
    assert.equal(scene.physics.getDerivedShapes?.(live.entity).length, 1);
    occlude.finalize();

    const clear = await scene.layer.stage([artifact(5, 'clear')]);
    assert.equal(acknowledge(scene, clear).entity, live.entity);
    assert.deepEqual(scene.physics.getDerivedPublication?.(live.entity)?.shapeIds, []);
    clear.finalize();
    assert.equal(scene.world.hasComponent(sdkEntity(live.entity), RigidBody), false);
    scene.update();
    assert.equal(scene.physics.hasBody(live.entity), false);
  } finally { scene.close(); }
});

test('returned geometry refusal restores the old visual and native publication and releases provisional assets', async () => {
  const scene = await fixture();
  try {
    const first = await scene.layer.stage([artifact(1)]);
    const live = acknowledge(scene, first);
    first.finalize();
    const originalMesh = scene.world.get(sdkEntity(live.visualEntity), MeshFilter).unwrap().assetHandle;

    const cancelled = await scene.layer.stage([artifact(2, 'stone')]);
    const cancelledVisual = Array.from(scene.latest.values()).find(candidate => candidate.revision === 2)!;
    cancelled.cancel();
    assert.equal(cancelled.inspect().status, 'cancelled');
    assert.equal(scene.assets.validate(cancelledVisual.meshHandle!, 'mesh').ok, false);

    const replacement = await scene.layer.stage([artifact(3, 'stone')]);
    const proposed = Array.from(scene.latest.values()).find(candidate => candidate.revision === 3)!;
    scene.rejectGeometry();
    scene.enqueue(replacement);
    assert.equal(replacement.inspect().status, 'queued');
    scene.update();
    const rejected = replacement.inspect();
    assert.equal(rejected.status, 'rejected');
    if (rejected.status !== 'rejected') throw new Error('Fixture expected a rejected admission');
    assert.equal(rejected.recovery, 'old-state-retained');
    assert.equal(scene.physics.getDerivedPublication?.(live.entity)?.revision, 1);
    assert.equal(scene.world.get(sdkEntity(live.visualEntity), Visibility).unwrap().state, VisibilityStateValue.visible);
    assert.equal(scene.world.get(sdkEntity(live.visualEntity), MeshFilter).unwrap().assetHandle, originalMesh);
    assert.equal(scene.world.hasComponent(sdkEntity(proposed.entity), Transform), false);
    assert.equal(scene.assets.validate(proposed.meshHandle!, 'mesh').ok, false);
    assert.equal(scene.applied, 1);
  } finally { scene.close(); }
});
