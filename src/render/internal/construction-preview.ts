import type { AssetRegistry } from '@forgeax/engine/assets-runtime';
import type { World } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { editorAssistance, type EditorAssistanceColor, type EditorAssistancePrimitive } from '@forgeax/engine/render';
import type { AssetHandle } from '@forgeax/engine/types';
import type { ConstructionHandle } from '../../contracts/services/presenter.ts';
import type { Aabb, Vec3 } from '../../contracts/world.ts';
import { cellMeters } from './chunk-grid.ts';

type PreviewView = Pick<ConstructionHandle, 'planId' | 'bounds' | 'modules' | 'phase' | 'tick'>;
type MeshPrimitive = Extract<EditorAssistancePrimitive, { kind: 'mesh' }>;

interface PreviewPart {
  readonly minY: number;
  readonly maxY: number;
  readonly transform: number[];
  primitive?: MeshPrimitive;
}

interface PreviewModule {
  readonly view: PreviewView['modules'][number];
  readonly bounds: Aabb;
  parts: readonly PreviewPart[];
  shown: number;
  nextProgress: number;
}

const axes = [0, 1, 2] as const;
const border: EditorAssistanceColor = [.08, .82, .95, 1];
const growing: EditorAssistanceColor = [.17, .72, .64, .7];
// The C planning limits bound both the authored array and the SDK's overlay workload.
const maxModules = 64;
const maxBoxes = 256;

function boundedCells(bounds: Aabb, container?: Aabb): void {
  if (!bounds || bounds.min?.length !== 3 || bounds.max?.length !== 3 || !axes.every(axis => {
    const lo = bounds.min[axis];
    const hi = bounds.max[axis];
    return Number.isSafeInteger(lo) && Number.isSafeInteger(hi) && lo >= -32768 && hi <= 32768 && lo < hi &&
      (!container || (lo >= container.min[axis] && hi <= container.max[axis]));
  })) {
    throw new RangeError('Invalid construction preview cell bounds');
  }
}

function snappedAnchor(anchor: Vec3): Vec3 {
  if (anchor.length !== 3 || !anchor.every(Number.isFinite)) throw new RangeError('Invalid construction preview anchor');
  function snap(value: number) {
    const grid = Math.round(value / cellMeters) || 0;
    if (Math.abs(grid) > 32768) throw new RangeError('Construction preview anchor is outside the world grid');
    return grid;
  }
  return [snap(anchor[0]), snap(anchor[1]), snap(anchor[2])];
}

function metricBounds(bounds: Aabb, offset: Vec3): Aabb {
  const min = [bounds.min[0] + offset[0], bounds.min[1] + offset[1], bounds.min[2] + offset[2]] as const;
  const max = [bounds.max[0] + offset[0], bounds.max[1] + offset[1], bounds.max[2] + offset[2]] as const;
  boundedCells({ min, max });
  return {
    min: [min[0] * cellMeters, min[1] * cellMeters, min[2] * cellMeters],
    max: [max[0] * cellMeters, max[1] * cellMeters, max[2] * cellMeters],
  };
}

function outline({ min, max }: Aabb): EditorAssistancePrimitive[] {
  const corners: Vec3[] = Array.from({ length: 8 }, (_, index) => [
    index & 1 ? max[0] : min[0],
    index & 2 ? max[1] : min[1],
    index & 4 ? max[2] : min[2],
  ]);
  const result: EditorAssistancePrimitive[] = [];
  for (const axis of axes) {
    const direction = 1 << axis;
    for (let index = 0; index < 8; index++) {
      if ((index & direction) === 0) result.push({
        kind: 'line', start: corners[index]!, end: corners[index | direction]!, color: border, depth: 'always',
      });
    }
  }
  return result;
}

function metricPart({ min, max }: Aabb): PreviewPart {
  return {
    minY: min[1], maxY: max[1],
    transform: [
      max[0] - min[0], 0, 0, 0,
      0, 0, 0, 0,
      0, 0, max[2] - min[2], 0,
      (min[0] + max[0]) * .5, min[1], (min[2] + max[2]) * .5, 1,
    ],
  };
}

/** Presentation contributions only. The engine receives no physics or gameplay entity writes. */
export function createConstructionPreviewRenderer({ world, assets }: {
  readonly world: World;
  readonly assets: Pick<AssetRegistry, 'create' | 'release'>;
}) {
  let unitCube: AssetHandle<'mesh'> | undefined;
  let active: { close(): void } | undefined;
  let disposed = false;

  function meshFor(part: PreviewPart): MeshPrimitive {
    unitCube ??= assets.create(createBoxGeometry(1, 1, 1).unwrap()).unwrap();
    return part.primitive ??= { kind: 'mesh', mesh: unitCube, transform: part.transform, color: growing, depth: 'occluded' };
  }

  function open(view: PreviewView, anchorMeters: Vec3) {
    if (disposed || active) throw new Error('Construction preview renderer already has an active plan or is disposed');
    if (!view.planId || view.phase === 'cancelled' || view.modules.length === 0 || view.modules.length > maxModules) {
      throw new RangeError('Invalid construction preview plan');
    }
    const offset = snappedAnchor(anchorMeters);
    boundedCells(view.bounds);
    const primitives = outline(metricBounds(view.bounds, offset));
    const outlineLength = primitives.length;
    const modules: PreviewModule[] = [];
    const byId = new Map<string, PreviewModule>();
    for (const moduleView of view.modules) {
      if (!moduleView.moduleId || byId.has(moduleView.moduleId)) throw new RangeError('Duplicate or empty preview module ID');
      boundedCells(moduleView.bounds, view.bounds);
      const module: PreviewModule = {
        view: moduleView, bounds: metricBounds(moduleView.bounds, offset), parts: [], shown: 0, nextProgress: 0,
      };
      modules.push(module);
      byId.set(moduleView.moduleId, module);
    }
    const frame = editorAssistance(world);
    const owner = {};
    if (!frame.options.enabled) frame.configure({ enabled: true }).unwrap();
    frame.contribute(owner, primitives).unwrap();
    let closed = false;
    let boxes = 0;
    let changedParts = false;
    let latestTick = -1;

    const lease = {
      setModuleBoxes(moduleId: string, occupiedLocalCells: readonly Aabb[]) {
        if (closed) throw new Error('Construction preview is closed');
        const module = byId.get(moduleId);
        if (!module) throw new RangeError('Unknown construction preview module: ' + moduleId);
        const total = boxes - module.parts.length + occupiedLocalCells.length;
        if (total > maxBoxes) throw new RangeError('Construction preview exceeds its box limit');
        const parts = occupiedLocalCells.map(bounds => {
          boundedCells(bounds, module.view.bounds);
          return metricPart(metricBounds(bounds, offset));
        });
        module.parts = parts;
        boxes = total;
        changedParts = true;
      },
      sync(): boolean {
        if (closed) return false;
        if (view.phase === 'cancelled') {
          lease.close();
          return true;
        }
        if (view.tick === latestTick && !changedParts) return false;
        let changed = changedParts;
        for (const module of modules) {
          const progress = view.phase === 'preview' || !module.parts.length ? 0 : module.view.progress;
          if (!Number.isFinite(progress) || progress < 0 || progress > 1) throw new RangeError('Invalid preview growth progress');
          module.nextProgress = progress;
          changed ||= module.shown !== progress;
        }
        if (changed) {
          primitives.length = outlineLength;
          for (const { parts, bounds, nextProgress } of modules) {
            if (nextProgress === 0) continue;
            const plane = bounds.min[1] + (bounds.max[1] - bounds.min[1]) * nextProgress;
            for (const part of parts) {
              const height = Math.min(part.maxY, plane) - part.minY;
              if (height <= 0) continue;
              // Keep the solid's bottom fixed while its top moves up through the occupied volume.
              part.transform[5] = height;
              part.transform[13] = part.minY + height * .5;
              primitives.push(meshFor(part));
            }
          }
          frame.contribute(owner, primitives).unwrap();
          for (const module of modules) module.shown = module.nextProgress;
          changedParts = false;
        }
        latestTick = view.tick;
        return changed;
      },
      close() {
        if (closed) return;
        frame.release(owner);
        closed = true;
        if (active === lease) active = undefined;
      },
    };
    active = lease;
    return lease;
  }

  return {
    open,
    dispose() {
      if (disposed) return;
      active?.close();
      if (unitCube !== undefined) assets.release(unitCube).unwrap();
      unitCube = undefined;
      disposed = true;
    },
  };
}
