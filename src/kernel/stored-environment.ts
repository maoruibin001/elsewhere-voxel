import type { StoredEnvironmentRequest, StoredEnvironmentService } from '../contracts/services/environment.ts';
import type { BrowserWorldState, StoredEditReceipt, StoredEnvironmentEdit, WorldStoreFailure } from '../contracts/services/world.ts';
import type { EnvironmentState, JsonValue } from '../contracts/world.ts';
import { normalizeEnvironmentState } from './environment-state.ts';
import { canonicalJson } from './replay.ts';
import { isStructureRevision, latestStoredStructureRevision } from './stored-structure-data.ts';

const maxEdits = 64;
const maxPresets = 32;

function fields(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => {
      const property = Object.getOwnPropertyDescriptor(value, key);
      return property?.enumerable === true && 'value' in property;
    });
}

function validName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 40 && value.trim() === value &&
    !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value);
}

function list(value: unknown, maxSize: number): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maxSize ||
      Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) {
    const property = Object.getOwnPropertyDescriptor(value, index);
    if (property?.enumerable !== true || !('value' in property)) return false;
  }
  return true;
}

function same(left: unknown, right: unknown) {
  return left === right || (left !== undefined && right !== undefined &&
    canonicalJson(left as JsonValue) === canonicalJson(right as JsonValue));
}

export function isStoredEnvironmentSnapshot(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const property = Object.getOwnPropertyDescriptor(value, 'environmentState');
  if (!property) return true;
  if (property.enumerable !== true || !('value' in property)) return false;
  const record: unknown = property.value;
  const { revision, undo } = value as BrowserWorldState;
  if (!isStructureRevision(revision) || !Array.isArray(undo) || !fields(record, ['schemaVersion', 'current', 'presets', 'edits']) ||
      record.schemaVersion !== 1 || !list(record.presets, maxPresets) || !list(record.edits, maxEdits) || record.edits.length === 0) return false;
  let current = normalizeEnvironmentState(record.current);
  if (!current) return false;
  const presets = new Map<string, EnvironmentState>();
  for (const item of record.presets) {
    if (!fields(item, ['name', 'environment']) || !validName(item.name) || presets.has(item.name)) return false;
    const setting = normalizeEnvironmentState(item.environment);
    if (!setting) return false;
    presets.set(item.name, setting);
  }
  let nextRevision = revision + 1;
  let nextUndoDepth = undo.length;
  for (let index = record.edits.length - 1; index >= 0; index--) {
    const edit: unknown = record.edits[index];
    const hasName = !!edit && typeof edit === 'object' && Object.hasOwn(edit, 'savedAs');
    const keys = hasName ? ['revision', 'houseUndoDepth', 'before', 'savedAs'] : ['revision', 'houseUndoDepth', 'before'];
    if (!fields(edit, keys) || !isStructureRevision(edit.revision) || edit.revision === 0 || edit.revision >= nextRevision ||
        !isStructureRevision(edit.houseUndoDepth) || edit.houseUndoDepth > nextUndoDepth || edit.houseUndoDepth >= edit.revision) return false;
    const earlier = edit.before === null ? null : normalizeEnvironmentState(edit.before);
    if (index === 0 ? edit.before !== null : !earlier) return false;
    if (hasName) {
      if (!validName(edit.savedAs) || !same(presets.get(edit.savedAs), current)) return false;
      presets.delete(edit.savedAs);
    } else if (same(earlier, current)) return false;
    current = earlier;
    nextRevision = edit.revision;
    nextUndoDepth = edit.houseUndoDepth;
  }
  return presets.size === 0;
}

function failure(reason: string, message: string): WorldStoreFailure {
  return { ok: false, reason, message };
}

const exhausted = failure('REVISION_EXHAUSTED', '该世界无法再生成新的编辑版本。');

export const storedEnvironment: StoredEnvironmentService = {
  planEdit(state, request) {
    if (state?.schemaVersion !== 1 || !isStructureRevision(state.revision) || !Array.isArray(state.undo) ||
        !isStoredEnvironmentSnapshot(state) || !request || !isStructureRevision(request.expectedRevision) ||
        (request.kind !== 'apply' && request.kind !== 'save')) return failure('INVALID_INPUT', '缺少有效的环境编辑请求。');
    if (request.expectedRevision !== state.revision) return failure('CONFLICT', '世界已有新修改，请重新确认环境。');
    if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted;
    const before = state.environmentState;
    const next = request.kind === 'apply' ? normalizeEnvironmentState(request.environment) : before?.current;
    if (!next) return failure('INVALID_INPUT', '缺少可保存的环境或参数无效。');
    const name = request.kind === 'apply' ? request.saveAs : request.name;
    const presets = before?.presets ?? [];
    if ((request.kind === 'save' || name !== undefined) && !validName(name)) {
      return failure('INVALID_NAME', '请输入 1 到 40 个字符的环境预设名。');
    }
    if (name !== undefined && presets.some(row => row.name === name)) return failure('PRESET_EXISTS', '已存在同名环境预设。');
    if (name === undefined && same(before?.current, next)) return failure('NO_CHANGE', '环境没有变化。');
    const edits = before?.edits ?? [];
    if (edits.length >= maxEdits || (name !== undefined && presets.length >= maxPresets)) {
      return failure('RESOURCE_LIMIT', '环境历史或预设已达到存档上限。');
    }
    const revision = state.revision + 1;
    const edit: StoredEnvironmentEdit = { revision, houseUndoDepth: state.undo.length, before: before?.current ?? null,
      ...(name === undefined ? {} : { savedAs: name }) };
    const nextState: BrowserWorldState = { ...state, revision, environmentState: {
      schemaVersion: 1, current: next, presets: name === undefined ? presets : [...presets, { name, environment: next }],
      edits: [...edits, edit],
    } };
    return { ok: true, nextState: structuredClone(nextState), receipt: { type: request.kind === 'apply' ? 'apply-environment' : 'save-environment', revision } };
  },

  planUndo(state) {
    if (!isStoredEnvironmentSnapshot(state)) return failure('INVALID_INPUT', '环境历史无效。');
    const { environmentState, ...world } = state;
    const latest = environmentState?.edits.at(-1);
    if (!environmentState || !latest || latest.houseUndoDepth !== state.undo.length ||
        latest.revision <= Math.max(latestStoredStructureRevision(state), state.waterState?.edits.at(-1)?.revision ?? 0,
          state.surfaceState?.edits.at(-1)?.revision ?? 0, state.fireWeatherState?.edits.at(-1)?.revision ?? 0)) return null;
    if (state.revision >= Number.MAX_SAFE_INTEGER) return exhausted;
    const revision = state.revision + 1;
    const nextState: BrowserWorldState = latest.before === null ? { ...world, revision } : { ...state, revision, environmentState: {
      ...environmentState, current: latest.before, presets: environmentState.presets.filter(preset => preset.name !== latest.savedAs),
      edits: environmentState.edits.slice(0, -1),
    } };
    return { ok: true, nextState: structuredClone(nextState), receipt: { type: 'undo-environment', revision } };
  },
};

export function validStoredEnvironmentTransition(before: BrowserWorldState, after: BrowserWorldState, receipt: StoredEditReceipt): boolean {
  if (receipt.type === 'undo-environment') {
    const expected = storedEnvironment.planUndo(before);
    return !!expected?.ok && same(expected.nextState, after) && same(expected.receipt, receipt);
  }
  if (receipt.type !== 'apply-environment' && receipt.type !== 'save-environment') {
    return same(before.environmentState, after.environmentState);
  }
  const target = after.environmentState;
  const last = target?.edits.at(-1);
  if (!target || !last || (receipt.type === 'save-environment' && last.savedAs === undefined)) return false;
  const expectedRevision = before.revision;
  const request: StoredEnvironmentRequest = receipt.type === 'save-environment'
    ? { kind: 'save', name: last.savedAs!, expectedRevision }
    : { kind: 'apply', environment: target.current, expectedRevision, ...(last.savedAs === undefined ? {} : { saveAs: last.savedAs }) };
  const expected = storedEnvironment.planEdit(before, request);
  return expected.ok && same(expected.nextState, after) && same(expected.receipt, receipt);
}
