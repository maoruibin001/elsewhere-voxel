import type { ChunkRecord } from '../../contracts/world.ts';
import type { ChunkSurfaceInput } from '../chunk-surface.ts';
import { chunkEdge, chunkVolume } from './chunk-grid.ts';
import type { ChunkSurfaceOwnerRef } from './chunk-surface-owners.ts';

export function twoOwnedPillars() {
  const left: ChunkSurfaceOwnerRef = { entityId: 'structure-1', partId: 'left-pillar' };
  const right: ChunkSurfaceOwnerRef = { entityId: 'structure-2', partId: 'right-pillar' };
  const interior: ChunkSurfaceOwnerRef = { entityId: 'structure-3', partId: 'covered-core' };
  const cells = new Uint8Array(chunkVolume);
  const labels = new Uint16Array(chunkVolume);
  for (let z = 10; z < 14; z++) {
    for (let y = 0; y < 11; y++) {
      for (let x = 8; x < 16; x++) {
        const index = x + chunkEdge * (y + chunkEdge * z);
        cells[index] = 1;
        labels[index] = x < 12 ? 1 : 2;
      }
    }
  }
  labels[10 + chunkEdge * (5 + chunkEdge * 11)] = 3;
  const center: ChunkRecord = { key: '0,0,0', revision: 3, palette: ['stone'], cells };
  const input: ChunkSurfaceInput = { key: center.key, worldRevision: center.revision, center,
    neighbors: [undefined, undefined, undefined, undefined, undefined, undefined],
    ownership: { owners: [left, right, interior], labels } };
  return { input, left, right, interior, labels };
}
