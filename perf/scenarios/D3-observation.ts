import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'D3-observation',
  timeoutMs: 45_000,

  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async () => {
      const runtimePath = '/runtime/bootstrap.js';
      const readyPath = '/runtime/ready-render-frame.js';
      const renderPath = '@forgeax/engine/render';
      const scenePath = '@forgeax/engine/scene';
      const geometryPath = '@forgeax/engine/geometry';
      const { createBrowserRuntime } = await import(runtimePath) as typeof import('../../runtime/bootstrap.ts');
      const { drawReadyFrame } = await import(readyPath) as typeof import('../../runtime/ready-render-frame.ts');
      const { Camera, DEFAULT_STANDARD_PROFILE, DirectionalLight, Materials, MeshFilter, MeshRenderer,
        resolveVisibleSurface } = await import(renderPath) as typeof import('@forgeax/engine/render');
      const { Transform, propagateTransforms } = await import(scenePath) as typeof import('@forgeax/engine/scene');
      const { createBoxGeometry } = await import(geometryPath) as typeof import('@forgeax/engine/geometry');
      const manifest = await fetch('/candidate-manifest.json');
      if (!manifest.ok) throw new Error('Unable to read staged candidate');
      const { trackedClean, gameSha, sdkDigest } = await manifest.json();
      if (!trackedClean || !gameSha || !sdkDigest) throw new Error('The fixture requires a clean pinned candidate');

      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 270;
      document.body.append(canvas);
      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) throw new Error('Chrome has no WebGPU adapter');
      const describeGpu = (gpu: GPUAdapter | GPUDevice) => ({
        primitiveIndex: gpu.features.has('primitive-index'),
        colorAttachments: gpu.limits.maxColorAttachments,
        colorAttachmentBytesPerSample: gpu.limits.maxColorAttachmentBytesPerSample,
      });
      const describeError = (error: unknown) => {
        const value = error as { code?: string; expected?: string; hint?: string; detail?: unknown; message?: string };
        return { code: value.code ?? null, expected: value.expected ?? null, hint: value.hint ?? null,
          detail: value.detail ?? null, message: value.message ?? String(error) };
      };
      function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
        if (!result.ok) throw result.error;
        return result.value;
      }
      const app = await createBrowserRuntime(canvas, []);
      const { renderer, world, assets } = app.engine;
      const captureMs: number[] = [];
      try {
        const nativeDevice = unwrap(renderer.nativeDevice());
        const camera = world.spawn(
          { component: Transform, data: { pos: [0, 0, 4] } },
          { component: Camera, data: { fov: Math.PI / 3, aspect: canvas.width / canvas.height,
            projection: 0, antialias: 0, near: .1, far: 50, clearColor: [.08, .14, .26, 1] } },
        ).unwrap();
        const geometry = assets.create(createBoxGeometry(.8, .8, .8).unwrap()).unwrap();
        const red = assets.create(Materials.standard({ baseColor: [.85, .19, .09, 1], roughness: .8 })).unwrap();
        const blue = assets.create(Materials.standard({ baseColor: [.08, .2, .88, 1], roughness: .8 })).unwrap();
        const box = (x: number, z: number, material: typeof red) => world.spawn(
          { component: Transform, data: { pos: [x, 0, z] } },
          { component: MeshFilter, data: { assetHandle: geometry } },
          { component: MeshRenderer, data: { materials: [material] } },
        ).unwrap();
        const left = box(-.75, 0, red);
        const right = box(.75, 0, blue);
        const occluded = box(-.88, -.65, blue);
        world.spawn({ component: DirectionalLight, data: { direction: [-.2, -.8, -.6], intensity: 3 } }).unwrap();
        propagateTransforms(world).unwrap();
        const input = { source: unwrap(renderer.attach(world)), camera: { entityKey: camera } };
        const warm = await drawReadyFrame(renderer, input);
        if (warm.backendId !== 'webgpu' || !renderer.requestObservation) throw new Error('Expected fixed SDK WebGPU draws');
        const defaultVisible = renderer.requestObservation(['visible-surface']);

        // Without a producer readback declaration, this domain must not impersonate
        // the pipeline-owned depth, normal or motion attachments.
        const absentFeatureArm = renderer.requestObservation(['feature-texture']);
        if (!absentFeatureArm.ok) throw absentFeatureArm.error;
        const noFeature = unwrap(renderer.draw(input));
        const noFeatureResult = await renderer.observe(noFeature, { include: ['feature-texture'] });
        const details = {
          candidate: { gameSha, sdkDigest },
          adapter: describeGpu(adapter),
          device: describeGpu(nativeDevice),
          defaultVisibleSurface: defaultVisible.ok ? 'armed' : describeError(defaultVisible.error),
          featureTextureWithoutProducer: {
            frameId: noFeature.frameId,
            outcome: noFeatureResult.ok ? noFeatureResult.value.observations?.map(value => value.domain) ?? []
              : describeError(noFeatureResult.error),
          },
          authoredEntityKeys: { left, right, occluded },
        };

        const admitted = renderer.setProfile({ ...DEFAULT_STANDARD_PROFILE, renderPath: 'deferred', visibleSurface: true });
        if (!admitted.ok) return { samples: { captureMs }, details: { ...details, visibleSurface: {
          status: 'profile-rejected', error: describeError(admitted.error),
        } } };
        try {
          await drawReadyFrame(renderer, input);
        } catch (error) {
          return { samples: { captureMs }, details: { ...details, visibleSurface: {
            status: 'preparation-failed', error: describeError(error),
          } } };
        }

        const domains = ['final-display', 'visible-surface'] as const;
        const observations = [];
        for (let ordinal = 0; ordinal < 9; ordinal++) {
          const start = performance.now();
          const armed = renderer.requestObservation(domains);
          if (!armed.ok) return { samples: { captureMs }, details: { ...details, visibleSurface: {
            status: 'observation-request-rejected', error: describeError(armed.error),
          } } };
          const receipt = unwrap(renderer.draw(input));
          if (receipt.presentation !== 'ready') throw new Error('Surface observation did not submit a ready frame');
          const result = await renderer.observe(receipt, { include: domains });
          if (!result.ok) return { samples: { captureMs }, details: { ...details, visibleSurface: {
            status: 'readback-failed', error: describeError(result.error), frameId: receipt.frameId,
          } } };
          const color = result.value.observations?.find(value => value.domain === 'final-display');
          const surface = result.value.observations?.find(value => value.domain === 'visible-surface');
          if (!color || !surface || color.metadata.frameId !== receipt.frameId || surface.metadata.frameId !== receipt.frameId ||
              color.metadata.deviceGeneration !== receipt.deviceGeneration || surface.metadata.deviceGeneration !== receipt.deviceGeneration ||
              surface.metadata.format !== 'rgba32uint' || surface.metadata.bytesPerRow < canvas.width * 16 ||
              surface.metadata.width !== canvas.width || surface.metadata.height !== canvas.height ||
              color.metadata.width !== canvas.width || color.metadata.height !== canvas.height ||
              surface.records.length < 32 || surface.records.length % 16 !== 0) {
            throw new Error('Color and visible-surface did not carry the same ready receipt and valid dimensions');
          }
          if (ordinal > 0) captureMs.push(performance.now() - start);
          const pixels = new DataView(surface.bytes.buffer, surface.bytes.byteOffset, surface.bytes.byteLength);
          const readPixel = (x: number, y: number) => {
            const offset = y * surface.metadata.bytesPerRow + x * 16;
            const row = pixels.getUint32(offset, true);
            const primitive = pixels.getUint32(offset + 4, true);
            const normalWord = pixels.getUint32(offset + 8, true);
            const flags = pixels.getUint32(offset + 12, true);
            const resolved = resolveVisibleSurface(surface, row, primitive).unwrap();
            const octX = (normalWord & 4095) * (2 / 4095) - 1;
            const octY = ((normalWord >>> 12) & 4095) * (2 / 4095) - 1;
            const nz = 1 - Math.abs(octX) - Math.abs(octY);
            const fold = Math.max(-nz, 0);
            const nx = octX + (octX >= 0 ? -fold : fold);
            const ny = octY + (octY >= 0 ? -fold : fold);
            const length = Math.hypot(nx, ny, nz);
            const geometricNormal = flags & 1 ? [nx / length, ny / length, nz / length] : null;
            return { x, y, row, primitive, normalWord, flags, resolved, geometricNormal };
          };
          const foregroundLeft = readPixel(191, 135);
          const foregroundRight = readPixel(289, 135);
          const background = readPixel(8, 8);
          if (!(foregroundLeft.flags & 1) || !(foregroundRight.flags & 1) ||
              foregroundLeft.resolved?.entityKey !== left || foregroundRight.resolved?.entityKey !== right ||
              (foregroundLeft.geometricNormal?.[2] ?? 0) < .998 ||
              (foregroundRight.geometricNormal?.[2] ?? 0) < .998 ||
              background.row !== 0 || background.resolved !== undefined) {
            throw new Error('Fixed pixels did not resolve to both visible entities, front normals, and uncovered background');
          }
          observations.push({ frameId: receipt.frameId, graphGeneration: receipt.graphGeneration,
            deviceGeneration: receipt.deviceGeneration, records: surface.records.length / 16,
            encodedRgb: color.metadata, encodedSurface: surface.metadata, foregroundLeft, foregroundRight, background });
        }
        return { samples: { captureMs }, details: { ...details, visibleSurface: {
          status: 'observed-same-draw', observations,
        } } };
      } finally {
        app.dispose();
      }
    });
  },
};
