import type { Aabb, CellCoord, MaterialDef, PartDef, PartId, Vec3 } from '../../contracts/world.ts';

const axisBits = 16;
const axisWidth = 2 ** axisBits;
const axisMask = axisWidth - 1;
const gridMin = -axisWidth / 2;
const gridMax = gridMin + axisWidth - 1;
const zStride = axisWidth * axisWidth;
const maxAssemblyCells = 8_192;

export interface AssemblyPart {
  readonly definition: Pick<PartDef, 'partId' | 'occupancy' | 'semanticClass'>;
  /** A resolved, uniform material for the occupied cells of this part. */
  readonly material: Pick<MaterialDef, 'id' | 'density' | 'semanticClass'>;
  /** The local grid vertex placed at this assembly grid vertex. */
  readonly origin: CellCoord;
  /** Each output axis selects local ±X (1), ±Y (2), or ±Z (3). Only proper rotations are accepted. */
  readonly orientation: Vec3;
}

type PartIssue = 'INVALID_PART' | 'DUPLICATE_PART' | 'INVALID_ORIGIN' | 'INVALID_ORIENTATION' |
  'INVALID_OCCUPANCY' | 'INVALID_MATERIAL' | 'OUTSIDE_GRID' | 'MASS_OUT_OF_RANGE';

export type AssemblyResult =
  | { readonly ok: true; readonly partIds: readonly PartId[]; readonly occupiedCells: number;
    readonly boundsInCells: Aabb; readonly cellSizeMeters: number;
    readonly massKg: number; readonly centerOfMassMeters: Vec3 }
  | { readonly ok: false; readonly code: 'EMPTY_ASSEMBLY' | 'CELL_LIMIT' | 'INVALID_GRID' }
  | { readonly ok: false; readonly code: PartIssue; readonly partId: PartId }
  | { readonly ok: false; readonly code: 'OVERLAP'; readonly cell: CellCoord;
    readonly partId: PartId; readonly otherPartId: PartId }
  | { readonly ok: false; readonly code: 'DISCONNECTED'; readonly unreachablePartIds: readonly PartId[] };

function isGridAxis(value: number): boolean {
  return Number.isInteger(value) && value >= gridMin && value <= gridMax;
}

function isGridCoordinate(value: Vec3 | undefined): value is Vec3 {
  return value?.length === 3 && isGridAxis(value[0]) && isGridAxis(value[1]) && isGridAxis(value[2]);
}

function isProperRotation(orientation: Vec3): boolean {
  if (orientation.length !== 3) return false;
  const [x, y, z] = orientation;
  const a = Math.abs(x);
  const b = Math.abs(y);
  const c = Math.abs(z);
  if (!Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(c) ||
      a < 1 || b < 1 || c < 1 || a > 3 || b > 3 || c > 3 || a === b || b === c || a === c) return false;
  return (a - b) * (a - c) * (b - c) * x * y * z < 0;
}

function cellKey(x: number, y: number, z: number): number {
  return (z - gridMin) * zStride + (y - gridMin) * axisWidth + x - gridMin;
}

function cellSlot(keys: Float64Array, key: number): number {
  const mask = keys.length - 1;
  // Mix both halves of the exact 48-bit cell key before probing the fixed-capacity table.
  let hash = (key | 0) ^ Math.imul(Math.floor(key / zStride), 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  let slot = (hash ^ (hash >>> 16)) & mask;
  const storedKey = key + 1;
  while (keys[slot] !== 0 && keys[slot] !== storedKey) slot = (slot + 1) & mask;
  return slot;
}

function findRoot(parents: Int32Array, part: number): number {
  while (parents[part] !== part) {
    parents[part] = parents[parents[part]];
    part = parents[part];
  }
  return part;
}

function connect(parents: Int32Array, part: number, other: number): void {
  if (other < 0 || part === other) return;
  const from = findRoot(parents, part);
  const to = findRoot(parents, other);
  if (from !== to) parents[Math.max(from, to)] = Math.min(from, to);
}

/** Read-only preflight for an edited assembly. Run on demand, outside fixed-step and render loops. */
export function validateAssembly(parts: readonly AssemblyPart[], cellSizeMeters: number): AssemblyResult {
  if (parts.length === 0) return { ok: false, code: 'EMPTY_ASSEMBLY' };
  if (parts.length > maxAssemblyCells) return { ok: false, code: 'CELL_LIMIT' };
  const cellVolume = cellSizeMeters ** 3;
  if (!Number.isFinite(cellVolume) || cellVolume <= 0) return { ok: false, code: 'INVALID_GRID' };

  const sorted = [...parts].sort((left, right) => {
    const a = left.definition.partId;
    const b = right.definition.partId;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const partIds = sorted.map(({ definition }) => definition.partId);
  let cellCount = 0;
  for (let index = 0; index < sorted.length; index++) {
    const { definition, material, origin, orientation } = sorted[index];
    const partId = definition.partId;
    if (partId === partIds[index + 1]) return { ok: false, code: 'DUPLICATE_PART', partId };
    if (!partId.trim() || !definition.semanticClass.trim()) return { ok: false, code: 'INVALID_PART', partId };
    if (!isGridCoordinate(origin)) return { ok: false, code: 'INVALID_ORIGIN', partId };
    if (!isProperRotation(orientation)) return { ok: false, code: 'INVALID_ORIENTATION', partId };
    if (!definition.occupancy || definition.occupancy.cellSizeMeters !== cellSizeMeters ||
        definition.occupancy.cells.length === 0) return { ok: false, code: 'INVALID_OCCUPANCY', partId };
    if (!material.id.trim() || !material.semanticClass.trim() || !Number.isFinite(material.density) ||
        material.density <= 0) return { ok: false, code: 'INVALID_MATERIAL', partId };
    cellCount += definition.occupancy.cells.length;
    if (cellCount > maxAssemblyCells) return { ok: false, code: 'CELL_LIMIT' };
  }

  // At most half full. Zero denotes an empty slot in both arrays.
  const capacity = 2 ** (Math.ceil(Math.log2(cellCount)) + 1);
  const keys = new Float64Array(capacity);
  const owners = new Uint16Array(capacity);
  const min = [gridMax, gridMax, gridMax];
  const max = [gridMin, gridMin, gridMin];
  const center = [0, 0, 0];
  let combinedMass = 0;
  for (let index = 0; index < sorted.length; index++) {
    const { definition, material, origin, orientation } = sorted[index];
    const { cells } = definition.occupancy!;
    const partId = definition.partId;
    const [axisX, axisY, axisZ] = orientation;
    const localX = Math.abs(axisX) - 1;
    const localY = Math.abs(axisY) - 1;
    const localZ = Math.abs(axisZ) - 1;
    const signX = Math.sign(axisX);
    const signY = Math.sign(axisY);
    const signZ = Math.sign(axisZ);
    // A negative axis sends the local interval at i to the interval at -i-1.
    const baseX = origin[0] + (signX - 1) / 2;
    const baseY = origin[1] + (signY - 1) / 2;
    const baseZ = origin[2] + (signZ - 1) / 2;
    const sum = [0, 0, 0];
    let outsideGrid = false;
    let overlapKey = Infinity;
    let overlappingPart = index;
    for (const cell of cells) {
      if (!isGridCoordinate(cell)) return { ok: false, code: 'INVALID_OCCUPANCY', partId };
      const x = baseX + signX * cell[localX];
      const y = baseY + signY * cell[localY];
      const z = baseZ + signZ * cell[localZ];
      if (!isGridAxis(x) || !isGridAxis(y) || !isGridAxis(z)) {
        outsideGrid = true;
        continue;
      }
      const key = cellKey(x, y, z);
      const slot = cellSlot(keys, key);
      const owner = owners[slot];
      if (owner === 0) {
        keys[slot] = key + 1;
        owners[slot] = index + 1;
      } else if (key < overlapKey) {
        overlapKey = key;
        overlappingPart = owner - 1;
      }
      min[0] = Math.min(min[0], x);
      min[1] = Math.min(min[1], y);
      min[2] = Math.min(min[2], z);
      max[0] = Math.max(max[0], x);
      max[1] = Math.max(max[1], y);
      max[2] = Math.max(max[2], z);
      sum[0] += 2 * x + 1;
      sum[1] += 2 * y + 1;
      sum[2] += 2 * z + 1;
    }
    if (outsideGrid) return { ok: false, code: 'OUTSIDE_GRID', partId };
    if (overlapKey < Infinity) {
      const cell: CellCoord = [gridMin + overlapKey % axisWidth,
        gridMin + Math.floor(overlapKey / axisWidth) % axisWidth, gridMin + Math.floor(overlapKey / zStride)];
      return { ok: false, code: 'OVERLAP', cell, partId, otherPartId: partIds[overlappingPart] };
    }

    const partMass = material.density * cellVolume * cells.length;
    combinedMass += partMass;
    if (partMass <= 0 || !Number.isFinite(combinedMass)) return { ok: false, code: 'MASS_OUT_OF_RANGE', partId };
    // Exact integer moments within each part; merge their centers in stable part ID order.
    const weight = partMass / combinedMass;
    for (let axis = 0; axis < 3; axis++) center[axis] += (sum[axis] / (2 * cells.length) - center[axis]) * weight;
  }

  // Rigid parts are graph nodes. Visit shared faces once, guarding against key wrap at each axis edge.
  const parents = new Int32Array(sorted.length);
  for (let index = 0; index < parents.length; index++) parents[index] = index;
  for (let slot = 0; slot < capacity; slot++) {
    const key = keys[slot] - 1;
    if (key < 0) continue;
    const part = owners[slot] - 1;
    const packedXY = key | 0;
    if ((packedXY & axisMask) !== axisMask) connect(parents, part, owners[cellSlot(keys, key + 1)] - 1);
    if ((packedXY >>> axisBits) !== axisMask) {
      connect(parents, part, owners[cellSlot(keys, key + axisWidth)] - 1);
    }
    if (key < zStride * (axisWidth - 1)) connect(parents, part, owners[cellSlot(keys, key + zStride)] - 1);
  }
  const unreachablePartIds = partIds.filter((_, index) => findRoot(parents, index) !== 0);
  if (unreachablePartIds.length > 0) return { ok: false, code: 'DISCONNECTED', unreachablePartIds };

  return {
    ok: true, partIds, occupiedCells: cellCount, cellSizeMeters, massKg: combinedMass,
    boundsInCells: { min: [min[0], min[1], min[2]], max: [max[0] + 1, max[1] + 1, max[2] + 1] },
    centerOfMassMeters: [center[0] * cellSizeMeters, center[1] * cellSizeMeters, center[2] * cellSizeMeters],
  };
}
