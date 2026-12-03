import type { ChunkCells, ChunkDiff, ChunkRuns } from '../contracts/command.ts';
import type { ChunkPatchSnapshot } from '../contracts/services/chunk-patch.ts';
import type { ChunkKey, ChunkRecord, Vec3 } from '../contracts/world.ts';
import type { WorkerPool } from '../contracts/workers.ts';
import { mergeChunkOccupancy } from './internal/chunk-collision.ts';
import { meshChunkFaces, type ChunkSurfaceGeometry } from './internal/chunk-faces.ts';
import { cellMeters, chunkCoordinates, chunkEdge, chunkNeighborKeys, chunkVolume, isChunkCoordinate } from './internal/chunk-grid.ts';
import type { ChunkSurfaceOwners } from './internal/chunk-surface-owners.ts';

type SurfaceChunk = Pick<ChunkRecord, 'key' | 'revision'> & (ChunkCells | ChunkRuns);
type Neighbor = SurfaceChunk | undefined;

export interface ChunkSurfaceInput {
  readonly key: ChunkKey;
  readonly worldRevision: number;
  /** Missing center is an absent or cleared chunk. A compressed record represents the full chunk. */
  readonly center: SurfaceChunk | undefined;
  /** Explicit neighbours from the same snapshot, in -X, +X, -Y, +Y, -Z, +Z order. */
  readonly neighbors: readonly [Neighbor, Neighbor, Neighbor, Neighbor, Neighbor, Neighbor];
  /** Detached provenance for the center only. Neighbor labels never affect face occlusion. */
  readonly ownership?: ChunkSurfaceOwners;
}

export interface ChunkSurfaceCandidate {
  readonly key: ChunkKey;
  readonly worldRevision: number;
  /** Apply this translation to both the mesh and the voxel collider. */
  readonly originMeters: Vec3;
  readonly voxelSize: Vec3;
  /** Center first, followed by six face neighbours. null records explicit air outside a loaded chunk. */
  readonly dependencies: readonly { readonly key: ChunkKey; readonly revision: number | null }[];
  readonly geometry: ChunkSurfaceGeometry | null;
  /** Packed local integer [minX,minY,minZ,maxX,maxY,maxZ), six values per box. */
  readonly collisionRegions: Int32Array<ArrayBuffer>;
}

function readCells(record: SurfaceChunk, key: ChunkKey, worldRevision: number) {
  const { palette, revision } = record;
  if (record.key !== key || !Number.isSafeInteger(revision) || revision < 0 || revision > worldRevision ||
      !Array.isArray(palette) || palette.length > chunkVolume ||
      new Set(palette).size !== palette.length) {
    throw new RangeError('Invalid voxel chunk snapshot ' + key);
  }
  for (const material of palette) {
    if (typeof material !== 'string' || material.length === 0 || material.length > 128) {
      throw new RangeError('Invalid material ID in voxel chunk ' + key);
    }
  }

  let occupied = 0;
  if ('cells' in record) {
    const { cells } = record;
    if (!(cells instanceof Uint8Array || cells instanceof Uint16Array) || cells.length !== chunkVolume ||
        (cells instanceof Uint8Array && palette.length > 255)) {
      throw new RangeError('Invalid dense voxel chunk ' + key);
    }
    for (const material of cells) {
      if (material > palette.length) throw new RangeError('Voxel palette index out of range in ' + key);
      if (material !== 0) occupied++;
    }
    return { cells, occupied, palette };
  }

  const { runs } = record;
  if (!(runs instanceof Uint32Array) || runs.length % 2 !== 0 || runs.length > chunkVolume * 2) {
    throw new RangeError('Invalid voxel run buffer ' + key);
  }
  const cells = palette.length > 255 ? new Uint16Array(chunkVolume) : new Uint8Array(chunkVolume);
  let offset = 0;
  for (let run = 0; run < runs.length; run += 2) {
    const length = runs[run]!;
    const material = runs[run + 1]!;
    if (length === 0 || material > palette.length || length > chunkVolume - offset) {
      throw new RangeError('Voxel run exceeds chunk or palette in ' + key);
    }
    if (material !== 0) {
      cells.fill(material, offset, offset + length);
      occupied += length;
    }
    offset += length;
  }
  if (offset !== chunkVolume) throw new RangeError('Voxel runs must describe all cells in ' + key);
  return { cells, occupied, palette };
}

/** Copy only the required records from C's immutable snapshot. */
export function readChunkSurfaceInput(snapshot: ChunkPatchSnapshot, key: ChunkKey): ChunkSurfaceInput {
  const [nx, px, ny, py, nz, pz] = chunkNeighborKeys(chunkCoordinates(key));
  return {
    key, worldRevision: snapshot.worldRevision, center: snapshot.readChunk(key),
    neighbors: [snapshot.readChunk(nx), snapshot.readChunk(px), snapshot.readChunk(ny), snapshot.readChunk(py),
      snapshot.readChunk(nz), snapshot.readChunk(pz)],
  };
}

/** Given only a changed key, invalidate all its faces. Known diff bounds narrow that set. */
export function dirtyChunkSurfaceKeys(changes: readonly (ChunkKey | Pick<ChunkDiff, 'key' | 'bounds'>)[]): readonly ChunkKey[] {
  const dirty = new Set<ChunkKey>();
  for (const change of changes) {
    const key = typeof change === 'string' ? change : change.key;
    const bounds = typeof change === 'string' ? undefined : change.bounds;
    const coordinates = chunkCoordinates(key);
    const adjacent = chunkNeighborKeys(coordinates);
    dirty.add(key);
    for (let axis = 0; axis < 3; axis++) {
      if ((!bounds || bounds.min[axis] === 0) && isChunkCoordinate(coordinates[axis]! - 1)) dirty.add(adjacent[axis * 2]!);
      if ((!bounds || bounds.max[axis] === chunkEdge) && isChunkCoordinate(coordinates[axis]! + 1)) dirty.add(adjacent[axis * 2 + 1]!);
    }
  }
  return [...dirty].sort();
}

/** CPU-only mesh and collision preparation. Use a Worker for interactive edits. */
export function prepareChunkSurface({ key, worldRevision, center, neighbors, ownership }: ChunkSurfaceInput): ChunkSurfaceCandidate {
  if (!Number.isSafeInteger(worldRevision) || worldRevision < 0 || !Array.isArray(neighbors) || neighbors.length !== 6) {
    throw new RangeError('Chunk surfaces require a world revision and six explicit neighbours');
  }
  const coordinates = chunkCoordinates(key);
  const adjacent = chunkNeighborKeys(coordinates);
  const core = center && readCells(center, key, worldRevision);
  if (ownership && !core?.occupied) throw new RangeError('Cannot bind owners to an empty chunk surface');
  const surrounding = adjacent.map((neighborKey, index) => {
    const record: Neighbor = neighbors[index];
    return record && readCells(record, neighborKey, worldRevision).cells;
  });
  const edgeMeters = chunkEdge * cellMeters;
  const dependencies = [
    { key, revision: center?.revision ?? null },
    ...adjacent.map((neighborKey, index) => ({ key: neighborKey, revision: neighbors[index]?.revision ?? null })),
  ];
  return {
    key, worldRevision,
    originMeters: [coordinates[0] * edgeMeters, coordinates[1] * edgeMeters, coordinates[2] * edgeMeters],
    voxelSize: [cellMeters, cellMeters, cellMeters],
    dependencies,
    geometry: core?.occupied ? meshChunkFaces(core.cells, surrounding, core.palette, ownership) : null,
    collisionRegions: core?.occupied ? mergeChunkOccupancy(core.cells, core.occupied) : new Int32Array(0),
  };
}

/** Transfer only snapshot-owned copies to the kernel worker pool. */
export function prepareChunkSurfaceInWorker(pool: WorkerPool, snapshot: ChunkPatchSnapshot, key: ChunkKey) {
  const payload = readChunkSurfaceInput(snapshot, key);
  const transfer = new Set<ArrayBuffer>();
  for (const record of [payload.center, ...payload.neighbors]) {
    if (record && 'cells' in record && record.cells.buffer instanceof ArrayBuffer) transfer.add(record.cells.buffer);
  }
  return pool.submit<ChunkSurfaceInput, ChunkSurfaceCandidate>({
    script: new URL('/src/render/internal/chunk-surface-worker.js', import.meta.url), payload, transfer: [...transfer],
  });
}
