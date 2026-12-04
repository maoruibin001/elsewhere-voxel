import { meshFromInterleaved } from '@forgeax/engine/geometry';
import type { StoredWaterRegion } from '../../contracts/services/stored-water.ts';
import type { Vec3 } from '../../contracts/world.ts';

export const waterTileSide = 16;
const channels = 8;
const verticesPerCell = 4;
const indicesPerCell = 6;

export function createWaterSurfaceGrid(region: StoredWaterRegion) {
  const { width, height, metersPerCell, originCellX, originCellZ } = region;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 100_000 ||
      !Number.isSafeInteger(originCellX) || !Number.isSafeInteger(originCellZ) ||
      !Number.isFinite(metersPerCell) || metersPerCell <= 0 ||
      Math.max(Math.abs(originCellX), Math.abs(originCellX + width), Math.abs(originCellZ), Math.abs(originCellZ + height)) *
        metersPerCell > 1_000_000) throw new RangeError('Invalid native water surface grid');
  const tilesX = Math.ceil(width / waterTileSide);
  const tilesZ = Math.ceil(height / waterTileSide);
  const heights = new Float32Array(width * height).fill(NaN);
  const vertices = new Float32Array(waterTileSide ** 2 * verticesPerCell * channels);
  const indices = new Uint16Array(waterTileSide ** 2 * indicesPerCell);
  for (let quad = 0; quad < waterTileSide ** 2; quad++) {
    const first = quad * verticesPerCell;
    const offset = quad * indicesPerCell;
    indices[offset] = first;
    indices[offset + 1] = first + 1;
    indices[offset + 2] = first + 2;
    indices[offset + 3] = first;
    indices[offset + 4] = first + 2;
    indices[offset + 5] = first + 3;
  }

  function vertex(index: number, x: number, y: number, z: number, u: number, v: number) {
    vertices[index] = x; vertices[index + 1] = y; vertices[index + 2] = z;
    vertices[index + 3] = 0; vertices[index + 4] = 1; vertices[index + 5] = 0;
    vertices[index + 6] = u; vertices[index + 7] = v;
  }

  return {
    cells: width * height,
    tileCount: tilesX * tilesZ,
    setColumn(index: number, wet: boolean, heightMeters: number): number {
      if (!Number.isInteger(index) || index < 0 || index >= heights.length ||
          (wet && (!Number.isFinite(heightMeters) || Math.abs(heightMeters) > 1_000_000))) {
        throw new RangeError('Water column is outside the rendered grid');
      }
      const visualHeight = wet ? Math.fround(heightMeters) : NaN;
      if (Object.is(heights[index], visualHeight)) return -1;
      heights[index] = visualHeight;
      const tileX = Math.floor((index % width) / waterTileSide);
      const tileZ = Math.floor(index / width / waterTileSide);
      return tileZ * tilesX + tileX;
    },
    tileOrigin(tile: number): Vec3 {
      return [(originCellX + (tile % tilesX) * waterTileSide) * metersPerCell, 0,
        (originCellZ + Math.floor(tile / tilesX) * waterTileSide) * metersPerCell];
    },
    tileKey(tile: number) { return `${tile % tilesX},${Math.floor(tile / tilesX)}`; },
    mesh(tile: number) {
      const firstX = (tile % tilesX) * waterTileSide;
      const firstZ = Math.floor(tile / tilesX) * waterTileSide;
      const endX = Math.min(firstX + waterTileSide, width);
      const endZ = Math.min(firstZ + waterTileSide, height);
      let quads = 0;
      for (let z = firstZ; z < endZ; z++) {
        for (let x = firstX; x < endX; x++) {
          const y = heights[z * width + x]!;
          if (Number.isNaN(y)) continue;
          const index = quads++ * verticesPerCell * channels;
          const dx = (x - firstX) * metersPerCell;
          const dz = (z - firstZ) * metersPerCell;
          vertex(index, dx, y, dz, 0, 0);
          vertex(index + channels, dx, y, dz + metersPerCell, 0, 1);
          vertex(index + 2 * channels, dx + metersPerCell, y, dz + metersPerCell, 1, 1);
          vertex(index + 3 * channels, dx + metersPerCell, y, dz, 1, 0);
        }
      }
      return quads === 0 ? null : meshFromInterleaved(vertices.slice(0, quads * verticesPerCell * channels),
        indices.slice(0, quads * indicesPerCell)).unwrap();
    },
  };
}
