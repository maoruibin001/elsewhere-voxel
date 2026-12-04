import type { Aabb, ChunkKey, Vec3 } from '../../contracts/world.ts';

export const cellSizeMeters = 0.25;
export const chunkEdge = 32;
export const chunkArea = chunkEdge ** 2;
export const chunkVolume = chunkEdge ** 3;
export const cellCoordinateLimit = 32_768;

export interface ChunkAddress {
  readonly key: ChunkKey;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function chunkAddress(x: number, y: number, z: number): ChunkAddress {
  return { key: `${x},${y},${z}`, x, y, z };
}

export function parseChunkAddress(key: string): ChunkAddress | undefined {
  const axes = key.split(',').map(Number);
  const [x, y, z] = axes;
  const limit = cellCoordinateLimit / chunkEdge;
  if (axes.length !== 3 || !axes.every(axis => Number.isInteger(axis) && axis >= -limit && axis < limit)) {
    return undefined;
  }
  const address = chunkAddress(x!, y!, z!);
  return address.key === key ? address : undefined;
}

export function localBox({ min, max }: Aabb, { x, y, z }: ChunkAddress): Aabb {
  const offset: Vec3 = [x * chunkEdge, y * chunkEdge, z * chunkEdge];
  return {
    min: [Math.max(0, min[0] - offset[0]), Math.max(0, min[1] - offset[1]), Math.max(0, min[2] - offset[2])],
    max: [Math.min(chunkEdge, max[0] - offset[0]), Math.min(chunkEdge, max[1] - offset[1]), Math.min(chunkEdge, max[2] - offset[2])],
  };
}
