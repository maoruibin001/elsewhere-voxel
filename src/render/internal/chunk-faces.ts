import type { ChunkRecord, MaterialId } from '../../contracts/world.ts';
import { cellMeters, chunkArea, chunkEdge, chunkVolume } from './chunk-grid.ts';
import { prepareOwnedFaceGroups, type ChunkSurfaceGroupIdentity, type ChunkSurfaceOwners } from './chunk-surface-owners.ts';

type Cells = ChunkRecord['cells'];
type EmitFace = (axis: number, plane: number, u: number, v: number, width: number, height: number, material: number) => void;
const strides = [1, chunkEdge, chunkArea] as const;
const air = new Uint8Array(chunkVolume);

export interface ChunkSurfaceGeometry {
  /** Chunk-local metres. Each vertex is XYZ, normal XYZ, UV. */
  readonly vertices: Float32Array<ArrayBuffer>;
  readonly indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
  /** One contiguous draw per base material and, when supplied, actual surface owner. */
  readonly groups: readonly (ChunkSurfaceGroupIdentity & {
    readonly indexOffset: number;
    readonly indexCount: number;
    readonly vertexCount: number;
  })[];
}

function collectFaces(cells: Cells, neighbors: readonly (Cells | undefined)[], materialOrder: Uint16Array,
  mask: Int32Array, emit: EmitFace, cellGroup?: Uint16Array): void {
  for (let axis = 0; axis < 3; axis++) {
    const stride = strides[axis]!;
    const strideU = strides[(axis + 1) % 3]!;
    const strideV = strides[(axis + 2) % 3]!;
    for (let plane = 0; plane <= chunkEdge; plane++) {
      const negativeIsLocal = plane > 0;
      const positiveIsLocal = plane < chunkEdge;
      const negative = negativeIsLocal ? cells : neighbors[axis * 2] ?? air;
      const positive = positiveIsLocal ? cells : neighbors[axis * 2 + 1] ?? air;
      const negativeStart = (negativeIsLocal ? plane - 1 : chunkEdge - 1) * stride;
      const positiveStart = positiveIsLocal ? plane * stride : 0;
      for (let v = 0, index = 0; v < chunkEdge; v++) {
        for (let u = 0; u < chunkEdge; u++, index++) {
          const offset = u * strideU + v * strideV;
          const before = negative[negativeStart + offset]!;
          const after = positive[positiveStart + offset]!;
          mask[index] = negativeIsLocal && before !== 0 && after === 0
            ? (cellGroup?.[negativeStart + offset] ?? materialOrder[before]!)
            : positiveIsLocal && after !== 0 && before === 0
              ? -(cellGroup?.[positiveStart + offset] ?? materialOrder[after]!) : 0;
        }
      }

      for (let v = 0; v < chunkEdge; v++) {
        for (let u = 0; u < chunkEdge;) {
          const start = v * chunkEdge + u;
          const material = mask[start]!;
          if (material === 0) {
            u++;
            continue;
          }
          let width = 1;
          while (u + width < chunkEdge && mask[start + width] === material) width++;
          let height = 1;
          rows: while (v + height < chunkEdge) {
            const row = start + height * chunkEdge;
            for (let i = 0; i < width; i++) {
              if (mask[row + i] !== material) break rows;
            }
            height++;
          }
          emit(axis, plane, u, v, width, height, material);
          for (let row = 0; row < height; row++) {
            const first = start + row * chunkEdge;
            mask.fill(0, first, first + width);
          }
          u += width;
        }
      }
    }
  }
}

export function meshChunkFaces(cells: Cells, neighbors: readonly (Cells | undefined)[],
  palette: readonly MaterialId[], ownership?: ChunkSurfaceOwners): ChunkSurfaceGeometry | null {
  const orderedMaterials = [...palette].sort();
  const ordinals = new Map(orderedMaterials.map((id, index) => [id, index + 1]));
  const materialOrder = new Uint16Array(palette.length + 1);
  for (let index = 0; index < palette.length; index++) materialOrder[index + 1] = ordinals.get(palette[index]!)!;

  const owned = ownership && prepareOwnedFaceGroups(cells, materialOrder, orderedMaterials, ownership);
  const mask = new Int32Array(chunkArea);
  const counts = new Uint32Array(owned ? owned.groups.length + 1 : materialOrder.length);
  collectFaces(cells, neighbors, materialOrder, mask, (_axis, _plane, _u, _v, _width, _height, material) => {
    counts[Math.abs(material)]!++;
  }, owned?.indices);
  const groups: ChunkSurfaceGeometry['groups'][number][] = [];
  const offsets = new Uint32Array(counts.length);
  let quadCount = 0;
  for (let index = 1; index < counts.length; index++) {
    if (counts[index] === 0) continue;
    const count = counts[index]!;
    const identity = owned?.groups[index - 1] ?? { materialId: orderedMaterials[index - 1]! };
    groups.push({ ...identity, indexOffset: quadCount * 6, indexCount: count * 6, vertexCount: count * 4 });
    offsets[index] = quadCount;
    quadCount += count;
  }
  if (quadCount === 0) return null;

  const vertices = new Float32Array(quadCount * 4 * 8);
  const indices = quadCount * 4 <= 65_536 ? new Uint16Array(quadCount * 6) : new Uint32Array(quadCount * 6);
  function writeVertex(offset: number, axis: number, axisU: number, axisV: number, normal: number, plane: number, u: number, v: number) {
    vertices[offset + axis] = plane * cellMeters;
    vertices[offset + axisU] = u * cellMeters;
    vertices[offset + axisV] = v * cellMeters;
    vertices[offset + 3 + axis] = normal;
    vertices[offset + 6] = u * cellMeters;
    vertices[offset + 7] = v * cellMeters;
  }
  collectFaces(cells, neighbors, materialOrder, mask, (axis, plane, u, v, width, height, material) => {
    const quad = offsets[Math.abs(material)]!++;
    const base = quad * 4;
    const axisU = (axis + 1) % 3;
    const axisV = (axis + 2) % 3;
    const normal = Math.sign(material);
    writeVertex(base * 8, axis, axisU, axisV, normal, plane, u, v);
    writeVertex((base + 1) * 8, axis, axisU, axisV, normal, plane, u + width, v);
    writeVertex((base + 2) * 8, axis, axisU, axisV, normal, plane, u + width, v + height);
    writeVertex((base + 3) * 8, axis, axisU, axisV, normal, plane, u, v + height);
    // Cyclic axes make U cross V point along +axis. Flip the winding for -axis.
    const offset = quad * 6;
    indices[offset] = base;
    indices[offset + 1] = base + (normal > 0 ? 1 : 2);
    indices[offset + 2] = base + (normal > 0 ? 2 : 1);
    indices[offset + 3] = base;
    indices[offset + 4] = base + (normal > 0 ? 2 : 3);
    indices[offset + 5] = base + (normal > 0 ? 3 : 2);
  }, owned?.indices);
  return { vertices, indices, groups };
}
