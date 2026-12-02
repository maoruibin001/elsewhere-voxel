import { maxChunkSurfaceKeys, type ChunkSurfaceArtifact, type ChunkSurfaceService } from '../../contracts/services/render.ts';
import type { WorkerPool } from '../../contracts/workers.ts';
import { prepareChunkSurfaceInWorker } from '../chunk-surface.ts';
import { toForgeaxChunkMesh } from '../forgeax-chunk-mesh.ts';
import { chunkCoordinates } from './chunk-grid.ts';

const workersPerBatch = 4;

export function createChunkSurfaceService(workers: WorkerPool): ChunkSurfaceService {
  return {
    async prepare(snapshot, keys) {
      if (keys.length > maxChunkSurfaceKeys) {
        throw new RangeError('Chunk surface batch exceeds ' + maxChunkSurfaceKeys + ' keys');
      }
      const requested = keys.slice();
      const worldRevision = snapshot.worldRevision;
      if (!Number.isSafeInteger(worldRevision) || worldRevision < 0) {
        throw new RangeError('Chunk surface batch requires a valid world revision');
      }
      if (new Set(requested).size !== requested.length) {
        throw new RangeError('Chunk surface batch contains duplicate keys');
      }
      for (const key of requested) chunkCoordinates(key);

      const artifacts: ChunkSurfaceArtifact[] = [];
      for (let offset = 0; offset < requested.length; offset += workersPerBatch) {
        const group = requested.slice(offset, offset + workersPerBatch);
        const ready = await Promise.all(group.map(async (key): Promise<ChunkSurfaceArtifact> => {
          const candidate = await prepareChunkSurfaceInWorker(workers, snapshot, key);
          if (candidate.key !== key || candidate.worldRevision !== worldRevision) {
            throw new Error('Chunk surface result does not match its requested snapshot: ' + key);
          }
          return {
            key, worldRevision, originMeters: candidate.originMeters, voxelSize: candidate.voxelSize,
            collisionRegions: candidate.collisionRegions,
            materialIds: candidate.geometry?.groups.map(group => group.materialId) ?? [],
            mesh: toForgeaxChunkMesh(candidate),
          };
        }));
        artifacts.push(...ready);
      }
      return artifacts;
    },
  };
}
