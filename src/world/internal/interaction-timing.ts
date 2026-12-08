import type { Aabb, Vec3 } from '../../contracts/world.ts';

export type PhysicalResultKind =
  | 'blocked'
  | 'supported'
  | 'pushed'
  | 'archway-enter'
  | 'archway-pass-through'
  | 'house-enter';

export interface EntityInteractionTracker {
  readonly entityId: string;
  readonly requestId: string;
  readonly input: string;
  readonly readyAtMs: number;
  firstMoveInputAtMs: number | null;
  contactAttemptAtMs: number | null;
  contactAttemptKind: 'solid-approach' | 'opening-approach' | null;
  travelWalkMs: number | null;
  firstPhysicalResultAtMs: number | null;
  attemptToPhysicalResultMs: number | null;
  missingStartReason: 'NO_PRIOR_DIRECTED_CONTACT_ATTEMPT' | null;
  physicalResultKind: PhysicalResultKind | null;
  passThroughCompletedAtMs: number | null;
  blockedBySolid: boolean;
  supportedBySolid: boolean;
  pushedDisplacementMeters: number;
  settledGroundedOnTerrain: boolean;
  enteredOpening: boolean;
  exitedOtherSide: boolean;
}

export interface EntityInteractionStepSample {
  readonly nowMs: number;
  readonly playerCenterMeters: Vec3;
  readonly playerRadiusMeters: number;
  readonly playerHalfHeightMeters: number;
  /** Horizontal movement input vector [dx, dz] from player controls on this step. */
  readonly playerInputMoveXZ: readonly [number, number];
  readonly jumpPressed?: boolean;
  readonly verticalSpeedMps?: number;
  /** Disjoint solid boxes belonging strictly to this entity, in world metres. */
  readonly solidBoxesMeters: readonly Aabb[];
  /** Optional passable throat boxes (e.g. archway opening or house doorway), in world metres. */
  readonly openingBoxesMeters?: readonly Aabb[];
  readonly lastMoveBlocked: boolean;
  readonly lastBlockedEntityId: string | null;
  readonly lastSupportEntityId: string | null;
  readonly pushableProp?: {
    readonly id: string;
    readonly pushedByPlayer: boolean;
    readonly playerPushDisplacementMeters: number;
    readonly horizontalSpeedMps: number;
    readonly groundedOnTerrain: boolean;
  } | null;
  readonly staticStructure?: {
    readonly id: string;
    readonly enteredOpening: boolean;
    readonly exitedOtherSide: boolean;
  } | null;
  readonly insideHouse?: boolean;
}

function roundMs(value: number): number {
  return Math.max(0, Math.round(value * 100) / 100);
}

function horizontalApproachTowardBox(
  px: number,
  pz: number,
  nx: number,
  nz: number,
  box: Aabb,
  maxDistMeters: number,
  minCosine: number,
): boolean {
  const clampedX = Math.max(box.min[0], Math.min(px, box.max[0]));
  const clampedZ = Math.max(box.min[2], Math.min(pz, box.max[2]));
  const toSurfaceX = clampedX - px;
  const toSurfaceZ = clampedZ - pz;
  const dist = Math.hypot(toSurfaceX, toSurfaceZ);
  if (dist > maxDistMeters) return false;
  if (dist > 1e-4) {
    const cos = (toSurfaceX * nx + toSurfaceZ * nz) / dist;
    return cos >= minCosine;
  }
  const cx = (box.min[0] + box.max[0]) * 0.5 - px;
  const cz = (box.min[2] + box.max[2]) * 0.5 - pz;
  const cDist = Math.hypot(cx, cz);
  if (cDist <= 1e-4) return true;
  return (cx * nx + cz * nz) / cDist >= minCosine;
}

export function computeArchwayOpeningBoxesMeters(
  outerBoundsMeters: Aabb,
  solidBoxesMeters: readonly Aabb[],
): readonly Aabb[] {
  if (solidBoxesMeters.length < 2) return [];
  const centerX = (outerBoundsMeters.min[0] + outerBoundsMeters.max[0]) * 0.5;
  const centerZ = (outerBoundsMeters.min[2] + outerBoundsMeters.max[2]) * 0.5;
  const probeY = outerBoundsMeters.min[1] + 0.5;
  for (const s of solidBoxesMeters) {
    if (
      centerX > s.min[0] && centerX < s.max[0] &&
      probeY > s.min[1] && probeY < s.max[1] &&
      centerZ > s.min[2] && centerZ < s.max[2]
    ) {
      return [];
    }
  }
  const spanX = outerBoundsMeters.max[0] - outerBoundsMeters.min[0];
  const spanZ = outerBoundsMeters.max[2] - outerBoundsMeters.min[2];
  let roofMinY = outerBoundsMeters.max[1];
  for (const s of solidBoxesMeters) {
    const coversCenterXZ =
      centerX >= s.min[0] - 0.05 && centerX <= s.max[0] + 0.05 &&
      centerZ >= s.min[2] - 0.05 && centerZ <= s.max[2] + 0.05;
    if (coversCenterXZ && s.min[1] > outerBoundsMeters.min[1] + 0.9 && s.min[1] < roofMinY) {
      roofMinY = s.min[1];
    }
  }
  if (roofMinY <= outerBoundsMeters.min[1] + 0.9) return [];
  if (spanZ <= spanX) {
    let leftMaxX = outerBoundsMeters.min[0];
    let rightMinX = outerBoundsMeters.max[0];
    for (const s of solidBoxesMeters) {
      if (s.min[1] >= roofMinY - 0.05) continue;
      if (s.max[0] <= centerX + 0.05 && s.max[0] > leftMaxX) leftMaxX = s.max[0];
      if (s.min[0] >= centerX - 0.05 && s.min[0] < rightMinX) rightMinX = s.min[0];
    }
    if (rightMinX - leftMaxX >= 0.5) {
      return [{
        min: [leftMaxX, outerBoundsMeters.min[1], outerBoundsMeters.min[2]],
        max: [rightMinX, roofMinY, outerBoundsMeters.max[2]],
      }];
    }
  } else {
    let nearMaxZ = outerBoundsMeters.min[2];
    let farMinZ = outerBoundsMeters.max[2];
    for (const s of solidBoxesMeters) {
      if (s.min[1] >= roofMinY - 0.05) continue;
      if (s.max[2] <= centerZ + 0.05 && s.max[2] > nearMaxZ) nearMaxZ = s.max[2];
      if (s.min[2] >= centerZ - 0.05 && s.min[2] < farMinZ) farMinZ = s.min[2];
    }
    if (farMinZ - nearMaxZ >= 0.5) {
      return [{
        min: [outerBoundsMeters.min[0], outerBoundsMeters.min[1], nearMaxZ],
        max: [outerBoundsMeters.max[0], roofMinY, farMinZ],
      }];
    }
  }
  return [];
}

export function createEntityInteractionTracker(params: {
  readonly entityId: string;
  readonly requestId: string;
  readonly input: string;
  readonly readyAtMs: number;
}): EntityInteractionTracker {
  return {
    entityId: params.entityId,
    requestId: params.requestId,
    input: params.input,
    readyAtMs: roundMs(params.readyAtMs),
    firstMoveInputAtMs: null,
    contactAttemptAtMs: null,
    contactAttemptKind: null,
    travelWalkMs: null,
    firstPhysicalResultAtMs: null,
    attemptToPhysicalResultMs: null,
    missingStartReason: null,
    physicalResultKind: null,
    passThroughCompletedAtMs: null,
    blockedBySolid: false,
    supportedBySolid: false,
    pushedDisplacementMeters: 0,
    settledGroundedOnTerrain: false,
    enteredOpening: false,
    exitedOtherSide: false,
  };
}

export function stepEntityInteractionTracker(
  tracker: EntityInteractionTracker,
  sample: EntityInteractionStepSample,
): void {
  const [ix, iz] = sample.playerInputMoveXZ;
  const moveMag = Math.hypot(ix, iz);
  const hasDirectInput = moveMag > 1e-4 || Boolean(sample.jumpPressed);
  if (hasDirectInput && tracker.firstMoveInputAtMs === null) {
    tracker.firstMoveInputAtMs = roundMs(sample.nowMs);
  }

  const [px, py, pz] = sample.playerCenterMeters;
  const footY = py - sample.playerHalfHeightMeters;
  const topY = py + sample.playerHalfHeightMeters;
  const solidEnvelope = sample.playerRadiusMeters + 0.16;

  if (tracker.contactAttemptAtMs === null) {
    if (moveMag > 1e-4) {
      const nx = ix / moveMag;
      const nz = iz / moveMag;
      for (const box of sample.solidBoxesMeters) {
        const yOverlap = footY < box.max[1] - 0.04 && topY > box.min[1] + 0.04;
        if (!yOverlap) continue;
        if (horizontalApproachTowardBox(px, pz, nx, nz, box, solidEnvelope, 0.30)) {
          tracker.contactAttemptAtMs = roundMs(sample.nowMs);
          tracker.contactAttemptKind = 'solid-approach';
          tracker.travelWalkMs = roundMs(sample.nowMs - (tracker.firstMoveInputAtMs ?? tracker.readyAtMs));
          break;
        }
      }
      if (tracker.contactAttemptAtMs === null && sample.openingBoxesMeters?.length) {
        for (const openBox of sample.openingBoxesMeters) {
          const yInside = footY >= openBox.min[1] - 0.15 && topY <= openBox.max[1] + 0.15;
          if (!yInside) continue;
          if (horizontalApproachTowardBox(px, pz, nx, nz, openBox, sample.playerRadiusMeters + 0.14, 0.40)) {
            tracker.contactAttemptAtMs = roundMs(sample.nowMs);
            tracker.contactAttemptKind = 'opening-approach';
            tracker.travelWalkMs = roundMs(sample.nowMs - (tracker.firstMoveInputAtMs ?? tracker.readyAtMs));
            break;
          }
        }
      }
    } else if ((sample.verticalSpeedMps ?? 0) < -0.15) {
      for (const box of sample.solidBoxesMeters) {
        const overXZ = px >= box.min[0] - sample.playerRadiusMeters && px <= box.max[0] + sample.playerRadiusMeters &&
          pz >= box.min[2] - sample.playerRadiusMeters && pz <= box.max[2] + sample.playerRadiusMeters;
        const descendingToTop = footY >= box.max[1] - 0.08 && footY <= box.max[1] + 0.22;
        if (overXZ && descendingToTop) {
          tracker.contactAttemptAtMs = roundMs(sample.nowMs);
          tracker.contactAttemptKind = 'solid-approach';
          tracker.travelWalkMs = roundMs(sample.nowMs - (tracker.firstMoveInputAtMs ?? tracker.readyAtMs));
          break;
        }
      }
    }
  }

  let triggeredKind: PhysicalResultKind | null = null;
  if (sample.lastMoveBlocked && sample.lastBlockedEntityId === tracker.entityId) {
    tracker.blockedBySolid = true;
    triggeredKind ??= 'blocked';
  }
  if (sample.lastSupportEntityId === tracker.entityId) {
    tracker.supportedBySolid = true;
    triggeredKind ??= 'supported';
  }
  const prop = sample.pushableProp;
  if (prop && prop.id === tracker.entityId && prop.pushedByPlayer) {
    if (prop.playerPushDisplacementMeters > tracker.pushedDisplacementMeters) {
      tracker.pushedDisplacementMeters = prop.playerPushDisplacementMeters;
    }
    if (prop.playerPushDisplacementMeters >= 0.02) {
      triggeredKind ??= 'pushed';
      if (prop.horizontalSpeedMps <= 0.03 && prop.groundedOnTerrain) {
        tracker.settledGroundedOnTerrain = true;
      }
    }
  }
  const stat = sample.staticStructure;
  if (stat && stat.id === tracker.entityId) {
    if (stat.enteredOpening) {
      tracker.enteredOpening = true;
      triggeredKind ??= 'archway-enter';
    }
    if (stat.exitedOtherSide) {
      if (!tracker.exitedOtherSide) {
        tracker.exitedOtherSide = true;
        tracker.passThroughCompletedAtMs = roundMs(sample.nowMs);
      }
      triggeredKind ??= 'archway-pass-through';
    }
  }
  if (sample.insideHouse) {
    tracker.enteredOpening = true;
    triggeredKind ??= 'house-enter';
  }

  if (triggeredKind !== null && tracker.firstPhysicalResultAtMs === null) {
    tracker.firstPhysicalResultAtMs = roundMs(sample.nowMs);
    tracker.physicalResultKind = triggeredKind;
    if (tracker.contactAttemptAtMs !== null) {
      tracker.attemptToPhysicalResultMs = roundMs(sample.nowMs - tracker.contactAttemptAtMs);
      tracker.missingStartReason = null;
    } else {
      tracker.attemptToPhysicalResultMs = null;
      tracker.missingStartReason = 'NO_PRIOR_DIRECTED_CONTACT_ATTEMPT';
    }
  }
}
