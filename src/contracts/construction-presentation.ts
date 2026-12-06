import type { ConstructionPhase } from './services/presenter.ts';
import type { ModelStructurePreviewModule } from './services/stored-structures.ts';
import type { Aabb, Vec3 } from './world.ts';

export type ConstructionPresentationSegmentKind = 'tentative' | 'early-coarse' | 'authoritative';

export interface ConstructionPresentationSegment {
  /** Zero-based contiguous segment ordinal within one requestId run. */
  readonly segmentIndex: number;
  readonly kind: ConstructionPresentationSegmentKind;
  readonly planId: string;
  /** Snapped world anchor, in metres. All boxes use anchor-relative quarter-metre cells. */
  readonly anchorMeters: Vec3;
  readonly bounds: Aabb;
  readonly modules: readonly { readonly moduleId: string; readonly bounds: Aabb }[];
  /** First active fixed render slot of this segment (inclusive). */
  readonly startTick: number;
  /** First fixed render slot after this segment (exclusive). */
  readonly endTick: number;
}

export interface ConstructionPresentationRow {
  /** Absolute tick from the fixed render-preparation slot. */
  readonly simTick: number;
  /** Present in schemaVersion 2 traces; indexes ConstructionPresentationRun.segments. */
  readonly segmentIndex?: number;
  readonly phase: Exclude<ConstructionPhase, 'cancelled'>;
  readonly skipped: boolean;
  /** Module progress in declaration order of the active segment (v2) or run (v1). */
  readonly progress: readonly number[];
}

export interface ConstructionPresentationRun {
  readonly requestId: string;
  /** Final active (authoritative on commit) plan identity, matching segments[last] in v2. */
  readonly planId: string;
  /** Final active snapped world anchor, in metres, matching segments[last] in v2. */
  readonly anchorMeters: Vec3;
  readonly bounds: Aabb;
  readonly modules: readonly { readonly moduleId: string; readonly bounds: Aabb }[];
  /** The first active fixed render slot. */
  readonly startTick: number;
  /** The first slot with this presentation removed. */
  readonly endTick: number;
  /** Present in schemaVersion 2 traces; immutable pre-rebind and authoritative snapshots. */
  readonly segments?: readonly ConstructionPresentationSegment[];
  readonly geometry?: {
    /** The first fixed render slot able to use the detached, compiled solid boxes. */
    readonly availableTick: number;
    readonly modules: readonly ModelStructurePreviewModule[];
  };
  readonly rows: readonly ConstructionPresentationRow[];
  /** A commit refers to the same request ID in the original world log. */
  readonly outcome:
    | { readonly kind: 'committed'; readonly admittedTick: number; readonly worldRevision: number }
    | { readonly kind: 'cancelled' | 'failed'; readonly reason: string };
}

/** A companion to the durable world log. Its state is used for visual replay. */
export interface ConstructionPresentationTrace {
  readonly kind: 'construction-presentation-trace';
  readonly schemaVersion: 1 | 2;
  readonly candidateId: string;
  /** SHA-256 of the exact world-log bytes that identify the authoritative episode. */
  readonly sourceWorldSha256: string;
  readonly tickRateHz: 60;
  readonly initialTick: number;
  readonly endTick: number;
  readonly presentations: readonly ConstructionPresentationRun[];
}

export interface ConstructionPresentationReplay {
  /** Applies the recorded visual state at a nondecreasing fixed render slot. */
  renderAt(simTick: number): ConstructionPresentationRow | undefined;
  close(): void;
}
