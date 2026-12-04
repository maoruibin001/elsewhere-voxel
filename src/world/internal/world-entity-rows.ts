import type { WorldEntityObservation, WorldEntityRow, WorldEntityViewSource } from '../../contracts/services/world-entities.ts';
import type { Aabb, Ref, Vec3 } from '../../contracts/world.ts';
import { defaultStoredStructureName, inspectStoredStructureLayer, resolveStoredStructurePose } from '../../kernel/index.ts';
import { cellSizeMeters } from './chunk-grid.ts';

const maxRows = 16_384;
const maxAttributes = 32;
const axes = [0, 1, 2] as const;

export class EntityViewError extends Error {
  readonly reason: 'INVALID_INPUT' | 'RESOURCE_LIMIT';

  constructor(reason: EntityViewError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

function invalid(message: string): never {
  throw new EntityViewError('INVALID_INPUT', message);
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && value === value.trim() &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

function vector(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && axes.every(axis => Number.isFinite(value[axis]));
}

function copyVector(value: Vec3): Vec3 {
  if (!vector(value)) invalid('实体观测坐标无效。');
  return Object.freeze([value[0], value[1], value[2]] as const);
}

function copyBounds(value: Aabb): Aabb {
  if (!value || !vector(value.min) || !vector(value.max) || axes.some(axis => value.min[axis] > value.max[axis])) {
    invalid('实体观测范围无效。');
  }
  return Object.freeze({ min: copyVector(value.min), max: copyVector(value.max) });
}

const empty = Object.freeze([]);

function labels(values: readonly string[] | undefined): readonly string[] {
  if (values === undefined) return empty;
  if (!Array.isArray(values) || values.length > maxAttributes || !Array.from(values).every(text)) {
    invalid('实体别名或区域列表无效。');
  }
  return Object.freeze([...new Set(values)].sort());
}

function key(ref: Pick<Ref, 'entityId' | 'partId'>): string {
  return `${ref.entityId}\0${ref.partId ?? ''}`;
}

function toMetres(cells: Vec3): Vec3 {
  return copyVector([cells[0] * cellSizeMeters, cells[1] * cellSizeMeters, cells[2] * cellSizeMeters]);
}

type Draft = Omit<WorldEntityRow, 'aliases' | 'areas' | 'relations'>;

function rootRows(source: WorldEntityViewSource) {
  const { state, worldId } = source;
  const rows = new Map<string, Draft>();

  function add(id: string, kind: Draft['source'], name: string, origin: Vec3, box: Aabb | null) {
    const ref = Object.freeze({ worldId, entityId: id });
    const address = key(ref);
    if (rows.has(address)) invalid('实体标识在当前存档内重复。');
    rows.set(address, { ref, source: kind, name, origin, bounds: box, role: kind, parent: null });
  }

  for (const house of state.houses) {
    const id = house?.id;
    if (typeof id !== 'string' || !/^house-[1-9][0-9]*$/.test(id) || Number(id.slice(6)) > state.revision) {
      invalid('存档里的房屋实体标识无效。');
    }
    add(id, 'house', `小屋 ${id.slice(6)}`, copyVector([house.x, 0, house.z]), null);
  }
  for (const structure of state.structureState?.structures ?? []) {
    const min: [number, number, number] = [...structure.ops[0]!.aabb.min];
    const max: [number, number, number] = [...structure.ops[0]!.aabb.max];
    for (const { aabb } of structure.ops) {
      for (const axis of axes) {
        min[axis] = Math.min(min[axis], aabb.min[axis]);
        max[axis] = Math.max(max[axis], aabb.max[axis]);
      }
    }
    const bounds = Object.freeze({ min: toMetres(min), max: toMetres(max) });
    add(structure.id, 'structure', structure.name ?? defaultStoredStructureName(structure.id),
      toMetres(resolveStoredStructurePose(structure).pivotCells), bounds);
  }
  return rows;
}

function checkRef(ref: Pick<Ref, 'entityId' | 'partId'>) {
  if (!ref || !text(ref.entityId) || (ref.partId !== undefined && !text(ref.partId))) {
    invalid('实体观测标识无效。');
  }
}

function observationDraft(root: Draft, observation: WorldEntityObservation): Draft {
  const { name, role, origin, bounds, ref: { partId } } = observation;
  if ((name !== undefined && !text(name)) || (role !== undefined && !text(role)) || (partId !== undefined && !name)) {
    invalid('实体观测名称或角色无效。');
  }
  return {
    ref: partId === undefined ? root.ref : Object.freeze({ ...root.ref, partId }),
    parent: partId === undefined ? null : root.ref,
    source: root.source,
    name: name ?? root.name,
    role: role ?? (partId === undefined ? root.role : null),
    origin: origin === undefined ? (partId === undefined ? root.origin : null) : copyVector(origin),
    bounds: bounds === undefined ? (partId === undefined ? root.bounds : null) : copyBounds(bounds),
  };
}

function observedRelations(values: WorldEntityObservation['relations'], rows: ReadonlyMap<string, Draft>) {
  if (values === undefined) return empty;
  if (!Array.isArray(values) || values.length > maxAttributes) invalid('实体关系列表无效。');
  return Object.freeze(Array.from(values, relation => {
    if (!relation || !text(relation.kind)) invalid('实体关系类型无效。');
    checkRef(relation.target);
    const target = rows.get(key(relation.target));
    if (!target) invalid('实体关系指向当前实体视图之外。');
    return Object.freeze({ kind: relation.kind, target: target.ref });
  }));
}

export function projectWorldEntityRows(source: WorldEntityViewSource) {
  const { state, observations = [] } = source;
  if (!state || state.schemaVersion !== 1 || !Array.isArray(state.houses) || !Array.isArray(observations)) {
    invalid('缺少当前耐久世界或有效的实体观测。');
  }
  if (state.houses.length > maxRows || observations.length > maxRows) {
    throw new EntityViewError('RESOURCE_LIMIT', '实体快照超出读取上限。');
  }
  inspectStoredStructureLayer(state);
  const rows = rootRows(source);
  const byKey = new Map<string, WorldEntityObservation>();
  const durableNames = new Set<string>((state.structureState?.structures ?? []).filter(structure => structure.name !== undefined)
    .map(structure => structure.id));
  let parts = 0;
  for (const observation of observations) {
    if (!observation) invalid('缺少当前实体观测。');
    checkRef(observation.ref);
    const { entityId, partId } = observation.ref;
    const root = rows.get(key({ entityId }));
    const address = key(observation.ref);
    if (!root || byKey.has(address)) invalid('实体观测没有唯一对应的耐久根实体。');
    byKey.set(address, observation);
    if (partId !== undefined) parts++;
    const draft = observationDraft(root, observation);
    if (partId === undefined && durableNames.has(entityId)) {
      rows.set(address, { ...draft, name: root.name });
    } else rows.set(address, draft);
  }
  if (rows.size > maxRows) throw new EntityViewError('RESOURCE_LIMIT', '实体快照超出读取上限。');
  const entities: WorldEntityRow[] = [];
  let rootsWithUnknownBounds = 0;
  for (const address of [...rows.keys()].sort()) {
    const row = rows.get(address)!;
    const observation = byKey.get(address);
    if (row.parent === null && !row.bounds) rootsWithUnknownBounds++;
    entities.push(Object.freeze({ ...row, aliases: labels(observation?.aliases), areas: labels(observation?.areas),
      relations: observedRelations(observation?.relations, rows) }));
  }
  return {
    entities: Object.freeze(entities),
    coverage: Object.freeze({ houseRoots: state.houses.length, structureRoots: state.structureState?.structures.length ?? 0,
      observedParts: parts, rootsWithUnknownBounds }),
  };
}
