import type {
  EntityQueryFailure, EntityQueryFilters, EntityQueryPage, EntityQueryRequest, EntityQueryStamp,
} from '../../contracts/services/entity-query.ts';
import type { WorldEntityRow, WorldEntitySnapshot, WorldEntityViewService } from '../../contracts/services/world-entities.ts';
import type { Aabb, Ref, Vec3 } from '../../contracts/world.ts';
import { areaLabel, normalizedLabel, roleLabel } from './labels.ts';
import { distanceToBounds, distanceToEntity, overlaps, spatialIndex } from './spatial.ts';

const defaults = Object.freeze({ pageSize: 32, maxPageSize: 256, resultSessions: 16, ttlMs: 120_000 });
const cursorPattern = /^q([1-9][0-9]{0,15})\.([0-9]{1,5})$/u;
const filterFields = new Set(['name', 'role', 'area', 'source', 'parent', 'relation', 'bounds']);
const requestFields = new Set(['filters', 'order', 'originMeters', 'radiusMeters', 'limit']);

type Entry = EntityQueryPage['entries'][number];

interface QuerySession {
  readonly id: number;
  readonly stamp: EntityQueryStamp;
  readonly expires: number;
  readonly limit: number;
  readonly entries: readonly Entry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(value);
}

function vector(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && Array.from(value).every(n => typeof n === 'number' && Number.isFinite(n));
}

function reference(value: unknown, worldId: string): value is Ref {
  return isRecord(value) && value.worldId === worldId && label(value.entityId) && (value.partId === undefined || label(value.partId));
}

function box(value: unknown): value is Aabb {
  return isRecord(value) && vector(value.min) && vector(value.max) &&
    value.min[0] <= value.max[0] && value.min[1] <= value.max[1] && value.min[2] <= value.max[2];
}

function validFilters(filters: unknown, worldId: string): filters is EntityQueryFilters {
  if (!isRecord(filters) || Object.keys(filters).some(field => !filterFields.has(field))) return false;
  if ([filters.name, filters.role, filters.area].some(value => value !== undefined && !label(value))) return false;
  if (filters.source !== undefined && filters.source !== 'house' && filters.source !== 'structure') return false;
  if (filters.parent !== undefined && !reference(filters.parent, worldId)) return false;
  if (filters.relation !== undefined && (!isRecord(filters.relation) || !label(filters.relation.kind) ||
      !reference(filters.relation.target, worldId))) return false;
  return filters.bounds === undefined || box(filters.bounds);
}

function validRequest(request: EntityQueryRequest, worldId: string): boolean {
  if (!isRecord(request) || Object.keys(request).some(field => !requestFields.has(field))) return false;
  const { filters, order, originMeters, radiusMeters, limit } = request;
  if (filters !== undefined && !validFilters(filters, worldId)) return false;
  if (order !== undefined && order !== 'id' && order !== 'distance') return false;
  if (originMeters !== undefined && !vector(originMeters)) return false;
  if ((order === 'distance' || radiusMeters !== undefined) && !originMeters) return false;
  if (radiusMeters !== undefined && (typeof radiusMeters !== 'number' || !Number.isFinite(radiusMeters) || radiusMeters < 0)) return false;
  return limit === undefined || (typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 1 && limit <= defaults.maxPageSize);
}

const refKey = ({ entityId, partId }: Ref) => `${entityId}\0${partId ?? ''}`;
const compares = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

export function sameStamp(left: EntityQueryStamp | null, right: EntityQueryStamp | null): boolean {
  return Boolean(left && right && left.worldId === right.worldId && left.sessionEpoch === right.sessionEpoch &&
    left.worldRevision === right.worldRevision && left.viewRevision === right.viewRevision);
}

function radiusBox(origin: Vec3, distance: number): Aabb | undefined {
  const min: Vec3 = [origin[0] - distance, origin[1] - distance, origin[2] - distance];
  const max: Vec3 = [origin[0] + distance, origin[1] + distance, origin[2] + distance];
  return vector(min) && vector(max) ? { min, max } : undefined;
}

function indexSnapshot(view: WorldEntitySnapshot) {
  const attributes = new Map<string, Set<WorldEntityRow>>();
  const byId = new Map<string, WorldEntityRow>();
  const regions = spatialIndex(view.entities);

  function add(field: string, value: string, row: WorldEntityRow) {
    const key = `${field}\0${value}`;
    let rows = attributes.get(key);
    if (!rows) attributes.set(key, rows = new Set());
    rows.add(row);
  }

  for (const row of view.entities) {
    byId.set(refKey(row.ref), row);
    add('name', normalizedLabel(row.name), row);
    add('source', row.source, row);
    for (const alias of row.aliases) add('name', normalizedLabel(alias), row);
    if (row.role) add('role', roleLabel(row.role), row);
    for (const area of row.areas) add('area', areaLabel(area), row);
    if (row.parent) add('parent', refKey(row.parent), row);
    for (const relation of row.relations) add('relation', `${normalizedLabel(relation.kind)}\0${refKey(relation.target)}`, row);
  }

  const noMatches = new Set<WorldEntityRow>();

  function find(request: EntityQueryRequest): readonly Entry[] {
    const { filters = {}, originMeters, radiusMeters, order } = request;
    const candidates: ReadonlySet<WorldEntityRow>[] = [];
    function filter(field: string, key: string) { candidates.push(attributes.get(`${field}\0${key}`) ?? noMatches); }
    if (filters.name) filter('name', normalizedLabel(filters.name));
    if (filters.role) filter('role', roleLabel(filters.role));
    if (filters.area) filter('area', areaLabel(filters.area));
    if (filters.source) filter('source', filters.source);
    if (filters.parent) filter('parent', refKey(filters.parent));
    if (filters.relation) filter('relation', `${normalizedLabel(filters.relation.kind)}\0${refKey(filters.relation.target)}`);
    const nearby = originMeters && radiusMeters !== undefined ? radiusBox(originMeters, radiusMeters) : undefined;
    for (const bounds of [filters.bounds, nearby]) {
      const found = bounds ? regions(bounds) : undefined;
      if (found) candidates.push(found);
    }
    candidates.sort((left, right) => left.size - right.size);
    const possible = candidates.shift() ?? view.entities;
    const matches: Entry[] = [];
    for (const row of possible) {
      if (candidates.some(candidate => !candidate.has(row))) continue;
      if (filters.bounds && (!row.bounds || !overlaps(filters.bounds, row.bounds))) continue;
      if (originMeters && radiusMeters !== undefined && (!row.bounds || distanceToBounds(originMeters, row.bounds) > radiusMeters)) continue;
      matches.push(Object.freeze({ entity: row, distanceMeters: originMeters ? distanceToEntity(originMeters, row) : null }));
    }
    matches.sort((left, right) => {
      if (order === 'distance' && left.distanceMeters !== right.distanceMeters) {
        return (left.distanceMeters ?? Infinity) < (right.distanceMeters ?? Infinity) ? -1 : 1;
      }
      return compares(left.entity.ref.entityId, right.entity.ref.entityId) || compares(left.entity.ref.partId ?? '', right.entity.ref.partId ?? '');
    });
    return Object.freeze(matches);
  }
  return { byId, find };
}

function respond(session: QuerySession, offset: number): EntityQueryPage {
  const { id, stamp, entries, limit } = session;
  return Object.freeze({
    status: 'ok', stamp, total: entries.length, offset, limit, entries: Object.freeze(entries.slice(offset, offset + limit)),
    nextCursor: offset + limit < entries.length ? `q${id}.${offset + limit}` : null,
    previousCursor: offset > 0 ? `q${id}.${offset - limit}` : null,
  });
}

export function createEntitySearch(reader: WorldEntityViewService, now: () => number = () => performance.now()) {
  let source: WorldEntitySnapshot | null = null;
  let stamp: EntityQueryStamp | null = null;
  let index: ReturnType<typeof indexSnapshot> | undefined;
  let nextId = 0;
  const sessions = new Map<number, QuerySession>();

  function readStamp(): EntityQueryStamp | null {
    const current = reader.read();
    if (current !== source) {
      source = current;
      index = undefined;
      sessions.clear();
      stamp = current ? Object.freeze({ worldId: current.worldId, sessionEpoch: current.sessionEpoch,
        worldRevision: current.worldRevision, viewRevision: current.viewRevision }) : null;
    }
    return stamp;
  }

  function failure(status: EntityQueryFailure['status'], message: string): EntityQueryFailure {
    return { status, message, ...(stamp ? { stamp } : {}) };
  }

  function resync() { return failure('resync-required', '场景或查询游标已更新，请重新同步结果。'); }

  return {
    readStamp,
    begin(request: EntityQueryRequest): EntityQueryPage | EntityQueryFailure {
      const fresh = readStamp();
      if (!fresh || !source) return failure('no-view', '当前场景尚未发布对象视图。');
      if (!validRequest(request, fresh.worldId)) return failure('invalid', '查询参数无效。按距离排序或按半径查找需要有效参照点。');
      if (nextId >= Number.MAX_SAFE_INTEGER) return failure('invalid', '当前查询缓存已达到上限。');
      index ??= indexSnapshot(source);
      const current = now();
      for (const [id, session] of sessions) if (session.expires <= current) sessions.delete(id);
      const entries = index.find(request);
      const session = { id: ++nextId, stamp: fresh, entries, limit: request.limit ?? defaults.pageSize, expires: current + defaults.ttlMs };
      if (sessions.size >= defaults.resultSessions) {
        const oldest = sessions.keys().next().value;
        if (oldest !== undefined) sessions.delete(oldest);
      }
      sessions.set(session.id, session);
      return respond(session, 0);
    },
    page(cursor: string): EntityQueryPage | EntityQueryFailure {
      const fresh = readStamp();
      const token = typeof cursor === 'string' ? cursorPattern.exec(cursor) : null;
      if (!token) return resync();
      const session = sessions.get(Number(token[1]));
      const offset = Number(token[2]);
      if (!session || !sameStamp(session.stamp, fresh) || session.expires <= now() ||
          offset % session.limit !== 0 || offset >= session.entries.length) return resync();
      return respond(session, offset);
    },
    select(ref: Ref, selectedAt: EntityQueryStamp): { status: 'ok'; stamp: EntityQueryStamp; entity: WorldEntityRow } | EntityQueryFailure {
      const fresh = readStamp();
      if (!fresh || !source || !sameStamp(selectedAt, fresh)) return resync();
      if (!reference(ref, fresh.worldId)) return failure('invalid', '对象身份与当前场景不匹配。');
      index ??= indexSnapshot(source);
      const entity = index.byId.get(refKey(ref));
      if (!entity) return failure('invalid', '当前场景没有该对象或部件。');
      return { status: 'ok', stamp: fresh, entity };
    },
  };
}
