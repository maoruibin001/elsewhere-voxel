import type { ChunkRecord, MaterialId, Ref } from '../../contracts/world.ts';
import { chunkVolume } from './chunk-grid.ts';

export type ChunkSurfaceOwnerRef = Pick<Ref, 'entityId' | 'partId'>;

export interface ChunkSurfaceOwners {
  readonly owners: readonly ChunkSurfaceOwnerRef[];
  readonly labels: Uint16Array;
}

export interface ChunkSurfaceGroupIdentity {
  readonly materialId: MaterialId;
  readonly owner?: ChunkSurfaceOwnerRef;
}

export function ownedSurfaceKey({ entityId, partId }: ChunkSurfaceOwnerRef): string {
  return JSON.stringify([entityId, partId ?? null]);
}

function validIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
}

/** Material/owner ordinals for exposed-face meshing; authoritative occupancy is only read. */
export function prepareOwnedFaceGroups(cells: ChunkRecord['cells'], materialOrder: Uint16Array,
  materials: readonly MaterialId[], { owners, labels }: ChunkSurfaceOwners) {
  if (!(labels instanceof Uint16Array) || labels.length !== chunkVolume || !Array.isArray(owners) || owners.length > 65_535) {
    throw new RangeError('Invalid packed chunk surface owners');
  }
  const roster = owners.map((owner, source) => {
    if (!owner || !validIdentity(owner.entityId) || (owner.partId !== undefined && !validIdentity(owner.partId))) {
      throw new RangeError('Invalid chunk surface owner identity');
    }
    return { owner, key: ownedSurfaceKey(owner), source: source + 1 };
  });
  roster.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  const canonical = new Uint16Array(roster.length + 1);
  for (const [index, row] of roster.entries()) {
    if (roster[index - 1]?.key === row.key) throw new RangeError('Duplicate chunk surface owner identity');
    canonical[row.source] = index + 1;
  }

  const stride = roster.length + 1;
  const pairs = new Uint32Array(chunkVolume);
  const used = new Set<number>();
  for (let index = 0; index < cells.length; index++) {
    const label = labels[index]!, material = cells[index]!;
    if (label >= canonical.length || (material === 0 && label !== 0)) {
      throw new RangeError('Chunk surface owners do not match authoritative occupancy');
    }
    if (material === 0) continue;
    const pair = (materialOrder[material]! - 1) * stride + canonical[label]! + 1;
    pairs[index] = pair;
    used.add(pair);
  }
  const groups: ChunkSurfaceGroupIdentity[] = [];
  const ordinals = new Map<number, number>();
  for (const pair of [...used].sort((left, right) => left - right)) {
    const materialId = materials[Math.floor((pair - 1) / stride)]!;
    const owner = roster[(pair - 1) % stride - 1]?.owner;
    groups.push({ materialId, ...(owner && { owner }) });
    ordinals.set(pair, groups.length);
  }
  const indices = new Uint16Array(chunkVolume);
  for (let index = 0; index < pairs.length; index++) {
    const pair = pairs[index]!;
    if (pair !== 0) indices[index] = ordinals.get(pair)!;
  }
  return { groups, indices };
}
