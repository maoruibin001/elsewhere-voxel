import type { WorldPatch } from '../../contracts/command.ts';
import type { ChunkPatchFailure } from '../../contracts/services/chunk-patch.ts';
import type { Aabb, ChunkKey, MaterialId, Vec3 } from '../../contracts/world.ts';
import { cellCoordinateLimit, chunkAddress, chunkEdge, localBox, parseChunkAddress, type ChunkAddress } from './chunk-grid.ts';

const boxLimit = 256;
const chunkLimit = 256;
const writeLimit = 1_048_576;

export class ChunkPatchRejected extends Error {
  readonly code: ChunkPatchFailure['code'];

  constructor(code: ChunkPatchFailure['code'], message: string) {
    super(message);
    this.code = code;
  }
}

export function isRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isMaterialId(value: unknown): value is MaterialId {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

function isCorner(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 &&
    Number.isInteger(value[0]) && Math.abs(value[0]) <= cellCoordinateLimit &&
    Number.isInteger(value[1]) && Math.abs(value[1]) <= cellCoordinateLimit &&
    Number.isInteger(value[2]) && Math.abs(value[2]) <= cellCoordinateLimit;
}

function invalid(message: string): never {
  throw new ChunkPatchRejected('INVALID_INPUT', message);
}

function limit(message: string): never {
  throw new ChunkPatchRejected('RESOURCE_LIMIT', message);
}

export interface ChunkLocalFill {
  readonly bounds: Aabb;
  readonly materialId: MaterialId | null;
}

interface ChunkFillPlan {
  readonly address: ChunkAddress;
  readonly fills: ChunkLocalFill[];
}

export function planChunkFills(patch: WorldPatch, worldRevision: number,
  allowedMaterials: ReadonlySet<MaterialId>): readonly ChunkFillPlan[] {
  if (!patch || !Array.isArray(patch.ops) || patch.ops.length === 0 || !Array.isArray(patch.touchedChunks) ||
      !Array.isArray(patch.touchedEntities) || patch.touchedEntities.length !== 0 ||
      !patch.dependencies || !isRevision(patch.dependencies.worldRevision) ||
      patch.dependencies.entityRevision !== undefined || patch.dependencies.selectionToken !== undefined) {
    invalid('Expected a chunk-only patch with fill operations and an observed world revision');
  }
  if (patch.dependencies.worldRevision !== worldRevision) {
    throw new ChunkPatchRejected('CONFLICT', 'The patch world revision is stale');
  }
  if (worldRevision === Number.MAX_SAFE_INTEGER) limit('World revision is exhausted');
  if (patch.ops.length > boxLimit || patch.touchedChunks.length > chunkLimit) limit('Too many fill boxes or touched chunks');

  const roster = new Set<ChunkKey>();
  for (const key of patch.touchedChunks) {
    const address = typeof key === 'string' ? parseChunkAddress(key) : undefined;
    if (!address || roster.has(address.key)) {
      invalid('The touched chunk roster contains a malformed or duplicate key');
    }
    roster.add(address.key);
  }

  const plans = new Map<ChunkKey, ChunkFillPlan>();
  let writes = 0;
  for (const op of patch.ops) {
    if (!op || op.type !== 'fillBox') invalid('Only fillBox operations are supported');
    const { aabb, materialId } = op;
    if (!aabb || !isCorner(aabb.min) || !isCorner(aabb.max)) invalid('Fill bounds must use supported integer cell coordinates');
    if (materialId !== null && (!isMaterialId(materialId) || !allowedMaterials.has(materialId))) {
      invalid('The fill material is missing from the active catalog');
    }

    const { min, max } = aabb;
    const width = max[0] - min[0];
    const height = max[1] - min[1];
    const depth = max[2] - min[2];
    if (width <= 0 || height <= 0 || depth <= 0) invalid('Fill bounds must have a positive, half-open extent');
    writes += width * height * depth;
    if (writes > writeLimit) limit('The patch exceeds the cell write limit');

    const lowX = Math.floor(min[0] / chunkEdge);
    const lowY = Math.floor(min[1] / chunkEdge);
    const lowZ = Math.floor(min[2] / chunkEdge);
    const highX = Math.floor((max[0] - 1) / chunkEdge);
    const highY = Math.floor((max[1] - 1) / chunkEdge);
    const highZ = Math.floor((max[2] - 1) / chunkEdge);
    if ((highX - lowX + 1) * (highY - lowY + 1) * (highZ - lowZ + 1) > chunkLimit) {
      limit('A fill box spans too many chunks');
    }
    for (let x = lowX; x <= highX; x++) {
      for (let y = lowY; y <= highY; y++) {
        for (let z = lowZ; z <= highZ; z++) {
          const address = chunkAddress(x, y, z);
          let plan = plans.get(address.key);
          if (!plan) {
            if (plans.size === chunkLimit) limit('The patch spans too many chunks');
            plan = { address, fills: [] };
            plans.set(address.key, plan);
          }
          plan.fills.push({ bounds: localBox(aabb, address), materialId });
        }
      }
    }
  }

  if (plans.size !== roster.size || [...plans.keys()].some(key => !roster.has(key))) {
    invalid('The touched chunk roster must exactly match the fill bounds');
  }

  const revisions = patch.dependencies.chunkRevision;
  if (revisions !== undefined) {
    if (!revisions || typeof revisions !== 'object' || Array.isArray(revisions)) invalid('Invalid chunk revision preconditions');
    const keys = Object.keys(revisions);
    if (keys.length > chunkLimit || keys.some(key => !roster.has(key as ChunkKey) || !isRevision(revisions[key as ChunkKey]))) {
      invalid('Chunk revision preconditions must identify touched chunks and use integer revisions');
    }
  }

  return [...plans.values()].sort((left, right) => left.address.key < right.address.key ? -1 : 1);
}
