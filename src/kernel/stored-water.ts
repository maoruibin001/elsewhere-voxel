import type { StoredWaterEdit, StoredWaterEpisodeCompanion, StoredWaterRegion, StoredWaterService, StoredWaterState,
  StoredWaterTerrainEdit } from '../contracts/services/stored-water.ts';
import type { WaterSourceChange, WaterSourceSeed, WaterTerrainChange, WaterWorldArchive } from '../contracts/services/water-world.ts';
import type { BrowserWorldState, StoredEditReceipt, WorldStoreFailure } from '../contracts/services/world.ts';
import type { JsonValue } from '../contracts/world.ts';
import { canonicalJson } from './replay.ts';
import { isStructureRevision, latestStoredStructureRevision } from './stored-structure-data.ts';

const maxSources = 64;
const maxTerrainEdits = 256;
const maxRetainedColumns = 4096;
const maxHistory = 64;
const minFloor = -2_147_483_648;
const maxFloor = 2_147_483_647;
const maxDepthUnits = 65_535;
const safeId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;

function fail(reason: string, message: string): WorldStoreFailure { return { ok: false, reason, message }; }
const invalid = fail('INVALID_WATER', '水源、区域或地形列无效。');
const stale = fail('CONFLICT', '世界已有新修改，请重新确认水场。');
const missing = fail('TARGET_GONE', '水源或地形记录已不存在。');
const unchanged = fail('NO_CHANGE', '水源和地形没有变化。');
const limited = fail('RESOURCE_LIMIT', '水源、地形或撤销已超过存档容量。');

function object(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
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

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function meter(value: unknown, maxUnits: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && Number.isFinite(value * maxUnits);
}

function id(value: unknown): value is string { return typeof value === 'string' && safeId.test(value); }

function equal(left: unknown, right: unknown): boolean {
  return left === right || (left !== undefined && right !== undefined &&
    canonicalJson(left as JsonValue) === canonicalJson(right as JsonValue));
}

function regionOf(value: unknown): StoredWaterRegion | null {
  if (!object(value, ['regionId', 'seed', 'originCellX', 'originCellZ', 'width', 'height', 'metersPerCell', 'metersPerHeightUnit'])) return null;
  const { regionId, seed, originCellX, originCellZ, width, height, metersPerCell, metersPerHeightUnit } = value;
  const bound = Number.MAX_SAFE_INTEGER;
  if (!id(regionId) || !integer(seed, 0, 0xffffffff) || !integer(width, 1, 100_000) || !integer(height, 1, 100_000) ||
      width * height > 100_000 || !integer(originCellX, -bound, bound - width + 1) || !integer(originCellZ, -bound, bound - height + 1) ||
      !meter(metersPerCell, bound) || !meter(metersPerHeightUnit, maxFloor + maxDepthUnits)) return null;
  return { regionId, seed, originCellX, originCellZ, width, height, metersPerCell, metersPerHeightUnit };
}

function cellOf(region: StoredWaterRegion, cellX: unknown, cellZ: unknown): number {
  if (!integer(cellX, region.originCellX, region.originCellX + region.width - 1) ||
      !integer(cellZ, region.originCellZ, region.originCellZ + region.height - 1)) return -1;
  return (cellZ - region.originCellZ) * region.width + (cellX - region.originCellX);
}

function sourceOf(value: unknown, region: StoredWaterRegion): WaterSourceSeed | null {
  if (!object(value, ['id', 'cellX', 'cellZ', 'targetDepthUnits', 'maxUnitsPerTick'])) return null;
  const { id: key, cellX, cellZ, targetDepthUnits, maxUnitsPerTick } = value;
  if (!id(key) || cellOf(region, cellX, cellZ) < 0 || !integer(targetDepthUnits, 1, maxDepthUnits) || !integer(maxUnitsPerTick, 1, maxDepthUnits)) return null;
  return { id: key, cellX: cellX as number, cellZ: cellZ as number, targetDepthUnits, maxUnitsPerTick };
}

function columnOf(value: unknown, region: StoredWaterRegion): WaterTerrainChange | null {
  if (!object(value, ['cellX', 'cellZ', 'floorUnits', 'blocked'])) return null;
  const { cellX, cellZ, floorUnits, blocked } = value;
  if (cellOf(region, cellX, cellZ) < 0 || !integer(floorUnits, minFloor, maxFloor) || typeof blocked !== 'boolean') return null;
  return { cellX: cellX as number, cellZ: cellZ as number, floorUnits, blocked };
}

function sourceKey(edit: WaterSourceChange): string { return edit.kind === 'set' ? edit.source.id : edit.id; }

function compareIds(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }

function editOf(region: StoredWaterRegion, sources: unknown, terrain: unknown): Pick<StoredWaterEdit, 'sources' | 'terrain'> | null {
  if (!dense(sources, maxSources) || !dense(terrain, maxTerrainEdits)) return null;
  const sourceEdits = new Map<string, WaterSourceChange>();
  for (const value of sources) {
    let edit: WaterSourceChange;
    if (object(value, ['kind', 'source']) && value.kind === 'set') {
      const source = sourceOf(value.source, region);
      if (!source) return null;
      edit = { kind: 'set', source };
    } else if (object(value, ['kind', 'id']) && value.kind === 'remove' && id(value.id)) {
      edit = { kind: 'remove', id: value.id };
    } else return null;
    const key = sourceKey(edit);
    if (sourceEdits.has(key)) return null;
    sourceEdits.set(key, edit);
  }
  const terrainEdits = new Map<number, StoredWaterTerrainEdit>();
  for (const value of terrain) {
    const entry = object(value, ['cellX', 'cellZ', 'clear']) && value.clear === true && cellOf(region, value.cellX, value.cellZ) >= 0
      ? { cellX: value.cellX as number, cellZ: value.cellZ as number, clear: true as const } : columnOf(value, region);
    if (!entry) return null;
    const cell = cellOf(region, entry.cellX, entry.cellZ);
    if (terrainEdits.has(cell)) return null;
    terrainEdits.set(cell, entry);
  }
  return { sources: [...sourceEdits.values()].sort((a, b) => compareIds(sourceKey(a), sourceKey(b))),
    terrain: [...terrainEdits.entries()].sort((a, b) => a[0] - b[0]).map(([, entry]) => entry) };
}

function rosterOf(state: StoredWaterState | undefined, region: StoredWaterRegion) {
  return {
    sources: new Map(state?.sources.map(source => [source.id, source])),
    terrain: new Map(state?.terrain.map(column => [cellOf(region, column.cellX, column.cellZ), column])),
  };
}

function applyEdit(region: StoredWaterRegion, roster: ReturnType<typeof rosterOf>, edit: Pick<StoredWaterEdit, 'sources' | 'terrain'>) {
  let changed = false;
  for (const op of edit.sources) {
    if (op.kind === 'remove') {
      if (!roster.sources.delete(op.id)) return missing;
      changed = true;
    } else if (!equal(roster.sources.get(op.source.id), op.source)) {
      roster.sources.set(op.source.id, op.source);
      changed = true;
    }
  }
  for (const op of edit.terrain) {
    const cell = cellOf(region, op.cellX, op.cellZ);
    if ('clear' in op) {
      if (!roster.terrain.delete(cell)) return missing;
      changed = true;
    } else if (!equal(roster.terrain.get(cell), op)) {
      roster.terrain.set(cell, op);
      changed = true;
    }
  }
  if (roster.sources.size > maxSources || roster.terrain.size > maxRetainedColumns) return limited;
  return changed ? null : unchanged;
}

function materialize(region: StoredWaterRegion, roster: ReturnType<typeof rosterOf>, edits: readonly StoredWaterEdit[]): StoredWaterState {
  return { schemaVersion: 1, region, sources: [...roster.sources.values()].sort((a, b) => compareIds(a.id, b.id)),
    terrain: [...roster.terrain.entries()].sort((a, b) => a[0] - b[0]).map(([, column]) => column), edits };
}

function normalizeState(value: unknown, revision: number, houseUndoDepth: number): StoredWaterState | null {
  if (!object(value, ['schemaVersion', 'region', 'sources', 'terrain', 'edits']) || value.schemaVersion !== 1 ||
      !dense(value.sources, maxSources) || !dense(value.terrain, maxRetainedColumns) || !dense(value.edits, maxHistory) || !value.edits.length) return null;
  const region = regionOf(value.region);
  if (!region || value.sources.some(source => !sourceOf(source, region)) || value.terrain.some(column => !columnOf(column, region))) return null;
  const roster = rosterOf(undefined, region);
  const edits: StoredWaterEdit[] = [];
  let previousRevision = 0;
  let previousDepth = 0;
  for (const row of value.edits) {
    if (!object(row, ['revision', 'houseUndoDepth', 'sources', 'terrain']) || !integer(row.revision, previousRevision + 1, revision) ||
        !integer(row.houseUndoDepth, previousDepth, Math.min(row.revision - 1, houseUndoDepth))) return null;
    const edit = editOf(region, row.sources, row.terrain);
    if (!edit || applyEdit(region, roster, edit)) return null;
    edits.push({ ...edit, revision: row.revision, houseUndoDepth: row.houseUndoDepth });
    previousRevision = row.revision;
    previousDepth = row.houseUndoDepth;
  }
  const result = materialize(region, roster, edits);
  return equal(value, result) ? result : null;
}

export function isStoredWaterSnapshot(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const property = Object.getOwnPropertyDescriptor(value, 'waterState');
  if (!property) return true;
  if (property.enumerable !== true || !('value' in property)) return false;
  const { revision, undo } = value as BrowserWorldState;
  return isStructureRevision(revision) && Array.isArray(undo) && !!normalizeState(property.value, revision, undo.length);
}

function validBase(state: BrowserWorldState): boolean {
  return state?.schemaVersion === 1 && isStructureRevision(state.revision) && Array.isArray(state.undo) && isStoredWaterSnapshot(state);
}

export const storedWater: StoredWaterService = {
  planEdit(state, request) {
    if (!validBase(state) || !request || !isStructureRevision(request.expectedRevision)) return invalid;
    if (request.expectedRevision !== state.revision) return stale;
    if (state.revision >= Number.MAX_SAFE_INTEGER) return limited;
    const region = regionOf(request.region);
    if (!region || (state.waterState && !equal(state.waterState.region, region))) return invalid;
    const edit = editOf(region, request.sources ?? [], request.terrain ?? []);
    if (!edit) return invalid;
    const edits = state.waterState?.edits ?? [];
    if (edits.length >= maxHistory) return limited;
    const roster = rosterOf(state.waterState, region);
    const failure = applyEdit(region, roster, edit);
    if (failure) return failure;
    const revision = state.revision + 1;
    const waterState = materialize(region, roster, [...edits, { ...edit, revision, houseUndoDepth: state.undo.length }]);
    return { ok: true, nextState: structuredClone({ ...state, revision, waterState }), receipt: { type: 'edit-water', revision } };
  },
  planUndo(state) {
    if (!validBase(state)) return invalid;
    const { waterState, ...world } = state;
    const latest = waterState?.edits.at(-1);
    if (!waterState || !latest || latest.houseUndoDepth !== state.undo.length || latest.revision <= Math.max(
      latestStoredStructureRevision(state), state.environmentState?.edits.at(-1)?.revision ?? 0, state.surfaceState?.edits.at(-1)?.revision ?? 0,
      state.fireWeatherState?.edits.at(-1)?.revision ?? 0,
    )) return null;
    if (state.revision >= Number.MAX_SAFE_INTEGER) return limited;
    const revision = state.revision + 1;
    const edits = waterState.edits.slice(0, -1);
    let nextState: BrowserWorldState = { ...world, revision };
    if (edits.length) {
      const roster = rosterOf(undefined, waterState.region);
      for (const edit of edits) if (applyEdit(waterState.region, roster, edit)) return invalid;
      nextState = { ...nextState, waterState: materialize(waterState.region, roster, edits) };
    }
    return { ok: true, nextState: structuredClone(nextState), receipt: { type: 'undo-water', revision } };
  },
  projectDelta(before, after, fieldRevision, readBaseColumn) {
    if (!validBase(before) || !validBase(after) || after.revision !== before.revision + 1 ||
        !integer(fieldRevision, before.waterState?.edits.at(-1)?.revision ?? 0, before.revision)) return stale;
    const prior = before.waterState;
    const next = after.waterState;
    const region = next?.region ?? prior?.region;
    if (!region) return { ok: true, change: null };
    if (prior && next && !equal(prior.region, next.region)) return invalid;
    const oldRoster = rosterOf(prior, region);
    const newRoster = rosterOf(next, region);
    const sources: WaterSourceChange[] = [];
    for (const [id, source] of newRoster.sources) if (!equal(oldRoster.sources.get(id), source)) sources.push({ kind: 'set', source: { ...source } });
    for (const id of oldRoster.sources.keys()) if (!newRoster.sources.has(id)) sources.push({ kind: 'remove', id });
    const terrain: WaterTerrainChange[] = [];
    for (const [cell, column] of newRoster.terrain) if (!equal(oldRoster.terrain.get(cell), column)) terrain.push({ ...column });
    for (const [cell, column] of oldRoster.terrain) {
      if (newRoster.terrain.has(cell)) continue;
      const base = columnOf(readBaseColumn(column.cellX, column.cellZ), region);
      if (!base || base.cellX !== column.cellX || base.cellZ !== column.cellZ) return invalid;
      terrain.push(base);
    }
    if (sources.length > maxSources || terrain.length > maxTerrainEdits) return limited;
    return { ok: true, change: sources.length || terrain.length ? { expectedRevision: fieldRevision, worldRevision: after.revision, sources, terrain } : null };
  },
};

export function validStoredWaterTransition(before: BrowserWorldState, after: BrowserWorldState, receipt: StoredEditReceipt): boolean {
  if (receipt.type === 'undo-water') {
    const expected = storedWater.planUndo(before);
    return !!expected?.ok && equal(expected.nextState, after) && equal(expected.receipt, receipt);
  }
  if (receipt.type !== 'edit-water') {
    if (receipt.type === 'undo' && before.waterState?.edits.at(-1)?.houseUndoDepth === before.undo.length) return false;
    return equal(before.waterState, after.waterState);
  }
  const target = after.waterState;
  const latest = target?.edits.at(-1);
  if (!target || !latest) return false;
  const expected = storedWater.planEdit(before, { expectedRevision: before.revision, region: target.region,
    sources: latest.sources, terrain: latest.terrain });
  return expected.ok && equal(expected.nextState, after) && equal(expected.receipt, receipt);
}

function arrayOf(value: unknown, count: number): value is number[] {
  return Array.isArray(value) && value.length === count && Object.getPrototypeOf(value) === Array.prototype;
}

/** Validates a detached, settled F snapshot; the durable head and authored columns are optional checks. */
export function normalizeStoredWaterArchive(value: unknown, state?: BrowserWorldState): WaterWorldArchive | null {
  if (!object(value, ['schemaVersion', 'regionId', 'worldRevision', 'seed', 'localTick', 'originCellX', 'originCellZ', 'width', 'height',
    'metersPerCell', 'metersPerHeightUnit', 'edgesPerTick', 'unitsPerEdge', 'sources', 'floor', 'barriers', 'depth', 'firstWetTicks', 'pendingEdges']) ||
      value.schemaVersion !== 1 || !isStructureRevision(value.worldRevision) ||
      !integer(value.localTick, 0, Number.MAX_SAFE_INTEGER - 1) || !integer(value.edgesPerTick, 1, 16_384) ||
      !integer(value.unitsPerEdge, 1, maxDepthUnits) || !dense(value.sources, maxSources)) return null;
  const { regionId, seed, worldRevision, localTick, originCellX, originCellZ, width, height, metersPerCell, metersPerHeightUnit,
    edgesPerTick, unitsPerEdge } = value;
  const region = regionOf({ regionId, seed, originCellX, originCellZ, width, height, metersPerCell, metersPerHeightUnit });
  if (!region || (state && worldRevision !== state.revision) ||
      (state?.waterState && !equal(region, state.waterState.region))) return null;
  const sources: WaterSourceSeed[] = [];
  for (const row of value.sources) {
    const source = sourceOf(row, region);
    const previous = sources.at(-1);
    if (!source || (previous && previous.id >= source.id)) return null;
    sources.push(source);
  }
  if (state && !equal(sources, state.waterState?.sources ?? [])) return null;
  const cells = region.width * region.height;
  const { floor, barriers, depth, firstWetTicks, pendingEdges } = value;
  if (!arrayOf(floor, cells) || !arrayOf(barriers, cells) || !arrayOf(depth, cells) || !arrayOf(firstWetTicks, cells) ||
      !Array.isArray(pendingEdges) || pendingEdges.length > 2 * cells || !arrayOf(pendingEdges, pendingEdges.length)) return null;
  for (let cell = 0; cell < cells; cell++) {
    if (!integer(floor[cell], minFloor, maxFloor) || !integer(barriers[cell], 0, 1) || !integer(depth[cell], 0, maxDepthUnits) ||
        !integer(firstWetTicks[cell], -1, localTick) || (barriers[cell] === 0 && depth[cell] > 0 && firstWetTicks[cell] === -1)) return null;
  }
  for (const column of state?.waterState?.terrain ?? []) {
    const cell = cellOf(region, column.cellX, column.cellZ);
    if (floor[cell] !== column.floorUnits || (barriers[cell] === 1) !== column.blocked) return null;
  }
  const edgeSeen = new Uint8Array(cells * 2);
  for (const edge of pendingEdges) {
    const cell = Math.floor(edge / 2);
    if (!integer(edge, 0, edgeSeen.length - 1) || edgeSeen[edge] ||
        ((edge & 1) ? cell + region.width >= cells : cell % region.width === region.width - 1)) return null;
    edgeSeen[edge] = 1;
  }
  return { schemaVersion: 1, ...region, worldRevision, localTick, edgesPerTick, unitsPerEdge, sources,
    floor: [...floor], barriers: [...barriers], depth: [...depth], firstWetTicks: [...firstWetTicks], pendingEdges: [...pendingEdges] };
}

function parseCompanion(value: unknown): StoredWaterEpisodeCompanion {
  if (!object(value, ['schemaVersion', 'episodeId', 'candidateId', 'firstTick', 'endTick', 'initial', 'final']) ||
      value.schemaVersion !== 1 || !id(value.episodeId) || !id(value.candidateId) ||
      !integer(value.firstTick, 1, Number.MAX_SAFE_INTEGER) || !integer(value.endTick, value.firstTick, Number.MAX_SAFE_INTEGER)) {
    throw new TypeError('Invalid water episode companion');
  }
  const initial = normalizeStoredWaterArchive(value.initial);
  const final = normalizeStoredWaterArchive(value.final);
  if ((value.initial !== null && !initial) || (value.final !== null && !final) || (!initial && !final)) {
    throw new TypeError('Invalid water episode endpoints');
  }
  return { schemaVersion: 1, episodeId: value.episodeId, candidateId: value.candidateId,
    firstTick: value.firstTick, endTick: value.endTick, initial, final };
}

export function encodeStoredWaterEpisodeCompanion(value: StoredWaterEpisodeCompanion): Blob {
  return new Blob([canonicalJson(parseCompanion(value) as unknown as JsonValue)], { type: 'application/json' });
}

export async function decodeStoredWaterEpisodeCompanion(blob: Blob): Promise<StoredWaterEpisodeCompanion> {
  if (!(blob instanceof Blob) || blob.size > 16 * 1024 * 1024) throw new RangeError('Water episode companion exceeds its size limit');
  return parseCompanion(JSON.parse(await blob.text()));
}
