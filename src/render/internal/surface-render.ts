import type { EntityHandle } from '@forgeax/engine/ecs';
import { MeshRenderer } from '@forgeax/engine/render';
import type { AssetHandle } from '@forgeax/engine/types';
import type { SurfaceAppearance } from '../../contracts/services/material.ts';
import type { SurfaceRenderInput, SurfaceRenderResult, SurfaceRenderService } from '../../contracts/services/surface-render.ts';
import type { Ref } from '../../contracts/world.ts';
import { createSurfaceMaterials, surfaceMaterialKey, validSurfaceAppearance } from './surface-material.ts';

type Material = AssetHandle<'material'>;

interface Scope {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
}

interface OwnedSlot {
  readonly entity: EntityHandle;
  readonly slot: number;
  readonly baseMaterial: Material;
  readonly material: Material;
}

interface NativeEdit {
  readonly entity: EntityHandle;
  readonly before: Material[];
  readonly after: Material[];
}

const slotKey = (entity: EntityHandle, slot: number) => `${entity}/${slot}`;
const refKey = ({ entityId, partId }: Ref) => JSON.stringify([entityId, partId]);
const stableId = (value: string) => typeof value === 'string' && value.trim().length > 0;
const ordinal = (value: number) => Number.isSafeInteger(value) && value >= 0;

function sameScope(left: Scope, right: Scope) {
  return left.worldId === right.worldId && left.sessionEpoch === right.sessionEpoch && left.worldRevision === right.worldRevision;
}

function failure(reason: Extract<SurfaceRenderResult, { ok: false }>['reason'], message: string): SurfaceRenderResult {
  return { ok: false, reason, message };
}

function previewByRef(input: SurfaceRenderInput) {
  const candidates = new Map<string, SurfaceAppearance>();
  for (const { ref, appearance } of input.preview?.changes ?? []) {
    const key = refKey(ref);
    if (ref.worldId !== input.worldId || !stableId(ref.entityId) ||
        (ref.partId !== undefined && !stableId(ref.partId)) || candidates.has(key) || !validSurfaceAppearance(appearance)) return;
    candidates.set(key, appearance);
  }
  return candidates;
}

export const surfaceRender: SurfaceRenderService = {
  bind({ world, assets }) {
    const factory = createSurfaceMaterials(assets);
    let scope: Scope | undefined;
    let slots = new Map<string, OwnedSlot>();
    let materials = new Map<string, Material>();
    let closed = false;

    function getNativeEdit(edits: Map<EntityHandle, NativeEdit>, entity: EntityHandle) {
      const prior = edits.get(entity);
      if (prior) return prior;
      const current = world.get(entity, MeshRenderer);
      if (!current.ok) return;
      const before = current.value.materials.slice();
      const edit = { entity, before, after: before.slice() };
      edits.set(entity, edit);
      return edit;
    }

    function restoreRemoved(edits: Map<EntityHandle, NativeEdit>, supplied: ReadonlySet<string>) {
      for (const [key, previous] of slots) {
        if (supplied.has(key)) continue;
        const edit = getNativeEdit(edits, previous.entity);
        if (edit?.before[previous.slot] === previous.material) edit.after[previous.slot] = previous.baseMaterial;
      }
    }

    function writeEdits(edits: Map<EntityHandle, NativeEdit>): number {
      const admitted: NativeEdit[] = [];
      let changedSlots = 0;
      try {
        for (const edit of edits.values()) {
          let changed = 0;
          for (const [index, material] of edit.after.entries()) if (material !== edit.before[index]) changed++;
          if (!changed) continue;
          world.set(edit.entity, MeshRenderer, { materials: edit.after }).unwrap();
          admitted.push(edit);
          changedSlots += changed;
        }
        return changedSlots;
      } catch (error) {
        const failures = [error];
        for (const { entity, before } of admitted.reverse()) {
          const restore = world.set(entity, MeshRenderer, { materials: before });
          if (!restore.ok) failures.push(restore.error);
        }
        if (failures.length > 1) throw new AggregateError(failures, '材质槽回滚失败，请重新打开此场景。');
        throw error;
      }
    }

    function present(input: SurfaceRenderInput): SurfaceRenderResult {
      const { worldId, worldRevision, sessionEpoch, bindings, committed, preview } = input;
      if (closed || !stableId(worldId) || !ordinal(sessionEpoch) || !ordinal(worldRevision) ||
          (scope && (scope.worldId !== worldId || scope.sessionEpoch !== sessionEpoch || scope.worldRevision > worldRevision)) ||
          (committed && (committed.worldId !== worldId || committed.worldRevision !== worldRevision)) ||
          (preview && (!sameScope(input, preview.scope) || !stableId(preview.scope.selectionToken)))) {
        return failure('STALE_SCOPE', '当前场景版本与材质展示范围不一致。');
      }
      const candidates = previewByRef(input);
      if (!candidates) return failure('INVALID_BINDING', '材质预览包含重复目标或非法参数。');
      const unmatched = new Set(candidates.keys());
      const edits = new Map<EntityHandle, NativeEdit>();
      const supplied = new Set<string>();
      const resolved: { binding: SurfaceRenderInput['bindings'][number]; edit: NativeEdit; appearance: SurfaceAppearance | null }[] = [];
      for (const binding of bindings) {
        const { ref, entity, slot, baseMaterial } = binding;
        const key = slotKey(entity, slot);
        if (ref.worldId !== worldId || !stableId(ref.entityId) || (ref.partId !== undefined && !stableId(ref.partId)) ||
            !ordinal(slot) || supplied.has(key) || !assets.validate(baseMaterial, 'material').ok) {
          return failure('INVALID_BINDING', '表面缺少独立且有效的原生材质槽。');
        }
        const edit = getNativeEdit(edits, entity);
        const current = edit?.before[slot];
        if (!edit || current === undefined || (current !== baseMaterial && current !== slots.get(key)?.material)) {
          return failure('INVALID_BINDING', '原生材质槽的当前内容已变化。');
        }
        supplied.add(key);
        const exact = refKey(ref);
        const root = refKey({ worldId, entityId: ref.entityId });
        unmatched.delete(exact);
        unmatched.delete(root);
        const appearance = candidates.get(exact) ?? candidates.get(root) ?? committed?.read(ref) ?? null;
        if (appearance && !validSurfaceAppearance(appearance)) return failure('INVALID_BINDING', '已存材质参数非法。');
        resolved.push({ binding, edit, appearance });
      }
      if (unmatched.size) return failure('INVALID_BINDING', '预览目标没有可独立编辑的原生材质槽。');
      restoreRemoved(edits, supplied);

      const nextSlots = new Map<string, OwnedSlot>();
      const nextMaterials = new Map<string, Material>();
      let changedSlots: number;
      try {
        for (const { binding: { entity, slot, baseMaterial }, edit, appearance } of resolved) {
          let material = baseMaterial;
          if (appearance) {
            const key = surfaceMaterialKey(appearance);
            material = nextMaterials.get(key) ?? materials.get(key) ?? factory.create(appearance);
            nextMaterials.set(key, material);
            nextSlots.set(slotKey(entity, slot), { entity, slot, baseMaterial, material });
          }
          edit.after[slot] = material;
        }
        changedSlots = writeEdits(edits);
      } catch (error) {
        for (const [key, material] of nextMaterials) if (!materials.has(key)) assets.release(material).unwrap();
        return failure('NATIVE_UPDATE_FAILED', error instanceof Error ? error.message : '原生材质无法更新。');
      }

      for (const [key, material] of materials) if (!nextMaterials.has(key)) assets.release(material).unwrap();
      slots = nextSlots;
      materials = nextMaterials;
      scope = { worldId, worldRevision, sessionEpoch };
      return { ok: true, changedSlots };
    }

    return {
      present,
      dispose() {
        if (closed) return;
        closed = true;
        const edits = new Map<EntityHandle, NativeEdit>();
        const errors: unknown[] = [];
        const cleanup = (operation: () => void) => { try { operation(); } catch (error) { errors.push(error); } };
        restoreRemoved(edits, new Set());
        cleanup(() => { writeEdits(edits); });
        for (const material of materials.values()) cleanup(() => assets.release(material).unwrap());
        cleanup(factory.dispose);
        materials.clear();
        slots.clear();
        if (errors.length) throw new AggregateError(errors, '表面材质会话关闭失败。');
      },
    };
  },
};
