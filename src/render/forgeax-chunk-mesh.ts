import { meshFromInterleaved } from '@forgeax/engine/geometry';
import type { MeshAsset, MeshMaterialSlot } from '@forgeax/engine/types';
import type { MaterialId } from '../contracts/world.ts';
import type { ChunkSurfaceCandidate } from './chunk-surface.ts';
import { ownedSurfaceKey, type ChunkSurfaceOwnerRef } from './internal/chunk-surface-owners.ts';

interface OwnedChunkDraw {
  readonly drawItemIndex: number;
  readonly slot: number;
  readonly ref: ChunkSurfaceOwnerRef;
  readonly independent: boolean;
}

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

/** Keep every real owner's draw stable while sharing the original base material slots. */
export function toOwnedForgeaxChunkMesh({ geometry }: ChunkSurfaceCandidate, targets: readonly ChunkSurfaceOwnerRef[]) {
  const materialIds: MaterialId[] = [];
  const drawBindings: OwnedChunkDraw[] = [];
  if (!geometry) return { mesh: null, materialIds, drawBindings };
  const mesh = meshFromInterleaved(geometry.vertices, geometry.indices).unwrap();
  const roots = new Set<string>();
  const parts = new Set<string>();
  for (const ref of targets) {
    if (ref.partId === undefined) roots.add(ref.entityId);
    else parts.add(ownedSurfaceKey(ref));
  }
  const materialSlots: MeshMaterialSlot[] = [];
  const slotIndices = new Map<string, number>();
  const submeshes: MeshAsset['submeshes'] = geometry.groups.map((group, drawItemIndex) => {
    const { materialId, owner, indexOffset, indexCount, vertexCount } = group;
    const independent = !!owner && (roots.has(owner.entityId) || parts.has(ownedSurfaceKey(owner)));
    const key = independent ? JSON.stringify(['owner', materialId, owner.entityId, owner.partId ?? null])
      : JSON.stringify(['base', materialId]);
    let slot = slotIndices.get(key);
    if (slot === undefined) {
      slot = materialSlots.length;
      materialSlots.push({ slotName: key, sourceKey: key });
      slotIndices.set(key, slot);
      materialIds.push(materialId);
    }
    if (owner) drawBindings.push({ drawItemIndex, slot, ref: owner, independent });
    return { indexOffset, indexCount, vertexCount, materialSlot: slot, topology: 'triangle-list' };
  });
  return { mesh: { ...mesh, submeshes, materialSlots }, materialIds, drawBindings };
}
