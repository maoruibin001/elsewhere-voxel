import { digestPattern } from '../../src/capture/internal/episode.ts';
import type {
  ConstructionPresentationRow, ConstructionPresentationRun, ConstructionPresentationSegment,
  ConstructionPresentationSegmentKind, ConstructionPresentationTrace,
} from '../../src/contracts/construction-presentation.ts';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { Aabb, Vec3 } from '../../src/contracts/world.ts';
import type { StoredStructure } from '../../src/contracts/services/world.ts';

const axes = [0, 1, 2] as const;
const phaseOrder = ['preview', 'building', 'completed'] as const;
const segmentKinds: readonly ConstructionPresentationSegmentKind[] = ['tentative', 'early-coarse', 'authoritative'];
const maxModules = 64;
const maxSegments = 16;
const maxBoxes = 256;
export const maxConstructionTraceBytes = 64 * 1024 * 1024;
export type {
  ConstructionPresentationRow, ConstructionPresentationRun, ConstructionPresentationSegment,
  ConstructionPresentationSegmentKind, ConstructionPresentationTrace,
};

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && Boolean(value.trim()) && !value.includes('\0');
}

function sameAabb(left: Aabb, right: Aabb): boolean {
  return axes.every(axis => left.min[axis] === right.min[axis] && left.max[axis] === right.max[axis]);
}

function sameVec3(left: Vec3, right: Vec3): boolean {
  return axes.every(axis => left[axis] === right[axis]);
}

function validAnchorMeters(anchorMeters: unknown): anchorMeters is Vec3 {
  return Array.isArray(anchorMeters) && anchorMeters.length === 3 &&
    anchorMeters.every((value: unknown) => typeof value === 'number' && Number.isSafeInteger(value * 4) && Math.abs(value * 4) <= 32768);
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

function checkPlanRoster(
  planId: unknown,
  anchorMeters: unknown,
  bounds: Aabb,
  modules: readonly { readonly moduleId: string; readonly bounds: Aabb }[],
) {
  if (!identifier(planId) || !validAnchorMeters(anchorMeters) || !Array.isArray(modules) ||
      modules.length < 1 || modules.length > maxModules) {
    throw new Error('Invalid construction plan roster or anchor');
  }
  const anchorCells = anchorMeters.map(value => value * 4);
  if (!cellBounds(bounds, anchorCells)) throw new Error('Invalid construction plan bounds');
  const seen = new Set<string>();
  for (const module of modules) {
    if (!module || !identifier(module.moduleId) || seen.has(module.moduleId) || !cellBounds(module.bounds, anchorCells, bounds)) {
      throw new Error('Invalid construction plan module');
    }
    seen.add(module.moduleId);
  }
}

function checkSegments(run: ConstructionPresentationRun, schemaVersion: 1 | 2): readonly ConstructionPresentationSegment[] | undefined {
  if (schemaVersion === 1) {
    if (run.segments !== undefined) {
      throw new Error('Construction trace v1 must not include segmented rebind records');
    }
    return undefined;
  }
  const segments: readonly ConstructionPresentationSegment[] | undefined = run.segments;
  if (!Array.isArray(segments) || segments.length < 1 || segments.length > maxSegments) {
    throw new Error('Construction trace v2 requires between 1 and 16 immutable presentation segments');
  }
  const validatedSegments: readonly ConstructionPresentationSegment[] = segments;
  let expectedStart = run.startTick;
  for (let index = 0; index < validatedSegments.length; index++) {
    const seg = validatedSegments[index];
    if (!seg || seg.segmentIndex !== index || !segmentKinds.includes(seg.kind) ||
        !Number.isSafeInteger(seg.startTick) || !Number.isSafeInteger(seg.endTick) ||
        seg.startTick !== expectedStart || seg.endTick > run.endTick) {
      throw new Error('Invalid or non-contiguous construction presentation segment');
    }
    if (run.startTick === run.endTick) {
      if (validatedSegments.length !== 1 || seg.endTick !== seg.startTick) {
        throw new Error('Zero-tick construction presentation must have a single empty segment');
      }
    } else if (seg.endTick <= seg.startTick) {
      throw new Error('Construction presentation segment must cover at least one fixed tick');
    }
    checkPlanRoster(seg.planId, seg.anchorMeters, seg.bounds, seg.modules);
    expectedStart = seg.endTick;
  }
  if (expectedStart !== run.endTick) {
    throw new Error('Construction presentation segments do not cover the full run interval');
  }
  const finalSeg = validatedSegments[validatedSegments.length - 1]!;
  if (finalSeg.planId !== run.planId || !sameVec3(finalSeg.anchorMeters, run.anchorMeters) ||
      !sameAabb(finalSeg.bounds, run.bounds) || finalSeg.modules.length !== run.modules.length ||
      finalSeg.modules.some((mod, idx) => mod.moduleId !== run.modules[idx]?.moduleId || !sameAabb(mod.bounds, run.modules[idx]!.bounds))) {
    throw new Error('Final construction presentation segment must match the run summary projection');
  }
  return validatedSegments;
}

function checkGeometry(run: ConstructionPresentationRun, finalSegmentStartTick: number) {
  if (run.geometry === undefined) return;
  if (!run.geometry) throw new Error('Invalid construction geometry availability');
  const { availableTick, modules } = run.geometry;
  if (!Number.isSafeInteger(availableTick) || availableTick < finalSegmentStartTick || availableTick > run.endTick ||
      !Array.isArray(modules) || modules.length !== run.modules.length) {
    throw new Error('Invalid construction geometry availability');
  }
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

function checkRows(
  run: ConstructionPresentationRun,
  schemaVersion: 1 | 2,
  segments: readonly ConstructionPresentationSegment[] | undefined,
) {
  if (!Array.isArray(run.rows) || run.rows.length !== run.endTick - run.startTick) {
    throw new Error('Construction rows do not cover every active fixed render slot');
  }
  const finalSegIndex = segments ? segments.length - 1 : 0;
  let previous: ConstructionPresentationRow | undefined;
  let previousSegmentIndex = -1;
  let skipped = false;
  for (const [index, row] of run.rows.entries()) {
    const expectedTick = run.startTick + index;
    if (!row || row.simTick !== expectedTick || !phaseOrder.includes(row.phase) || typeof row.skipped !== 'boolean') {
      throw new Error('Invalid construction presentation tick, phase or module roster');
    }
    let segIndex = 0;
    let moduleCount = run.modules.length;
    if (schemaVersion === 1) {
      if (row.segmentIndex !== undefined) {
        throw new Error('Construction trace v1 rows must not specify segmentIndex');
      }
    } else {
      if (typeof row.segmentIndex !== 'number' || !Number.isSafeInteger(row.segmentIndex) ||
          !segments || row.segmentIndex < 0 || row.segmentIndex >= segments.length) {
        throw new Error('Invalid construction presentation segment index');
      }
      segIndex = row.segmentIndex;
      const seg = segments[segIndex]!;
      if (row.simTick < seg.startTick || row.simTick >= seg.endTick || segIndex < previousSegmentIndex) {
        throw new Error('Construction presentation row falls outside its declared segment');
      }
      moduleCount = seg.modules.length;
    }

    if ((previous && phaseOrder.indexOf(row.phase) < phaseOrder.indexOf(previous.phase)) || (skipped && !row.skipped) ||
        (!previous && row.phase !== 'preview') || (previous?.phase === 'preview' && row.phase === 'completed' && !row.skipped) ||
        !Array.isArray(row.progress) || row.progress.length !== moduleCount) {
      throw new Error('Invalid construction presentation tick, phase or module roster');
    }

    const isPreRebindSegment = schemaVersion === 2 && segIndex < finalSegIndex;
    if (isPreRebindSegment && row.phase !== 'preview') {
      throw new Error('Pre-rebind construction presentation segment must remain in preview phase');
    }

    const sameSegmentAsPrevious = previous !== undefined && segIndex === previousSegmentIndex;
    for (const [module, progress] of row.progress.entries()) {
      if (!Number.isFinite(progress) || progress < 0 || progress > 1 ||
          (sameSegmentAsPrevious && progress < previous!.progress[module]!) ||
          (row.phase === 'preview' && progress !== 0) || (row.phase === 'completed' && progress !== 1) ||
          (isPreRebindSegment && progress !== 0) ||
          ((!run.geometry || row.simTick < run.geometry.availableTick) && progress !== 0)) {
        throw new Error('Invalid construction module progress for the recorded fixed slot');
      }
    }
    previous = row;
    previousSegmentIndex = segIndex;
    skipped = row.skipped;
  }
}

/** Parse a companion trace (v1 or v2) alongside the C-validated source world and exact world-file digest. */
export function decodeConstructionPresentationTrace(bytes: Uint8Array, expected: { readonly world: StoredWorldEpisode; readonly worldSha256: string }) {
  if (bytes.byteLength < 2 || bytes.byteLength > maxConstructionTraceBytes) throw new Error('Invalid construction trace file size');
  const trace = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as ConstructionPresentationTrace | null;
  const { metadata, transactions } = expected.world;
  if (!trace || trace.kind !== 'construction-presentation-trace' ||
      (trace.schemaVersion !== 1 && trace.schemaVersion !== 2) ||
      trace.candidateId !== metadata.candidateId ||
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
        run.endTick < run.startTick || run.endTick > trace.endTick || !validAnchorMeters(run.anchorMeters) ||
        !Array.isArray(run.modules) || run.modules.length < 1 || run.modules.length > maxModules) {
      throw new Error('Invalid, overlapping or repeated construction presentation');
    }
    checkPlanRoster(run.planId, run.anchorMeters, run.bounds, run.modules);
    const segments = checkSegments(run, trace.schemaVersion);
    requests.add(run.requestId);
    precedingEndTick = run.endTick;
    const finalSegStart = segments ? segments[segments.length - 1]!.startTick : run.startTick;
    checkGeometry(run, finalSegStart);
    checkRows(run, trace.schemaVersion, segments);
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
