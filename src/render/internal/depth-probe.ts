import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { Camera, DEFAULT_STANDARD_PROFILE, DirectionalLight, Materials, MeshFilter, MeshRenderer } from '@forgeax/engine/render';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import { createDepthReadbackFeature, readLinearDepth } from './depth-readback.ts';

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

/** Isolated real SDK fixture. The two foreground rectangles have distinct, known front-face depths. */
export async function runDepthProbe() {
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
  let enabled = false;
  const renderer = unwrap(await createRenderer(canvas, {
    renderBackend: 'webgpu',
    standardProfile: { ...DEFAULT_STANDARD_PROFILE, renderPath: 'deferred' },
    features: [createDepthReadbackFeature(() => enabled)],
    featureTextureReadbackBudgetBytes: 2 * 1024 * 1024,
  }, { shaderManifestUrl: '/shaders/manifest.json' }));
  const events: object[] = [];
  const unlisten = renderer.subscribe(event => {
    if (event.kind === 'error') {
      const { error } = event;
      events.push({ code: error.code, message: error.message, detail: 'detail' in error ? error.detail : undefined });
    }
  });
  let dualReceipt: unknown;
  try {
    const camera = world.spawn(
      { component: Transform, data: { pos: [0, 0, 4] } },
      { component: Camera, data: { fov: Math.PI / 3, aspect: canvas.width / canvas.height, projection: 0,
        antialias: 0, near: .1, far: 50, clearColor: [.08, .14, .26, 1] } },
    ).unwrap();
    const mesh = assets.create(createBoxGeometry(.95, .85, .2).unwrap()).unwrap();
    for (const [x, z, color] of [
      [-.75, .9, [.76, .15, .03, 1]], [.85, -.6, [.05, .17, .8, 1]],
    ] as const) {
      const material = assets.create(Materials.standard({ baseColor: [...color], roughness: .8 })).unwrap();
      world.spawn(
        { component: Transform, data: { pos: [x, 0, z] } },
        { component: MeshFilter, data: { assetHandle: mesh } },
        { component: MeshRenderer, data: { materials: [material] } },
      ).unwrap();
    }
    world.spawn({ component: DirectionalLight, data: { direction: [-.2, -.8, -.6], intensity: 3 } }).unwrap();
    propagateTransforms(world).unwrap();
    const input = { source: unwrap(renderer.attach(world)), camera: { entityKey: camera } };
    const include = ['feature-texture', 'final-display'] as const;
    if (!renderer.requestObservation) throw new Error('This renderer has no receipt observation');
    await Promise.race([
      (async () => {
        for (;;) {
          const receipt = unwrap(renderer.draw(input));
          unwrap(await receipt.completed);
          if (receipt.presentation === 'ready') break;
          if (receipt.preparationCompleted) unwrap(await receipt.preparationCompleted);
        }
      })(),
      new Promise<never>((_, reject) => {
        AbortSignal.timeout(12_000).addEventListener('abort', () => reject(new Error('Baseline renderer did not warm')), { once: true });
      }),
    ]);

    const rgbOnly = ['final-display'] as const;
    const submitRgb = () => {
      unwrap(renderer.requestObservation!(rgbOnly));
      const receipt = unwrap(renderer.draw(input));
      if (receipt.presentation !== 'ready') throw new Error('Dual receipt probe did not submit a ready frame');
      return receipt;
    };
    const first = submitRgb();
    let firstSettled = false;
    const firstPending = renderer.observe(first, { include: rgbOnly }).finally(() => { firstSettled = true; });
    world.set(camera, Transform, { pos: [.4, 0, 4] }).unwrap();
    propagateTransforms(world).unwrap();
    const second = submitRgb();
    const wasPendingAtSecondSubmit = !firstSettled;
    const [secondRead, firstRead] = await Promise.all([
      renderer.observe(second, { include: rgbOnly }), firstPending,
    ]);
    const captureRgb = async (receipt: typeof first, result: typeof firstRead) => {
      const output = unwrap(result).observations?.find(value => value.domain === 'final-display');
      if (!output || output.metadata.frameId !== receipt.frameId ||
          output.metadata.deviceGeneration !== receipt.deviceGeneration ||
          output.metadata.graphGeneration !== receipt.graphGeneration) {
        throw new Error('Concurrent final-display read did not preserve its receipt');
      }
      const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(output.bytes));
      return { ...output.metadata, sha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') };
    };
    const firstRgb = await captureRgb(first, firstRead);
    const secondRgb = await captureRgb(second, secondRead);
    if (!wasPendingAtSecondSubmit || firstRgb.readbackIdentity === secondRgb.readbackIdentity || firstRgb.sha256 === secondRgb.sha256) {
      throw new Error('Two pending captures did not produce independent buffers and camera views');
    }
    dualReceipt = { wasPendingAtSecondSubmit, first: firstRgb, second: secondRgb };

    world.set(camera, Transform, { pos: [0, 0, 4] }).unwrap();
    propagateTransforms(world).unwrap();
    enabled = true;
    const warmup = [];
    const deadline = performance.now() + 12_000;
    while (performance.now() < deadline) {
      unwrap(renderer.requestObservation(include));
      const started = performance.now();
      const receipt = unwrap(renderer.draw(input));
      unwrap(await receipt.completed);
      if (receipt.preparationCompleted) unwrap(await receipt.preparationCompleted);
      const rgbReady = receipt.observationDomains?.includes('final-display');
      const depthReady = receipt.observationDomains?.includes('feature-texture');
      if (receipt.presentation !== 'ready' || !rgbReady || !depthReady) {
        warmup.push({ frameId: receipt.frameId, presentation: receipt.presentation,
          pending: receipt.presentationPendingReason, domains: receipt.observationDomains });
        if (rgbReady) await renderer.observe(receipt, { include: depthReady ? include : ['final-display'] });
        else if (depthReady) await renderer.observe(receipt, { include: ['feature-texture'] });
        if (receipt.presentation === 'ready' && events.length > 0) break;
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        continue;
      }
      const observation = unwrap(await renderer.observe(receipt, { include }));
      const source = observation.observations?.find(value => value.domain === 'feature-texture');
      const rgb = observation.observations?.find(value => value.domain === 'final-display');
      if (!source || !rgb || rgb.metadata.frameId !== receipt.frameId ||
          rgb.metadata.deviceGeneration !== receipt.deviceGeneration ||
          rgb.metadata.graphGeneration !== receipt.graphGeneration ||
          rgb.metadata.width !== canvas.width || rgb.metadata.height !== canvas.height) {
        throw new Error('RGB does not match the accepted receipt and resolution');
      }
      const readbackMs = performance.now() - started;
      const output = readLinearDepth(source, receipt);
      const points = [{ x: 181, y: 135, expected: 3 }, { x: 284, y: 135, expected: 4.5 }, { x: 8, y: 8, expected: 0 }];
      const samples = points.map(point => ({ ...point, metres: output.metres[point.y * output.width + point.x] }));
      if (samples.some(({ metres, expected }) => Math.abs(metres - expected) > .005)) {
        throw new Error('GPU depth differed from fixture geometry: ' + JSON.stringify(samples));
      }
      const bytes = new Uint8Array(output.metres.buffer);
      return { status: 'observed-same-draw' as const, samples, readbackMs, frameId: receipt.frameId,
        deviceGeneration: receipt.deviceGeneration, graphGeneration: receipt.graphGeneration,
        metresF32: Array.from(bytes), width: output.width, height: output.height,
        source: source.metadata, rgb: rgb.metadata, dualReceipt, events, warmup };
    }
    return { status: 'no-ready-depth' as const, dualReceipt, events, warmup };
  } catch (error) {
    const reported = error as { message?: string; detail?: unknown; code?: string };
    return { status: 'failed' as const, error: { message: reported.message ?? String(error),
      code: reported.code, detail: reported.detail }, dualReceipt, events };
  } finally {
    unlisten();
    await renderer.dispose();
  }
}
