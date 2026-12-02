import type { ModuleContext } from '../../contracts/kernel.ts';
import { WaterWorldService, type WaterColumnSample, type WaterPreparedChange, type WaterSourceSeed,
  type WaterWorldArchive, type WaterWorldChange, type WaterWorldConfig, type WaterWorldFailure, type WaterWorldResult,
  type WaterWorldSession } from '../../contracts/services/water-world.ts';
import { createWaterField, maxQueuedWaterEdits, maxWaterCells, maxWaterDepthUnits, waterStepBudgetMs } from './water-field.ts';

const maxSources = 64;
const sourceId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;
const int32Min = -2_147_483_648;
const int32Max = 2_147_483_647;
const ok = Object.freeze({ ok: true } as const);
const invalid = fail('invalid');
const stale = fail('stale');
const busy = fail('busy');
const closed = fail('closed');
const missingSource = fail('missing-source');

interface Source {
  readonly seed: WaterSourceSeed;
  readonly cell: number;
}

interface Column {
  readonly cell: number;
  readonly floor: number;
  readonly blocked: number;
}

interface Prepared {
  readonly expectedRevision: number;
  readonly worldRevision: number;
  readonly columns: readonly Column[];
  readonly sources: readonly Source[];
}

function fail(reason: WaterWorldFailure['reason']): WaterWorldFailure { return Object.freeze({ ok: false, reason }); }

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function isRevision(value: unknown): value is number { return integer(value, 0, Number.MAX_SAFE_INTEGER); }

function validMeters(value: number, maxUnits: number): boolean {
  return Number.isFinite(value) && value > 0 && Number.isFinite(maxUnits * value);
}

function sameTerrain(archived: readonly number[], current: Int32Array | Uint8Array | undefined, count: number): boolean {
  if (!Array.isArray(archived) || archived.length !== count || (current && current.length !== count)) return false;
  for (let index = 0; index < count; index++) if (archived[index] !== (current?.[index] ?? 0)) return false;
  return true;
}

function sameSources(left: readonly Source[], right: readonly Source[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((entry, index) => {
    const other = right[index].seed;
    return entry.cell === right[index].cell && entry.seed.id === other.id && entry.seed.targetDepthUnits === other.targetDepthUnits &&
      entry.seed.maxUnitsPerTick === other.maxUnitsPerTick;
  });
}

function compareSources(left: Source, right: Source): number {
  return left.seed.id < right.seed.id ? -1 : left.seed.id > right.seed.id ? 1 : 0;
}

function validateConfig(config: WaterWorldConfig): void {
  if (!config || typeof config.regionId !== 'string' || !sourceId.test(config.regionId) ||
      !integer(config.seed, 0, 0xffffffff) || !isRevision(config.worldRevision) ||
      !integer(config.width, 1, maxWaterCells) || !integer(config.height, 1, maxWaterCells) ||
      config.width * config.height > maxWaterCells || !Number.isSafeInteger(config.originCellX) ||
      !Number.isSafeInteger(config.originCellZ) || !Number.isSafeInteger(config.originCellX + config.width - 1) ||
      !Number.isSafeInteger(config.originCellZ + config.height - 1) ||
      !validMeters(config.metersPerCell, Number.MAX_SAFE_INTEGER) ||
      !validMeters(config.metersPerHeightUnit, int32Max + maxWaterDepthUnits) ||
      !(config.floor instanceof Int32Array) || (config.barriers !== undefined && !(config.barriers instanceof Uint8Array))) {
    throw new RangeError('Invalid water world configuration');
  }
}

function validateArchive(config: WaterWorldConfig, archive: WaterWorldArchive) {
  const cells = config.width * config.height;
  if (archive.schemaVersion !== 1 || archive.regionId !== config.regionId || archive.worldRevision !== config.worldRevision ||
      archive.seed !== config.seed || archive.originCellX !== config.originCellX || archive.originCellZ !== config.originCellZ ||
      archive.width !== config.width || archive.height !== config.height || archive.metersPerCell !== config.metersPerCell ||
      archive.metersPerHeightUnit !== config.metersPerHeightUnit || !isRevision(archive.localTick) ||
      archive.localTick === Number.MAX_SAFE_INTEGER ||
      (config.edgesPerTick !== undefined && archive.edgesPerTick !== config.edgesPerTick) ||
      (config.unitsPerEdge !== undefined && archive.unitsPerEdge !== config.unitsPerEdge) ||
      !sameTerrain(archive.floor, config.floor, cells) || !sameTerrain(archive.barriers, config.barriers, cells) ||
      !Array.isArray(archive.depth) || archive.depth.length !== cells ||
      !Array.isArray(archive.firstWetTicks) || archive.firstWetTicks.length !== cells ||
      !Array.isArray(archive.pendingEdges) || archive.pendingEdges.length > cells * 2) {
    throw new RangeError('Incompatible water world snapshot');
  }
  const depth = new Uint16Array(cells);
  const firstWetTicks = new Float64Array(cells);
  for (let index = 0; index < cells; index++) {
    const units = archive.depth[index];
    const first = archive.firstWetTicks[index];
    if (!integer(units, 0, maxWaterDepthUnits) || !integer(first, -1, archive.localTick) ||
        (units > 0 && archive.barriers[index] === 0 && first === -1)) {
      throw new RangeError('Invalid retained water column');
    }
    depth[index] = units;
    firstWetTicks[index] = first;
  }
  return { depth, firstWetTicks, pendingEdges: archive.pendingEdges };
}

function createSession(config: WaterWorldConfig, archive: WaterWorldArchive | undefined, readAdmitTick: () => number, release: () => void) {
  validateConfig(config);
  const { regionId, seed, width, height, originCellX, originCellZ, metersPerCell, metersPerHeightUnit } = config;
  let revision = config.worldRevision;
  let pending: Prepared | undefined;
  let disposed = false;
  const preparedChanges = new WeakMap<WaterPreparedChange, Prepared>();

  /** @hot */
  function locate(cellX: number, cellZ: number): number {
    if (!Number.isSafeInteger(cellX) || !Number.isSafeInteger(cellZ)) return -1;
    const x = cellX - originCellX;
    const z = cellZ - originCellZ;
    return x >= 0 && x < width && z >= 0 && z < height ? z * width + x : -1;
  }

  function normalizeSource(entry: WaterSourceSeed): Source | null {
    if (!entry || typeof entry.id !== 'string' || !sourceId.test(entry.id) ||
        !integer(entry.targetDepthUnits, 1, maxWaterDepthUnits) || !integer(entry.maxUnitsPerTick, 1, maxWaterDepthUnits)) return null;
    const { id, cellX, cellZ, targetDepthUnits, maxUnitsPerTick } = entry;
    const cell = locate(cellX, cellZ);
    return cell < 0 ? null : { seed: { id, cellX, cellZ, targetDepthUnits, maxUnitsPerTick }, cell };
  }

  function normalizeSources(entries: readonly WaterSourceSeed[]): Source[] {
    if (!Array.isArray(entries) || entries.length > maxSources) throw new RangeError('Invalid water sources');
    const result = new Map<string, Source>();
    for (const entry of entries) {
      const normalized = normalizeSource(entry);
      if (!normalized || result.has(normalized.seed.id)) throw new RangeError('Invalid or duplicate water source');
      result.set(normalized.seed.id, normalized);
    }
    return [...result.values()].sort(compareSources);
  }

  const restored = archive && validateArchive(config, archive);
  const initialSources = normalizeSources(config.sources ?? []);
  let sources: readonly Source[] = archive ? normalizeSources(archive.sources) : initialSources;
  if (archive && config.sources && !sameSources(initialSources, sources)) throw new RangeError('Incompatible saved water sources');
  const solver = restored && archive ? createWaterField({ ...config, depth: restored.depth, initialTick: archive.localTick,
    edgesPerTick: archive.edgesPerTick, unitsPerEdge: archive.unitsPerEdge }, restored) : createWaterField(config, {});

  function prepare(change: WaterWorldChange): ReturnType<WaterWorldSession['prepare']> {
    if (disposed) return closed;
    if (pending) return busy;
    if (!change || !isRevision(change.expectedRevision) || !isRevision(change.worldRevision) ||
        change.worldRevision <= change.expectedRevision ||
        (change.terrain !== undefined && (!Array.isArray(change.terrain) || change.terrain.length > maxQueuedWaterEdits)) ||
        (change.sources !== undefined && (!Array.isArray(change.sources) || change.sources.length > maxSources))) return invalid;
    if (change.expectedRevision !== revision) return stale;
    const columns: Column[] = [];
    const changedCells = new Set<number>();
    for (const entry of change.terrain ?? []) {
      if (!entry || !integer(entry.floorUnits, int32Min, int32Max) || typeof entry.blocked !== 'boolean') return invalid;
      const cell = locate(entry.cellX, entry.cellZ);
      if (cell < 0 || changedCells.has(cell)) return invalid;
      changedCells.add(cell);
      columns.push({ cell, floor: entry.floorUnits, blocked: Number(entry.blocked) });
    }
    columns.sort((left, right) => left.cell - right.cell);
    const roster = new Map(sources.map(source => [source.seed.id, source]));
    const edited = new Set<string>();
    for (const edit of change.sources ?? []) {
      if (!edit) return invalid;
      if (edit.kind === 'set') {
        const source = normalizeSource(edit.source);
        if (!source || edited.has(source.seed.id)) return invalid;
        edited.add(source.seed.id);
        roster.set(source.seed.id, source);
      } else if (edit.kind === 'remove') {
        if (typeof edit.id !== 'string' || !sourceId.test(edit.id) || edited.has(edit.id)) return invalid;
        if (!roster.delete(edit.id)) return missingSource;
        edited.add(edit.id);
      } else return invalid;
    }
    if (roster.size > maxSources) return invalid;
    const { expectedRevision, worldRevision } = change;
    const handle = Object.freeze({ worldRevision });
    preparedChanges.set(handle, { expectedRevision, worldRevision, columns, sources: [...roster.values()].sort(compareSources) });
    return { ok: true, prepared: handle };
  }

  /** @hot */
  function applyWorldChange(): void {
    if (pending) {
      const columns = pending.columns;
      for (let index = 0; index < columns.length; index++) {
        const column = columns[index];
        solver.changeTerrain(column.cell, column.floor, column.blocked);
      }
      sources = pending.sources;
      revision = pending.worldRevision;
      pending = undefined;
    }
    for (let index = 0; index < sources.length; index++) {
      const { cell, seed } = sources[index];
      solver.replenish(cell, seed.targetDepthUnits, seed.maxUnitsPerTick);
    }
  }

  /** @hot */
  function sampleColumn(cellX: number, cellZ: number, target: WaterColumnSample): boolean {
    const cell = locate(cellX, cellZ);
    if (disposed || cell < 0 || !target) return false;
    solver.readColumn(cell, metersPerHeightUnit, revision, target);
    return true;
  }

  const session: WaterWorldSession = {
    prepare,
    /** @hot */
    publish(handle, admittedTick): WaterWorldResult {
      if (disposed) return closed;
      if (pending) return busy;
      const change = preparedChanges.get(handle);
      if (!change || change.expectedRevision !== revision || admittedTick !== readAdmitTick() || admittedTick < 1) return stale;
      preparedChanges.delete(handle);
      pending = change;
      return ok;
    },
    sampleColumn,
    /** @hot */
    sampleImmersion(feet, bodyHeight, target) {
      if (!feet || !Number.isFinite(feet[0]) || !Number.isFinite(feet[1]) || !Number.isFinite(feet[2]) ||
          !Number.isFinite(bodyHeight) || bodyHeight <= 0 || !Number.isFinite(feet[1] + bodyHeight) ||
          !sampleColumn(Math.floor(feet[0] / metersPerCell), Math.floor(feet[2] / metersPerCell), target)) return false;
      const immersion = target.wet ? Math.max(0, Math.min(feet[1] + bodyHeight, target.surfaceMeters) - Math.max(feet[1], target.floorMeters)) : 0;
      const ratio = Math.min(1, immersion / bodyHeight);
      target.immersionMeters = immersion;
      target.immersionRatio = ratio;
      target.speedScale = 1 - 0.55 * ratio;
      target.contact = ratio === 0 ? 'dry' : ratio >= 1 - 1e-12 ? 'submerged' : 'shallow';
      return true;
    },
    takeChangedColumns(target) { return disposed || !(target instanceof Uint32Array) ? 0 : solver.takeChangedColumns(target); },
    account() { return disposed ? null : { ...solver.account(), worldRevision: revision }; },
    exportState() {
      if (disposed || pending) return null;
      const { simTick: localTick, floor, depth, barriers, edgesPerTick, unitsPerEdge, pendingEdges } = solver.snapshot();
      return { schemaVersion: 1, regionId, worldRevision: revision, seed, localTick, width, height, originCellX, originCellZ,
        metersPerCell, metersPerHeightUnit, edgesPerTick, unitsPerEdge, floor, depth, barriers, pendingEdges,
        firstWetTicks: solver.firstWetHistory(), sources: sources.map(source => ({ ...source.seed })) };
    },
    close() {
      if (disposed) return;
      disposed = true;
      pending = undefined;
      release();
    },
  };
  return {
    session,
    /** @hot */
    step() { solver.step(solver.simTick + 1, applyWorldChange); },
  };
}

export function installWorldWaterService(ctx: ModuleContext) {
  let active: ReturnType<typeof createSession> | undefined;
  let admittedTick = -1;
  let disposed = false;
  ctx.provide(WaterWorldService, {
    open(config, archive) {
      if (disposed || active) throw new Error('Water world is closed or already open');
      active = createSession(config, archive, () => admittedTick, () => { active = undefined; });
      return active.session;
    },
  });
  ctx.schedule({ id: 'sim.world-water', phase: 'sim', budgetMs: waterStepBudgetMs, /** @hot */
    run() { active?.step(); },
  });
  ctx.schedule({ id: 'sim.world-water-admit', phase: 'admit', order: Number.MIN_SAFE_INTEGER, /** @hot */
    run(step) { admittedTick = step.simTick; },
  });
  ctx.schedule({ id: 'sim.world-water-admit-close', phase: 'post', order: Number.MIN_SAFE_INTEGER, /** @hot */
    run() { admittedTick = -1; },
  });
  return () => { disposed = true; active?.session.close(); };
}
