import type { MaterialDef, Ref, Vec3 } from '../../contracts/world.ts';
import type {
  MaterialRegistry, SurfaceAppearance, SurfaceCategory, SurfaceEditFailure, SurfaceEditPlan,
  SurfacePatch, SurfacePreset, SurfacePresetRef, SurfacePreviewSession, SurfaceScope, SurfaceSelection,
} from '../../contracts/services/material.ts';
import { legacyStoneMaterial } from './surface-presets.ts';

const maxTargets = 16_384;
const limits = { roughness: 1, metallic: 1, emissive: 50, normalStrength: 2, wetness: 1 } as const;
const categories = new Set<SurfaceCategory>(['stone', 'wood', 'metal', 'cloth', 'glass', 'emissive']);

const invalid = Object.freeze({ ok: false, code: 'INVALID_INPUT', message: '材质参数或目标无效。' } as const);
const unknown = Object.freeze({ ok: false, code: 'UNKNOWN_PRESET', message: '找不到该版本的材质预设。' } as const);
const empty = Object.freeze({ ok: false, code: 'EMPTY_SELECTION', message: '请先选择要修改的表面。' } as const);
const scopeChanged = Object.freeze({ ok: false, code: 'STALE_SCOPE', message: '世界或选中的目标已变化，请重新预览。' } as const);
const previewChanged = Object.freeze({ ok: false, code: 'STALE_PREVIEW', message: '该材质预览已变化或取消。' } as const);
const limited = Object.freeze({ ok: false, code: 'RESOURCE_LIMIT', message: '材质预览超出可处理的范围。' } as const);

type SurfaceParameters = { -readonly [K in keyof SurfaceAppearance]?: SurfaceAppearance[K] };
type ValidPatch = {
  readonly ok: true;
  readonly preset?: SurfaceAppearance;
  readonly category?: SurfaceCategory;
  readonly presetId?: string;
  readonly parameters: SurfaceParameters;
};

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function version(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function label(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length <= maximum && value.trim().length > 0;
}

function category(value: unknown): value is SurfaceCategory {
  return typeof value === 'string' && categories.has(value as SurfaceCategory);
}

function numberIn(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum;
}

function canonical(value: number): number {
  return value === 0 ? 0 : value;
}

function color(value: unknown): Vec3 | undefined {
  if (!Array.isArray(value) || value.length !== 3) return undefined;
  const [r, g, b] = value;
  return numberIn(r, 1) && numberIn(g, 1) && numberIn(b, 1)
    ? Object.freeze([canonical(r), canonical(g), canonical(b)] as const) : undefined;
}

function presetRef(value: unknown): SurfacePresetRef | undefined {
  if (!object(value) || Object.keys(value).length !== 2 || !label(value.id, 128) || !version(value.revision, 1)) return undefined;
  return Object.freeze({ id: value.id, revision: value.revision });
}

function snapshotAppearance(value: SurfaceAppearance): SurfaceAppearance | undefined {
  if (!object(value)) return undefined;
  const { roughness, metallic, emissive, normalStrength, wetness } = value;
  const tint = color(value.tint);
  const preset = presetRef(value.preset);
  if (!tint || !preset || !category(value.category) || !numberIn(roughness, 1) || !numberIn(metallic, 1) ||
      !numberIn(emissive, 50) || !numberIn(normalStrength, 2) || !numberIn(wetness, 1)) return undefined;
  return Object.freeze({
    preset, category: value.category, tint, roughness: canonical(roughness), metallic: canonical(metallic),
    emissive: canonical(emissive), normalStrength: canonical(normalStrength), wetness: canonical(wetness),
  });
}

function key(ref: SurfacePresetRef): string {
  return ref.id + '@' + ref.revision;
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function toPreset(registryKey: string, input: SurfacePreset): SurfacePreset {
  const { id, revision, name, material } = input;
  const appearance = snapshotAppearance(input.appearance);
  if (registryKey !== key(input) || !label(name, 80) || !appearance || id !== appearance.preset.id ||
      revision !== appearance.preset.revision || material.id !== id || !/^#[0-9a-f]{6}$/i.test(material.baseColor) ||
      material.roughness !== appearance.roughness || material.metallic !== appearance.metallic ||
      !Number.isFinite(material.density) || material.density <= 0 || !label(material.semanticClass, 128)) {
    throw new Error('Invalid surface preset: ' + registryKey);
  }
  return Object.freeze({ id, revision, name, material: Object.freeze({ ...material }), appearance });
}

function readPatch(patch: SurfacePatch, find: (ref: SurfacePresetRef) => SurfacePreset | undefined): ValidPatch | SurfaceEditFailure {
  if (!object(patch) || Object.keys(patch).some(field => field !== 'preset' && field !== 'values')) return invalid;
  let preset: SurfaceAppearance | undefined;
  if (Object.hasOwn(patch, 'preset')) {
    const ref = presetRef(patch.preset);
    if (!ref) return invalid;
    const found = find(ref);
    if (!found) return unknown;
    preset = found.appearance;
  }
  const raw = patch.values;
  if (Object.hasOwn(patch, 'values') && !object(raw)) return invalid;
  const fields = Object.entries(raw ?? {});
  if (!preset && fields.length === 0) return invalid;
  const parameters: SurfaceParameters = {};
  let expectedCategory: SurfaceCategory | undefined;
  let presetId: string | undefined;
  for (const [field, value] of fields) {
    if (field === 'tint') {
      const tint = color(value);
      if (!tint) return invalid;
      parameters.tint = tint;
    } else if (field === 'category') {
      if (!category(value)) return invalid;
      expectedCategory = value;
    } else if (field === 'preset') {
      if (!label(value, 128)) return invalid;
      presetId = value;
    } else {
      if (!Object.hasOwn(limits, field)) return invalid;
      const scalar = field as keyof typeof limits;
      if (!numberIn(value, limits[scalar])) return invalid;
      parameters[scalar] = canonical(value);
    }
  }
  return { ok: true, preset, category: expectedCategory, presetId, parameters };
}

function checkedScope(value: SurfaceScope): boolean {
  return object(value) && label(value.worldId, 256) && version(value.sessionEpoch, 0) &&
    version(value.worldRevision, 0) && label(value.selectionToken, 256);
}

function sameScope(left: SurfaceScope, right: SurfaceScope): boolean {
  return left.worldId === right.worldId && left.sessionEpoch === right.sessionEpoch &&
    left.worldRevision === right.worldRevision && left.selectionToken === right.selectionToken;
}

function targetOrder(left: Ref, right: Ref): number {
  return compare(left.entityId, right.entityId) || compare(left.partId ?? '', right.partId ?? '');
}

function readTargets(selection: SurfaceSelection) {
  const { targets, scope } = selection;
  if (!Array.isArray(targets)) return invalid;
  if (!targets.length) return empty;
  if (targets.length > maxTargets) return limited;
  for (const target of targets) {
    const ref = target?.ref;
    if (!object(ref) || ref.worldId !== scope.worldId || !label(ref.entityId, 256) ||
        (ref.partId !== undefined && !label(ref.partId, 256))) return invalid;
  }
  const ordered = [...targets].sort((left, right) => targetOrder(left.ref, right.ref));
  for (let index = 1; index < ordered.length; index++) {
    if (targetOrder(ordered[index - 1]!.ref, ordered[index]!.ref) === 0) return invalid;
  }
  return { ok: true as const, ordered };
}

function bindPreview(readSelection: () => SurfaceSelection | undefined,
  find: (ref: SurfacePresetRef) => SurfacePreset | undefined): SurfacePreviewSession {
  let current: ReturnType<SurfacePreviewSession['read']> = null;
  let revision = 0;
  return {
    read: () => current,
    preview(scope, patch) {
      const selection = readSelection();
      if (!checkedScope(scope) || !selection || !checkedScope(selection.scope) || !sameScope(scope, selection.scope)) return scopeChanged;
      const valid = readPatch(patch, find);
      if (!valid.ok) return valid;
      const targets = readTargets(selection);
      if (!targets.ok) return targets;
      const defaultAppearance = find({ id: 'stone-limestone', revision: 1 })?.appearance;
      const changes: SurfaceEditPlan['changes'][number][] = [];
      for (const { ref, appearance } of targets.ordered) {
        const base = valid.preset ?? (appearance === null ? defaultAppearance : snapshotAppearance(appearance));
        if (!base || (valid.category !== undefined && valid.category !== base.category) ||
            (valid.presetId !== undefined && valid.presetId !== base.preset.id)) return invalid;
        changes.push(Object.freeze({ ref: Object.freeze({ worldId: ref.worldId, entityId: ref.entityId,
          ...(ref.partId !== undefined && { partId: ref.partId }) }), appearance: Object.freeze({ ...base, ...valid.parameters }) }));
      }
      if (revision >= Number.MAX_SAFE_INTEGER) return limited;
      const plan = Object.freeze({ scope: Object.freeze({ worldId: scope.worldId, sessionEpoch: scope.sessionEpoch,
        worldRevision: scope.worldRevision, selectionToken: scope.selectionToken }), changes: Object.freeze(changes) });
      current = Object.freeze({ previewRevision: ++revision, plan });
      return { ok: true, ...current };
    },
    prepareCommit(expectedPreviewRevision) {
      if (!current || expectedPreviewRevision !== current.previewRevision) return previewChanged;
      const selection = readSelection();
      const { plan } = current;
      if (!selection || !checkedScope(selection.scope) || !sameScope(plan.scope, selection.scope)) return scopeChanged;
      const targets = readTargets(selection);
      if (!targets.ok || plan.changes.length !== targets.ordered.length ||
          plan.changes.some((change, index) => targetOrder(change.ref, targets.ordered[index]!.ref) !== 0)) return scopeChanged;
      return { ok: true, plan };
    },
    cancel() { current = null; },
  };
}

type PresetEntries = readonly (readonly [string, SurfacePreset])[];

export function createMaterialRegistry(readEntries: () => PresetEntries): MaterialRegistry {
  let prior: PresetEntries | undefined;
  let byVersion = new Map<string, SurfacePreset>();
  let latest = new Map<string, SurfacePreset>();
  let presets: readonly SurfacePreset[] = [];
  function refresh() {
    const entries = readEntries();
    if (entries === prior) return;
    const ordered = entries.map(([name, value]) => toPreset(name, value))
      .sort((a, b) => compare(a.id, b.id) || a.revision - b.revision);
    byVersion = new Map(ordered.map(preset => [key(preset), preset]));
    latest = new Map(ordered.map(preset => [preset.id, preset]));
    presets = Object.freeze(ordered);
    prior = entries;
  }
  function read(ref: SurfacePresetRef) {
    refresh();
    return byVersion.get(key(ref));
  }
  return {
    list() { refresh(); return presets; },
    read,
    material(id): MaterialDef | undefined {
      refresh();
      return latest.get(id)?.material ?? (id === 'stone' ? legacyStoneMaterial : undefined);
    },
    bindPreview: readSelection => bindPreview(readSelection, read),
  };
}
