import type { CameraMetadata, FrameMetadata } from '../../src/contracts/capture.ts';
import type { SceneCaptureFrame } from '../../src/contracts/services/capture.ts';
import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'I-rgb-capture',
  timeoutMs: 40_000,

  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async () => {
      const runtimePath = '/runtime/bootstrap.js';
      const readyPath = '/runtime/ready-render-frame.js';
      const servicesPath = '/src/contracts/services/capture.js';
      const capturePath = '/src/capture/index.js';
      const renderPath = '@forgeax/engine/render';
      const scenePath = '@forgeax/engine/scene';
      const geometryPath = '@forgeax/engine/geometry';
      const mathPath = '@forgeax/engine/math';
      const { createBrowserRuntime } = await import(runtimePath) as typeof import('../../runtime/bootstrap.ts');
      const { drawReadyFrame } = await import(readyPath) as typeof import('../../runtime/ready-render-frame.ts');
      const { CaptureChannels, CaptureService, SceneCaptureEncoder } =
        await import(servicesPath) as typeof import('../../src/contracts/services/capture.ts');
      const { module: captureModule } = await import(capturePath) as typeof import('../../src/capture/index.ts');
      const { Camera, DirectionalLight, Materials, MeshFilter, MeshRenderer } =
        await import(renderPath) as typeof import('@forgeax/engine/render');
      const { Transform, propagateTransforms, readPresentationWorldMatrix } =
        await import(scenePath) as typeof import('@forgeax/engine/scene');
      const { createBoxGeometry } = await import(geometryPath) as typeof import('@forgeax/engine/geometry');
      const { mat4 } = await import(mathPath) as typeof import('@forgeax/engine/math');
      const response = await fetch('/candidate-manifest.json');
      if (!response.ok) throw new Error('Capture fixture could not read the staged candidate');
      const { gameSha, trackedClean } = await response.json() as { gameSha?: string; trackedClean?: boolean };
      if (!gameSha || !trackedClean) throw new Error('Capture fixture requires a clean staged candidate');

      const width = 1280;
      const height = 720;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      document.body.append(canvas);
      let captureDraw = (frame: FrameMetadata): Promise<SceneCaptureFrame> => {
        throw new Error('Capture draw is not ready at frame ' + frame.frameId);
      };
      let stepCamera: (simTick: number) => void;
      const app = await createBrowserRuntime(canvas, [captureModule, {
        id: 'render-capture-fixture',
        requires: [SceneCaptureEncoder],
        install(ctx) {
          const { rgb, camera } = ctx.use(SceneCaptureEncoder).pair({ sample: frame => captureDraw(frame) });
          ctx.extend(CaptureChannels, 'rgb', rgb);
          ctx.extend(CaptureChannels, 'camera', camera);
          ctx.schedule({ id: 'fixture-camera-motion', phase: 'post', run({ simTick }) { stepCamera(simTick); } });
        },
      }]);
      try {
        const { renderer, world, assets } = app.engine;
        const { kernel } = app;
        const cameraPosition: [number, number, number] = [-33 / 90, 0, 4];
        const cameraPose = { pos: cameraPosition };
        const camera = world.spawn(
          { component: Transform, data: cameraPose },
          { component: Camera, data: { fov: Math.PI / 3, aspect: width / height,
            near: .1, far: 50, clearColor: [.12, .34, .61, 1] } },
        ).unwrap();
        stepCamera = (tick) => {
          cameraPosition[0] = (tick / 2 - 33) / 90;
          world.set(camera, Transform, cameraPose).unwrap();
        };
        const geometry = assets.create(createBoxGeometry(1.2, 1.2, 1.2).unwrap()).unwrap();
        const material = assets.create(Materials.standard({ baseColor: [.85, .19, .09, 1], roughness: .8 })).unwrap();
        world.spawn(
          { component: Transform, data: { pos: [0, 0, 0] } },
          { component: MeshFilter, data: { assetHandle: geometry } },
          { component: MeshRenderer, data: { materials: [material] } },
        ).unwrap();
        world.spawn({ component: DirectionalLight, data: { direction: [-.2, -.8, -.6], intensity: 3 } }).unwrap();
        propagateTransforms(world).unwrap();
        const attached = renderer.attach(world);
        if (!attached.ok) throw attached.error;
        const draw = { source: attached.value, camera: { entityKey: camera } };
        const warm = await drawReadyFrame(renderer, draw);
        if (warm.backendId !== 'webgpu' || !renderer.requestObservation) throw new Error('SDK WebGPU observations are unavailable');
        const adapter = await navigator.gpu?.requestAdapter();

        // Pair a known simulation tick with the camera copied before submission, then
        // request bytes from that exact SDK receipt without advancing the simulation.
        const domains = ['final-display'] as const;
        const submittedCameraToWorld = mat4.create();
        let renderSubmissions = 0;
        captureDraw = async (frame) => {
          if (frame.simTick !== kernel.simTick || frame.worldRevision !== 0 ||
              frame.width !== canvas.width || frame.height !== canvas.height) {
            throw new Error('Simulation state cannot supply the requested frame');
          }
          const settings = world.get(camera, Camera).unwrap();
          const matrix = readPresentationWorldMatrix(world, camera);
          if (!matrix || matrix.length !== 16 || settings.projection !== 0 || settings.antialias !== 0 ||
              Math.abs(settings.aspect - width / height) > .00001) {
            throw new Error('Scene capture requires an unjittered perspective camera at the output size');
          }
          const focalY = height / (2 * Math.tan(settings.fov / 2));
          const cameraMetadata: CameraMetadata = {
            ...frame,
            intrinsics: { fx: width / height / settings.aspect * focalY, fy: focalY, cx: width / 2, cy: height / 2 },
            cameraToWorld: Array.from(matrix) as unknown as CameraMetadata['cameraToWorld'],
            nearMeters: settings.near, farMeters: settings.far,
          };
          const armed = renderer.requestObservation!(domains);
          if (!armed.ok) throw armed.error;
          const submitted = renderer.draw(draw);
          if (!submitted.ok) throw submitted.error;
          const receipt = submitted.value;
          renderSubmissions++;
          if (receipt.presentation !== 'ready' || receipt.backendId !== 'webgpu' || receipt.graphGeneration === undefined) {
            throw new Error('Captured frame was not a ready WebGPU scene submission');
          }
          const mapping = receipt.barrelDistortion;
          const receiptCamera = mapping?.camera;
          if (!mapping || mapping.strength !== 0 || mapping.width !== frame.width || mapping.height !== frame.height ||
              !receiptCamera || receiptCamera.projection !== 'perspective' || !mat4.equals(
                mat4.invert(submittedCameraToWorld, receiptCamera.viewMatrix), matrix, .00001,
              ) || Math.abs(receiptCamera.projectionMatrix[0] * width / 2 - cameraMetadata.intrinsics.fx) > .001 ||
              Math.abs(receiptCamera.projectionMatrix[5] * height / 2 - cameraMetadata.intrinsics.fy) > .001) {
            throw new Error('SDK draw receipt did not confirm the same unwarped pinhole camera');
          }
          const output = await renderer.observe(receipt, { include: domains });
          if (!output.ok) throw output.error;
          const sample = output.value.observations?.find(value => value.domain === 'final-display');
          if (!sample || sample.domain !== 'final-display' ||
              sample.metadata.frameId !== receipt.frameId || sample.metadata.deviceGeneration !== receipt.deviceGeneration ||
              sample.metadata.graphGeneration !== receipt.graphGeneration || sample.metadata.backendId !== 'webgpu' ||
              sample.metadata.width !== frame.width || sample.metadata.height !== frame.height ||
              sample.colorSpace !== 'srgb' || !(sample.bytes.buffer instanceof ArrayBuffer)) {
            throw new Error('Final-display readback did not match its capture receipt');
          }
          const format = sample.metadata.format;
          if (format !== 'rgba8unorm' && format !== 'rgba8unorm-srgb' && format !== 'bgra8unorm' && format !== 'bgra8unorm-srgb') {
            throw new Error('Unsupported display attachment format: ' + format);
          }
          return {
            camera: cameraMetadata, rendererFrameId: receipt.frameId,
            deviceGeneration: receipt.deviceGeneration, graphGeneration: receipt.graphGeneration,
            colorSpace: sample.colorSpace, format, bytesPerRow: sample.metadata.bytesPerRow,
            bytes: new Uint8Array(sample.bytes.buffer, sample.bytes.byteOffset, sample.bytes.byteLength),
          };
        };

        const service = kernel.read(CaptureService);
        if (service.channels().join(',') !== 'camera,rgb') throw new Error('Expected paired SDK capture channels');
        const warmupFrames = 6;
        const measuredFrames = 60;
        const captureMs: number[] = [];
        const frameStamps: (CameraMetadata & { renderer: { frameId: number; deviceGeneration: number; graphGeneration: number } })[] = [];
        const samples: { frameId: number; bytes: Uint8Array }[] = [];
        let encodedBytes = 0;
        const decode = new TextDecoder();
        for (let frameId = 0; frameId < warmupFrames + measuredFrames; frameId++) {
          kernel.stepTo(frameId * 2);
          const cameraX = (frameId - 33) / 90;
          propagateTransforms(world).unwrap();
          const frame: FrameMetadata = {
            candidateId: gameSha, episodeId: 'renderer-rgb-capture', frameId,
            simTick: kernel.simTick, worldRevision: 0, width, height,
          };
          const started = performance.now();
          const [png, row] = await Promise.all([service.capture('rgb', frame), service.capture('camera', frame)]);
          const elapsed = performance.now() - started;
          if (!png || png.metadata.encoding !== 'png' || !row || row.metadata.encoding !== 'jsonl') {
            throw new Error('Missing paired capture result');
          }
          const stamp = JSON.parse(decode.decode(row.bytes)) as typeof frameStamps[number];
          if (stamp.frameId !== frameId || stamp.simTick !== frameId * 2 ||
              Math.abs(stamp.cameraToWorld[12] - cameraX) > .00001 || stamp.worldRevision !== 0) {
            throw new Error('RGB/camera alignment or camera transform differed from the submitted fixed tick');
          }
          if (frameId >= warmupFrames) {
            captureMs.push(elapsed);
            encodedBytes += png.bytes.byteLength;
            frameStamps.push(stamp);
            if (frameId === warmupFrames || frameId === warmupFrames + measuredFrames - 1) {
              samples.push({ frameId, bytes: png.bytes });
            }
          }
        }
        if (renderSubmissions !== warmupFrames + measuredFrames || !frameStamps.every(
          (frame, index) => frame.renderer.frameId === frameStamps[0].renderer.frameId + index,
        )) throw new Error('Capture skipped or submitted duplicate SDK draws');

        const decodedSamples = [];
        const decodeCanvas = new OffscreenCanvas(width, height);
        const pixels = decodeCanvas.getContext('2d', { willReadFrequently: true });
        if (!pixels) throw new Error('Evidence could not decode the exported PNG');
        for (const { frameId, bytes } of samples) {
          const image = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: 'image/png' }));
          try {
            if (image.width !== width || image.height !== height) throw new Error('PNG has unexpected resolution');
            pixels.drawImage(image, 0, 0);
            const decoded = pixels.getImageData(0, 0, width, height).data;
            const sky = Array.from(decoded.subarray(0, 4));
            const centerIndex = ((height / 2) * width + width / 2) * 4;
            const center = Array.from(decoded.subarray(centerIndex, centerIndex + 4));
            if (sky[2] <= sky[0] || center[0] <= center[2] || sky[3] !== 255 || center[3] !== 255) {
              throw new Error('Decoded color does not contain the rendered blue background and red object');
            }
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', decoded));
            const sha256 = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
            const pngBase64 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
            decodedSamples.push({ frameId, sha256, sky, center, pngBase64 });
          } finally {
            image.close();
          }
        }
        if (decodedSamples[0].sha256 === decodedSamples[1].sha256) throw new Error('Camera movement did not change the captured image');
        return {
          samples: { captureMs },
          details: {
            width, height, warmupFrames, encodedBytes, frameStamps, decodedSamples, renderSubmissions,
            backend: warm.backendId, adapter: adapter?.info.description,
            fallbackAdapter: adapter?.info.isFallbackAdapter, encoder: 'PNG via OffscreenCanvas in C WorkerPool',
            source: 'isolated fixed SDK 3D scene', simTickRate: 60, captureFps: 30,
          },
        };
      } finally {
        app.dispose();
      }
    });
  },
};
