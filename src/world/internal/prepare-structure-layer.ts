import type { ChunkPatchSnapshot } from '../../contracts/services/chunk-patch.ts';
import type { PreparedStructureLayer } from '../../contracts/services/stored-structures.ts';
import type { StoredCellFill, WorldStoreFailure } from '../../contracts/services/world.ts';
import type { ChunkKey, ChunkRecord, MaterialId } from '../../contracts/world.ts';
import { cellCoordinateLimit, chunkAddress, chunkEdge, parseChunkAddress } from './chunk-grid.ts';
import { createChunkPatchPublisher, prepareInitialChunkSnapshot } from './chunk-patch.ts';

interface StructureLayer {
  readonly worldRevision: number;
  readonly ops: readonly StoredCellFill[];
  readonly touchedChunks: readonly ChunkKey[];
}

const emptyKeys: readonly ChunkKey[] = Object.freeze([]);
const unchanged: PreparedStructureLayer = Object.freeze({
  ok: true, snapshot: null, changedChunkKeys: emptyKeys, surfaceKeys: emptyKeys,
});
const axes = [0, 1, 2] as const;
const faceOffsets = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]] as const;

type SnapshotPreparation = { readonly ok: true; readonly snapshot: ChunkPatchSnapshot } | WorldStoreFailure;

function snapshot(layer: StructureLayer): SnapshotPreparation {
  const { ops, worldRevision, touchedChunks } = layer;
  const allowedMaterials = new Set<MaterialId>();
  for (const op of ops) if (op.materialId !== null) allowedMaterials.add(op.materialId);
  if (ops.length === 0) {
    return { ok: true, snapshot: createChunkPatchPublisher({ worldRevision, allowedMaterials }).snapshot() };
  }
  const baseRevision = Math.max(0, worldRevision - 1);
  const patch = { ops, touchedChunks, touchedEntities: [], dependencies: { worldRevision: baseRevision } };
  if (worldRevision === 0) {
    const prepared = prepareInitialChunkSnapshot(patch, allowedMaterials);
    return prepared.ok ? prepared : { ok: false, reason: prepared.code, message: prepared.message };
  }
  const publisher = createChunkPatchPublisher({ worldRevision: baseRevision, allowedMaterials });
  const prepared = publisher.prepare(patch);
  if (!prepared.ok) return { ok: false, reason: prepared.code, message: prepared.message };
  const inspected = publisher.inspectPrepared(prepared.prepared);
  if (!inspected.ok) return { ok: false, reason: inspected.code, message: inspected.message };
  publisher.cancel(prepared.prepared);
  return inspected;
}

function sameOps(left: readonly StoredCellFill[], right: readonly StoredCellFill[]): boolean {
  return left.length === right.length && left.every((before, index) => {
    const after = right[index]!;
    return before.materialId === after.materialId && axes.every(axis =>
      before.aabb.min[axis] === after.aabb.min[axis] && before.aabb.max[axis] === after.aabb.max[axis]);
  });
}

function sameCells(left: ChunkRecord | undefined, right: ChunkRecord | undefined): boolean {
  if (!left || !right) return left === right;
  for (let index = 0; index < left.cells.length; index++) {
    if (left.palette[left.cells[index]! - 1] !== right.palette[right.cells[index]! - 1]) return false;
  }
  return true;
}

function affectedSurfaces(changed: readonly ChunkKey[], occupied: ReadonlySet<ChunkKey>): readonly ChunkKey[] {
  const limit = cellCoordinateLimit / chunkEdge;
  const keys = new Set(changed);
  for (const key of changed) {
    const center = parseChunkAddress(key)!;
    for (const [dx, dy, dz] of faceOffsets) {
      const x = center.x + dx;
      const y = center.y + dy;
      const z = center.z + dz;
      if (x < -limit || x >= limit || y < -limit || y >= limit || z < -limit || z >= limit) continue;
      const neighbor = chunkAddress(x, y, z).key;
      if (occupied.has(neighbor)) keys.add(neighbor);
    }
  }
  return Object.freeze([...keys].sort());
}

export function prepareStructureLayer(next: StructureLayer, before?: StructureLayer): PreparedStructureLayer {
  if (before && next.worldRevision < before.worldRevision) {
    return { ok: false, reason: 'CONFLICT', message: '结构层候选的世界版本早于当前版本。' };
  }
  if (sameOps(before?.ops ?? [], next.ops)) return unchanged;
  const target = snapshot(next);
  if (!target.ok) return target;
  const previous = before?.ops.length ? snapshot(before) : undefined;
  if (previous && !previous.ok) return previous;

  const oldSnapshot = previous?.snapshot;
  const nextKeys = target.snapshot.chunkKeys();
  const occupied = new Set([...(oldSnapshot?.chunkKeys() ?? []), ...nextKeys]);
  const changed = oldSnapshot
    ? [...occupied].filter(key => !sameCells(oldSnapshot.readChunk(key), target.snapshot.readChunk(key))).sort()
    : nextKeys;
  if (changed.length === 0) return unchanged;
  if (before && next.worldRevision === before.worldRevision) {
    return { ok: false, reason: 'CONFLICT', message: '变更的结构层需要新的世界版本。' };
  }
  return Object.freeze({
    ok: true, snapshot: target.snapshot,
    changedChunkKeys: Object.freeze(changed), surfaceKeys: affectedSurfaces(changed, occupied),
  });
}
