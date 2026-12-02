import { meshFromInterleaved } from '@forgeax/engine/geometry';
import type { MeshAsset } from '@forgeax/engine/types';
import type { ChunkSurfaceCandidate } from './chunk-surface.ts';

/** Materialize the CPU candidate before fixed-step paired admission. */
export function toForgeaxChunkMesh({ geometry }: ChunkSurfaceCandidate): MeshAsset | null {
  if (!geometry) return null;
  const mesh = meshFromInterleaved(geometry.vertices, geometry.indices).unwrap();
  const submeshes: MeshAsset['submeshes'] = geometry.groups.map(({ indexOffset, indexCount, vertexCount }, materialSlot) => ({
    indexOffset, indexCount, vertexCount, materialSlot, topology: 'triangle-list',
  }));
  return {
    ...mesh, submeshes,
    materialSlots: geometry.groups.map(({ materialId }) => ({ slotName: materialId, sourceKey: materialId })),
  };
}
