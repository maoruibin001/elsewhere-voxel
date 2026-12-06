import type {
  ConstructionPresentationRow, ConstructionPresentationRun, ConstructionPresentationSegment,
  ConstructionPresentationSegmentKind, ConstructionPresentationTrace,
} from './src/contracts/construction-presentation.ts';
import type { ConstructionHandle } from './src/contracts/services/presenter.ts';
import type { Vec3 } from './src/contracts/world.ts';

const phases = ['preview', 'building', 'completed'] as const;
const skippedFlag = 4;
const maxModules = 64;
const maxSegments = 16;

interface OpenSegment {
  readonly kind: ConstructionPresentationSegmentKind;
  readonly planId: string;
  readonly anchorMeters: Vec3;
  readonly bounds: ConstructionPresentationRun['bounds'];
  readonly modules: ConstructionPresentationRun['modules'];
  readonly startTick: number;
}

interface OpenPresentation {
  readonly requestId: string;
  handle: ConstructionHandle;
  readonly startTick: number;
  lastTick: number;
  wasSkipped: boolean;
  activeSegment: OpenSegment;
  readonly closedSegments: ConstructionPresentationSegment[];
  geometry?: ConstructionPresentationRun['geometry'];
}

interface SavedPresentation {
  readonly requestId: string;
  readonly planId: string;
  readonly anchorMeters: Vec3;
  readonly bounds: ConstructionPresentationRun['bounds'];
  readonly modules: ConstructionPresentationRun['modules'];
  readonly startTick: number;
  readonly endTick: number;
  readonly segments: readonly ConstructionPresentationSegment[];
  readonly geometry?: ConstructionPresentationRun['geometry'];
  readonly outcome: ConstructionPresentationRun['outcome'];
}

function snapshotSegment(
  kind: ConstructionPresentationSegmentKind,
  anchorMeters: Vec3,
  handle: ConstructionHandle,
  startTick: number,
): OpenSegment {
  return {
    kind,
    planId: handle.planId,
    anchorMeters: [anchorMeters[0], anchorMeters[1], anchorMeters[2]],
    bounds: { min: [...handle.bounds.min], max: [...handle.bounds.max] },
    modules: handle.modules.map(({ moduleId, bounds }) => ({
      moduleId,
      bounds: { min: [...bounds.min], max: [...bounds.max] },
    })),
    startTick,
  };
}

export function createPrairieConstructionEpisode(candidateId: string, firstTick: number, endTick: number) {
  const ticks = endTick - firstTick + 1;
  if (!Number.isSafeInteger(firstTick) || firstTick < 1 || !Number.isSafeInteger(endTick) || ticks < 1 || ticks > 36_000) {
    throw new RangeError('Invalid construction episode tick range');
  }
  const flags = new Uint8Array(ticks);
  const segmentIndices = new Uint8Array(ticks);
  const progress = new Float64Array(ticks * maxModules);
  const runs: SavedPresentation[] = [];
  let active: OpenPresentation | undefined;

  function open(
    requestId: string,
    anchorMeters: Vec3,
    handle: ConstructionHandle,
    startTick: number,
    kind: ConstructionPresentationSegmentKind = 'authoritative',
  ) {
    if (active || startTick < firstTick || startTick > endTick || handle.modules.length < 1 ||
        handle.modules.length > maxModules || runs.some(run => run.requestId === requestId)) {
      throw new Error('Invalid construction slot for the open world episode');
    }
    active = {
      requestId,
      handle,
      startTick,
      lastTick: startTick - 1,
      wasSkipped: Boolean(handle.skipped),
      activeSegment: snapshotSegment(kind, anchorMeters, handle, startTick),
      closedSegments: [],
    };
  }

  /**
   * Rebinds an open pre-geometry preview run to a new anchor/bounds/module roster under the SAME requestId.
   * Previously recorded ticks stay immutably bound to their original segment snapshot (anchor, bounds, modules).
   */
  function rebind(
    anchorMeters: Vec3,
    handle: ConstructionHandle,
    kind: ConstructionPresentationSegmentKind = 'authoritative',
  ) {
    const run = active;
    if (!run || run.geometry || handle.modules.length < 1 || handle.modules.length > maxModules) {
      throw new Error('Construction episode cannot rebind without an open pre-geometry preview');
    }
    for (let simTick = run.startTick; simTick <= run.lastTick; simTick++) {
      if ((flags[simTick - firstTick]! & ~skippedFlag) !== 0) {
        throw new Error('Construction episode cannot rebind after building has started');
      }
    }
    const nextStartTick = run.lastTick + 1;
    if (run.lastTick >= run.activeSegment.startTick) {
      if (run.closedSegments.length + 1 >= maxSegments) {
        throw new Error('Construction episode exceeded maximum presentation segments');
      }
      run.closedSegments.push({
        segmentIndex: run.closedSegments.length,
        kind: run.activeSegment.kind,
        planId: run.activeSegment.planId,
        anchorMeters: run.activeSegment.anchorMeters,
        bounds: run.activeSegment.bounds,
        modules: run.activeSegment.modules,
        startTick: run.activeSegment.startTick,
        endTick: nextStartTick,
      });
    }
    run.wasSkipped = run.wasSkipped || Boolean(run.handle.skipped) || Boolean(handle.skipped);
    run.handle = handle;
    run.activeSegment = snapshotSegment(kind, anchorMeters, handle, nextStartTick);
  }

  function setGeometry(geometry: NonNullable<ConstructionPresentationRun['geometry']>) {
    if (!active || active.geometry) throw new Error('Construction episode geometry already set or unavailable');
    active.geometry = geometry;
  }

  function record(simTick: number) {
    const run = active;
    if (!run || simTick < run.startTick || simTick > endTick || run.handle.phase === 'cancelled') return;
    if (simTick !== run.lastTick + 1) throw new Error('Construction episode missed a fixed render slot');
    const index = simTick - firstTick;
    const phase = phases.indexOf(run.handle.phase);
    const isSkipped = run.wasSkipped || run.handle.skipped;
    run.wasSkipped = isSkipped;
    flags[index] = phase | (isSkipped ? skippedFlag : 0);
    segmentIndices[index] = run.closedSegments.length;
    for (let module = 0; module < run.handle.modules.length; module++) {
      progress[index * maxModules + module] = run.handle.modules[module]!.progress;
    }
    run.lastTick = simTick;
  }

  function close(outcome: ConstructionPresentationRun['outcome']) {
    const run = active;
    if (!run) return;
    active = undefined;
    const exclusiveTick = run.lastTick + 1;
    const segments: ConstructionPresentationSegment[] = [...run.closedSegments];
    if (exclusiveTick > run.activeSegment.startTick || segments.length === 0) {
      segments.push({
        segmentIndex: segments.length,
        kind: run.activeSegment.kind,
        planId: run.activeSegment.planId,
        anchorMeters: run.activeSegment.anchorMeters,
        bounds: run.activeSegment.bounds,
        modules: run.activeSegment.modules,
        startTick: run.activeSegment.startTick,
        endTick: exclusiveTick,
      });
    }
    const finalSeg = segments[segments.length - 1]!;
    const geometry = run.geometry && run.geometry.availableTick >= finalSeg.startTick &&
      run.geometry.availableTick <= exclusiveTick ? run.geometry : undefined;
    if (outcome.kind === 'committed' && (outcome.admittedTick < exclusiveTick || !geometry ||
        run.lastTick < run.startTick || (flags[run.lastTick - firstTick]! & ~skippedFlag) !== 2)) {
      throw new Error('World admission does not follow the completed recorded presentation');
    }
    runs.push({
      requestId: run.requestId,
      planId: finalSeg.planId,
      anchorMeters: finalSeg.anchorMeters,
      bounds: finalSeg.bounds,
      modules: finalSeg.modules,
      startTick: run.startTick,
      endTick: exclusiveTick,
      segments,
      geometry,
      outcome,
    });
  }

  async function finish(worldFile: Blob): Promise<Blob | undefined> {
    if (active || runs.some(run => run.endTick > endTick)) {
      throw new Error('World episode ended during a construction presentation');
    }
    if (runs.length === 0) return undefined;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await worldFile.arrayBuffer()));
    const useV2 = runs.some(run => run.segments.length > 1 || run.segments[0]?.kind !== 'authoritative');
    const trace: ConstructionPresentationTrace = {
      kind: 'construction-presentation-trace',
      schemaVersion: useV2 ? 2 : 1,
      candidateId,
      tickRateHz: 60,
      sourceWorldSha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''),
      initialTick: firstTick - 1,
      endTick,
      presentations: runs.map(run => {
        const rows: ConstructionPresentationRow[] = [];
        for (let simTick = run.startTick; simTick < run.endTick; simTick++) {
          const index = simTick - firstTick;
          const flagsAtTick = flags[index]!;
          const segIdx = segmentIndices[index]!;
          const seg = run.segments[segIdx] ?? run.segments[run.segments.length - 1]!;
          const offset = index * maxModules;
          rows.push({
            simTick,
            ...(useV2 && { segmentIndex: segIdx }),
            phase: phases[flagsAtTick & ~skippedFlag]!,
            skipped: (flagsAtTick & skippedFlag) !== 0,
            progress: Array.from(progress.subarray(offset, offset + seg.modules.length)),
          });
        }
        return {
          requestId: run.requestId,
          planId: run.planId,
          anchorMeters: run.anchorMeters,
          bounds: run.bounds,
          modules: run.modules,
          startTick: run.startTick,
          endTick: run.endTick,
          ...(useV2 && { segments: run.segments }),
          ...(run.geometry ? { geometry: run.geometry } : {}),
          rows,
          outcome: run.outcome,
        };
      }),
    };
    return new Blob([JSON.stringify(trace)], { type: 'application/json' });
  }

  return { open, rebind, setGeometry, record, close, finish };
}
