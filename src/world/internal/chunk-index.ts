import type { ChunkKey, ChunkRecord } from '../../contracts/world.ts';
import type { ChunkAddress } from './chunk-grid.ts';

type ZIndex = ReadonlyMap<number, ChunkRecord>;
type YIndex = ReadonlyMap<number, ZIndex>;
export type ChunkIndex = ReadonlyMap<number, YIndex>;

export interface ChunkChange {
  readonly address: ChunkAddress;
  readonly next: ChunkRecord | undefined;
}

/** @hot */
export function lookupChunk(index: ChunkIndex, address: ChunkAddress): ChunkRecord | undefined {
  return index.get(address.x)?.get(address.y)?.get(address.z);
}

export function chunkKeys(index: ChunkIndex): readonly ChunkKey[] {
  const keys: ChunkKey[] = [];
  for (const yEntries of index.values()) {
    for (const zEntries of yEntries.values()) {
      for (const record of zEntries.values()) keys.push(record.key);
    }
  }
  return Object.freeze(keys.sort());
}

/** Copy only the root and paths containing changed chunks. All records on the old paths remain intact. */
export function updateChunks(index: ChunkIndex, changes: readonly ChunkChange[]): ChunkIndex {
  if (changes.length === 0) return index;
  const updated = new Map<number, Map<number, Map<number, ChunkRecord>>>();
  for (const { address: { x, y, z }, next } of changes) {
    let editedX = updated.get(x);
    if (!editedX) {
      editedX = new Map();
      updated.set(x, editedX);
    }
    let editedY = editedX.get(y);
    if (!editedY) {
      editedY = new Map(index.get(x)?.get(y));
      editedX.set(y, editedY);
    }
    if (next) editedY.set(z, next);
    else editedY.delete(z);
  }

  const next = new Map(index);
  for (const [x, branches] of updated) {
    const editedX = new Map(index.get(x));
    for (const [y, editedY] of branches) {
      if (editedY.size > 0) editedX.set(y, editedY);
      else editedX.delete(y);
    }
    if (editedX.size > 0) next.set(x, editedX);
    else next.delete(x);
  }
  return next;
}
