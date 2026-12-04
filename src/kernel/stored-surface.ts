import type { SurfaceAppearance, SurfaceCategory, SurfaceScope } from '../contracts/services/material.ts';
import type { StoredSurfaceEdit, StoredSurfaceOverride, StoredSurfaceService } from '../contracts/services/stored-surface.ts';
import type { BrowserWorldState, StoredEditReceipt, WorldStoreFailure } from '../contracts/services/world.ts';
import type { JsonValue, Ref, Vec3 } from '../contracts/world.ts';
import { canonicalJson } from './replay.ts';
import { isStructureRevision, latestStoredStructureRevision } from './stored-structure-data.ts';

const targetLimit = 16_384;
const historyLimit = 64;
const historyTargetLimit = 32_768;
const durableRoot = /^(?:house|structure)-[1-9][0-9]*$/u;
const categories: ReadonlySet<string> = new Set<SurfaceCategory>(['stone', 'wood', 'metal', 'cloth', 'glass', 'emissive']);

type Applied = { readonly row: StoredSurfaceOverride; readonly revision: number };
type Ledger = { readonly edits: readonly StoredSurfaceEdit[]; readonly count: number;
  readonly latest: ReadonlyMap<string, Applied> };

function failure(reason: string, message: string): WorldStoreFailure { return { ok: false, reason, message }; }
const invalid = failure('INVALID_SURFACE', '表面数据或目标引用无效。');
const conflict = failure('CONFLICT', '世界或选择已经变化，请重新预览材质。');
const missing = failure('TARGET_GONE', '选中的原件或部件已经不存在。');
const limited = failure('RESOURCE_LIMIT', '表面范围或编辑历史超过存档容量。');
const unknownPreset = failure('UNKNOWN_PRESET', '找不到这个确切版本的材质预设。');

function fields(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable === true && 'value' in descriptor;
    });
}

function dense(value: unknown, limit: number): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > limit ||
      Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (descriptor?.enumerable !== true || !('value' in descriptor)) return false;
  }
  return true;
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
}

function inRange(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}

function surfaceCategory(value: unknown): value is SurfaceCategory {
  return typeof value === 'string' && categories.has(value);
}

function refOf(value: unknown): Ref | null {
  const hasPart = !!value && typeof value === 'object' && Object.hasOwn(value, 'partId');
  if (!fields(value, hasPart ? ['worldId', 'entityId', 'partId'] : ['worldId', 'entityId']) ||
      !label(value.worldId) || !label(value.entityId) || (hasPart && !label(value.partId))) return null;
  const { worldId, entityId, partId } = value;
  return Object.freeze({ worldId, entityId, ...(typeof partId === 'string' ? { partId } : {}) });
}

function key(ref: Pick<Ref, 'entityId' | 'partId'>): string {
  return `${ref.entityId}\0${ref.partId ?? ''}`;
}

function appearanceOf(value: unknown): SurfaceAppearance | null {
  if (!fields(value, ['preset', 'category', 'tint', 'roughness', 'metallic', 'emissive', 'normalStrength', 'wetness'])) return null;
  const { preset, category, tint, roughness, metallic, emissive, normalStrength, wetness } = value;
  if (!fields(preset, ['id', 'revision']) || !label(preset.id) || !isStructureRevision(preset.revision) || preset.revision === 0 ||
      !surfaceCategory(category) || !dense(tint, 3) || tint.length !== 3 ||
      !inRange(roughness, 1) || !inRange(metallic, 1) || !inRange(emissive, 50) || !inRange(normalStrength, 2) || !inRange(wetness, 1)) return null;
  const [red, green, blue] = tint;
  if (!inRange(red, 1) || !inRange(green, 1) || !inRange(blue, 1)) return null;
  const linear: Vec3 = Object.freeze([red, green, blue]);
  return Object.freeze({ preset: Object.freeze({ id: preset.id, revision: preset.revision }), category,
    tint: linear, roughness, metallic, emissive, normalStrength, wetness });
}

function rowOf(value: unknown, worldId?: string): StoredSurfaceOverride | null {
  if (!fields(value, ['ref', 'appearance'])) return null;
  const ref = refOf(value.ref);
  const appearance = appearanceOf(value.appearance);
  return ref && (worldId === undefined || ref.worldId === worldId) && appearance ? Object.freeze({ ref, appearance }) : null;
}

function sameScope(value: unknown, trusted: unknown, revision: number): value is SurfaceScope {
  const keys = ['worldId', 'sessionEpoch', 'worldRevision', 'selectionToken'];
  return fields(value, keys) && fields(trusted, keys) && label(value.worldId) && isStructureRevision(value.sessionEpoch) &&
    value.worldRevision === revision && label(value.selectionToken) && keys.every(name => value[name] === trusted[name]);
}

function rootIds(state: BrowserWorldState): ReadonlySet<string> {
  const roots = new Set(state.houses.map(house => house.id));
  for (const structure of state.structureState?.structures ?? []) roots.add(structure.id);
  return roots;
}

function hasRoot(ref: Ref, roots: ReadonlySet<string>): boolean {
  return !durableRoot.test(ref.entityId) || roots.has(ref.entityId);
}

function surfaceLedger(state: BrowserWorldState, expectedWorldId?: string): Ledger | null {
  const latest = new Map<string, Applied>();
  const property = Object.getOwnPropertyDescriptor(state, 'surfaceState');
  if (!property) return { edits: [], count: 0, latest };
  if (property.enumerable !== true || !('value' in property)) return null;
  const layer: unknown = property.value;
  if (!fields(layer, ['schemaVersion', 'edits']) || layer.schemaVersion !== 1 || !dense(layer.edits, historyLimit) || !layer.edits.length) return null;
  const edits: StoredSurfaceEdit[] = [];
  let lastRevision = 0;
  let lastHouseDepth = 0;
  let count = 0;
  let worldId = expectedWorldId;
  for (const value of layer.edits) {
    if (!fields(value, ['revision', 'houseUndoDepth', 'changes']) || !isStructureRevision(value.revision) ||
        value.revision <= lastRevision || value.revision > state.revision || !isStructureRevision(value.houseUndoDepth) ||
        value.houseUndoDepth < lastHouseDepth || value.houseUndoDepth > state.undo.length || value.houseUndoDepth >= value.revision ||
        !dense(value.changes, targetLimit) || value.changes.length === 0 || (count += value.changes.length) > historyTargetLimit) return null;
    const { revision, houseUndoDepth } = value;
    const changes: StoredSurfaceOverride[] = [];
    let lastKey = '';
    for (const change of value.changes) {
      const row = rowOf(change, worldId);
      if (!row) return null;
      worldId ??= row.ref.worldId;
      const address = key(row.ref);
      if (address <= lastKey) return null;
      lastKey = address;
      changes.push(row);
      latest.set(address, { row, revision });
    }
    edits.push({ revision, houseUndoDepth, changes });
    lastRevision = revision;
    lastHouseDepth = houseUndoDepth;
  }
  return { edits, count, latest };
}

function validBase(value: unknown): value is BrowserWorldState {
  return !!value && typeof value === 'object' && (value as BrowserWorldState).schemaVersion === 1 &&
    isStructureRevision((value as BrowserWorldState).revision) && Array.isArray((value as BrowserWorldState).houses) &&
    Array.isArray((value as BrowserWorldState).undo);
}

export function isStoredSurfaceSnapshot(state: unknown, worldId?: string): boolean {
  return validBase(state) && surfaceLedger(state, worldId) !== null;
}

function sortRows(a: StoredSurfaceOverride, b: StoredSurfaceOverride): number {
  const left = key(a.ref), right = key(b.ref);
  return left < right ? -1 : left > right ? 1 : 0;
}

function same(left: unknown, right: unknown): boolean {
  return left === right || (left !== undefined && right !== undefined && canonicalJson(left as JsonValue) === canonicalJson(right as JsonValue));
}

function withSurfaceEdits(state: BrowserWorldState, revision: number, edits: readonly StoredSurfaceEdit[]): BrowserWorldState {
  const { surfaceState: _removed, ...other } = state;
  return { ...other, revision, ...(edits.length ? { surfaceState: { schemaVersion: 1, edits } as const } : {}) };
}

function effective(ref: Ref, ledger: Ledger): SurfaceAppearance | null {
  const exact = ledger.latest.get(key(ref));
  if (ref.partId === undefined) return exact?.row.appearance ?? null;
  const root = ledger.latest.get(key({ entityId: ref.entityId }));
  return (root && (!exact || root.revision > exact.revision) ? root : exact)?.row.appearance ?? null;
}

export const storedSurface: StoredSurfaceService = {
  planEdit(state, plan, selection, catalog) {
    if (!validBase(state) || !plan || !selection || typeof catalog?.read !== 'function') return invalid;
    if (!sameScope(plan.scope, selection.scope, state.revision)) return conflict;
    const { worldId } = plan.scope;
    const ledger = surfaceLedger(state, worldId);
    if (!ledger) return invalid;
    if (state.revision >= Number.MAX_SAFE_INTEGER || ledger.edits.length >= historyLimit ||
        plan.changes?.length > targetLimit || ledger.count + plan.changes?.length > historyTargetLimit) return limited;
    if (!dense(plan.changes, targetLimit) || !dense(selection.targets, targetLimit) || !plan.changes.length ||
        plan.changes.length !== selection.targets.length) return invalid;
    const roots = rootIds(state);
    const expected = new Set<string>();
    for (const item of selection.targets) {
      if (!fields(item, ['ref', 'appearance'])) return invalid;
      const ref = refOf(item.ref);
      if (!ref || ref.worldId !== worldId) return invalid;
      if (!hasRoot(ref, roots)) return missing;
      const address = key(ref);
      if (expected.has(address)) return invalid;
      expected.add(address);
    }
    const changes: StoredSurfaceOverride[] = [];
    for (const change of plan.changes) {
      const row = rowOf(change, worldId);
      if (!row || !expected.delete(key(row.ref))) return invalid;
      const ref = row.appearance.preset;
      const preset = catalog.read(ref);
      if (!preset || preset.id !== ref.id || preset.revision !== ref.revision || preset.appearance.category !== row.appearance.category) return unknownPreset;
      changes.push(row);
    }
    const revision = state.revision + 1;
    const edit = { revision, houseUndoDepth: state.undo.length, changes: changes.sort(sortRows) };
    return { ok: true, nextState: structuredClone(withSurfaceEdits(state, revision, [...ledger.edits, edit])), receipt: { type: 'edit-surface', revision } };
  },
  planUndo(state) {
    if (!validBase(state)) return invalid;
    const ledger = surfaceLedger(state);
    if (!ledger) return invalid;
    const latest = ledger.edits.at(-1);
    if (!latest || latest.houseUndoDepth !== state.undo.length || latest.revision <= Math.max(latestStoredStructureRevision(state),
      state.environmentState?.edits.at(-1)?.revision ?? 0, state.waterState?.edits.at(-1)?.revision ?? 0,
      state.fireWeatherState?.edits.at(-1)?.revision ?? 0)) return null;
    if (state.revision >= Number.MAX_SAFE_INTEGER) return limited;
    const revision = state.revision + 1;
    return { ok: true, nextState: structuredClone(withSurfaceEdits(state, revision, ledger.edits.slice(0, -1))), receipt: { type: 'undo-surface', revision } };
  },
  project(state, worldId, liveRefs) {
    if (!validBase(state) || !label(worldId)) return invalid;
    if (liveRefs?.length > targetLimit) return limited;
    if (!dense(liveRefs, targetLimit)) return invalid;
    const ledger = surfaceLedger(state, worldId);
    if (!ledger) return invalid;
    const roots = rootIds(state);
    const seen = new Set<string>();
    const index = new Map<string, SurfaceAppearance>();
    const entries: StoredSurfaceOverride[] = [];
    for (const value of liveRefs) {
      const ref = refOf(value);
      if (!ref || ref.worldId !== worldId) return invalid;
      const address = key(ref);
      if (seen.has(address)) continue;
      seen.add(address);
      if (!hasRoot(ref, roots)) continue;
      const appearance = effective(ref, ledger);
      if (appearance) {
        index.set(address, appearance);
        entries.push(Object.freeze({ ref, appearance }));
      }
    }
    return { ok: true, projection: Object.freeze({ worldId, worldRevision: state.revision,
      entries: Object.freeze(entries.sort(sortRows)), read(ref: Ref) { return ref?.worldId === worldId ? index.get(key(ref)) ?? null : null; } }) };
  },
};

export function validStoredSurfaceTransition(before: BrowserWorldState, after: BrowserWorldState, receipt: StoredEditReceipt): boolean {
  if (receipt.type === 'undo-surface') {
    const expected = storedSurface.planUndo(before);
    return !!expected?.ok && same(expected.nextState, after) && same(expected.receipt, receipt);
  }
  if (receipt.type !== 'edit-surface') {
    if (receipt.type === 'undo' && before.surfaceState?.edits.at(-1)?.houseUndoDepth === before.undo.length) return false;
    return same(before.surfaceState, after.surfaceState);
  }
  const latest = after.surfaceState?.edits.at(-1);
  if (!latest || latest.revision !== after.revision || latest.houseUndoDepth !== before.undo.length) return false;
  const roots = rootIds(before);
  if (latest.changes.some(change => !hasRoot(change.ref, roots))) return false;
  const prefix = before.surfaceState?.edits ?? [];
  return same(withSurfaceEdits(before, after.revision, [...prefix, latest]), after) &&
    same({ type: 'edit-surface', revision: after.revision }, receipt);
}
