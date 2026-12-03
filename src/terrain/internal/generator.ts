// @deterministic
import type {
  GeneratedTerrainChunk, PrairieTerrainConfig, TerrainGeneratorService,
} from '../../contracts/services/terrain-context.ts';
import type { Aabb, ChunkKey } from '../../contracts/world.ts';

const CHUNK_SIZE = 32;
const CELL_METERS = 0.25;
const PALETTE = ['stone', 'dirt', 'grass'] as const;
const SPAWN_X_CELL = Math.round(0.125 / CELL_METERS);
const SPAWN_Z_CELL = Math.round(6.5 / CELL_METERS);
const SPAWN_FLAT_RADIUS_CELLS = 28; // 7m flat meadow around spawn
const SPAWN_BLEND_RADIUS_CELLS = 64; // 16m smooth transition into rolling hills

function hash2d(ix: number, iz: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed | 0, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function valueNoise(x: number, z: number, scale: number, seed: number): number {
  const sx = x / scale;
  const sz = z / scale;
  const ix = Math.floor(sx);
  const iz = Math.floor(sz);
  const fx = smoothstep(sx - ix);
  const fz = smoothstep(sz - iz);
  const n00 = hash2d(ix, iz, seed);
  const n10 = hash2d(ix + 1, iz, seed);
  const n01 = hash2d(ix, iz + 1, seed);
  const n11 = hash2d(ix + 1, iz + 1, seed);
  const nx0 = n00 + (n10 - n00) * fx;
  const nx1 = n01 + (n11 - n01) * fx;
  return nx0 + (nx1 - nx0) * fz;
}

export function parseChunkKey(key: ChunkKey): readonly [number, number, number] {
  const parts = key.split(',');
  if (parts.length !== 3) throw new Error(`Invalid chunk key: ${key}`);
  const cx = Number(parts[0]);
  const cy = Number(parts[1]);
  const cz = Number(parts[2]);
  if (!Number.isInteger(cx) || !Number.isInteger(cy) || !Number.isInteger(cz)) {
    throw new Error(`Chunk coordinates must be integers: ${key}`);
  }
  return [cx, cy, cz];
}

export function computeSurfaceCellY(
  cellX: number,
  cellZ: number,
  seed: number,
  baseGroundCells = 0,
  hillAmplitudeCells = 18,
): number {
  const dx = cellX - SPAWN_X_CELL;
  const dz = cellZ - SPAWN_Z_CELL;
  const dist = Math.hypot(dx, dz);
  if (dist <= SPAWN_FLAT_RADIUS_CELLS || hillAmplitudeCells <= 0) return baseGroundCells;
  const blend = smoothstep((dist - SPAWN_FLAT_RADIUS_CELLS) / (SPAWN_BLEND_RADIUS_CELLS - SPAWN_FLAT_RADIUS_CELLS));
  const octave1 = valueNoise(cellX, cellZ, 48, seed) * 2 - 1;
  const octave2 = (valueNoise(cellX + 193, cellZ - 107, 20, seed ^ 0x9e3779b9) * 2 - 1) * 0.35;
  const ridge = Math.max(0, octave1 + octave2 + 0.25);
  return baseGroundCells + Math.round(blend * hillAmplitudeCells * ridge);
}

const scratchHeights = new Int32Array(CHUNK_SIZE * CHUNK_SIZE);
const scratchRuns = new Uint32Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_SIZE * 2);

export const terrainGenerator: TerrainGeneratorService = {
  sampleSurfaceCellY(cellX, cellZ, seed) {
    return computeSurfaceCellY(Math.floor(cellX), Math.floor(cellZ), seed);
  },

  sampleGroundMeters(xMeters, zMeters, seed) {
    const cellX = Math.floor(xMeters / CELL_METERS);
    const cellZ = Math.floor(zMeters / CELL_METERS);
    return computeSurfaceCellY(cellX, cellZ, seed) * CELL_METERS;
  },

  generateChunk(key, config) {
    const [cx, cy, cz] = parseChunkKey(key);
    const baseGround = config.baseGroundCells ?? 0;
    const hillAmp = config.hillAmplitudeCells ?? 18;
    const originX = cx * CHUNK_SIZE;
    const originY = cy * CHUNK_SIZE;
    const originZ = cz * CHUNK_SIZE;

    let minSurface = Infinity;
    let maxSurface = -Infinity;
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = originZ + lz;
      const rowOffset = lz * CHUNK_SIZE;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const surfY = computeSurfaceCellY(originX + lx, wz, config.seed, baseGround, hillAmp);
        scratchHeights[rowOffset + lx] = surfY;
        if (surfY < minSurface) minSurface = surfY;
        if (surfY > maxSurface) maxSurface = surfY;
      }
    }

    let runWords = 0;
    let currentPaletteIndex = -1;
    let currentRunLength = 0;
    let solidCellCount = 0;

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const rowOffset = lz * CHUNK_SIZE;
      for (let ly = 0; ly < CHUNK_SIZE; ly++) {
        const wy = originY + ly;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const topSolidY = scratchHeights[rowOffset + lx]! - 1;
          let matIndex = 0;
          if (wy <= topSolidY) {
            solidCellCount++;
            if (wy === topSolidY) matIndex = 3; // grass
            else if (wy >= topSolidY - 3) matIndex = 2; // dirt
            else matIndex = 1; // stone
          }
          if (matIndex === currentPaletteIndex) {
            currentRunLength++;
          } else {
            if (currentRunLength > 0) {
              scratchRuns[runWords++] = currentRunLength;
              scratchRuns[runWords++] = currentPaletteIndex;
            }
            currentPaletteIndex = matIndex;
            currentRunLength = 1;
          }
        }
      }
    }
    if (currentRunLength > 0) {
      scratchRuns[runWords++] = currentRunLength;
      scratchRuns[runWords++] = currentPaletteIndex;
    }

    const bounds: Aabb = {
      min: [originX, originY, originZ],
      max: [originX + CHUNK_SIZE, originY + CHUNK_SIZE, originZ + CHUNK_SIZE],
    };

    return {
      key,
      seed: config.seed,
      bounds,
      runs: { palette: PALETTE, runs: scratchRuns.slice(0, runWords) },
      solidCellCount,
      minSurfaceCellY: minSurface,
      maxSurfaceCellY: maxSurface,
    };
  },

  generateInitialRegion(config: PrairieTerrainConfig): readonly GeneratedTerrainChunk[] {
    const radius = Math.max(0, Math.min(8, Math.floor(config.chunkRadius ?? 2)));
    const chunks: GeneratedTerrainChunk[] = [];
    for (let cz = -radius; cz <= radius; cz++) {
      for (let cx = -radius; cx <= radius; cx++) {
        for (let cy = -1; cy <= 0; cy++) {
          chunks.push(this.generateChunk(`${cx},${cy},${cz}`, config));
        }
      }
    }
    return chunks;
  },
};
