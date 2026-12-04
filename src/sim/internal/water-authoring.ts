import type { StoredWaterRegion } from '../../contracts/services/stored-water.ts';
import type { WaterAuthoringContext, WaterAuthoringFailure, WaterAuthoringPlan, WaterAuthoringService,
  WaterSourceIntent } from '../../contracts/services/water-authoring.ts';
import type { WaterSourceSeed, WaterTerrainChange } from '../../contracts/services/water-world.ts';
import type { Vec3 } from '../../contracts/world.ts';
import { maxQueuedWaterEdits, maxWaterCells, maxWaterDepthUnits } from './water-field.ts';

const cellMeters = 0.25;
const heightMeters = 0.01;
const section = 16;
const regionWidth = section * 3;
const defaultDepth = 0.5;
const defaultInletRate = 1.2;
const maxHorizontalMeters = 995_000;
const sourceIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;
const requestIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,57}$/u;

function reject(code: WaterAuthoringFailure['code'], message: string): WaterAuthoringFailure { return { ok: false, code, message }; }

const badContext = reject('INVALID_CONTEXT', '无法确认当前世界和角色落点。');
const regionConflict = reject('REGION_MISMATCH', '当前水场与已保存的区域不一致。');
const invalidRequest = reject('INVALID_REQUEST', '该水源操作无效。');
const notAuthorized = reject('NOT_AUTHORIZED', '请先选中有权编辑的水源。');
const sourceMissing = reject('TARGET_GONE', '该水源已经不存在。');
const outside = reject('OUTSIDE_REGION', '这个位置在当前水场范围之外。');
const noTerrain = reject('NO_TERRAIN', '无法确认此处的实际地面。');
const blocked = reject('BLOCKED', '这里的地形阻止了水源，请换到空地。');
const unsafeHeight = reject('UNSAFE_HEIGHT', '请靠近地面后再放置水源。');
const badAmount = reject('INVALID_AMOUNT', '水深或补水速度超出当前水场支持的范围。');
const invalidTerrain = reject('INVALID_TERRAIN', '地形投影缺少有效的区域列或包含重复位置。');

function unsigned(value: number): boolean { return Number.isSafeInteger(value) && value >= 0; }

function validFeet(feet: Vec3): boolean {
  return !!feet && Number.isFinite(feet[0]) && Number.isFinite(feet[1]) && Number.isFinite(feet[2]) &&
    Math.abs(feet[0]) <= maxHorizontalMeters && Math.abs(feet[2]) <= maxHorizontalMeters;
}

function sameRegion(a: StoredWaterRegion, b: StoredWaterRegion): boolean {
  return a.regionId === b.regionId && a.seed === b.seed && a.originCellX === b.originCellX && a.originCellZ === b.originCellZ &&
    a.width === b.width && a.height === b.height && a.metersPerCell === b.metersPerCell && a.metersPerHeightUnit === b.metersPerHeightUnit;
}

function validRegion(region: StoredWaterRegion): boolean {
  const { width, height, originCellX: x, originCellZ: z, metersPerCell: horizontal, metersPerHeightUnit: vertical } = region;
  return sourceIdPattern.test(region.regionId) && unsigned(region.seed) && region.seed <= 0xffffffff &&
    Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width * height <= maxWaterCells &&
    Number.isSafeInteger(x) && Number.isSafeInteger(z) && Number.isSafeInteger(x + width - 1) && Number.isSafeInteger(z + height - 1) &&
    Number.isFinite(horizontal) && horizontal > 0 && Number.isFinite(vertical) && vertical > 0 && Number.isFinite(2_147_549_182 * vertical);
}

function regionFor(context: WaterAuthoringContext): ReturnType<WaterAuthoringService['resolveRegion']> {
  if (!context || context.state?.schemaVersion !== 1 || !unsigned(context.state.revision) ||
      !unsigned(context.worldSeed) || !validFeet(context.playerFeetMeters)) return badContext;
  const durable = context.state.waterState?.region;
  const active = context.activeRegion;
  const prior = durable ?? active;
  if (prior) {
    if (!validRegion(prior) || (durable && active && !sameRegion(durable, active))) return regionConflict;
    return { ok: true, region: { ...prior } };
  }
  const { playerFeetMeters } = context;
  const x = Math.floor(playerFeetMeters[0] / cellMeters / section) * section - section;
  const z = Math.floor(playerFeetMeters[2] / cellMeters / section) * section - section;
  const seed = context.worldSeed % 0x100000000;
  return { ok: true, region: { regionId: `water-${seed.toString(16)}-${x}-${z}`, seed, width: regionWidth, height: regionWidth,
    originCellX: x, originCellZ: z, metersPerCell: cellMeters, metersPerHeightUnit: heightMeters } };
}

function cellIndex(region: StoredWaterRegion, cellX: number, cellZ: number): number {
  const x = cellX - region.originCellX;
  const z = cellZ - region.originCellZ;
  return Number.isSafeInteger(cellX) && Number.isSafeInteger(cellZ) && x >= 0 && x < region.width && z >= 0 && z < region.height
    ? z * region.width + x : -1;
}

function isColumn(column: WaterTerrainChange | null): column is WaterTerrainChange {
  return !!column && Number.isSafeInteger(column.floorUnits) && column.floorUnits >= -2_147_483_648 && column.floorUnits <= 2_147_483_647 &&
    typeof column.blocked === 'boolean';
}

function placement(region: StoredWaterRegion, feet: Vec3, readColumn: Parameters<WaterAuthoringService['planSource']>[2]) {
  const cellX = Math.floor(feet[0] / region.metersPerCell);
  const cellZ = Math.floor(feet[2] / region.metersPerCell);
  if (cellIndex(region, cellX, cellZ) < 0) return outside;
  let column: WaterTerrainChange | null;
  try { column = readColumn(cellX, cellZ); } catch { return noTerrain; }
  if (!isColumn(column) || column.cellX !== cellX || column.cellZ !== cellZ) return noTerrain;
  if (column.blocked) return blocked;
  const clearance = feet[1] - column.floorUnits * region.metersPerHeightUnit;
  if (clearance < -0.1 || clearance > 1.5) return unsafeHeight;
  return { ok: true as const, cellX, cellZ };
}

type SourceRates = Exclude<WaterSourceIntent, { kind: 'remove' }>;

function volume(region: StoredWaterRegion, intent: SourceRates, prior?: WaterSourceSeed) {
  const { depthMeters, inletMetersPerSecond } = intent;
  if ((depthMeters !== undefined && (!Number.isFinite(depthMeters) || depthMeters < 0.05 || depthMeters > 2)) ||
      (inletMetersPerSecond !== undefined && (!Number.isFinite(inletMetersPerSecond) || inletMetersPerSecond < 0.1 || inletMetersPerSecond > 3))) {
    return badAmount;
  }
  const unit = region.metersPerHeightUnit;
  const targetDepthUnits = depthMeters === undefined ? prior?.targetDepthUnits ?? Math.max(1, Math.round(defaultDepth / unit)) : Math.round(depthMeters / unit);
  const maxUnitsPerTick = inletMetersPerSecond === undefined ? prior?.maxUnitsPerTick ?? Math.max(1, Math.round(defaultInletRate / (60 * unit)))
    : Math.round(inletMetersPerSecond / (60 * unit));
  if (!Number.isInteger(targetDepthUnits) || targetDepthUnits < 1 || targetDepthUnits > maxWaterDepthUnits ||
      !Number.isInteger(maxUnitsPerTick) || maxUnitsPerTick < 1 || maxUnitsPerTick > maxWaterDepthUnits) return badAmount;
  return { ok: true as const, targetDepthUnits, maxUnitsPerTick };
}

export const waterAuthoring: WaterAuthoringService = {
  resolveRegion: regionFor,
  planSource(intent, context, readColumn): WaterAuthoringPlan {
    const selected = regionFor(context);
    if (!selected.ok) return selected;
    const { region } = selected;
    if (!intent || typeof readColumn !== 'function' ||
        (intent.kind !== 'place-here' && intent.kind !== 'update' && intent.kind !== 'remove')) return invalidRequest;
    const expectedRevision = context.state.revision;
    const sources = context.state.waterState?.sources ?? [];
    if (intent.kind === 'place-here') {
      if (typeof intent.requestId !== 'string' || !requestIdPattern.test(intent.requestId)) return invalidRequest;
      const id = `water-${intent.requestId}`;
      if (sources.some(source => source.id === id)) return reject('SOURCE_EXISTS', '同一请求已经创建了水源。');
      const point = placement(region, context.playerFeetMeters, readColumn);
      if (!point.ok) return point;
      const amount = volume(region, intent);
      if (!amount.ok) return amount;
      const source = { id, cellX: point.cellX, cellZ: point.cellZ, targetDepthUnits: amount.targetDepthUnits, maxUnitsPerTick: amount.maxUnitsPerTick };
      return { ok: true, sourceId: id, request: { expectedRevision, region, sources: [{ kind: 'set', source }] } };
    }
    const id = intent.sourceId;
    if (typeof id !== 'string' || !sourceIdPattern.test(id) || !context.authorizedSourceIds?.includes(id)) return notAuthorized;
    const before = sources.find(source => source.id === id);
    if (!before) return sourceMissing;
    if (intent.kind === 'remove') return { ok: true, sourceId: id, request: { expectedRevision, region, sources: [{ kind: 'remove', id }] } };
    if (intent.moveHere !== undefined && intent.moveHere !== true) return invalidRequest;
    const point = intent.moveHere ? placement(region, context.playerFeetMeters, readColumn) : { ok: true as const, cellX: before.cellX, cellZ: before.cellZ };
    if (!point.ok) return point;
    const amount = volume(region, intent, before);
    if (!amount.ok) return amount;
    if (point.cellX === before.cellX && point.cellZ === before.cellZ && amount.targetDepthUnits === before.targetDepthUnits &&
        amount.maxUnitsPerTick === before.maxUnitsPerTick) return reject('NO_CHANGE', '没有改变水源位置或补水设置。');
    const source = { id, cellX: point.cellX, cellZ: point.cellZ, targetDepthUnits: amount.targetDepthUnits, maxUnitsPerTick: amount.maxUnitsPerTick };
    return { ok: true, sourceId: id, request: { expectedRevision, region, sources: [{ kind: 'set', source }] } };
  },
  planTerrain(context, changed) {
    const selected = regionFor(context);
    if (!selected.ok) return selected;
    const { region } = selected;
    if (!Array.isArray(changed) || !changed.length || changed.length > maxQueuedWaterEdits) return invalidTerrain;
    const columns = new Map<number, WaterTerrainChange>();
    for (const column of changed) {
      if (!isColumn(column)) return invalidTerrain;
      const index = cellIndex(region, column.cellX, column.cellZ);
      if (index < 0 || columns.has(index)) return invalidTerrain;
      const { cellX, cellZ, floorUnits, blocked } = column;
      columns.set(index, { cellX, cellZ, floorUnits, blocked });
    }
    const terrain = [...columns.entries()].sort((a, b) => a[0] - b[0]).map(([, column]) => column);
    return { ok: true, request: { expectedRevision: context.state.revision, region, terrain } };
  },
};
