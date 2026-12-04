import type { ChunkRecord } from '../../contracts/world.ts';
import { chunkArea, chunkEdge, chunkVolume } from './chunk-grid.ts';

/** Disjoint local half-open voxel boxes in x-fastest seed order. */
export function mergeChunkOccupancy(cells: ChunkRecord['cells'], occupied: number): Int32Array<ArrayBuffer> {
  const visited = new Uint8Array(chunkVolume);
  const regions = new Int32Array(occupied * 6);
  let offset = 0;
  for (let z = 0; z < chunkEdge; z++) {
    for (let y = 0; y < chunkEdge; y++) {
      const rowStart = z * chunkArea + y * chunkEdge;
      for (let x = 0; x < chunkEdge; x++) {
        const index = rowStart + x;
        if (!cells[index] || visited[index]) continue;

        let maxX = x + 1;
        while (maxX < chunkEdge && cells[rowStart + maxX] && !visited[rowStart + maxX]) maxX++;
        const width = maxX - x;
        let maxY = y + 1;
        rows: while (maxY < chunkEdge) {
          const row = z * chunkArea + maxY * chunkEdge + x;
          for (let u = 0; u < width; u++) {
            if (!cells[row + u] || visited[row + u]) break rows;
          }
          maxY++;
        }
        let maxZ = z + 1;
        planes: while (maxZ < chunkEdge) {
          for (let row = y; row < maxY; row++) {
            const first = maxZ * chunkArea + row * chunkEdge + x;
            for (let u = 0; u < width; u++) {
              if (!cells[first + u] || visited[first + u]) break planes;
            }
          }
          maxZ++;
        }

        for (let depth = z; depth < maxZ; depth++) {
          for (let row = y; row < maxY; row++) {
            const first = depth * chunkArea + row * chunkEdge + x;
            visited.fill(1, first, first + width);
          }
        }
        regions[offset++] = x;
        regions[offset++] = y;
        regions[offset++] = z;
        regions[offset++] = maxX;
        regions[offset++] = maxY;
        regions[offset++] = maxZ;
      }
    }
  }
  return offset === regions.length ? regions : regions.slice(0, offset);
}
