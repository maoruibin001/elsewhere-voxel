import type { MaterialRegistry, SurfaceEditPlan, SurfacePatch, SurfacePreset, SurfaceScope, SurfaceSelection } from './src/contracts/services/material.ts';
import type { ModelRoute, ModelSurfaceAuthorization, ModelSurfaceContext, ModelSurfaceResult } from './src/contracts/services/planner.ts';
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
const normalize = (value: string) => value.trim().normalize('NFKC').toLocaleLowerCase('zh-CN');

interface SurfacePlanSource {
  readonly requestId: string;
  readonly origin: 'text' | 'companion';
  readonly route: ModelRoute;
  readonly input: string;
  readonly rawOutput?: string;
}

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
  const presets = catalog.list();
  let modelPreview: { readonly previewRevision: number; readonly plan: SurfaceEditPlan; readonly selection: SurfaceSelection;
    readonly source: SurfacePlanSource } | undefined;
  let modelRevision = 0;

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

  function captureModel(scene: SurfaceScene, state: BrowserWorldState, stamp: Stamp,
    authorization: ModelSurfaceAuthorization, selectionToken: string) {
    const { targets, committed } = snapshot(scene, state, stamp);
    const scope = { ...stamp, selectionToken };
    const pairs: ModelSurfaceContext['pairs'][number][] = [];
    const edits: SurfaceEditPlan['changes'][number][] = [];
    const selected: SurfaceSelection['targets'][number][] = [];
    const usedTargets = new Set<string>();
    const presetsByName = new Map<string, SurfacePreset | null>();
    for (const preset of presets) {
      const name = normalize(preset.name);
      const existing = presetsByName.get(name);
      if (existing === null) continue;
      if (existing && existing.id !== preset.id) presetsByName.set(name, null);
      else if (!existing || preset.revision > existing.revision) presetsByName.set(name, preset);
    }
    const noCandidates = { wire: { pairs: [] }, accept: undefined };
    if (!authorization.edits.length) return noCandidates;
    for (const [index, edit] of authorization.edits.entries()) {
      const requested = normalize(edit.targetText);
      const exact = targets.filter(target => normalize(target.label) === requested);
      const matches = exact.length ? exact : targets.filter(target => target.ref.partId !== undefined &&
        normalize(target.label.split(' · ').at(-1)!) === requested);
      const target = matches[0];
      const preset = presetsByName.get(normalize(edit.presetText));
      if (matches.length !== 1 || !target || usedTargets.has(target.key) || !preset) return noCandidates;
      usedTargets.add(target.key);
      const entry = { ref: target.ref, appearance: committed.read(target.ref) };
      const child = catalog.bindPreview(() => ({ scope, targets: [entry] }));
      const proposed = child.preview(scope, { preset: { id: preset.id, revision: preset.revision },
        ...(edit.values && { values: edit.values }) });
      if (!proposed.ok) return noCandidates;
      edits.push(...proposed.plan.changes);
      selected.push(entry);
      pairs.push({ targetRef: 's' + (index + 1), targetLabel: target.label, presetRef: 'p' + (index + 1), presetLabel: preset.name });
    }
    return {
      wire: { pairs },
      accept(result: ModelSurfaceResult['surface'], source: SurfacePlanSource) {
        if (result.edits.length !== pairs.length || result.edits.some((edit, index) =>
          edit.targetRef !== pairs[index]!.targetRef || edit.presetRef !== pairs[index]!.presetRef)) return;
        const plan = { scope, changes: edits };
        present(scene, state, stamp, plan);
        preview.cancel();
        selection = undefined;
        modelPreview = { plan, selection: { scope, targets: selected }, previewRevision: ++modelRevision, source };
        return modelPreview;
      },
    };
  }

  return {
    presets,
    targets(scene: SurfaceScene, worldId: string) { return choices(scene.surfaceTargets(worldId)); },
    select,
    present,
    captureModel,
    readPreview() { return modelPreview ?? preview.read(); },
    preview(scope: SurfaceScope, patch: SurfacePatch) {
      const result = preview.preview(scope, patch);
      if (result.ok) modelPreview = undefined;
      return result;
    },
    cancel() { selection = undefined; modelPreview = undefined; preview.cancel(); },
    planEdit(state: BrowserWorldState, expectedPreviewRevision: number) {
      if (modelPreview?.previewRevision === expectedPreviewRevision) {
        return stored.planEdit(state, modelPreview.plan, modelPreview.selection, catalog);
      }
      if (!selection) return { ok: false as const, reason: 'STALE_SCOPE', message: '请选择并重新预览材质。' };
      const prepared = preview.prepareCommit(expectedPreviewRevision);
      return prepared.ok ? stored.planEdit(state, prepared.plan, selection, catalog) : prepared;
    },
    planUndo: stored.planUndo,
  };
}
