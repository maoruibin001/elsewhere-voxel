import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { mat4 } from '@forgeax/engine/math';
import { Camera, DEFAULT_STANDARD_PROFILE, DirectionalLight, Materials, MeshFilter, MeshRenderer, type RenderProfile } from '@forgeax/engine/render';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import { createDepthReadbackFeature, readLinearDepth } from './depth-readback.ts';
import { createMotionReadbackFeature, readTemporalMotion } from './motion-readback.ts';

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

function expectMotion(sample: ReturnType<ReturnType<typeof readTemporalMotion>['sample']>, u: number, v: number) {
  if (sample.status !== 'valid' || Math.abs(sample.u - u) > .0015 || Math.abs(sample.v - v) > .0015) {
    throw new Error('TemporalV1 displacement differed from the fixture: ' + JSON.stringify({ expected: { u, v }, sample }));
  }
}

/** Isolated fixed-SDK proof using one moving box, one static box, and uncovered background. */
export async function runMotionProbe(mode: 'taa' | 'gtao-aa0' | 'gtao-visible-aa0' | 'gtao-all-aa0' = 'taa') {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 270;
  document.body.append(canvas);
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) {
    assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
  }
  world.bindAssets(assets).unwrap();
  const unjittered = mode !== 'taa';
  const captureAll = mode === 'gtao-all-aa0';
  const retainSurfaceHistory = captureAll || mode === 'gtao-visible-aa0';
  const cameraAntialias = unjittered ? 0 : 3;
  const motionFeature = createMotionReadbackFeature();
  const depthFeature = captureAll ? createDepthReadbackFeature(() => true) : undefined;
  const featureTextureReadbackBudgetBytes = (captureAll ? 4 : 3) * 1024 * 1024;
  // Only the declared TemporalV1 and depth texture copies count against this SDK budget.
  const paddedRow = (pixelBytes: number) => Math.ceil(canvas.width * pixelBytes / 256) * 256;
  const featureCopyBytesPerFrame = canvas.height * (paddedRow(8) + (captureAll ? paddedRow(4) : 0));
  if (featureCopyBytesPerFrame * 2 > featureTextureReadbackBudgetBytes) throw new Error('Fixture feature readbacks exceed the declared buffer budget');
  const standardProfile: RenderProfile = {
    ...DEFAULT_STANDARD_PROFILE,
    renderPath: 'deferred',
    ambientOcclusion: unjittered
      ? { enabled: true, method: 'gtao', gtao: { temporalFilter: true } }
      : DEFAULT_STANDARD_PROFILE.ambientOcclusion,
    ...(retainSurfaceHistory ? { visibleSurface: true } : {}),
  };
  const renderer = unwrap(await createRenderer(canvas, {
    renderBackend: 'webgpu',
    standardProfile,
    features: depthFeature ? [motionFeature, depthFeature] : [motionFeature],
    featureTextureReadbackBudgetBytes,
  }, { shaderManifestUrl: '/shaders/manifest.json' }));
  const events: object[] = [];
  const warmup: object[] = [];
  const unlisten = renderer.subscribe(event => {
    if (event.kind === 'error') {
      const { error } = event;
      events.push({ code: error.code, message: error.message, detail: 'detail' in error ? error.detail : undefined });
    }
  });
  try {
    const fov = Math.PI / 3;
    const aspect = canvas.width / canvas.height;
    const camera = world.spawn(
      { component: Transform, data: { pos: [0, 0, 4] } },
      // Request TemporalV1 through TAA or the unjittered GTAO history, depending on the fixture.
      { component: Camera, data: { fov, aspect, projection: 0, antialias: cameraAntialias,
        near: .1, far: 50, clearColor: [.08, .14, .26, 1] } },
    ).unwrap();
    const mesh = assets.create(createBoxGeometry(.95, .85, .2).unwrap()).unwrap();
    const left = assets.create(Materials.standard({ baseColor: [.76, .15, .03, 1], roughness: .8 })).unwrap();
    const right = assets.create(Materials.standard({ baseColor: [.05, .17, .8, 1], roughness: .8 })).unwrap();
    const before: [number, number, number] = [-.72, 0, .9];
    const after: [number, number, number] = [-.48, .16, .9];
    const box = (position: [number, number, number], material: typeof left) => world.spawn(
      { component: Transform, data: { pos: position } },
      { component: MeshFilter, data: { assetHandle: mesh } },
      { component: MeshRenderer, data: { materials: [material] } },
    ).unwrap();
    const moved = box(before, left);
    const staticBox = box([.85, 0, -.6], right);
    world.spawn({ component: DirectionalLight, data: { direction: [-.2, -.8, -.6], intensity: 3 } }).unwrap();
    propagateTransforms(world).unwrap();
    const source = unwrap(renderer.attach(world));
    const include = retainSurfaceHistory
      ? ['feature-texture', 'final-display', 'visible-surface'] as const
      : ['feature-texture', 'final-display'] as const;
    if (!renderer.requestObservation) throw new Error('This renderer has no receipt observation');
    let drawIndex = 0;

    async function submit() {
      unwrap(renderer.requestObservation!(include));
      const started = performance.now();
      const receipt = unwrap(renderer.draw({ source, camera: { entityKey: camera }, sampleTimeSeconds: ++drawIndex / 60 }));
      unwrap(await receipt.completed);
      if (receipt.preparationCompleted) unwrap(await receipt.preparationCompleted);
      const available = include.filter(domain => receipt.observationDomains?.includes(domain));
      const rgbReady = receipt.observationDomains?.includes('final-display');
      const temporalReady = receipt.observationDomains?.includes('feature-texture');
      if (receipt.presentation !== 'ready' || !rgbReady || !temporalReady) {
        warmup.push({ frameId: receipt.frameId, presentation: receipt.presentation,
          pending: receipt.presentationPendingReason, domains: receipt.observationDomains });
        if (available.length > 0) await renderer.observe(receipt, { include: available });
        return null;
      }
      const observed = unwrap(await renderer.observe(receipt, { include: available }));
      const featureTextures = observed.observations?.filter(value => value.domain === 'feature-texture');
      const temporal = featureTextures?.find(value => value.featureIdentity === motionFeature.identity);
      const depth = featureTextures?.find(value => value.featureIdentity === depthFeature?.identity);
      const rgb = observed.observations?.find(value => value.domain === 'final-display');
      const visible = observed.observations?.find(value => value.domain === 'visible-surface');
      if (!temporal || !rgb || rgb.metadata.frameId !== receipt.frameId || rgb.metadata.deviceGeneration !== receipt.deviceGeneration ||
          rgb.metadata.graphGeneration !== receipt.graphGeneration || rgb.metadata.width !== canvas.width || rgb.metadata.height !== canvas.height) {
        throw new Error('RGB does not match the accepted motion receipt and resolution');
      }
      const readbackMs = performance.now() - started;
      return { receipt, rgb, temporal, visible, depth, readbackMs, sampler: readTemporalMotion(temporal, receipt) };
    }

    let baseline = null;
    let settledFrames = 0;
    const deadline = performance.now() + 12_000;
    while (performance.now() < deadline) {
      const result = await submit();
      if (!result && events.length > 0) break;
      if (result && ++settledFrames >= 3) {
        baseline = result;
        break;
      }
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    if (!baseline) return { status: 'no-ready-temporal' as const, mode, cameraAntialias, standardProfile, warmup, events };
    const baselineSample = baseline.sampler.sample(184, 135);
    expectMotion(baselineSample, 0, 0);

    world.set(moved, Transform, { pos: after }).unwrap();
    propagateTransforms(world).unwrap();
    const movedFrame = await submit();
    if (!movedFrame) throw new Error('The first moving frame did not provide a ready temporal attachment');
    if (movedFrame.receipt.frameId !== baseline.receipt.frameId + 1) throw new Error('Moving frame directly follows the accepted baseline');
    const submittedCamera = movedFrame.receipt.barrelDistortion?.camera;
    if (!submittedCamera) throw new Error('The same receipt does not identify the projection');
    const projection = submittedCamera.projectionMatrix;
    const movingSurfaceDistance = 3;
    const expected = {
      u: (after[0] - before[0]) * projection[0] / (2 * movingSurfaceDistance),
      v: -(after[1] - before[1]) * projection[5] / (2 * movingSurfaceDistance),
    };
    const moving = movedFrame.sampler.sample(202, 123);
    const stationary = movedFrame.sampler.sample(284, 135);
    const background = movedFrame.sampler.sample(8, 8);
    const samples = { baseline: baselineSample, moving, stationary, background };
    const diagnostics = renderer.inspect({ fields: ['temporal', 'temporalTarget', 'perFramePassNames'] });
    const proof = {
      mode, cameraAntialias: world.get(camera, Camera).unwrap().antialias, standardProfile, diagnostics,
      fixtureEntities: { moved, staticBox },
      captureBudget: { featureCopyBytesPerFrame, featureTextureReadbackBudgetBytes },
      fromFrameId: baseline.receipt.frameId, toFrameId: movedFrame.receipt.frameId, before, after, expected,
      pixelExpected: { x: expected.u * canvas.width, y: expected.v * canvas.height },
      coordinates: { baseline: [184, 135], moving: [202, 123], stationary: [284, 135], background: [8, 8] },
      samples, readbackMs: movedFrame.readbackMs, temporal: movedFrame.temporal.metadata, rgb: movedFrame.rgb.metadata,
    };
    try {
      if (unjittered && (proof.cameraAntialias !== 0 || diagnostics.temporal.mode !== 'none' ||
          diagnostics.temporalTarget?.schema !== 'forgeax::scene-data::temporal-v1' ||
          !diagnostics.perFramePassNames.includes('gtao-temporal'))) {
        throw new Error('The receipt did not confirm an AA=0 camera, TemporalV1 producer, and actual GTAO temporal pass');
      }
      expectMotion(moving, expected.u, expected.v);
      expectMotion(stationary, 0, 0);
      if (background.status !== 'background' || background.logDepth !== -1) throw new Error('Expected the clear TemporalV1 no-surface marker');
    } catch (error) {
      return { status: 'mismatch' as const, error: String(error), proof, warmup, events };
    }
    const visible = movedFrame.visible;
    const visibleMatches = visible?.metadata.frameId === movedFrame.receipt.frameId &&
      visible.metadata.deviceGeneration === movedFrame.receipt.deviceGeneration &&
      visible.metadata.graphGeneration === movedFrame.receipt.graphGeneration &&
      visible.metadata.format === 'rgba32uint' &&
      visible.metadata.width === canvas.width && visible.metadata.height === canvas.height &&
      visible.metadata.bytesPerRow >= canvas.width * 16 && visible.records.length % 16 === 0;
    const visibleSurface = !retainSurfaceHistory ? undefined : visibleMatches ? {
      status: 'observed-same-draw' as const,
      metadata: visible.metadata,
      pixels: Array.from(visible.bytes),
      rowWords: Array.from(visible.records),
    } : { status: 'missing-or-unmatched' as const, metadata: visible?.metadata };
    let fullSample;
    if (captureAll) {
      if (!movedFrame.depth || !visibleMatches || movedFrame.rgb.metadata.format !== 'bgra8unorm' ||
          movedFrame.rgb.colorSpace !== 'srgb') {
        return { status: 'mismatch' as const, error: 'A same-receipt depth, visible surface, or BGRA attachment is missing',
          proof, depthMetadata: movedFrame.depth?.metadata, visibleMetadata: visible?.metadata, warmup, events };
      }
      const rawDepth = movedFrame.depth;
      const linear = readLinearDepth(rawDepth, movedFrame.receipt);
      const depthSamples = [linear.metres[123 * canvas.width + 202], linear.metres[135 * canvas.width + 284],
        linear.metres[8 * canvas.width + 8]];
      if (depthSamples.some((metres, i) => Math.abs(metres - [3, 4.5, 0][i]) > .005)) {
        return { status: 'mismatch' as const, error: 'The same-frame depth does not match the fixture', proof, depthSamples, warmup, events };
      }
      const cameraToWorld = mat4.invert(mat4.create(), new Float32Array(submittedCamera.viewMatrix));
      const near = -(projection[14] - projection[15]) / (projection[11] - projection[10]);
      if (!Number.isFinite(near) || Math.abs(near - world.get(camera, Camera).unwrap().near) > 1e-6 ||
          Math.abs(projection[8]) > 1e-8 || Math.abs(projection[9]) > 1e-8) {
        throw new Error('The submitted camera did not preserve the expected centered pinhole projection');
      }
      fullSample = {
        rgb: { metadata: movedFrame.rgb.metadata, colorSpace: movedFrame.rgb.colorSpace, bytes: Array.from(movedFrame.rgb.bytes) },
        depth: { metadata: rawDepth.metadata, bytes: Array.from(rawDepth.bytes), depthSamples,
          linearMetresF32: Array.from(new Uint8Array(linear.metres.buffer)) },
        camera: { frameId: movedFrame.receipt.frameId, graphGeneration: movedFrame.receipt.graphGeneration,
          deviceGeneration: movedFrame.receipt.deviceGeneration, width: canvas.width, height: canvas.height,
          cameraToWorld: Array.from(cameraToWorld), projection: Array.from(projection),
          near, far: submittedCamera.far,
          fx: projection[0] * canvas.width / 2, fy: projection[5] * canvas.height / 2,
          cx: canvas.width / 2, cy: canvas.height / 2 },
      };
    }
    return { status: 'observed-same-draw' as const, proof, packed: Array.from(movedFrame.temporal.bytes),
      visibleSurface, fullSample, warmup, events };
  } catch (error) {
    const reported = error as { message?: string; detail?: unknown; code?: string };
    return { status: 'failed' as const, error: { message: reported.message ?? String(error), code: reported.code,
      detail: reported.detail }, mode, cameraAntialias, standardProfile, warmup, events };
  } finally {
    unlisten();
    await renderer.dispose();
  }
}
