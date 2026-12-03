import type { FireSource, FireSourceChange, FireTerrainSeed, FireWeatherArchive, WeatherState } from '../contracts/services/fire-weather.ts';
import type { StoredFireSource, StoredFireSourceChange, StoredFireWeatherService,
  StoredFireWeatherSnapshot } from '../contracts/services/stored-fire-weather.ts';
import type { BrowserWorldState, StoredEditReceipt, WorldStoreFailure } from '../contracts/services/world.ts';
import type { JsonValue } from '../contracts/world.ts';
import { canonicalJson } from './replay.ts';
import { isStructureRevision, latestStoredStructureRevision } from './stored-structure-data.ts';

const maxSources = 32;
const maxHistory = 64;
const terrainSize = 25 * 25;
const terrainCenter = (terrainSize - 1) / 2;
const safeId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u;
const calm: WeatherState = Object.freeze({ rainRate: 0, windSpeedMetersPerSecond: 0, windYawDegrees: 0 });
const empty: StoredFireWeatherSnapshot = Object.freeze({ weather: calm, sources: Object.freeze([]) });

function fail(reason: string, message: string): WorldStoreFailure { return { ok: false, reason, message }; }
const invalid = fail('INVALID_FIRE_WEATHER', '火源、天气或派生地表无效。');
const stale = fail('CONFLICT', '世界已有新修改，请重新确认火源或天气。');
const missing = fail('TARGET_GONE', '该火源已不存在。');
const unchanged = fail('NO_CHANGE', '天气没有变化。');
const limited = fail('RESOURCE_LIMIT', '火源、修改批次或撤销已超过存档容量。');

function record(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) return false;
  return required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key => {
    if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) return false;
    const property = Object.getOwnPropertyDescriptor(value, key);
    return property?.enumerable === true && 'value' in property && property.value !== undefined;
  });
}

function list(value: unknown, limit: number): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > limit ||
      Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) {
    const field = Object.getOwnPropertyDescriptor(value, index);
    if (field?.enumerable !== true || !('value' in field)) return false;
  }
  return true;
}

function id(value: unknown): value is string { return typeof value === 'string' && safeId.test(value); }
function between(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function same(left: unknown, right: unknown): boolean {
  return left === right || (left !== undefined && right !== undefined && canonicalJson(left as JsonValue) === canonicalJson(right as JsonValue));
}

function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

function weatherOf(value: unknown, before?: WeatherState): WeatherState | null {
  const fields = Object.keys(calm);
  if (!record(value, before ? [] : fields, before ? fields : [])) return null;
  const { rainRate, windSpeedMetersPerSecond, windYawDegrees } = { ...before, ...value };
  if (!between(rainRate, 0, 1) || !between(windSpeedMetersPerSecond, 0, 50) || !between(windYawDegrees, -360, 360)) return null;
  return { rainRate: rainRate || 0, windSpeedMetersPerSecond: windSpeedMetersPerSecond || 0, windYawDegrees: windYawDegrees || 0 };
}

function sourceOf(value: unknown): FireSource | null {
  if (!record(value, ['id', 'originMeters', 'radiusMeters', 'depthMeters', 'speedMetersPerSecond'])) return null;
  const { id: sourceId, originMeters, radiusMeters, depthMeters, speedMetersPerSecond } = value;
  if (!id(sourceId) || !list(originMeters, 3) || originMeters.length !== 3 || !between(radiusMeters, 1, 100) ||
      !between(depthMeters, 0.05, 15) || !between(speedMetersPerSecond, 0.05, 50)) return null;
  const [x, y, z] = originMeters;
  if (!between(x, -10_000, 10_000) || !between(y, -10_000, 10_000) || !between(z, -10_000, 10_000)) return null;
  return { id: sourceId, originMeters: [x, y, z], radiusMeters, depthMeters, speedMetersPerSecond };
}

function snapshotOf(value: { readonly weather: unknown; readonly sources: unknown }, revision: number): StoredFireWeatherSnapshot | null {
  const weather = weatherOf(value.weather);
  if (!weather || !list(value.sources, maxSources)) return null;
  const sources: StoredFireSource[] = [];
  let previous = '';
  for (const row of value.sources) {
    if (!record(row, ['source', 'generation']) || !isStructureRevision(row.generation) || row.generation < 1 || row.generation > revision) return null;
    const source = sourceOf(row.source);
    if (!source || compare(previous, source.id) >= 0) return null;
    previous = source.id;
    sources.push({ source, generation: row.generation });
  }
  const snapshot = { weather, sources };
  return same(snapshot, value) ? snapshot : null;
}

function roster(snapshot: StoredFireWeatherSnapshot): Map<string, StoredFireSource> {
  return new Map(snapshot.sources.map(row => [row.source.id, row]));
}

function changesOf(before: StoredFireWeatherSnapshot, after: StoredFireWeatherSnapshot): StoredFireSourceChange[] {
  const previous = roster(before);
  const changes: StoredFireSourceChange[] = [];
  for (const row of after.sources) {
    if (!same(previous.get(row.source.id), row)) changes.push({ kind: 'set', source: row.source });
    previous.delete(row.source.id);
  }
  for (const key of previous.keys()) changes.push({ kind: 'remove', id: key });
  return changes;
}

/** Validates the authored ledger and connects each snapshot to its exact previous roster. */
export function isStoredFireWeatherSnapshot(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const field = Object.getOwnPropertyDescriptor(value, 'fireWeatherState');
  if (!field) return true;
  if (field.enumerable !== true || !('value' in field)) return false;
  const { revision, undo } = value as BrowserWorldState;
  const stored = field.value;
  if (!isStructureRevision(revision) || !Array.isArray(undo) || !record(stored, ['schemaVersion', 'weather', 'sources', 'edits']) ||
      stored.schemaVersion !== 1 || !list(stored.edits, maxHistory) || !stored.edits.length) return false;
  let current = snapshotOf({ weather: stored.weather, sources: stored.sources }, revision);
  if (!current) return false;
  let lastRevision = revision;
  let depth = undo.length;
  for (let index = stored.edits.length - 1; index >= 0; index--) {
    const edit = stored.edits[index];
    if (!record(edit, ['revision', 'houseUndoDepth', 'before']) || !isStructureRevision(edit.revision) || edit.revision < 1 ||
        edit.revision > lastRevision || !isStructureRevision(edit.houseUndoDepth) || edit.houseUndoDepth > depth ||
        edit.houseUndoDepth >= edit.revision) return false;
    let earlier = empty;
    if (index === 0) {
      if (edit.before !== null) return false;
    } else {
      if (!record(edit.before, ['weather', 'sources'])) return false;
      const snapshot = snapshotOf({ weather: edit.before.weather, sources: edit.before.sources }, edit.revision - 1);
      if (!snapshot) return false;
      earlier = snapshot;
    }
    const old = roster(earlier);
    if (current.sources.some(row => row.generation !== edit.revision && !same(row, old.get(row.source.id)))) return false;
    const changes = changesOf(earlier, current);
    if (changes.length > maxSources || (!changes.length && same(earlier.weather, current.weather))) return false;
    current = earlier;
    lastRevision = edit.revision - 1;
    depth = edit.houseUndoDepth;
  }
  return true;
}

function validBase(state: BrowserWorldState): boolean {
  return state?.schemaVersion === 1 && isStructureRevision(state.revision) && Array.isArray(state.undo) && isStoredFireWeatherSnapshot(state);
}

function normalizedTerrain(terrain: FireTerrainSeed | null, requireCenter: boolean): FireTerrainSeed | null {
  if (!terrain || !(terrain.groundMeters instanceof Float64Array) || !(terrain.present instanceof Uint8Array) ||
      terrain.groundMeters.length !== terrainSize || terrain.present.length !== terrainSize ||
      (requireCenter && terrain.present[terrainCenter] !== 1)) return null;
  for (let index = 0; index < terrainSize; index++) {
    const flag = terrain.present[index];
    if (flag !== 0 && (flag !== 1 || !between(terrain.groundMeters[index], -10_000, 10_000))) return null;
  }
  return { groundMeters: terrain.groundMeters.slice(), present: terrain.present.slice() };
}

export const storedFireWeather: StoredFireWeatherService = {
  planEdit(state, request) {
    if (!validBase(state) || !record(request, ['expectedRevision'], ['weather', 'sources']) || !isStructureRevision(request.expectedRevision)) return invalid;
    if (request.expectedRevision !== state.revision) return stale;
    const before = state.fireWeatherState;
    const edits = before?.edits ?? [];
    const active = before ?? empty;
    const weather = weatherOf(request.weather === undefined ? {} : request.weather, active.weather);
    const sources = request.sources === undefined ? [] : request.sources;
    if (!weather || !list(sources, maxSources)) return invalid;
    if (!sources.length && same(weather, active.weather)) return unchanged;
    if (state.revision >= Number.MAX_SAFE_INTEGER || edits.length >= maxHistory) return limited;

    const revision = state.revision + 1;
    const next = roster(active);
    const seen = new Set<string>();
    for (const change of sources) {
      if (record(change, ['kind', 'source']) && change.kind === 'set') {
        const source = sourceOf(change.source);
        if (!source || seen.has(source.id)) return invalid;
        seen.add(source.id);
        next.set(source.id, { source, generation: revision });
      } else if (record(change, ['kind', 'id']) && change.kind === 'remove' && id(change.id)) {
        if (seen.has(change.id)) return invalid;
        seen.add(change.id);
        if (!next.delete(change.id)) return missing;
      } else return invalid;
    }
    if (next.size > maxSources) return limited;
    const previous = before ? { weather: before.weather, sources: before.sources } : null;
    const fireWeatherState = { schemaVersion: 1 as const, weather,
      sources: [...next.values()].sort((a, b) => compare(a.source.id, b.source.id)),
      edits: [...edits, { revision, houseUndoDepth: state.undo.length, before: previous }] };
    return { ok: true, nextState: structuredClone({ ...state, revision, fireWeatherState }), receipt: { type: 'edit-fire-weather', revision } };
  },
  planUndo(state) {
    if (!validBase(state)) return invalid;
    const { fireWeatherState, ...world } = state;
    const latest = fireWeatherState?.edits.at(-1);
    if (!fireWeatherState || !latest || latest.houseUndoDepth !== state.undo.length || latest.revision <= Math.max(
      latestStoredStructureRevision(state), state.environmentState?.edits.at(-1)?.revision ?? 0,
      state.waterState?.edits.at(-1)?.revision ?? 0, state.surfaceState?.edits.at(-1)?.revision ?? 0)) return null;
    if (state.revision >= Number.MAX_SAFE_INTEGER) return limited;
    const revision = state.revision + 1;
    const nextState = { ...world, revision, ...(latest.before ? {
      fireWeatherState: { schemaVersion: 1 as const, ...latest.before, edits: fireWeatherState.edits.slice(0, -1) },
    } : {}) };
    return { ok: true, nextState: structuredClone(nextState), receipt: { type: 'undo-fire-weather', revision } };
  },
  projectConfig(state, readTerrain, readWaterSurface) {
    if (!validBase(state) || typeof readTerrain !== 'function' || typeof readWaterSurface !== 'function') return invalid;
    const { weather, sources } = state.fireWeatherState ?? empty;
    const seeds: { source: FireSource; terrain: FireTerrainSeed }[] = [];
    for (const row of sources) {
      const terrain = normalizedTerrain(readTerrain(row.source), false);
      if (!terrain) return invalid;
      seeds.push({ source: structuredClone(row.source), terrain });
    }
    return { ok: true, config: { worldRevision: state.revision, weather: { ...weather }, sources: seeds, readWaterSurface } };
  },
  projectDelta(before, after, fieldRevision, readTerrain, dirtySourceIds = []) {
    if (!validBase(before) || !validBase(after) || typeof readTerrain !== 'function' ||
        !list(dirtySourceIds, maxSources) || !dirtySourceIds.every(id)) return invalid;
    if (after.revision !== before.revision + 1 || !isStructureRevision(fieldRevision) || fieldRevision > before.revision ||
        fieldRevision < (before.fireWeatherState?.edits.at(-1)?.revision ?? 0)) return stale;
    const previous = before.fireWeatherState ?? empty;
    const next = after.fireWeatherState ?? empty;
    const changes = changesOf(previous, next);
    const touched = new Set(changes.map(change => change.kind === 'set' ? change.source.id : change.id));
    const dirty = new Set(dirtySourceIds);
    const sources: FireSourceChange[] = [];
    for (const change of changes) {
      if (change.kind === 'remove') {
        sources.push(change);
      } else {
        const terrain = normalizedTerrain(readTerrain(change.source), true);
        if (!terrain) return invalid;
        sources.push({ kind: 'set', source: structuredClone(change.source), terrain });
      }
    }
    for (const { source } of next.sources) {
      if (!dirty.has(source.id) || touched.has(source.id)) continue;
      const terrain = normalizedTerrain(readTerrain(source), false);
      if (!terrain) return invalid;
      sources.push({ kind: 'terrain', id: source.id, terrain });
    }
    if (sources.length > maxSources) return limited;
    const weather = same(previous.weather, next.weather) ? undefined : { ...next.weather };
    return { ok: true, change: { expectedRevision: fieldRevision, worldRevision: after.revision,
      ...(weather ? { weather } : {}), ...(sources.length ? { sources } : {}) } };
  },
};

export function validStoredFireWeatherTransition(before: BrowserWorldState, after: BrowserWorldState, receipt: StoredEditReceipt): boolean {
  if (receipt.type === 'undo-fire-weather') {
    const expected = storedFireWeather.planUndo(before);
    return !!expected?.ok && same(expected.nextState, after) && same(expected.receipt, receipt);
  }
  if (receipt.type !== 'edit-fire-weather') {
    if (receipt.type === 'undo' && before.fireWeatherState?.edits.at(-1)?.houseUndoDepth === before.undo.length) return false;
    return same(before.fireWeatherState, after.fireWeatherState);
  }
  const target = after.fireWeatherState;
  if (!target) return false;
  const previous = before.fireWeatherState ?? empty;
  const expected = storedFireWeather.planEdit(before, { expectedRevision: before.revision, weather: target.weather, sources: changesOf(previous, target) });
  return expected.ok && same(expected.nextState, after) && same(expected.receipt, receipt);
}

/** Validates closed archive shape and, when supplied, the durable revision and active source roster. */
export function normalizeStoredFireWeatherArchive(value: unknown, state?: BrowserWorldState): FireWeatherArchive | null {
  if (!record(value, ['schemaVersion', 'worldRevision', 'localTick', 'ages']) || value.schemaVersion !== 1 ||
      !isStructureRevision(value.worldRevision) || !isStructureRevision(value.localTick) || value.localTick >= Number.MAX_SAFE_INTEGER ||
      !list(value.ages, maxSources)) return null;
  const { worldRevision, localTick } = value;
  const sources = state?.fireWeatherState?.sources ?? [];
  if (state && (worldRevision !== state.revision || value.ages.length !== sources.length)) return null;
  const ages: { id: string; ageTicks: number }[] = [];
  let previous = '';
  for (const [index, row] of value.ages.entries()) {
    if (!record(row, ['id', 'ageTicks']) || !id(row.id) || compare(previous, row.id) >= 0 ||
        !isStructureRevision(row.ageTicks) || row.ageTicks > localTick || (state && sources[index]?.source.id !== row.id)) return null;
    previous = row.id;
    ages.push({ id: row.id, ageTicks: row.ageTicks });
  }
  return { schemaVersion: 1, worldRevision, localTick, ages };
}
