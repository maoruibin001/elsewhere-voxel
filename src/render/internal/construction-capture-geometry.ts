import type { EntityHandle } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { Materials, MeshFilter, MeshRenderer, Visibility, VisibilityStateValue } from '@forgeax/engine/render';
import { Transform } from '@forgeax/engine/scene';
import type { AssetHandle } from '@forgeax/engine/types';
import type { ConstructionPreviewHost, ConstructionPreviewRenderer } from '../../contracts/services/render.ts';
import type { Aabb, Vec3 } from '../../contracts/world.ts';
import { boundedCells, maxBoxes, maxModules, metricBounds, snappedAnchor } from './construction-preview.ts';

type View = Parameters<ConstructionPreviewRenderer['open']>[0];

/** Join the live SDK entity to episode-stable IDs allocated by the host. */
export interface ConstructionCaptureBinding {
  readonly visualEntity: number;
  readonly moduleId: string;
  readonly boxIndex: number;
}

interface Part {
  readonly entity: EntityHandle;
  readonly binding: ConstructionCaptureBinding;
  readonly bounds: Aabb;
  readonly pos: [number, number, number];
  readonly scale: [number, number, number];
  height: number;
}

interface Module {
  readonly view: View['modules'][number];
  readonly bounds: Aabb;
  parts?: readonly Part[];
  progress: number;
}

/** Capture-world-only geometry. Uses the standard opaque pass, with no physics or editor contribution. */
export function createConstructionCaptureGeometry({ world, assets }: ConstructionPreviewHost) {
  let mesh: AssetHandle<'mesh'> | undefined;
  let material: AssetHandle<'material'> | undefined;
  let active: { close(): void } | undefined;
  let disposed = false;

  function open(view: View, anchorMeters: Vec3) {
    if (disposed || active) throw new Error('Construction capture geometry already has an active plan or is disposed');
    if (!view.planId || view.phase === 'cancelled' || view.modules.length === 0 || view.modules.length > maxModules) {
      throw new RangeError('Invalid construction capture plan');
    }
    const anchor = snappedAnchor(anchorMeters);
    boundedCells(view.bounds);
    metricBounds(view.bounds, anchor);
    const modules = new Map<string, Module>();
    for (const moduleView of view.modules) {
      if (!moduleView.moduleId || modules.has(moduleView.moduleId)) throw new RangeError('Invalid construction capture module ID');
      boundedCells(moduleView.bounds, view.bounds);
      modules.set(moduleView.moduleId, { view: moduleView, bounds: metricBounds(moduleView.bounds, anchor), progress: 0 });
    }

    let boxCount = 0;
    let closed = false;
    let dirty = false;
    const lease = {
      setModuleBoxes(moduleId: string, occupiedLocalCells: readonly Aabb[]) {
        if (closed) throw new Error('Construction capture geometry is closed');
        const module = modules.get(moduleId);
        if (!module || module.parts) throw new RangeError('Construction capture boxes require an unassigned module');
        if (boxCount + occupiedLocalCells.length > maxBoxes) throw new RangeError('Construction capture geometry exceeds its box limit');
        const boxes = occupiedLocalCells.map(box => {
          boundedCells(box, module.view.bounds);
          return metricBounds(box, anchor);
        });
        mesh ??= assets.create(createBoxGeometry(1, 1, 1).unwrap()).unwrap();
        material ??= assets.create(Materials.standard({ baseColor: [.17, .72, .64, 1], roughness: .8 })).unwrap();
        const parts: Part[] = [];
        try {
          for (const [boxIndex, bounds] of boxes.entries()) {
            const { min, max } = bounds;
            const pos: Part['pos'] = [(min[0] + max[0]) * .5, (min[1] + max[1]) * .5, (min[2] + max[2]) * .5];
            const scale: Part['scale'] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
            const entity = world.spawn(
              { component: Transform, data: { pos, scale } },
              { component: MeshFilter, data: { assetHandle: mesh } },
              { component: MeshRenderer, data: { materials: [material], preparePipelines: true } },
              { component: Visibility, data: { state: VisibilityStateValue.hidden } },
            ).unwrap();
            parts.push({ entity, binding: { visualEntity: entity, moduleId, boxIndex }, bounds, pos, scale, height: 0 });
          }
        } catch (error) {
          for (const part of parts) world.despawn(part.entity).unwrap();
          throw error;
        }
        module.parts = parts;
        boxCount += parts.length;
        dirty = true;
      },
      sync(): boolean {
        if (closed) return false;
        if (view.phase === 'cancelled') {
          lease.close();
          return true;
        }
        for (const module of modules.values()) {
          const progress = module.view.progress;
          if (!Number.isFinite(progress) || progress < 0 || progress > 1) throw new RangeError('Invalid construction capture progress');
        }
        let changed = false;
        for (const module of modules.values()) {
          const progress = view.phase === 'preview' ? 0 : module.view.progress;
          if (!module.parts || (!dirty && module.progress === progress)) continue;
          module.progress = progress;
          const plane = module.bounds.min[1] + (module.bounds.max[1] - module.bounds.min[1]) * progress;
          for (const part of module.parts) {
            const height = Math.max(0, Math.min(part.bounds.max[1], plane) - part.bounds.min[1]);
            if (height === part.height) continue;
            if (height > 0) {
              part.pos[1] = part.bounds.min[1] + height * .5;
              part.scale[1] = height;
              world.set(part.entity, Transform, { pos: part.pos, scale: part.scale }).unwrap();
            }
            if (part.height === 0 || height === 0) {
              const state = height === 0 ? VisibilityStateValue.hidden : VisibilityStateValue.visible;
              world.set(part.entity, Visibility, { state }).unwrap();
            }
            part.height = height;
            changed = true;
          }
        }
        dirty = false;
        return changed;
      },
      /** A detached snapshot for joining the visible row table from the next draw. */
      bindings(): readonly ConstructionCaptureBinding[] {
        const result: ConstructionCaptureBinding[] = [];
        if (!closed) for (const module of modules.values()) {
          if (module.parts) for (const part of module.parts) {
            if (part.height > 0) result.push(part.binding);
          }
        }
        return result;
      },
      close() {
        if (closed) return;
        for (const module of modules.values()) {
          if (module.parts) for (const part of module.parts) world.despawn(part.entity).unwrap();
        }
        closed = true;
        active = undefined;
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
      if (mesh !== undefined) assets.release(mesh).unwrap();
      if (material !== undefined) assets.release(material).unwrap();
      disposed = true;
    },
  };
}
