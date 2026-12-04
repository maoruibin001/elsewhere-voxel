import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { vec3 } from '@forgeax/engine/math';
import { Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue } from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { Camera, DirectionalLight, Materials, MeshFilter, MeshRenderer } from '@forgeax/engine/render';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import type { FrameMetadata } from '../../contracts/capture.ts';
import { SceneReviewService, type SceneReviewCamera, type SceneReviewStamp } from '../../contracts/services/scene-review.ts';
import { bootstrap } from '../../kernel/index.ts';
import { createForgeaxAttachmentCapture, type ForgeaxAttachmentSample } from '../forgeax-attachments.ts';
import { module } from '../index.ts';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function encodePng(frame: ForgeaxAttachmentSample, width: number, height: number): Promise<Blob> {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const rowBytes = width * 4;
  const { bytes, metadata } = frame.rgb;
  for (let row = 0; row < height; row++) {
    const sourceOffset = row * metadata.bytesPerRow;
    pixels.set(bytes.subarray(sourceOffset, sourceOffset + rowBytes), row * rowBytes);
  }
  const output = new OffscreenCanvas(width, height);
  const renderer = output.getContext('2d');
  check(renderer, 'PNG encoder context is unavailable');
  renderer.putImageData(new ImageData(pixels, width, height), 0, 0);
  return output.convertToBlob({ type: 'image/png' });
}

async function original(png: Blob) {
  const bytes = new Uint8Array(await png.arrayBuffer());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return { bytes: Array.from(bytes), sha256: [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('') };
}

/** A small diagnostic scene with one source for its native collider and rendered solid. */
export async function runSceneReviewProbe(candidateId: string, includeOriginals = false) {
  const width = 480;
  const height = 270;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  document.body.append(canvas);
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const releasePhysics = registerPhysicsSystems(world);
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) {
    assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
  }
  world.bindAssets(assets).unwrap();
  const readback = createForgeaxAttachmentCapture({ width, height });
  const renderer = (await createRenderer(canvas, readback.rendererOptions, { shaderManifestUrl: '/shaders/manifest.json' })).unwrap();
  const rendering: {
    latest?: { readonly frameId: number; readonly backendId: string | undefined; readonly presentation: string | undefined };
  } = {};
  const stopWatching = renderer.subscribe(event => {
    if (event.kind === 'frame-submitted') {
      const { frameId, backendId, presentation } = event.receipt;
      rendering.latest = { frameId, backendId, presentation };
    }
  });
  const runtime = await bootstrap([module]);
  try {
    const camera: SceneReviewCamera = { positionMeters: [0, 1, 7], orientation: [0, 0, 0, 1],
      verticalFovRadians: Math.PI / 3, nearMeters: 0.1, farMeters: 50, width, height };
    const lens = { fov: camera.verticalFovRadians, aspect: width / height, projection: 0, antialias: 0,
      near: camera.nearMeters, far: camera.farMeters, clearColor: [.08, .14, .26, 1] } as const;
    const cameraEntity = world.spawn({ component: Transform, data: { pos: [...camera.positionMeters] } },
      { component: Camera, data: lens }).unwrap();
    const mesh = assets.create(createBoxGeometry(1, 1, 1).unwrap()).unwrap();
    const violet = assets.create(Materials.standard({ baseColor: [0.48, 0.08, 0.72, 1] })).unwrap();
    const amber = assets.create(Materials.standard({ baseColor: [0.92, 0.49, 0.11, 1] })).unwrap();
    const wallEntity = world.spawn({ component: Transform, data: { pos: [0, 1, 0] } },
      { component: MeshFilter, data: { assetHandle: mesh } },
      { component: MeshRenderer, data: { materials: [violet], preparePipelines: true } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
      { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [0.5, 0.5, 0.5] } }).unwrap();
    world.spawn({ component: DirectionalLight, data: { direction: [-0.2, -0.8, -0.6], intensity: 3 } }).unwrap();
    const attached = renderer.attach(world);
    if (!attached.ok) throw attached.error;
    const source = attached.value;
    const bound = readback.bind({ renderer, world, camera: cameraEntity, source, canvas,
      prepare: () => propagateTransforms(world).unwrap() });
    const worldId = 'D3-scene-review-fixture';
    let tick = 0;
    let worldRevision = 0;
    function step() { world.update(1 / 60); tick++; }
    function stamp(): SceneReviewStamp {
      return { candidateId, worldId, sessionEpoch: 1, worldRevision, simTick: tick };
    }
    let captureFrame = 0;
    function metadata(): FrameMetadata {
      return { candidateId, episodeId: worldId, frameId: captureFrame++, simTick: tick, worldRevision, width, height };
    }
    step();
    const warmup = await bound.warmup(metadata(), { timeoutMs: 12_000 });
    const review = runtime.read(SceneReviewService).bind({
      observe: () => ({ ok: true, stamp: stamp(), camera }),
      raycast(ray) {
        const result = physics.raycast(vec3.create(...ray.fromMeters), vec3.create(...ray.direction), ray.distanceMeters);
        if (!result) return { ok: true, hit: null };
        check(result.entity === wallEntity, 'Unexpected native collider in the review fixture');
        return { ok: true, hit: { pointMeters: [result.point[0]!, result.point[1]!, result.point[2]!],
          distanceMeters: result.timeOfImpact, ref: { worldId, entityId: 'fixture-wall' } } };
      },
      async capture(request) {
        world.set(cameraEntity, Transform, { pos: [...request.positionMeters], quat: [...request.orientation] }).unwrap();
        world.set(cameraEntity, Camera, { ...lens, fov: request.verticalFovRadians, near: request.nearMeters, far: request.farMeters }).unwrap();
        const sampled = await bound.sample(metadata());
        const native = rendering.latest;
        check(native?.frameId === sampled.receipt.frameId && native.backendId === 'webgpu' && native.presentation === 'ready',
          'Expected a native WebGPU submission');
        const transform = world.get(cameraEntity, Transform).unwrap();
        const projection = world.get(cameraEntity, Camera).unwrap();
        const actual: SceneReviewCamera = {
          positionMeters: [transform.pos[0]!, transform.pos[1]!, transform.pos[2]!],
          orientation: [transform.quat[0]!, transform.quat[1]!, transform.quat[2]!, transform.quat[3]!],
          verticalFovRadians: projection.fov, nearMeters: projection.near, farMeters: projection.far, width, height,
        };
        return { stamp: stamp(), frameId: sampled.receipt.frameId, camera: actual, png: await encodePng(sampled, width, height) };
      },
    });
    const sightlineMs: number[] = [];
    let blocked;
    let clear;
    for (let index = -20; index < 200; index++) {
      const shouldBlock = index % 2 === 0;
      const start = performance.now();
      const trace = review.sightline({ toMeters: shouldBlock ? [0, 1, -2] : [3, 1, -2] });
      const elapsed = performance.now() - start;
      check(trace.ok && trace.blocked === shouldBlock, 'Native sightline did not match fixture geometry');
      if (shouldBlock) {
        check(trace.ref?.entityId === 'fixture-wall' && trace.distanceMeters === 6.5 && trace.pointMeters[2] === 0.5,
          'Native hit lost its physical location or identity');
        blocked = trace;
      } else clear = trace;
      if (index >= 0) sightlineMs.push(elapsed);
    }
    const captureMs: number[] = [];
    const frames = [];
    for (let index = 0; index < 8; index++) {
      if (index === 4) {
        world.set(wallEntity, MeshRenderer, { materials: [amber], preparePipelines: true }).unwrap();
        worldRevision++;
        step();
        await bound.warmup(metadata(), { timeoutMs: 12_000 });
      }
      const start = performance.now();
      const recorded = await review.capture({ requestId: `review-${index}`, camera });
      check(recorded.ok, recorded.ok ? '' : recorded.message);
      captureMs.push(performance.now() - start);
      frames.push(recorded.capture);
    }
    const comparison = review.compare(frames[0]!, frames[4]!);
    check(comparison.ok, 'Same-view captures failed pairing');
    const first = await original(comparison.a.png);
    const second = await original(comparison.b.png);
    check(first.sha256 !== second.sha256, 'The A/B change did not reach the native PNG');
    return { samples: { sightlineMs, captureMs }, warmup, blocked, clear, frames: frames.map(({ png, ...frame }) => frame),
      originals: includeOriginals ? [first, second] : [first.sha256, second.sha256] };
  } finally {
    stopWatching();
    runtime.dispose();
    releasePhysics();
    await renderer.dispose();
    assets.dispose();
    canvas.remove();
  }
}
