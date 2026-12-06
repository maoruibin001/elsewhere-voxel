import type { ConstructionHandle } from '../../src/contracts/services/presenter.ts';
import type { Aabb, Vec3 } from '../../src/contracts/world.ts';
import type {
  ConstructionPresentationRow, ConstructionPresentationRun, ConstructionPresentationTrace,
} from './construction-presentation-trace.ts';

type PreviewView = Pick<ConstructionHandle, 'planId' | 'bounds' | 'modules' | 'phase' | 'tick'>;
interface PresentationLease {
  setModuleBoxes(moduleId: string, occupiedLocalCells: readonly Aabb[]): void;
  sync(): boolean;
  close(): void;
}
export interface PresentationRenderer<Lease extends PresentationLease> {
  open(view: PreviewView, anchorMeters: Vec3): Lease;
}

/** An offline presentation view backed by recorded fixed steps (v1 single-segment and v2 multi-segment rebind). */
export function createConstructionPresentationReplay<Lease extends PresentationLease>(trace: ConstructionPresentationTrace,
  renderer: PresentationRenderer<Lease>) {
  let next = 0;
  let tick = trace.initialTick - 1;
  let stopped = false;
  let active: {
    readonly run: ConstructionPresentationRun;
    readonly segmentIndex: number;
    readonly anchorMeters: Vec3;
    readonly bounds: Aabb;
    readonly lease: Lease;
    stage(row: ConstructionPresentationRow): void;
    geometryApplied: boolean;
  } | undefined;

  function release() {
    const previous = active;
    active = undefined;
    previous?.lease.close();
  }

  return {
    activeLease(): {
      readonly requestId: string;
      readonly lease: Lease;
      readonly segmentIndex: number;
      readonly anchorMeters: Vec3;
      readonly bounds: Aabb;
    } | undefined {
      return active
        ? {
            requestId: active.run.requestId,
            lease: active.lease,
            segmentIndex: active.segmentIndex,
            anchorMeters: active.anchorMeters,
            bounds: active.bounds,
          }
        : undefined;
    },
    beforeWorldAdmission(simTick: number): void {
      if (stopped || !Number.isSafeInteger(simTick) || simTick < tick) throw new Error(`Invalid construction admission tick ${simTick}`);
      if (active && simTick >= active.run.endTick) release();
    },
    renderAt(simTick: number): ConstructionPresentationRow | undefined {
      if (stopped || !Number.isSafeInteger(simTick) || simTick < trace.initialTick || simTick < tick || simTick > trace.endTick) {
        throw new Error(`Invalid construction replay advance to tick ${simTick}`);
      }
      try {
        let run = trace.presentations[next];
        while (run && simTick >= run.endTick) run = trace.presentations[++next];
        if (active && active.run !== run) release();
        tick = simTick;
        if (!run || simTick < run.startTick) return undefined;
        const row = run.rows[simTick - run.startTick];
        if (!row || row.simTick !== simTick) throw new Error(`Missing construction replay state for tick ${simTick}`);
        const segmentIndex = run.segments ? (row.segmentIndex ?? 0) : 0;
        const segment = run.segments ? run.segments[segmentIndex] : run;
        if (!segment) throw new Error(`Missing construction segment ${segmentIndex} for tick ${simTick}`);
        if (active && (active.run !== run || active.segmentIndex !== segmentIndex)) release();
        if (!active) {
          let current = row;
          const view: PreviewView = {
            planId: segment.planId,
            bounds: segment.bounds,
            modules: segment.modules.map(({ moduleId, bounds }, index) => ({
              moduleId,
              bounds,
              startTick: null,
              finishTick: null,
              get progress() { return current.progress[index]!; },
            })),
            get phase() { return current.phase; },
            get tick() { return current.simTick; },
          };
          active = {
            run,
            segmentIndex,
            anchorMeters: segment.anchorMeters,
            bounds: segment.bounds,
            lease: renderer.open(view, segment.anchorMeters),
            stage(nextRow) { current = nextRow; },
            geometryApplied: false,
          };
        }
        active.stage(row);
        const isFinalSegment = !run.segments || segmentIndex === run.segments.length - 1;
        if (isFinalSegment && run.geometry && !active.geometryApplied && simTick >= run.geometry.availableTick) {
          for (const { moduleId, occupiedLocalCells } of run.geometry.modules) {
            active.lease.setModuleBoxes(moduleId, occupiedLocalCells);
          }
          active.geometryApplied = true;
        }
        active.lease.sync();
        return row;
      } catch (error) {
        stopped = true;
        try { release(); }
        catch (cleanup) { throw new AggregateError([error, cleanup], 'Construction replay and lease cleanup failed'); }
        throw error;
      }
    },
    close(): void {
      stopped = true;
      release();
    },
  };
}
