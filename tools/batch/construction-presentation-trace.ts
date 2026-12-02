import { digestPattern } from '../../src/capture/internal/episode.ts';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { Aabb, Vec3 } from '../../src/contracts/world.ts';
import type { StoredStructure } from '../../src/contracts/services/world.ts';

const axes = [0, 1, 2] as const;
const phaseOrder = ['preview', 'building', 'completed'] as const;
const maxModules = 64;
const maxBoxes = 256;
export const maxConstructionTraceBytes = 64 * 1024 * 1024;

export interface ConstructionPresentationRow {
  readonly simTick: number;
  readonly phase: (typeof phaseOrder)[number];
  readonly skipped: boolean;
  readonly progress: readonly number[];
}

export interface ConstructionPresentationRun {
  readonly requestId: string;
  readonly planId: string;
  readonly anchorMeters: Vec3;
  readonly bounds: Aabb;
  readonly modules: readonly { readonly moduleId: string; readonly bounds: Aabb }[];
  /** Inclusive first fixed render slot containing the preview, exclusive first slot without it. */
  readonly startTick: number;
  readonly endTick: number;
  readonly geometry?: {
    readonly availableTick: number;
    readonly modules: readonly { readonly moduleId: string; readonly occupiedLocalCells: readonly Aabb[] }[];
  };
  readonly rows: readonly ConstructionPresentationRow[];
  readonly outcome: { readonly kind: 'committed'; readonly admittedTick: number; readonly worldRevision: number } |
    { readonly kind: 'cancelled' | 'failed'; readonly reason: string };
}

export interface ConstructionPresentationTrace {
  readonly kind: 'construction-presentation-trace';
  readonly schemaVersion: 1;
  readonly candidateId: string;
  readonly sourceWorldSha256: string;
  readonly tickRateHz: 60;
  readonly initialTick: number;
  readonly endTick: number;
  readonly presentations: readonly ConstructionPresentationRun[];
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && Boolean(value.trim()) && !value.includes('\0');
}

function cellBounds(value: Aabb, anchorCells: readonly number[], container?: Aabb): boolean {
  return Boolean(value && Array.isArray(value.min) && Array.isArray(value.max) && value.min.length === 3 && value.max.length === 3 &&
    axes.every(axis => {
      const low = value.min[axis], high = value.max[axis], offset = anchorCells[axis];
      return Number.isSafeInteger(low) && Number.isSafeInteger(high) && low < high && low >= -32768 && high <= 32768 &&
        low + offset >= -32768 && high + offset <= 32768 && (!container ||
          (low >= container.min[axis] && high <= container.max[axis]));
    }));
}

function checkGeometry(run: ConstructionPresentationRun) {
  if (run.geometry === undefined) return;
  if (!run.geometry) throw new Error('Invalid construction geometry availability');
  const { availableTick, modules } = run.geometry;
  if (!Number.isSafeInteger(availableTick) || availableTick < run.startTick || availableTick > run.endTick ||
      !Array.isArray(modules) || modules.length !== run.modules.length) throw new Error('Invalid construction geometry availability');
  const anchorCells = run.anchorMeters.map(value => value * 4);
  let boxes = 0;
  for (let index = 0; index < modules.length; index++) {
    const geometry = modules[index], module = run.modules[index];
    if (!geometry || geometry.moduleId !== module.moduleId || !Array.isArray(geometry.occupiedLocalCells) ||
        (boxes += geometry.occupiedLocalCells.length) > maxBoxes ||
        geometry.occupiedLocalCells.some((box: Aabb) => !cellBounds(box, anchorCells, module.bounds))) {
      throw new Error('Construction geometry does not match its bounded plan modules');
    }
  }
}

function checkCommittedGeometry(anchorMeters: Vec3, geometry: NonNullable<ConstructionPresentationRun['geometry']>,
  structure: StoredStructure | undefined) {
  const anchorCells = anchorMeters.map(value => value * 4);
  const preview = geometry.modules.flatMap(({ occupiedLocalCells }) => occupiedLocalCells).map(({ min, max }) =>
    axes.map(axis => min[axis] + anchorCells[axis]).concat(axes.map(axis => max[axis] + anchorCells[axis])).join(','));
  const persisted = structure?.ops.map(({ aabb: { min, max } }) => [...min, ...max].join(','));
  persisted?.sort();
  if (!persisted || preview.length !== persisted.length || preview.sort().some((box, index) => box !== persisted[index])) {
    throw new Error('Compiled construction preview boxes do not match the committed structure');
  }
}

function checkRows(run: ConstructionPresentationRun) {
  if (!Array.isArray(run.rows) || run.rows.length !== run.endTick - run.startTick) {
    throw new Error('Construction rows do not cover every active fixed render slot');
  }
  let previous: ConstructionPresentationRow | undefined;
  let skipped = false;
  for (const [index, row] of run.rows.entries()) {
    if (!row || row.simTick !== run.startTick + index || !phaseOrder.includes(row.phase) || typeof row.skipped !== 'boolean' ||
        (previous && phaseOrder.indexOf(row.phase) < phaseOrder.indexOf(previous.phase)) || (skipped && !row.skipped) ||
        (!previous && row.phase !== 'preview') || (previous?.phase === 'preview' && row.phase === 'completed' && !row.skipped) ||
        !Array.isArray(row.progress) || row.progress.length !== run.modules.length) {
      throw new Error('Invalid construction presentation tick, phase or module roster');
    }
    for (const [module, progress] of row.progress.entries()) {
      if (!Number.isFinite(progress) || progress < 0 || progress > 1 || (previous && progress < previous.progress[module]) ||
          (row.phase === 'preview' && progress !== 0) || (row.phase === 'completed' && progress !== 1) ||
          ((!run.geometry || row.simTick < run.geometry.availableTick) && progress !== 0)) {
        throw new Error('Invalid construction module progress for the recorded fixed slot');
      }
    }
    previous = row;
    skipped = row.skipped;
  }
}

/** Parse a companion trace alongside the C-validated source world and exact world-file digest. */
export function decodeConstructionPresentationTrace(bytes: Uint8Array, expected: { readonly world: StoredWorldEpisode; readonly worldSha256: string }) {
  if (bytes.byteLength < 2 || bytes.byteLength > maxConstructionTraceBytes) throw new Error('Invalid construction trace file size');
  const trace = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as ConstructionPresentationTrace | null;
  const { metadata, transactions } = expected.world;
  if (!trace || trace.kind !== 'construction-presentation-trace' || trace.schemaVersion !== 1 || trace.candidateId !== metadata.candidateId ||
      trace.sourceWorldSha256 !== expected.worldSha256 || !digestPattern.test(expected.worldSha256) ||
      trace.tickRateHz !== 60 || trace.tickRateHz !== metadata.tickRateHz || trace.initialTick !== metadata.firstTick - 1 ||
      trace.endTick !== metadata.endTick || !Array.isArray(trace.presentations)) {
    throw new Error('Construction trace does not identify the same world log, candidate and absolute clock');
  }
  const requests = new Set<string>();
  const commits = new Map(transactions.map(edit => [edit.requestId, edit]));
  let precedingEndTick = trace.initialTick;
  const presentations: readonly ConstructionPresentationRun[] = trace.presentations;
  for (const run of presentations) {
    if (!run || !identifier(run.requestId) || !identifier(run.planId) || requests.has(run.requestId) ||
        !Number.isSafeInteger(run.startTick) || !Number.isSafeInteger(run.endTick) || run.startTick < precedingEndTick ||
        run.endTick < run.startTick || run.endTick > trace.endTick || !Array.isArray(run.anchorMeters) || run.anchorMeters.length !== 3 ||
        run.anchorMeters.some((value: unknown) => typeof value !== 'number' || !Number.isSafeInteger(value * 4) || Math.abs(value * 4) > 32768) ||
        !Array.isArray(run.modules) || run.modules.length < 1 || run.modules.length > maxModules) {
      throw new Error('Invalid, overlapping or repeated construction presentation');
    }
    const anchorCells = run.anchorMeters.map((value: number) => value * 4);
    if (!cellBounds(run.bounds, anchorCells)) throw new Error('Invalid construction plan bounds');
    const modules = new Set<string>();
    for (const module of run.modules) {
      if (!module || !identifier(module.moduleId) || modules.has(module.moduleId) || !cellBounds(module.bounds, anchorCells, run.bounds)) {
        throw new Error('Invalid construction plan module');
      }
      modules.add(module.moduleId);
    }
    requests.add(run.requestId);
    precedingEndTick = run.endTick;
    checkGeometry(run);
    checkRows(run);
    const transaction = commits.get(run.requestId);
    const outcome = run.outcome;
    if (outcome?.kind === 'committed') {
      if (transaction?.kind !== 'commit' || !('state' in transaction.payload) || transaction.payload.receipt.type !== 'build-structure' ||
          outcome.admittedTick !== transaction.admittedTick || outcome.worldRevision !== transaction.worldRevision ||
          run.endTick > outcome.admittedTick || !run.geometry || run.rows.at(-1)?.phase !== 'completed') {
        throw new Error('Construction success does not match the durable commit and a closed presentation');
      }
      const { state, receipt } = transaction.payload;
      checkCommittedGeometry(run.anchorMeters, run.geometry, state.structureState?.structures.find(structure => structure.id === receipt.structureId));
    } else if ((outcome?.kind !== 'cancelled' && outcome?.kind !== 'failed') || !identifier(outcome.reason) || transaction) {
      throw new Error('Cancelled or failed construction has an invalid outcome or a durable publication');
    }
  }
  return trace;
}
