import type { FrameMetadata } from '../../src/contracts/capture.ts';
import type { WorkerRequest, WorkerResponse } from '../../src/contracts/workers.ts';
import type { PerfScenario } from '../runner/scenario.ts';

// The DOM type library includes WebGPU resources without the flag namespace values.
declare const GPUTextureUsage: { readonly RENDER_ATTACHMENT: number; readonly COPY_SRC: number };
declare const GPUBufferUsage: { readonly COPY_DST: number; readonly MAP_READ: number };
declare const GPUMapMode: { readonly READ: number };

interface Pixels {
  readonly rgba: ArrayBuffer;
  readonly width: number;
  readonly height: number;
}

export const scenario: PerfScenario = {
  id: 'I-rgb-capture',
  timeoutMs: 40_000,

  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async () => {
      const kernelPath = '/src/kernel/index.js';
      const servicesPath = '/src/contracts/services/capture.js';
      const capturePath = '/src/capture/index.js';
      const { bootstrap } = await import(kernelPath) as typeof import('../../src/kernel/index.ts');
      const { CaptureChannels, CaptureService } =
        await import(servicesPath) as typeof import('../../src/contracts/services/capture.ts');
      const { module: captureModule } = await import(capturePath) as typeof import('../../src/capture/index.ts');
      const manifestResponse = await fetch('/candidate-manifest.json');
      if (!manifestResponse.ok) throw new Error('Capture fixture could not read the staged candidate');
      const { gameSha } = await manifestResponse.json() as { gameSha?: string };
      if (!gameSha) throw new Error('Capture fixture has no staged candidate');

      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) throw new Error('Chrome did not expose a WebGPU adapter to the capture scene');
      const device = await adapter.requestDevice();
      const width = 1280;
      const height = 720;
      const bytesPerRow = width * 4;
      const target = device.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      const view = target.createView();
      const readback = device.createBuffer({
        size: bytesPerRow * height,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });

      function encodingWorker() {
        const worker = globalThis as unknown as Pick<Worker, 'addEventListener' | 'postMessage'>;
        let canvas: OffscreenCanvas | undefined;
        worker.addEventListener('message', async (event: MessageEvent<WorkerRequest<Pixels>>) => {
          const { id, payload } = event.data;
          try {
            canvas ??= new OffscreenCanvas(payload.width, payload.height);
            const context = canvas.getContext('2d');
            if (!context) throw new Error('PNG worker lacks a 2D OffscreenCanvas context');
            const rgba = new Uint8ClampedArray(payload.rgba);
            context.putImageData(new ImageData(rgba, payload.width, payload.height), 0, 0);
            const png = await canvas.convertToBlob({ type: 'image/png' });
            const value = await png.arrayBuffer();
            const reply: WorkerResponse<ArrayBuffer> = { id, ok: true, value };
            worker.postMessage(reply, [value]);
          } catch (error) {
            const reply: WorkerResponse = { id, ok: false, message: String(error) };
            worker.postMessage(reply);
          }
        });
      }

      // Keep the isolated fixture's encoder out of the game manifest and main thread.
      const workerSource = '(' + encodingWorker.toString() + ')();';
      const workerUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
      let host: Awaited<ReturnType<typeof bootstrap>> | undefined;
      try {
        host = await bootstrap([captureModule, {
          id: 'rgb-capture-fixture',
          requires: [CaptureService],
          install(ctx) {
            const script = new URL(workerUrl);
            ctx.extend(CaptureChannels, 'rgb', {
              async capture(frame) {
                const encoder = device.createCommandEncoder();
                const pass = encoder.beginRenderPass({
                  colorAttachments: [{
                    view,
                    loadOp: 'clear',
                    storeOp: 'store',
                    clearValue: { r: frame.frameId % 2, g: 1, b: 0, a: 1 },
                  }],
                });
                pass.end();
                encoder.copyTextureToBuffer({ texture: target }, { buffer: readback, bytesPerRow }, [width, height]);
                device.queue.submit([encoder.finish()]);
                await readback.mapAsync(GPUMapMode.READ);
                let rgba: ArrayBuffer;
                try { rgba = readback.getMappedRange().slice(0); }
                finally { readback.unmap(); }
                const png = await ctx.workers.submit<Pixels, ArrayBuffer>({
                  script, payload: { rgba, width, height }, transfer: [rgba],
                });
                if (rgba.byteLength !== 0) throw new Error('Capture pixel memory was not transferred to the encoder');
                return { metadata: { ...frame, channel: 'rgb', encoding: 'png' }, bytes: new Uint8Array(png) };
              },
            });
          },
        }], { workerConcurrency: 1 });

        const service = host.read(CaptureService);
        if (service.channels().join(',') !== 'rgb') throw new Error('RGB provider was not registered');
        const warmupFrames = 6;
        const measuredFrames = 60;
        const captureMs: number[] = [];
        const samples: { frameId: number; bytes: Uint8Array }[] = [];
        let encodedBytes = 0;
        for (let frameId = 0; frameId < warmupFrames + measuredFrames; frameId++) {
          host.stepTo(frameId * 2);
          const frame: FrameMetadata = {
            candidateId: gameSha, episodeId: 'rgb-capture-perf', frameId,
            simTick: host.simTick, worldRevision: 0, width, height,
          };
          const started = performance.now();
          const result = await service.capture('rgb', frame);
          const elapsed = performance.now() - started;
          if (!result || result.metadata.encoding !== 'png') throw new Error('Missing RGB PNG capture');
          const header = new DataView(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength);
          if (header.getUint32(0) !== 0x89504e47 || header.getUint32(16) !== width || header.getUint32(20) !== height) {
            throw new Error('Capture returned an invalid PNG header or changed the frame size');
          }
          if (frameId >= warmupFrames) {
            captureMs.push(elapsed);
            encodedBytes += result.bytes.byteLength;
            if (samples.length < 2) samples.push({ frameId, bytes: result.bytes });
          }
        }

        const pixel = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
        if (!pixel) throw new Error('Capture evidence could not decode the RGB pixel');
        const decodedPixels = [];
        for (const sample of samples) {
          const image = await createImageBitmap(new Blob([Uint8Array.from(sample.bytes)], { type: 'image/png' }));
          try {
            pixel.drawImage(image, 0, 0, 1, 1, 0, 0, 1, 1);
            const rgba = Array.from(pixel.getImageData(0, 0, 1, 1).data);
            if (rgba.join(',') !== [sample.frameId % 2 * 255, 255, 0, 255].join(',')) {
              throw new Error('Decoded pixels do not match the captured GPU frame');
            }
            decodedPixels.push({ frameId: sample.frameId, rgba });
          } finally {
            image.close();
          }
        }
        return {
          samples: { captureMs },
          details: {
            width, height, warmupFrames, encodedBytes, decodedPixels,
            backend: 'WebGPU', adapter: adapter.info.description, fallbackAdapter: adapter.info.isFallbackAdapter,
            encoder: 'PNG via OffscreenCanvas in C WorkerPool', source: 'isolated procedural RGB fixture',
          },
        };
      } finally {
        host?.dispose();
        URL.revokeObjectURL(workerUrl);
        readback.destroy();
        target.destroy();
        device.destroy();
      }
    });
  },
};
