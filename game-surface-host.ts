import type { MaterialRegistry, SurfaceEditPlan, SurfaceScope, SurfaceSelection } from './src/contracts/services/material.ts';
import type { StoredSurfaceService } from './src/contracts/services/stored-surface.ts';
import type { SurfaceRenderBinding, SurfaceRenderInput, SurfaceRenderResult } from './src/contracts/services/surface-render.ts';
import type { BrowserWorldState } from './src/contracts/services/world.ts';
import type { Ref } from './src/contracts/world.ts';

interface SurfaceTarget extends SurfaceRenderBinding { readonly label: string }

interface SurfaceScene {
  surfaceTargets(worldId: string): readonly SurfaceTarget[];
  presentSurfaces(input: SurfaceRenderInput): SurfaceRenderResult | undefined;
}

type Stamp = Pick<SurfaceScope, 'worldId' | 'sessionEpoch' | 'worldRevision'>;
const address = (ref: Ref) => JSON.stringify([ref.entityId, ref.partId ?? null]);

function choices(bindings: readonly SurfaceTarget[]) {
  const byAddress = new Map<string, { key: string; ref: Ref; label: string }>();
  for (const { ref, label } of bindings) {
    const root = { worldId: ref.worldId, entityId: ref.entityId };
    const rootKey = address(root);
    if (!byAddress.has(rootKey)) byAddress.set(rootKey, { key: rootKey, ref: root, label: label.split(' · ')[0]! });
    const key = address(ref);
    if (ref.partId !== undefined) byAddress.set(key, { key, ref, label });
  }
  return [...byAddress.values()];
}

export function createPrairieSurfaceHost(catalog: MaterialRegistry, stored: StoredSurfaceService) {
  let selection: SurfaceSelection | undefined;
  const preview = catalog.bindPreview(() => selection);

  function snapshot(scene: SurfaceScene, state: BrowserWorldState, stamp: Stamp) {
    const bindings = scene.surfaceTargets(stamp.worldId);
    const targets = choices(bindings);
    const committed = stored.project(state, stamp.worldId, targets.map(choice => choice.ref));
    if (!committed.ok) throw new Error(committed.message);
    return { bindings, targets, committed: committed.projection };
  }

  function present(scene: SurfaceScene, state: BrowserWorldState, stamp: Stamp, proposed?: SurfaceEditPlan) {
    const { bindings, committed } = snapshot(scene, state, stamp);
    const result = scene.presentSurfaces({ ...stamp, bindings, committed, ...(proposed && { preview: proposed }) });
    if (!result?.ok) throw new Error(result?.message ?? '此场景没有原生材质槽。');
    return result;
  }

  function select(scene: SurfaceScene, state: BrowserWorldState, stamp: Stamp, key: string, selectionToken: string) {
    const { targets, committed } = snapshot(scene, state, stamp);
    const target = targets.find(candidate => candidate.key === key);
    if (!target) { selection = undefined; return null; }
    selection = { scope: { ...stamp, selectionToken }, targets: [{ ref: target.ref, appearance: committed.read(target.ref) }] };
    return selection.scope;
  }

  return {
    presets: catalog.list(),
    targets(scene: SurfaceScene, worldId: string) { return choices(scene.surfaceTargets(worldId)); },
    select,
    present,
    readPreview: preview.read,
    preview: preview.preview,
    cancel() { selection = undefined; preview.cancel(); },
    planEdit(state: BrowserWorldState, expectedPreviewRevision: number) {
      if (!selection) return { ok: false as const, reason: 'STALE_SCOPE', message: '请选择并重新预览材质。' };
      const prepared = preview.prepareCommit(expectedPreviewRevision);
      return prepared.ok ? stored.planEdit(state, prepared.plan, selection, catalog) : prepared;
    },
    planUndo: stored.planUndo,
  };
}
