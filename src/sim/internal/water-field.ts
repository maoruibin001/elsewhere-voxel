import type { ModuleContext } from '../../contracts/kernel.ts';
import type { WaterFieldOptions } from '../../contracts/services/field.ts';
import {
  waterDownhillMinusX, waterDownhillMinusZ, waterDownhillPlusX, waterDownhillPlusZ,
  type WaterColumnSample,
} from '../../contracts/services/water-world.ts';

export const maxWaterCells = 100_000;
export const maxQueuedWaterEdits = 256;
export const maxWaterDepthUnits = 65_535;
export const waterStepBudgetMs = 2;
const maxEdgeBudget = 16_384;
const addWater = 1;
const drainWater = 2;
const setBarrier = 3;

export type WaterEdit = { readonly x: number; readonly z: number } & (
  | { readonly kind: 'add' | 'drain'; readonly units: number }
  | { readonly kind: 'barrier'; readonly closed: boolean }
);

const positiveWithin = (value: number, limit: number) => Number.isInteger(value) && value > 0 && value <= limit;

interface TrackedWaterSurface {
  readonly firstWetTicks?: Float64Array;
  readonly pendingEdges?: readonly number[];
}

/** Bounded column water transport. The solver owns every mutable array. */
export function createWaterField(options: WaterFieldOptions, surface?: TrackedWaterSurface) {
  const { width, height, edgesPerTick = 8_192, unitsPerEdge = 32, initialTick = 0 } = options;
  const cells = width * height;
  if (!positiveWithin(width, maxWaterCells) || !positiveWithin(height, maxWaterCells) || cells > maxWaterCells ||
      !positiveWithin(edgesPerTick, maxEdgeBudget) || !positiveWithin(unitsPerEdge, maxWaterDepthUnits) ||
      !Number.isSafeInteger(initialTick) || initialTick < 0 || initialTick === Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Invalid water field dimensions, clock or capacity');
  }
  if (!(options.floor instanceof Int32Array) || options.floor.length !== cells ||
      (options.depth !== undefined && (!(options.depth instanceof Uint16Array) || options.depth.length !== cells)) ||
      (options.barriers !== undefined && (!(options.barriers instanceof Uint8Array) || options.barriers.length !== cells ||
        options.barriers.some(value => value !== 0 && value !== 1)))) {
    throw new TypeError('Invalid water field terrain or initial state');
  }
  const floor = options.floor.slice();
  const depth = options.depth?.slice() ?? new Uint16Array(cells);
  const barriers = options.barriers?.slice() ?? new Uint8Array(cells);
  // Each cell can own a right edge (even id) and a down edge (odd id).
  const edges = new Uint32Array(cells * 2);
  const queuedEdges = new Uint8Array(edges.length);
  const editKinds = new Uint8Array(maxQueuedWaterEdits);
  const editCells = new Uint32Array(maxQueuedWaterEdits);
  const editValues = new Uint16Array(maxQueuedWaterEdits);
  const firstWetTicks = surface ? surface.firstWetTicks?.slice() ?? new Float64Array(cells).fill(-1) : null;
  const dirtyFlags = surface ? new Uint8Array(cells) : null;
  const dirtyCells = surface ? new Uint32Array(cells) : null;
  const downhillMask = new Uint8Array(cells);
  const nextDownhillMask = new Uint8Array(cells);
  const activeDownhillCells = new Uint32Array(cells);
  const nextActiveDownhillCells = new Uint32Array(cells);
  let activeDownhillCount = 0;
  let nextActiveDownhillCount = 0;
  let dirtyHead = 0;
  let dirtyCount = 0;
  let head = 0;
  let tail = 0;
  let edgeCount = 0;
  let editCount = 0;
  let simTick = initialTick;
  let workingTick = initialTick;
  let totalUnits = 0;
  let addedUnits = 0;
  let drainedUnits = 0;
  let unfulfilledAddUnits = 0;
  let unfulfilledDrainUnits = 0;
  let edgesProcessed = 0;
  let transferredUnits = 0;

  /** @hot */
  function queueEdge(edge: number): void {
    if (queuedEdges[edge]) return;
    queuedEdges[edge] = 1;
    edges[tail] = edge;
    tail = (tail + 1) % edges.length;
    edgeCount++;
  }

  /** @hot */
  function markNeighbors(cell: number): void {
    const column = cell % width;
    if (column > 0) queueEdge((cell - 1) * 2);
    if (column < width - 1) queueEdge(cell * 2);
    if (cell >= width) queueEdge((cell - width) * 2 + 1);
    if (cell + width < cells) queueEdge(cell * 2 + 1);
  }

  /** @hot */
  function markSurface(cell: number): void {
    if (!dirtyFlags || !dirtyCells || !firstWetTicks) return;
    if (!barriers[cell] && depth[cell] > 0 && firstWetTicks[cell] === -1) firstWetTicks[cell] = workingTick;
    if (dirtyFlags[cell]) return;
    dirtyFlags[cell] = 1;
    dirtyCells[(dirtyHead + dirtyCount) % cells] = cell;
    dirtyCount++;
  }

  for (let cell = 0; cell < cells; cell++) {
    totalUnits += depth[cell];
    if (depth[cell] && !barriers[cell]) {
      if (!surface?.pendingEdges) markNeighbors(cell);
      markSurface(cell);
    }
  }
  if (surface?.pendingEdges) {
    for (const edge of surface.pendingEdges) {
      const cell = Math.floor(edge / 2);
      if (!Number.isInteger(edge) || edge < 0 || edge >= edges.length || queuedEdges[edge] ||
          ((edge & 1) ? cell + width >= cells : cell % width === width - 1)) {
        throw new RangeError('Invalid water transport frontier');
      }
      queueEdge(edge);
    }
  }

  function cellIndex(x: number, z: number): number {
    if (!Number.isInteger(x) || x < 0 || x >= width || !Number.isInteger(z) || z < 0 || z >= height) {
      throw new RangeError('Water field cell is outside its bounded grid');
    }
    return z * width + x;
  }

  function enqueue(edit: WaterEdit): boolean {
    if (!edit) throw new TypeError('Expected a water edit');
    const cell = cellIndex(edit.x, edit.z);
    let kind: number;
    let value: number;
    switch (edit.kind) {
      case 'add':
      case 'drain':
        if (!positiveWithin(edit.units, maxWaterDepthUnits)) throw new RangeError('Invalid water edit quantity');
        kind = edit.kind === 'add' ? addWater : drainWater;
        value = edit.units;
        break;
      case 'barrier':
        if (typeof edit.closed !== 'boolean') throw new TypeError('Expected a boolean water barrier');
        kind = setBarrier;
        value = edit.closed ? 1 : 0;
        break;
      default: throw new TypeError('Unknown water edit');
    }
    if (editCount === maxQueuedWaterEdits) return false;
    editKinds[editCount] = kind;
    editCells[editCount] = cell;
    editValues[editCount] = value;
    editCount++;
    return true;
  }

  /** @hot */
  function applyQueuedEdits(): void {
    for (let index = 0; index < editCount; index++) {
      const cell = editCells[index];
      const value = editValues[index];
      const kind = editKinds[index];
      if (kind === setBarrier) {
        if (barriers[cell] !== value) {
          barriers[cell] = value;
          markNeighbors(cell);
          if (surface) markSurface(cell);
        }
        continue;
      }
      const before = depth[cell];
      if (kind === addWater) {
        const accepted = barriers[cell] ? 0 : Math.min(value, maxWaterDepthUnits - before);
        depth[cell] += accepted;
        addedUnits += accepted;
        unfulfilledAddUnits += value - accepted;
      } else {
        const removed = Math.min(value, before);
        depth[cell] -= removed;
        drainedUnits += removed;
        unfulfilledDrainUnits += value - removed;
      }
      if (before !== depth[cell]) {
        markNeighbors(cell);
        if (surface) markSurface(cell);
      }
    }
    editCount = 0;
    totalUnits += addedUnits - drainedUnits;
  }

  /** @hot */
  function transfer(edge: number): void {
    const a = edge >>> 1;
    const b = a + ((edge & 1) ? width : 1);
    if (barriers[a] || barriers[b]) return;
    const difference = (floor[a] + depth[a]) - (floor[b] + depth[b]);
    if (difference > -2 && difference < 2) return;
    const from = difference > 0 ? a : b;
    const to = difference > 0 ? b : a;
    const available = depth[from];
    if (available === 0) return;
    // Free-fall over a cliff drop retains a thin crest film while fed and drains to zero once the source stops.
    const overfallCap = floor[from] > floor[to] ? Math.max(1, available >>> 1) : available;
    const units = Math.min(unitsPerEdge, Math.floor(Math.abs(difference) / 2), overfallCap, maxWaterDepthUnits - depth[to]);
    if (units === 0) return;
    depth[from] -= units;
    depth[to] += units;
    transferredUnits += units;
    if (floor[from] > floor[to]) {
      const bit = (edge & 1)
        ? (from === a ? waterDownhillPlusZ : waterDownhillMinusZ)
        : (from === a ? waterDownhillPlusX : waterDownhillMinusX);
      if (nextDownhillMask[from] === 0) {
        nextActiveDownhillCells[nextActiveDownhillCount++] = from;
      }
      nextDownhillMask[from] |= bit;
    }
    markNeighbors(from);
    markNeighbors(to);
    if (surface) {
      markSurface(from);
      markSurface(to);
    }
  }

  /** @hot */
  function step(tick: number, applyWorldChange?: () => void): void {
    // @hot-allow Invalid clocks are rejected before changing any field state.
    if (!Number.isSafeInteger(tick) || tick !== simTick + 1) throw new RangeError('Water field requires consecutive fixed ticks');
    workingTick = tick;
    addedUnits = 0;
    drainedUnits = 0;
    unfulfilledAddUnits = 0;
    unfulfilledDrainUnits = 0;
    transferredUnits = 0;
    applyQueuedEdits();
    applyWorldChange?.();
    edgesProcessed = Math.min(edgeCount, edgesPerTick);
    // New work goes after the edges already admitted to this tick.
    for (let work = 0; work < edgesProcessed; work++) {
      const edge = edges[head];
      head = (head + 1) % edges.length;
      edgeCount--;
      queuedEdges[edge] = 0;
      transfer(edge);
    }
    // Commit bounded per-edge downhill outflow for this step and clear cells whose flow stopped.
    for (let index = 0; index < activeDownhillCount; index++) {
      const cell = activeDownhillCells[index];
      const nextMask = nextDownhillMask[cell];
      if (downhillMask[cell] !== nextMask) {
        downhillMask[cell] = nextMask;
        if (surface) markSurface(cell);
      }
    }
    for (let index = 0; index < nextActiveDownhillCount; index++) {
      const cell = nextActiveDownhillCells[index];
      const nextMask = nextDownhillMask[cell];
      nextDownhillMask[cell] = 0;
      if (downhillMask[cell] !== nextMask) {
        downhillMask[cell] = nextMask;
        if (surface) markSurface(cell);
      }
      activeDownhillCells[index] = cell;
    }
    activeDownhillCount = nextActiveDownhillCount;
    nextActiveDownhillCount = 0;
    simTick = tick;
  }

  /** @hot */
  function changeTerrain(cell: number, height: number, blocked: number): void {
    if (floor[cell] === height && barriers[cell] === blocked) return;
    floor[cell] = height;
    barriers[cell] = blocked;
    markNeighbors(cell);
    markSurface(cell);
  }

  /** @hot */
  function replenish(cell: number, targetDepth: number, rate: number): void {
    const requested = Math.min(rate, targetDepth - depth[cell]);
    if (requested <= 0) return;
    if (barriers[cell]) {
      unfulfilledAddUnits += requested;
      return;
    }
    depth[cell] += requested;
    totalUnits += requested;
    addedUnits += requested;
    markNeighbors(cell);
    markSurface(cell);
  }

  /** @hot */
  function readColumn(cell: number, metersPerUnit: number, worldRevision: number, target: WaterColumnSample): void {
    const blocked = barriers[cell] === 1;
    const units = blocked ? 0 : depth[cell];
    target.simTick = simTick;
    target.worldRevision = worldRevision;
    target.blocked = blocked;
    target.depthUnits = units;
    target.depthMeters = units * metersPerUnit;
    target.floorMeters = floor[cell] * metersPerUnit;
    target.surfaceMeters = (floor[cell] + units) * metersPerUnit;
    target.wet = units > 0;
    target.firstWetTick = firstWetTicks?.[cell] ?? -1;
    target.downhillFlowMask = blocked ? 0 : downhillMask[cell];
  }

  /** @hot */
  function takeChangedColumns(target: Uint32Array): number {
    if (!dirtyCells || !dirtyFlags) return 0;
    const count = Math.min(target.length, dirtyCount);
    for (let index = 0; index < count; index++) {
      const cell = dirtyCells[dirtyHead];
      dirtyHead = (dirtyHead + 1) % cells;
      target[index] = cell;
      dirtyFlags[cell] = 0;
    }
    dirtyCount -= count;
    return count;
  }

  return {
    enqueue,
    step,
    changeTerrain,
    replenish,
    readColumn,
    takeChangedColumns,
    firstWetHistory: () => firstWetTicks ? Array.from(firstWetTicks) : [],
    depthAt(x: number, z: number) { return depth[cellIndex(x, z)]; },
    downhillFlowMaskAt(x: number, z: number) { const cell = cellIndex(x, z); return barriers[cell] ? 0 : downhillMask[cell]; },
    get simTick() { return simTick; },
    get totalUnits() { return totalUnits; },
    get edgesProcessed() { return edgesProcessed; },
    account() {
      return { simTick, totalUnits, addedUnits, drainedUnits, unfulfilledAddUnits, unfulfilledDrainUnits,
        transferredUnits, edgesProcessed, pendingEdges: edgeCount };
    },
    snapshot() {
      const pendingEdges = new Array<number>(edgeCount);
      for (let index = 0; index < edgeCount; index++) pendingEdges[index] = edges[(head + index) % edges.length];
      const pendingEdits = new Array<number[]>(editCount);
      for (let index = 0; index < editCount; index++) pendingEdits[index] = [editKinds[index], editCells[index], editValues[index]];
      return { simTick, width, height, edgesPerTick, unitsPerEdge, floor: Array.from(floor), depth: Array.from(depth),
        barriers: Array.from(barriers), pendingEdges, pendingEdits, totalUnits, addedUnits, drainedUnits,
        unfulfilledAddUnits, unfulfilledDrainUnits, transferredUnits, edgesProcessed };
    },
  };
}

/** Installs a private field for a scoped simulation host or acceptance fixture. */
export function installWaterField(ctx: ModuleContext, options: WaterFieldOptions) {
  const field = createWaterField(options);
  ctx.schedule({ id: 'sim.water', phase: 'sim', budgetMs: waterStepBudgetMs, run(step) { field.step(step.simTick); } });
  return field;
}
