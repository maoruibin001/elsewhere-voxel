import { meshFromInterleaved } from '@forgeax/engine/geometry';
import type { StoredWaterRegion } from '../../contracts/services/stored-water.ts';
import {
  waterDownhillMinusX, waterDownhillMinusZ, waterDownhillPlusX, waterDownhillPlusZ,
} from '../../contracts/services/water-world.ts';
import type { Vec3 } from '../../contracts/world.ts';

export const waterTileSide = 16;
const channels = 8;
const verticesPerCell = 4;
const indicesPerCell = 6;
const curtainBands = 4;
const maxQuadsPerCell = 1 + 4 * curtainBands;
const waterfallDropThresholdMeters = 0.2;
const waterfallCurtainMinHeightMeters = 0.02;
const curtainOutsetMeters = 0.015;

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
  const floors = new Float32Array(width * height).fill(NaN);
  const downhillMasks = new Uint8Array(width * height);
  const maxQuads = waterTileSide ** 2 * maxQuadsPerCell;
  const vertices = new Float32Array(maxQuads * verticesPerCell * channels);
  const indices = new Uint16Array(maxQuads * indicesPerCell);
  for (let quad = 0; quad < maxQuads; quad++) {
    const first = quad * verticesPerCell;
    const offset = quad * indicesPerCell;
    indices[offset] = first;
    indices[offset + 1] = first + 1;
    indices[offset + 2] = first + 2;
    indices[offset + 3] = first;
    indices[offset + 4] = first + 2;
    indices[offset + 5] = first + 3;
  }

  function vertex(index: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) {
    vertices[index] = x; vertices[index + 1] = y; vertices[index + 2] = z;
    vertices[index + 3] = nx; vertices[index + 4] = ny; vertices[index + 5] = nz;
    vertices[index + 6] = u; vertices[index + 7] = v;
  }

  function tileOf(index: number): number {
    const tileX = Math.floor((index % width) / waterTileSide);
    const tileZ = Math.floor(index / width / waterTileSide);
    return tileZ * tilesX + tileX;
  }

  function curtainTopY(cell: number, dirBit: number): number {
    const y = heights[cell]!;
    if (!Number.isNaN(y)) return y;
    if ((downhillMasks[cell]! & dirBit) !== 0) return floors[cell]!;
    return NaN;
  }

  function hasDropTo(cell: number, neighborCell: number, dirBit: number): boolean {
    const topY = curtainTopY(cell, dirBit);
    const floor = floors[cell]!;
    const nFloor = floors[neighborCell]!;
    if (Number.isNaN(topY) || Number.isNaN(floor) || Number.isNaN(nFloor) || floor - nFloor < waterfallDropThresholdMeters) {
      return false;
    }
    const nHeight = heights[neighborCell]!;
    const bottomY = Number.isNaN(nHeight) ? nFloor : Math.min(topY, nHeight);
    return topY - bottomY > waterfallCurtainMinHeightMeters;
  }

  function plungeDirection(x: number, z: number, cell: number): readonly [number, number] | null {
    const floor = floors[cell]!;
    if (Number.isNaN(floor)) return null;
    let dirX = 0;
    let dirZ = 0;
    if (z > 0 && hasDropTo(cell - width, cell, waterDownhillPlusZ)) dirZ += 1;
    if (z + 1 < height && hasDropTo(cell + width, cell, waterDownhillMinusZ)) dirZ -= 1;
    if (x > 0 && hasDropTo(cell - 1, cell, waterDownhillPlusX)) dirX += 1;
    if (x + 1 < width && hasDropTo(cell + 1, cell, waterDownhillMinusX)) dirX -= 1;
    if (dirX === 0 && dirZ === 0) return null;
    const len = Math.hypot(dirX, dirZ);
    return [dirX / len, dirZ / len];
  }

  return {
    cells: width * height,
    tileCount: tilesX * tilesZ,
    tileOf,
    isWet(index: number): boolean {
      return index >= 0 && index < heights.length && !Number.isNaN(heights[index]!);
    },
    hasDownhillFlow(index: number): boolean {
      return index >= 0 && index < downhillMasks.length && downhillMasks[index]! !== 0;
    },
    hasSurface(tile: number): boolean {
      const firstX = (tile % tilesX) * waterTileSide;
      const firstZ = Math.floor(tile / tilesX) * waterTileSide;
      const endX = Math.min(firstX + waterTileSide, width);
      const endZ = Math.min(firstZ + waterTileSide, height);
      for (let z = firstZ; z < endZ; z++) {
        for (let x = firstX; x < endX; x++) {
          const cell = z * width + x;
          if (!Number.isNaN(heights[cell]!)) return true;
          if (downhillMasks[cell]! === 0 || Number.isNaN(floors[cell]!)) continue;
          if ((z + 1 < height && hasDropTo(cell, cell + width, waterDownhillPlusZ)) ||
              (z > 0 && hasDropTo(cell, cell - width, waterDownhillMinusZ)) ||
              (x + 1 < width && hasDropTo(cell, cell + 1, waterDownhillPlusX)) ||
              (x > 0 && hasDropTo(cell, cell - 1, waterDownhillMinusX))) {
            return true;
          }
        }
      }
      return false;
    },
    hasWaterfallFlow(tile: number): boolean {
      const firstX = (tile % tilesX) * waterTileSide;
      const firstZ = Math.floor(tile / tilesX) * waterTileSide;
      const endX = Math.min(firstX + waterTileSide, width);
      const endZ = Math.min(firstZ + waterTileSide, height);
      for (let z = firstZ; z < endZ; z++) {
        for (let x = firstX; x < endX; x++) {
          const cell = z * width + x;
          const wet = !Number.isNaN(heights[cell]!);
          if (!wet && downhillMasks[cell]! === 0) continue;
          if ((z + 1 < height && hasDropTo(cell, cell + width, waterDownhillPlusZ)) ||
              (z > 0 && hasDropTo(cell, cell - width, waterDownhillMinusZ)) ||
              (x + 1 < width && hasDropTo(cell, cell + 1, waterDownhillPlusX)) ||
              (x > 0 && hasDropTo(cell, cell - 1, waterDownhillMinusX)) ||
              (wet && plungeDirection(x, z, cell) !== null)) {
            return true;
          }
        }
      }
      return false;
    },
    setColumn(index: number, wet: boolean, heightMeters: number, floorMeters?: number, downhillFlowMask = 0): number {
      if (!Number.isInteger(index) || index < 0 || index >= heights.length ||
          (wet && (!Number.isFinite(heightMeters) || Math.abs(heightMeters) > 1_000_000))) {
        throw new RangeError('Water column is outside the rendered grid');
      }
      const visualHeight = wet ? Math.fround(heightMeters) : NaN;
      const visualFloor = floorMeters === undefined ? floors[index]!
        : (Number.isFinite(floorMeters) && Math.abs(floorMeters) <= 1_000_000 ? Math.fround(floorMeters) : NaN);
      const mask = Number.isInteger(downhillFlowMask) && downhillFlowMask > 0 ? (downhillFlowMask & 0xf) : 0;
      if (Object.is(heights[index], visualHeight) && Object.is(floors[index], visualFloor) && downhillMasks[index] === mask) {
        return -1;
      }
      heights[index] = visualHeight;
      floors[index] = visualFloor;
      downhillMasks[index] = mask;
      return tileOf(index);
    },
    tileOrigin(tile: number): Vec3 {
      return [(originCellX + (tile % tilesX) * waterTileSide) * metersPerCell, 0,
        (originCellZ + Math.floor(tile / tilesX) * waterTileSide) * metersPerCell];
    },
    tileKey(tile: number) { return `${tile % tilesX},${Math.floor(tile / tilesX)}`; },
    mesh(tile: number, flowPhase = 0) {
      const firstX = (tile % tilesX) * waterTileSide;
      const firstZ = Math.floor(tile / tilesX) * waterTileSide;
      const endX = Math.min(firstX + waterTileSide, width);
      const endZ = Math.min(firstZ + waterTileSide, height);
      const animated = Number.isFinite(flowPhase) && flowPhase !== 0;
      let quads = 0;
      const emitCurtain = (
        x0: number, z0: number, x1: number, z1: number, topY: number, bottomY: number, nx: number, nz: number,
      ) => {
        const drop = topY - bottomY;
        const bands = animated && drop > 0.3 ? curtainBands : 1;
        const vSpan = Math.max(0.25, drop / metersPerCell);
        const vScroll = animated ? flowPhase * 0.25 : 0;
        for (let band = 0; band < bands; band++) {
          const t0 = band / bands;
          const t1 = (band + 1) / bands;
          const y0 = band === 0 ? topY : topY - drop * t0;
          const y1 = band === bands - 1 ? bottomY : topY - drop * t1;
          const bulge0 = curtainOutsetMeters + (animated && band > 0 ? 0.012 * (0.5 + 0.5 * Math.sin(t0 * Math.PI * 3 - flowPhase)) : 0);
          const bulge1 = curtainOutsetMeters + (animated && band < bands - 1 ? 0.012 * (0.5 + 0.5 * Math.sin(t1 * Math.PI * 3 - flowPhase)) : 0);
          const tMid = (t0 + t1) * 0.5;
          const slopeY = animated ? 0.28 * Math.cos(tMid * Math.PI * 3 - flowPhase) : 0;
          const invLen = 1 / Math.hypot(nx, slopeY, nz);
          const fnx = nx * invLen;
          const fny = slopeY * invLen;
          const fnz = nz * invLen;
          const index = quads++ * verticesPerCell * channels;
          const v0 = vSpan * t0 - vScroll;
          const v1 = vSpan * t1 - vScroll;
          vertex(index, x0 + nx * bulge0, y0, z0 + nz * bulge0, fnx, fny, fnz, 0, v0);
          vertex(index + channels, x0 + nx * bulge1, y1, z0 + nz * bulge1, fnx, fny, fnz, 0, v1);
          vertex(index + 2 * channels, x1 + nx * bulge1, y1, z1 + nz * bulge1, fnx, fny, fnz, 1, v1);
          vertex(index + 3 * channels, x1 + nx * bulge0, y0, z1 + nz * bulge0, fnx, fny, fnz, 1, v0);
        }
      };
      for (let z = firstZ; z < endZ; z++) {
        for (let x = firstX; x < endX; x++) {
          const cell = z * width + x;
          const y = heights[cell]!;
          const mask = downhillMasks[cell]!;
          if (Number.isNaN(y) && mask === 0) continue;
          const dx = (x - firstX) * metersPerCell;
          const dz = (z - firstZ) * metersPerCell;
          if (!Number.isNaN(y)) {
            const index = quads++ * verticesPerCell * channels;
            const plunge = animated ? plungeDirection(x, z, cell) : null;
            if (plunge) {
              const rippleWave = Math.sin((x * 1.1 + z * 1.3) - flowPhase * 1.35);
              const rippleY = Math.fround(y + 0.012 * rippleWave);
              const tilt = 0.22 * Math.cos((x * 1.1 + z * 1.3) - flowPhase * 1.35);
              const tnx = plunge[0] * tilt;
              const tnz = plunge[1] * tilt;
              const invLen = 1 / Math.hypot(tnx, 1, tnz);
              vertex(index, dx, rippleY, dz, tnx * invLen, invLen, tnz * invLen, 0, 0);
              vertex(index + channels, dx, rippleY, dz + metersPerCell, tnx * invLen, invLen, tnz * invLen, 0, 1);
              vertex(index + 2 * channels, dx + metersPerCell, rippleY, dz + metersPerCell, tnx * invLen, invLen, tnz * invLen, 1, 1);
              vertex(index + 3 * channels, dx + metersPerCell, rippleY, dz, tnx * invLen, invLen, tnz * invLen, 1, 0);
            } else {
              vertex(index, dx, y, dz, 0, 1, 0, 0, 0);
              vertex(index + channels, dx, y, dz + metersPerCell, 0, 1, 0, 0, 1);
              vertex(index + 2 * channels, dx + metersPerCell, y, dz + metersPerCell, 0, 1, 0, 1, 1);
              vertex(index + 3 * channels, dx + metersPerCell, y, dz, 0, 1, 0, 1, 0);
            }
          }
          const floor = floors[cell]!;
          if (Number.isNaN(floor)) continue;
          // Emit gravity-falling vertical waterfall curtains wherever wet water or active downhill outflow spills over a terrain drop.
          if (z + 1 < height && hasDropTo(cell, cell + width, waterDownhillPlusZ)) {
            const nCell = cell + width;
            const topY = curtainTopY(cell, waterDownhillPlusZ);
            const nHeight = heights[nCell]!;
            const bottomY = Number.isNaN(nHeight) ? floors[nCell]! : Math.min(topY, nHeight);
            emitCurtain(dx, dz + metersPerCell, dx + metersPerCell, dz + metersPerCell, topY, bottomY, 0, 1);
          }
          if (z > 0 && hasDropTo(cell, cell - width, waterDownhillMinusZ)) {
            const nCell = cell - width;
            const topY = curtainTopY(cell, waterDownhillMinusZ);
            const nHeight = heights[nCell]!;
            const bottomY = Number.isNaN(nHeight) ? floors[nCell]! : Math.min(topY, nHeight);
            emitCurtain(dx + metersPerCell, dz, dx, dz, topY, bottomY, 0, -1);
          }
          if (x + 1 < width && hasDropTo(cell, cell + 1, waterDownhillPlusX)) {
            const nCell = cell + 1;
            const topY = curtainTopY(cell, waterDownhillPlusX);
            const nHeight = heights[nCell]!;
            const bottomY = Number.isNaN(nHeight) ? floors[nCell]! : Math.min(topY, nHeight);
            emitCurtain(dx + metersPerCell, dz + metersPerCell, dx + metersPerCell, dz, topY, bottomY, 1, 0);
          }
          if (x > 0 && hasDropTo(cell, cell - 1, waterDownhillMinusX)) {
            const nCell = cell - 1;
            const topY = curtainTopY(cell, waterDownhillMinusX);
            const nHeight = heights[nCell]!;
            const bottomY = Number.isNaN(nHeight) ? floors[nCell]! : Math.min(topY, nHeight);
            emitCurtain(dx, dz, dx, dz + metersPerCell, topY, bottomY, -1, 0);
          }
        }
      }
      return quads === 0 ? null : meshFromInterleaved(vertices.slice(0, quads * verticesPerCell * channels),
        indices.slice(0, quads * indicesPerCell)).unwrap();
    },
  };
}
