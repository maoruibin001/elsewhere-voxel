import type { ErrorCode } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { Aabb, Ref, Vec3 } from '../world.ts';

export type SpatialSelectorRelation = 'view_left' | 'view_right' | 'nearest' | 'front';

export interface FrozenCameraView {
  readonly eyeMeters: Vec3;
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly fovDegrees: number;
  readonly aspect: number;
  readonly simTick: number;
  readonly worldRevision: number;
}

export interface SpatialSelectableCandidate {
  readonly ref: Ref;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly role: string;
  readonly boundsMeters: { readonly min: Vec3; readonly max: Vec3 };
}

export interface SpatialSelectionQuery {
  readonly relation: SpatialSelectorRelation;
  readonly nameOrRoleFilter?: string;
  readonly camera: FrozenCameraView;
  readonly candidates: readonly SpatialSelectableCandidate[];
  readonly occludersMeters?: readonly Aabb[];
}

export type SpatialSelectionOutcome =
  | {
      readonly status: 'selected';
      readonly target: Ref;
      readonly selectionToken: string;
      readonly issuedAtTick: number;
      readonly expiresAtTick: number;
      readonly screenX: number;
      readonly distanceMeters: number;
    }
  | {
      readonly status: 'ambiguous' | 'not-found' | 'occluded';
      readonly code: Extract<ErrorCode, 'AMBIGUOUS_TARGET' | 'TARGET_GONE'>;
      readonly candidates: readonly Ref[];
      readonly message: string;
    };

/** View-relative selection (`QS-03`) with frozen camera view, occlusion detection & 120s (7,200 ticks @ 60Hz) token TTL. */
export interface ViewSelectionService {
  resolve(query: SpatialSelectionQuery): SpatialSelectionOutcome;
  validateToken(
    selectionToken: string,
    currentTick: number,
    worldRevision: number,
  ): { readonly ok: true; readonly target: Ref } |
     { readonly ok: false; readonly reason: 'EXPIRED_TOKEN' | 'REVISION_MISMATCH' | 'UNKNOWN_TOKEN' };
}

export const ViewSelectionService = defineService<ViewSelectionService>('view-selection@1');
