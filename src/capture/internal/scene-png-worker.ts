import type { WorkerRequest, WorkerResponse } from '../../contracts/workers.ts';

export interface ScenePngPixels {
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
  readonly bgra: boolean;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

const worker = globalThis as unknown as Pick<DedicatedWorkerGlobalScope, 'addEventListener' | 'postMessage'>;
let canvas: OffscreenCanvas | undefined;
let context: OffscreenCanvasRenderingContext2D | undefined;
let rgba: Uint8ClampedArray<ArrayBuffer> | undefined;

worker.addEventListener('message', async (event: MessageEvent<WorkerRequest<ScenePngPixels>>) => {
  const { id, payload } = event.data;
  try {
    const { width, height, bytesPerRow, bgra, bytes } = payload;
    if (!canvas || !rgba || canvas.width !== width || canvas.height !== height) {
      canvas = new OffscreenCanvas(width, height);
      context = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' }) ?? undefined;
      rgba = new Uint8ClampedArray(width * height * 4);
    }
    if (!context) throw new Error('PNG encoder needs a 2D OffscreenCanvas context');

    const red = bgra ? 2 : 0;
    const blue = bgra ? 0 : 2;
    const tightRowBytes = width * 4;
    for (let y = 0; y < height; y++) {
      const sourceRow = y * bytesPerRow;
      const targetRow = y * tightRowBytes;
      for (let x = 0; x < tightRowBytes; x += 4) {
        rgba[targetRow + x] = bytes[sourceRow + x + red];
        rgba[targetRow + x + 1] = bytes[sourceRow + x + 1];
        rgba[targetRow + x + 2] = bytes[sourceRow + x + blue];
        rgba[targetRow + x + 3] = 255;
      }
    }
    context.putImageData(new ImageData(rgba, width, height, { colorSpace: 'srgb' }), 0, 0);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    const value = await png.arrayBuffer();
    const reply: WorkerResponse<ArrayBuffer> = { id, ok: true, value };
    worker.postMessage(reply, [value]);
  } catch (error) {
    const reply: WorkerResponse<ArrayBuffer> = {
      id, ok: false, message: error instanceof Error ? error.message : String(error),
    };
    worker.postMessage(reply);
  }
});
