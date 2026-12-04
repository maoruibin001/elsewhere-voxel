import type { ChunkDiff } from '../../contracts/command.ts';
import type { Aabb, ChunkRecord, MaterialId, Vec3 } from '../../contracts/world.ts';
import { chunkArea, chunkEdge, chunkVolume } from './chunk-grid.ts';
import type { ChunkChange } from './chunk-index.ts';
import type { ChunkLocalFill } from './chunk-preflight.ts';

type Cells = ChunkRecord['cells'];
type ChunkEdit = ChunkChange & { readonly diff: ChunkDiff };

function writeFills(previous: ChunkRecord | undefined, fills: readonly ChunkLocalFill[]): {
  readonly cells: Cells;
  readonly palette: MaterialId[];
} {
  let cells = previous?.cells.slice() ?? new Uint8Array(chunkVolume);
  const palette = previous ? [...previous.palette] : [];
  for (const { bounds: { min, max }, materialId } of fills) {
    let index = 0;
    if (materialId !== null) {
      index = palette.indexOf(materialId) + 1;
      if (index === 0) index = palette.push(materialId);
      if (index > 255 && cells instanceof Uint8Array) cells = new Uint16Array(cells);
    }

    for (let z = min[2]; z < max[2]; z++) {
      for (let y = min[1]; y < max[1]; y++) {
        const row = z * chunkArea + y * chunkEdge;
        cells.fill(index, row + min[0], row + max[0]);
      }
    }
  }
  return { cells, palette };
}

/** Draft indices retain the prior palette prefix, so equal indices mean equal materials. */
function dirtyCells(cells: Cells, before: Cells | undefined): { readonly bounds: Aabb; readonly occupied: boolean } | undefined {
  const min: [number, number, number] = [chunkEdge, chunkEdge, chunkEdge];
  const max: [number, number, number] = [0, 0, 0];
  let occupied = false;
  let index = 0;
  for (let z = 0; z < chunkEdge; z++) {
    for (let y = 0; y < chunkEdge; y++) {
      for (let x = 0; x < chunkEdge; x++, index++) {
        const after = cells[index]!;
        occupied ||= after !== 0;
        if (after === (before?.[index] ?? 0)) continue;
        min[0] = Math.min(min[0], x);
        min[1] = Math.min(min[1], y);
        min[2] = Math.min(min[2], z);
        max[0] = Math.max(max[0], x + 1);
        max[1] = Math.max(max[1], y + 1);
        max[2] = Math.max(max[2], z + 1);
      }
    }
  }
  if (max[0] === 0) return undefined;
  return { bounds: Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) }), occupied };
}

/** Prevent unused prior palette entries from exhausting the chunk's material indices. */
function compactPalette(cells: Cells, palette: MaterialId[]): { readonly cells: Cells; readonly palette: readonly MaterialId[] } {
  if (palette.length <= chunkVolume) return { cells, palette: Object.freeze(palette) };
  const indexMap = new Uint16Array(palette.length + 1);
  const compact: MaterialId[] = [];
  for (const index of cells) {
    if (index !== 0 && indexMap[index] === 0) indexMap[index] = compact.push(palette[index - 1]!);
  }
  const remapped = compact.length <= 255 ? new Uint8Array(cells.length) : new Uint16Array(cells.length);
  for (let index = 0; index < cells.length; index++) remapped[index] = indexMap[cells[index]!]!;
  return { cells: remapped, palette: Object.freeze(compact) };
}

function dirtyBoxCells(cells: Cells, min: Vec3, max: Vec3): Cells {
  const width = max[0] - min[0];
  const length = width * (max[1] - min[1]) * (max[2] - min[2]);
  const boxed = cells instanceof Uint8Array ? new Uint8Array(length) : new Uint16Array(length);
  let dest = 0;
  for (let z = min[2]; z < max[2]; z++) {
    for (let y = min[1]; y < max[1]; y++) {
      const start = z * chunkArea + y * chunkEdge + min[0];
      boxed.set(cells.subarray(start, start + width), dest);
      dest += width;
    }
  }
  return boxed;
}

function encodeRuns(cells: Cells): Uint32Array | undefined {
  const maxRuns = Math.floor(cells.byteLength / (2 * Uint32Array.BYTES_PER_ELEMENT));
  let runs = 1;
  if (runs > maxRuns) return undefined;
  for (let index = 1; index < cells.length; index++) {
    if (cells[index] !== cells[index - 1] && ++runs > maxRuns) return undefined;
  }
  const encoded = new Uint32Array(runs * 2);
  let start = 0;
  let dest = 0;
  for (let index = 1; index <= cells.length; index++) {
    if (index < cells.length && cells[index] === cells[start]) continue;
    encoded[dest++] = index - start;
    encoded[dest++] = cells[start]!;
    start = index;
  }
  return encoded;
}

export function fillChunk(address: ChunkChange['address'], previous: ChunkRecord | undefined,
  fills: readonly ChunkLocalFill[], revision: number): ChunkEdit | undefined {
  const draft = writeFills(previous, fills);
  const dirty = dirtyCells(draft.cells, previous?.cells);
  if (!dirty) return undefined;
  const { key } = address;
  const base = { key, bounds: dirty.bounds, previousRevision: previous?.revision ?? null };
  if (!dirty.occupied) {
    return { address, next: undefined, diff: Object.freeze({ ...base, revision: null, encoding: 'removed' }) };
  }

  const { cells, palette } = compactPalette(draft.cells, draft.palette);
  const next: ChunkRecord = Object.freeze({ key, revision, palette, cells });
  const boxed = dirtyBoxCells(cells, dirty.bounds.min, dirty.bounds.max);
  const runs = encodeRuns(boxed);
  const diff: ChunkDiff = runs
    ? Object.freeze({ ...base, revision, encoding: 'runs', palette, runs })
    : Object.freeze({ ...base, revision, encoding: 'cells', palette, cells: boxed });
  return { address, next, diff };
}

export function fillInitialChunk(address: ChunkChange['address'], fills: readonly ChunkLocalFill[]): ChunkChange | undefined {
  const { cells, palette } = writeFills(undefined, fills);
  if (!cells.some(index => index !== 0)) return undefined;
  return { address, next: Object.freeze({ key: address.key, revision: 0, palette: Object.freeze(palette), cells }) };
}
