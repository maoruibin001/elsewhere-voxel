import type { ChunkKey } from '../../contracts/world.ts';

export const chunkEdge = 32;
export const chunkArea = chunkEdge * chunkEdge;
export const chunkVolume = chunkArea * chunkEdge;
export const cellMeters = 0.25;
const chunkLimit = 32_768 / chunkEdge;

export function isChunkCoordinate(value: number): boolean {
  return Number.isInteger(value) && value >= -chunkLimit && value < chunkLimit;
}

export function chunkCoordinates(key: ChunkKey): readonly [number, number, number] {
  const [x, y, z, extra] = key.split(',').map(Number);
  if (extra !== undefined || ![x, y, z].every(isChunkCoordinate)
      || key !== `${x},${y},${z}`) {
    throw new RangeError('Invalid voxel chunk key ' + key);
  }
  return [x, y, z];
}

/** Each axis uses its negative neighbour first, then its positive neighbour. */
export function chunkNeighborKeys([x, y, z]: ReturnType<typeof chunkCoordinates>): readonly [
  ChunkKey, ChunkKey, ChunkKey, ChunkKey, ChunkKey, ChunkKey,
] {
  return [`${x - 1},${y},${z}`, `${x + 1},${y},${z}`, `${x},${y - 1},${z}`, `${x},${y + 1},${z}`, `${x},${y},${z - 1}`, `${x},${y},${z + 1}`];
}
