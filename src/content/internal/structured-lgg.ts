// @deterministic
import type { WorldOp } from '../../contracts/command.ts';
import type {
  CompiledLggMember, StructuredLggCompilerService, StructuredLggCompileResult, StructuredLggNode,
} from '../../contracts/services/catalog.ts';
import type { LggCompiledModuleRange } from '../../contracts/services/content.ts';
import type { Aabb, ChunkKey, MaterialId } from '../../contracts/world.ts';

const MAX_MODULES = 64;
const MAX_BOXES = 256;
const MAX_CHUNKS = 256;
const MAX_CELLS = 1_048_576;
const COORD_LIMIT = 32768;
const CHUNK_SIZE = 32;

function validBox(box: Aabb): boolean {
  for (let i = 0; i < 3; i++) {
    const lo = box.min[i]!;
    const hi = box.max[i]!;
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < -COORD_LIMIT || hi > COORD_LIMIT || lo >= hi) {
      return false;
    }
  }
  return true;
}

function insideBox(inner: Aabb, outer: Aabb): boolean {
  return (
    inner.min[0] >= outer.min[0] && inner.max[0] <= outer.max[0] &&
    inner.min[1] >= outer.min[1] && inner.max[1] <= outer.max[1] &&
    inner.min[2] >= outer.min[2] && inner.max[2] <= outer.max[2]
  );
}

function shiftBox(box: Aabb, offset: readonly [number, number, number]): Aabb {
  return {
    min: [box.min[0] + offset[0], box.min[1] + offset[1], box.min[2] + offset[2]],
    max: [box.max[0] + offset[0], box.max[1] + offset[1], box.max[2] + offset[2]],
  };
}

function boxVolume(box: Aabb): number {
  return (box.max[0] - box.min[0]) * (box.max[1] - box.min[1]) * (box.max[2] - box.min[2]);
}

/** Subtracts a valid cutout AABB from an outer AABB into up to 6 disjoint solid AABBs. */
export function subtractCutout(outer: Aabb, cutout?: Aabb): readonly Aabb[] {
  if (!cutout) return [outer];
  const cx0 = Math.max(outer.min[0], cutout.min[0]);
  const cy0 = Math.max(outer.min[1], cutout.min[1]);
  const cz0 = Math.max(outer.min[2], cutout.min[2]);
  const cx1 = Math.min(outer.max[0], cutout.max[0]);
  const cy1 = Math.min(outer.max[1], cutout.max[1]);
  const cz1 = Math.min(outer.max[2], cutout.max[2]);
  if (cx0 >= cx1 || cy0 >= cy1 || cz0 >= cz1) return [outer];

  const pieces: Aabb[] = [];
  if (outer.min[0] < cx0) pieces.push({ min: [outer.min[0], outer.min[1], outer.min[2]], max: [cx0, outer.max[1], outer.max[2]] });
  if (cx1 < outer.max[0]) pieces.push({ min: [cx1, outer.min[1], outer.min[2]], max: [outer.max[0], outer.max[1], outer.max[2]] });
  if (outer.min[1] < cy0) pieces.push({ min: [cx0, outer.min[1], outer.min[2]], max: [cx1, cy0, outer.max[2]] });
  if (cy1 < outer.max[1]) pieces.push({ min: [cx0, cy1, outer.min[2]], max: [cx1, outer.max[1], outer.max[2]] });
  if (outer.min[2] < cz0) pieces.push({ min: [cx0, cy0, outer.min[2]], max: [cx1, cy1, cz0] });
  if (cz1 < outer.max[2]) pieces.push({ min: [cx0, cy0, cz1], max: [cx1, cy1, outer.max[2]] });
  return pieces;
}

export function collectTouchedChunks(box: Aabb, into: Set<ChunkKey>): void {
  const minCx = Math.floor(box.min[0] / CHUNK_SIZE);
  const maxCx = Math.floor((box.max[0] - 1) / CHUNK_SIZE);
  const minCy = Math.floor(box.min[1] / CHUNK_SIZE);
  const maxCy = Math.floor((box.max[1] - 1) / CHUNK_SIZE);
  const minCz = Math.floor(box.min[2] / CHUNK_SIZE);
  const maxCz = Math.floor((box.max[2] - 1) / CHUNK_SIZE);
  for (let cz = minCz; cz <= maxCz; cz++) {
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        into.add(`${cx},${cy},${cz}`);
      }
    }
  }
}

export const structuredLggCompiler: StructuredLggCompilerService = {
  compileTree(planId, boundsCells, modules, context): StructuredLggCompileResult {
    if (!planId.trim()) return { ok: false, code: 'INVALID_INPUT', path: 'planId', message: 'Plan ID cannot be empty' };
    if (!validBox(boundsCells)) return { ok: false, code: 'INVALID_INPUT', path: 'boundsCells', message: 'Invalid plan bounds' };
    if (modules.length === 0 || modules.length > MAX_MODULES) {
      return { ok: false, code: modules.length === 0 ? 'INVALID_INPUT' : 'RESOURCE_LIMIT', path: 'modules', message: 'Module count out of range' };
    }

    const moduleMap = new Map(modules.map((m) => [m.moduleId, m]));
    if (moduleMap.size !== modules.length) {
      return { ok: false, code: 'INVALID_INPUT', path: 'modules', message: 'Duplicate moduleId' };
    }

    // Detect dependency cycles
    const visiting = new Set<string>();
    const visited = new Set<string>();
    function checkDep(id: string): string | null {
      if (visited.has(id)) return null;
      if (visiting.has(id)) return `Cyclic module dependency involving ${id}`;
      const mod = moduleMap.get(id);
      if (!mod) return `Unknown dependency module ${id}`;
      visiting.add(id);
      for (const dep of mod.dependsOn) {
        const err = checkDep(dep);
        if (err) return err;
      }
      visiting.delete(id);
      visited.add(id);
      return null;
    }
    for (const mod of modules) {
      const err = checkDep(mod.moduleId);
      if (err) return { ok: false, code: 'INVALID_INPUT', path: `modules.${mod.moduleId}.dependsOn`, message: err };
    }

    const ops: WorldOp[] = [];
    const members: CompiledLggMember[] = [];
    const moduleRanges: LggCompiledModuleRange[] = [];
    const touchedChunks = new Set<ChunkKey>();
    let totalCells = 0;
    const templates = new Map<string, StructuredLggNode>();
    const activeTemplates = new Set<string>();

    function expandNode(
      node: StructuredLggNode,
      moduleId: string,
      moduleBounds: Aabb,
      offset: readonly [number, number, number],
      pathPrefix: string,
      materialOverride?: MaterialId,
    ): { readonly code: 'INVALID_INPUT' | 'RESOURCE_LIMIT'; readonly path: string; readonly message: string } | null {
      switch (node.kind) {
        case 'define': {
          if (!node.templateId.trim()) {
            return { code: 'INVALID_INPUT', path: `${pathPrefix}.templateId`, message: 'Empty templateId' };
          }
          templates.set(node.templateId, node.body);
          return null;
        }
        case 'use': {
          const tpl = templates.get(node.templateId);
          if (!tpl) return { code: 'INVALID_INPUT', path: `${pathPrefix}.use(${node.templateId})`, message: `Undefined template ${node.templateId}` };
          if (activeTemplates.has(node.templateId)) {
            return { code: 'INVALID_INPUT', path: `${pathPrefix}.use(${node.templateId})`, message: `Recursive template ${node.templateId}` };
          }
          activeTemplates.add(node.templateId);
          const off = node.offsetCells ?? [0, 0, 0];
          const err = expandNode(
            tpl,
            moduleId,
            moduleBounds,
            [offset[0] + off[0], offset[1] + off[1], offset[2] + off[2]],
            `${pathPrefix}/${node.id}`,
            node.materialOverride ?? materialOverride,
          );
          activeTemplates.delete(node.templateId);
          return err;
        }
        case 'group': {
          const off = node.offsetCells ?? [0, 0, 0];
          const nextOffset: readonly [number, number, number] = [offset[0] + off[0], offset[1] + off[1], offset[2] + off[2]];
          for (const child of node.children) {
            const err = expandNode(child, moduleId, moduleBounds, nextOffset, `${pathPrefix}/${node.id}`, materialOverride);
            if (err) return err;
          }
          return null;
        }
        case 'repeat': {
          if (!Number.isInteger(node.count) || node.count < 1 || node.count > 128) {
            return { code: 'INVALID_INPUT', path: `${pathPrefix}/${node.id}.count`, message: 'Repeat count must be integer in [1, 128]' };
          }
          let step: readonly [number, number, number] = [0, 0, 0];
          if (node.stepCells) {
            step = node.stepCells;
          } else if (node.spanCells) {
            const denom = Math.max(1, node.count - 1);
            step = [
              Math.trunc(node.spanCells[0] / denom),
              Math.trunc(node.spanCells[1] / denom),
              Math.trunc(node.spanCells[2] / denom),
            ];
          }
          for (let idx = 0; idx < node.count; idx++) {
            const iterOffset: readonly [number, number, number] = [
              offset[0] + step[0] * idx,
              offset[1] + step[1] * idx,
              offset[2] + step[2] * idx,
            ];
            const err = expandNode(node.body, moduleId, moduleBounds, iterOffset, `${pathPrefix}/${node.id}[${idx}]`, materialOverride);
            if (err) return err;
          }
          return null;
        }
        case 'leaf': {
          const mat = materialOverride ?? node.materialId;
          if (!context.allowedMaterials.has(mat)) {
            return { code: 'INVALID_INPUT', path: `${pathPrefix}/${node.id}.materialId`, message: `Disallowed material ${mat}` };
          }
          const shifted = shiftBox(node.boundsCells, offset);
          if (!validBox(shifted) || !insideBox(shifted, moduleBounds)) {
            return { code: 'INVALID_INPUT', path: `${pathPrefix}/${node.id}.boundsCells`, message: 'Leaf bounds exceed module bounds' };
          }
          let shiftedCutout: Aabb | undefined;
          if (node.cutoutCells) {
            shiftedCutout = shiftBox(node.cutoutCells, offset);
            if (!validBox(shiftedCutout) || !insideBox(shiftedCutout, shifted)) {
              return { code: 'INVALID_INPUT', path: `${pathPrefix}/${node.id}.cutoutCells`, message: 'Invalid leaf cutout bounds' };
            }
          }
          const pieces = subtractCutout(shifted, shiftedCutout);
          if (pieces.length === 0) {
            return { code: 'INVALID_INPUT', path: `${pathPrefix}/${node.id}.cutoutCells`, message: 'Cutout removes entire leaf solid' };
          }
          members.push({
            memberPath: `${pathPrefix}/${node.id}`,
            moduleId,
            boundsCells: shifted,
            materialId: mat,
            semanticRole: node.semanticRole ?? node.id,
          });
          for (const piece of pieces) {
            if (ops.length >= MAX_BOXES) {
              return { code: 'RESOURCE_LIMIT', path: `${pathPrefix}/${node.id}`, message: 'Exceeded 256 compiled fill boxes' };
            }
            totalCells += boxVolume(piece);
            if (totalCells > MAX_CELLS) {
              return { code: 'RESOURCE_LIMIT', path: `${pathPrefix}/${node.id}`, message: 'Exceeded 1,048,576 compiled cells' };
            }
            collectTouchedChunks(piece, touchedChunks);
            if (touchedChunks.size > MAX_CHUNKS) {
              return { code: 'RESOURCE_LIMIT', path: `${pathPrefix}/${node.id}`, message: 'Exceeded 256 touched chunks' };
            }
            ops.push({ type: 'fillBox', aabb: piece, materialId: mat });
          }
          return null;
        }
      }
    }

    for (const mod of modules) {
      if (!validBox(mod.boundsCells) || !insideBox(mod.boundsCells, boundsCells)) {
        return { ok: false, code: 'INVALID_INPUT', path: `modules.${mod.moduleId}.boundsCells`, message: 'Module bounds outside plan bounds' };
      }
      const firstOp = ops.length;
      const err = expandNode(mod.root, mod.moduleId, mod.boundsCells, [0, 0, 0], mod.moduleId);
      if (err) return { ok: false, ...err };
      const opCount = ops.length - firstOp;
      if (opCount > 0) {
        moduleRanges.push({ moduleId: mod.moduleId, firstOp, opCount });
      }
    }

    if (ops.length === 0) {
      return { ok: false, code: 'INVALID_INPUT', path: 'modules', message: 'LGG tree produced zero solid operations' };
    }

    return {
      ok: true,
      patch: {
        ops,
        touchedChunks: [...touchedChunks].sort(),
        touchedEntities: [],
        dependencies: { worldRevision: context.worldRevision },
      },
      moduleRanges,
      members,
    };
  },
};
