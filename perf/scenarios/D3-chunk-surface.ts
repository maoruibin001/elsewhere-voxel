import type { ChunkKey, ChunkRecord } from '../../src/contracts/world.ts';
import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'D3-chunk-surface',
  timeoutMs: 25_000,

  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async () => {
      const kernelPath = '/src/kernel/index.js';
      const modulePath = '/src/render/index.js';
      const contractPath = '/src/contracts/services/render.js';
      const [{ bootstrap }, { module }, { ChunkSurfaceService }] = await Promise.all([
        import(kernelPath) as Promise<typeof import('../../src/kernel/index.ts')>,
        import(modulePath) as Promise<typeof import('../../src/render/index.ts')>,
        import(contractPath) as Promise<typeof import('../../src/contracts/services/render.ts')>,
      ]);
      const app = await bootstrap([module], { workerConcurrency: 1 });
      const center: ChunkKey = '0,0,0';
      const buildChunk = (key: ChunkKey, offsetX: number, offsetZ: number, variant: number): ChunkRecord => {
        const cells = new Uint8Array(32 ** 3);
        for (let z = 0; z < 32; z++) {
          for (let x = 0; x < 32; x++) {
            const worldX = x + offsetX;
            const worldZ = z + offsetZ;
            const height = 3 + (((worldX >> 1) * 17 + (worldZ >> 1) * 11 + variant * 5) & 7);
            for (let y = 0; y <= height; y++) {
              if (y > 2 && (worldX + worldZ * 3 + variant) % 13 === 0) continue;
              cells[x + y * 32 + z * 1024] = y === height ? 2 : 1;
            }
            if (worldZ === 17 && worldX >= 3 && worldX < 29) {
              for (let y = 11; y < 23; y++) {
                if (worldX >= 13 && worldX < 18 && y < 19) continue;
                cells[x + y * 32 + z * 1024] = 3;
              }
            }
          }
        }
        return { key, cells, palette: ['terrain/stone', 'terrain/turf', 'terrain/wall'], revision: variant + 1 };
      };
      const snapshots = Array.from({ length: 4 }, (_, variant) => {
        const chunks = new Map<ChunkKey, ChunkRecord>([
          [center, buildChunk(center, 0, 0, variant)],
          ['-1,0,0', buildChunk('-1,0,0', -32, 0, variant)],
          ['1,0,0', buildChunk('1,0,0', 32, 0, variant)],
          ['0,0,-1', buildChunk('0,0,-1', 0, -32, variant)],
          ['0,0,1', buildChunk('0,0,1', 0, 32, variant)],
        ]);
        return {
          worldRevision: variant + 1, chunkKeys: () => [...chunks.keys()],
          readChunk(key: ChunkKey) {
            const record = chunks.get(key);
            return record && { ...record, cells: record.cells.slice() };
          },
        };
      });
      const workerPrepareMs: number[] = [];
      const geometry: { worldRevision: number; quads: number; boxes: number; bytes: number }[] = [];
      try {
        const surfaces = app.read(ChunkSurfaceService);
        for (let index = -8; index < 80; index++) {
          const snapshot = snapshots[(index + 8) % snapshots.length]!;
          const started = performance.now();
          const [candidate] = await surfaces.prepare(snapshot, [center]);
          const finished = performance.now();
          const { mesh } = candidate;
          if (!mesh?.indices || mesh.submeshes.length !== 3 || !candidate.collisionRegions.length ||
              candidate.worldRevision !== snapshot.worldRevision || mesh.aabb?.[4] !== 5.75) {
            throw new Error('The meshing worker did not return the expected occupied three-material fixture');
          }
          if (index >= 0) workerPrepareMs.push(finished - started);
          if (index < 0 && geometry.length < snapshots.length) geometry.push({
            worldRevision: candidate.worldRevision, quads: mesh.indices.length / 6, boxes: candidate.collisionRegions.length / 6,
            bytes: mesh.vertices.byteLength + mesh.indices.byteLength + candidate.collisionRegions.byteLength,
          });
        }
        return { samples: { workerPrepareMs }, details: { scope: 'ChunkSurfaceService.prepare including SDK mesh packing', geometry } };
      } finally {
        app.dispose();
      }
    });
  },
};
