import type { ModuleContext } from '../../contracts/kernel.ts';

export const maxWaterCells = 100_000;
export const maxQueuedWaterEdits = 256;
const maxDepth = 65_535;
const maxEdgeBudget = 16_384;
const addWater = 1;
const drainWater = 2;
const setBarrier = 3;

interface WaterFieldOptions {
  readonly width: number;
  readonly height: number;
  readonly floor: Int32Array;
  readonly depth?: Uint16Array;
  readonly barriers?: Uint8Array;
  readonly initialTick?: number;
  readonly edgesPerTick?: number;
  readonly unitsPerEdge?: number;
}

export type WaterEdit = { readonly x: number; readonly z: number } & (
  | { readonly kind: 'add' | 'drain'; readonly units: number }
  | { readonly kind: 'barrier'; readonly closed: boolean }
);

const positiveWithin = (value: number, limit: number) => Number.isInteger(value) && value > 0 && value <= limit;

/** Bounded column water transport. The solver owns every mutable array. */
export function createWaterField(options: WaterFieldOptions) {
  const { width, height, edgesPerTick = 8_192, unitsPerEdge = 32, initialTick = 0 } = options;
  const cells = width * height;
  if (!positiveWithin(width, maxWaterCells) || !positiveWithin(height, maxWaterCells) || cells > maxWaterCells ||
      !positiveWithin(edgesPerTick, maxEdgeBudget) || !positiveWithin(unitsPerEdge, maxDepth) ||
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
  let head = 0;
  let tail = 0;
  let edgeCount = 0;
  let editCount = 0;
  let simTick = initialTick;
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

  for (let cell = 0; cell < cells; cell++) {
    totalUnits += depth[cell];
    if (depth[cell] && !barriers[cell]) markNeighbors(cell);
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
        if (!positiveWithin(edit.units, maxDepth)) throw new RangeError('Invalid water edit quantity');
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
        }
        continue;
      }
      const before = depth[cell];
      if (kind === addWater) {
        const accepted = barriers[cell] ? 0 : Math.min(value, maxDepth - before);
        depth[cell] += accepted;
        addedUnits += accepted;
        unfulfilledAddUnits += value - accepted;
      } else {
        const removed = Math.min(value, before);
        depth[cell] -= removed;
        drainedUnits += removed;
        unfulfilledDrainUnits += value - removed;
      }
      if (before !== depth[cell]) markNeighbors(cell);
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
    const units = Math.min(unitsPerEdge, Math.floor(Math.abs(difference) / 2), depth[from], maxDepth - depth[to]);
    if (units === 0) return;
    depth[from] -= units;
    depth[to] += units;
    transferredUnits += units;
    markNeighbors(from);
    markNeighbors(to);
  }

  /** @hot */
  function step(tick: number): void {
    // @hot-allow Invalid clocks are rejected before changing any field state.
    if (!Number.isSafeInteger(tick) || tick !== simTick + 1) throw new RangeError('Water field requires consecutive fixed ticks');
    addedUnits = 0;
    drainedUnits = 0;
    unfulfilledAddUnits = 0;
    unfulfilledDrainUnits = 0;
    transferredUnits = 0;
    applyQueuedEdits();
    edgesProcessed = Math.min(edgeCount, edgesPerTick);
    // New work goes after the edges already admitted to this tick.
    for (let work = 0; work < edgesProcessed; work++) {
      const edge = edges[head];
      head = (head + 1) % edges.length;
      edgeCount--;
      queuedEdges[edge] = 0;
      transfer(edge);
    }
    simTick = tick;
  }

  return {
    enqueue,
    step,
    depthAt(x: number, z: number) { return depth[cellIndex(x, z)]; },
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
  ctx.schedule({ id: 'sim.water', phase: 'sim', budgetMs: 2, run(step) { field.step(step.simTick); } });
  return field;
}
