import type { MeshAsset } from '@forgeax/engine/types';
import { defineService } from '../kernel.ts';
import type { ChunkKey, MaterialId, Vec3 } from '../world.ts';
import type { ChunkPatchSnapshot } from './chunk-patch.ts';

export const maxChunkSurfaceKeys = 1_792;

export interface ChunkSurfaceArtifact {
  readonly key: ChunkKey;
  readonly worldRevision: number;
  /** World-space translation for the mesh and collision boxes, in metres. */
  readonly originMeters: Vec3;
  /** Metres per local grid cell on each axis. */
  readonly voxelSize: Vec3;
  /** Packed local half-open boxes: minX, minY, minZ, maxX, maxY, maxZ. */
  readonly collisionRegions: Int32Array<ArrayBuffer>;
  /** Matches the material-slot order of the mesh. */
  readonly materialIds: readonly MaterialId[];
  /** CPU asset for admission. Missing or fully occluded chunks may have no mesh. */
  readonly mesh: MeshAsset | null;
}

export interface ChunkSurfaceService {
  /**
   * Cold preparation from one immutable snapshot, with the mesh and collision
   * derived from that version and results in requested key order. A missing chunk
   * yields an artifact with no mesh and no boxes. Duplicate keys and batches above
   * maxChunkSurfaceKeys are rejected. The host admits the resulting artifacts.
   */
  prepare(snapshot: ChunkPatchSnapshot, keys: readonly ChunkKey[]): Promise<readonly ChunkSurfaceArtifact[]>;
}

export const ChunkSurfaceService = defineService<ChunkSurfaceService>('chunk-surface@1');
