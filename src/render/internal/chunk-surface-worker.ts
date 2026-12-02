import type { WorkerRequest, WorkerResponse } from '../../contracts/workers.ts';
import { prepareChunkSurface, type ChunkSurfaceCandidate, type ChunkSurfaceInput } from '../chunk-surface.ts';

const worker = globalThis as unknown as Pick<DedicatedWorkerGlobalScope, 'addEventListener' | 'postMessage'>;

worker.addEventListener('message', ({ data }: MessageEvent<WorkerRequest<ChunkSurfaceInput>>) => {
  try {
    const value = prepareChunkSurface(data.payload);
    const transfers = [value.collisionRegions.buffer];
    if (value.geometry) transfers.push(value.geometry.vertices.buffer, value.geometry.indices.buffer);
    worker.postMessage({ id: data.id, ok: true, value } satisfies WorkerResponse<ChunkSurfaceCandidate>, transfers);
  } catch (error) {
    worker.postMessage({ id: data.id, ok: false, message: error instanceof Error ? error.message : String(error) } satisfies WorkerResponse);
  }
});
