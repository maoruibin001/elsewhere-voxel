import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, FixedTime, World } from '@forgeax/engine/ecs';
import { PhysicsWorldResource, RigidBody, RigidBodyTypeValue } from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import {
  Camera, DEFAULT_STANDARD_PROFILE, DirectionalLight, Materials, MeshFilter, MeshRenderer, resolveVisibleSurface,
  type DynamicGeometryCandidate,
} from '@forgeax/engine/render';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import { err, ok } from '@forgeax/engine/types';
import { prepareChunkSurface } from '../chunk-surface.ts';
import { toOwnedForgeaxChunkMesh } from '../forgeax-chunk-mesh.ts';
import { twoOwnedPillars } from './chunk-owned-surface-fixture.ts';
import { surfaceRender } from './surface-render.ts';

function native<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const width = 480, height = 270;

/** Fixed light and viewpoint, original compact fixture, real native renderer and capsule query. */
export async function openOwnedChunkProbe() {
  const { input, left } = twoOwnedPillars();
  const chunk = prepareChunkSurface(input);
  const packed = toOwnedForgeaxChunkMesh(chunk, [left]);
  if (!packed.mesh) throw new Error('The original owned-column fixture must have geometry');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  document.body.append(canvas);
  const world = new World({ time: { fixedDeltaSeconds: 1 / 60, fixedCatchUp: 'substeps' } });
  await createWorldContext(world, [scenePlugin()]);
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) {
    assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
  }
  world.bindAssets(assets).unwrap();
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const releasePhysics = registerPhysicsSystems(world);
  const renderer = (await createRenderer(canvas, { renderBackend: 'webgpu' }, {
    shaderManifestUrl: '/shaders/manifest.json',
  })).unwrap();
  const session = surfaceRender.bind({ world, assets });
  function dispose() {
    try { session.dispose(); }
    finally { releasePhysics(); renderer.dispose(); }
  }
  try {
    native(renderer.setProfile({ ...DEFAULT_STANDARD_PROFILE, renderPath: 'deferred', visibleSurface: true }));
    const body = world.spawn({ component: Transform, data: { pos: chunk.originMeters } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } }).unwrap();
    const meshHandle = assets.create(packed.mesh).unwrap();
    const stone = assets.create(Materials.standard({ baseColor: [.36, .36, .36, 1], roughness: .82 })).unwrap();
    const visual = world.spawn({ component: Transform, data: { pos: chunk.originMeters } },
      { component: MeshFilter, data: { assetHandle: meshHandle } },
      { component: MeshRenderer, data: { materials: packed.materialIds.map(() => stone), preparePipelines: true } }).unwrap();
    const camera = world.spawn({ component: Transform, data: { pos: [3, 1.35, 7] } },
      { component: Camera, data: { fov: Math.PI / 3, aspect: width / height, projection: 0, antialias: 0,
        near: .05, far: 40, clearColor: [.045, .065, .09, 1] } }).unwrap();
    world.spawn({ component: DirectionalLight, data: { direction: [-.25, -.3, -.95], intensity: 3.5 } }).unwrap();
    world.update(1 / 60).unwrap();
    propagateTransforms(world).unwrap();
    const source = native(renderer.attach(world));
    const frame = { source, camera: { entityKey: camera } };
    let readyView = false;
    for (let iteration = 0; iteration < 12 && !readyView; iteration++) {
      const submitted = native(renderer.draw(frame));
      native(await submitted.completed);
      if (submitted.preparationCompleted) native(await submitted.preparationCompleted);
      readyView = submitted.presentation === 'ready';
    }
    if (!readyView) throw new Error('The native owned-chunk viewport did not establish raster demand');
    const physicsCandidates = physics.prepareDerivedShapeCandidates([{ worldIdentity: world, entity: body,
      sourceKey: 'd3-owned-chunk', revision: chunk.worldRevision, bodyType: 'static',
      shapes: [{ id: 'solid', revision: chunk.worldRevision, kind: 'voxels',
        voxelSize: [...chunk.voxelSize], regions: chunk.collisionRegions }] }]).unwrap();
    const geometry = renderer.prepareDynamicGeometryCandidates([{ world, entity: visual, physicsEntity: body,
      meshHandle, revision: chunk.worldRevision }]).unwrap();
    let preparing = true;
    const pipelines = renderer.prepareDynamicGeometryPipelines(geometry).finally(() => { preparing = false; });
    for (let iteration = 0; iteration < 12 && preparing; iteration++) {
      const submitted = native(renderer.draw(frame));
      native(await submitted.completed);
      if (submitted.preparationCompleted) native(await submitted.preparationCompleted);
    }
    if (preparing) throw new Error('Owned chunk pipeline did not finish within 12 preparation draws');
    (await pipelines).unwrap();
    const accepted: { geometry?: DynamicGeometryCandidate } = {};
    physics.admitDerivedShapeCandidates(physicsCandidates, () => {
      const result = renderer.acceptDynamicGeometryCandidates(geometry, { world, fixedStep: world.getResource(FixedTime).tick });
      if (!result.ok) return err(result.error);
      accepted.geometry = result.value[0];
      return ok(undefined);
    }).unwrap();
    world.update(1 / 60).unwrap();
    const nativeGeometry = accepted.geometry;
    if (!nativeGeometry) throw new Error('The native owned chunk was not admitted');
    const stamp = { worldId: 'd3-chunk-owned-pillars', worldRevision: chunk.worldRevision, sessionEpoch: 1 };
    const roster = packed.drawBindings.filter(row => row.independent).map(row =>
      ({ ref: { ...row.ref, worldId: stamp.worldId }, entity: visual, slot: row.slot, baseMaterial: stone }));
    const ref = roster[0]!.ref;
    const appearance = { preset: { id: 'metal-brass', revision: 1 }, category: 'metal' as const, tint: [.8, .52, .12] as const,
      roughness: .3, metallic: 1, emissive: 0, normalStrength: .25, wetness: 0 };
    const domains = ['final-display', 'visible-surface'] as const;

    async function read(preview: boolean) {
      const changed = session.present({ ...stamp, bindings: roster, ...(preview && {
        preview: { scope: { ...stamp, selectionToken: 'left-pillars' }, changes: [{ ref, appearance }] },
      }) });
      if (!changed.ok) throw new Error(changed.message);
      for (let iteration = 0; iteration < 12; iteration++) {
        const warm = native(renderer.draw(frame));
        native(await warm.completed);
        if (warm.preparationCompleted) native(await warm.preparationCompleted);
        const expected = world.get(visual, MeshRenderer).unwrap().materials;
        const binding = renderer.inspect().meshMaterialBindings.find(row => row.entityKey === visual);
        if (warm.presentation !== 'ready' || !binding || !expected.every((handle, index) =>
          binding.bindings[index]?.handle === handle && binding.residency[index]?.readiness === 'ready')) continue;
        native(renderer.requestObservation!(domains));
        const receipt = native(renderer.draw(frame));
        const observed = native(await renderer.observe(receipt, { include: domains }));
        const visible = observed.observations?.find(row => row.domain === 'visible-surface');
        const color = observed.observations?.find(row => row.domain === 'final-display');
        if (!visible || !color || receipt.backendId !== 'webgpu' || receipt.presentation !== 'ready' ||
            visible.metadata.frameId !== receipt.frameId || color.metadata.frameId !== receipt.frameId) {
          throw new Error('The native color and visible-surface receipts did not match');
        }
        const records = new DataView(visible.bytes.buffer, visible.bytes.byteOffset, visible.bytes.byteLength);
        function pixel(x: number) {
          const y = 135;
          const offset = visible!.metadata.bytesPerRow * y + x * 16;
          const point = resolveVisibleSurface(visible!, records.getUint32(offset, true), records.getUint32(offset + 4, true)).unwrap();
          if (!point || point.entityKey !== visual) throw new Error(`Visible pixel ${x} did not hit the owned chunk`);
          const draw = packed.drawBindings.find(row => row.drawItemIndex === point.drawItemIndex);
          if (!draw) throw new Error(`Native draw ${point.drawItemIndex} has no stable owner`);
          const rgbOffset = color!.metadata.bytesPerRow * y + x * 4;
          return { owner: draw.ref, slot: draw.slot, drawItemIndex: point.drawItemIndex,
            pixel: Array.from(color!.bytes.subarray(rgbOffset, rgbOffset + 4)) };
        }
        function capsule(x: number) {
          const hits = physics.sweepShape({ origin: [x, 1.25, 5.5], motion: [0, 0, -4],
            shape: { kind: 'capsule', radius: .23, halfHeight: .26 }, maxHits: 4, includeSensors: false }).unwrap().hits;
          return hits.map(hit => ({ entity: hit.entity, fraction: hit.fraction, normal: Array.from(hit.normal) }));
        }
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(color.bytes)));
        const publication = renderer.dynamicGeometryReceipt(nativeGeometry!);
        if (!publication?.recordStageConsumed || publication.frameId !== receipt.frameId) {
          throw new Error('The current native submission did not consume the same chunk mesh');
        }
        return { frameId: receipt.frameId, geometry: {
          frameId: publication.frameId, candidateId: publication.candidateId, revision: publication.revision,
          topologyRevision: publication.topologyRevision, consumed: publication.recordStageConsumed,
        },
          body, materialHandles: Array.from(expected), left: pixel(208), right: pixel(274), changedSlots: changed.changedSlots,
          leftCapsule: capsule(2.5), rightCapsule: capsule(3.5), dryCapsule: capsule(4.7), rgba: Array.from(hash),
          collisionRegions: Array.from(chunk.collisionRegions) };
      }
      throw new Error('Requested native slots failed to become resident');
    }
    return { read, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
