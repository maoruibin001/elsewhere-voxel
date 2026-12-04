export type Vec3Tuple = [number, number, number];
export type QuatTuple = [number, number, number, number];

export interface PushableBodyTuning {
  readonly linearDamping: number;
  readonly angularDamping: number;
  readonly lockRotation: true;
  readonly canSleep: true;
  readonly ccdEnabled: true;
  readonly friction: number;
  readonly restitution: number;
}

export interface PushCouplingInput {
  readonly playerPos: readonly [number, number, number];
  readonly playerRadius: number;
  readonly playerHalfHeight: number;
  readonly moveDx: number;
  readonly moveDz: number;
  readonly propPos: readonly [number, number, number];
  readonly propHalfExtents: readonly [number, number, number];
  readonly propMassKg: number;
  readonly propLinearVelocity: readonly [number, number, number];
}

export interface PushCouplingResult {
  readonly shouldPush: boolean;
  readonly impulse: Vec3Tuple;
  readonly targetSpeedMps: number;
  readonly alignmentCos: number;
  readonly horizontalDistanceMeters: number;
}

export const PUSHABLE_CONTACT_MARGIN_METERS = 0.045;
export const PUSHABLE_MIN_ALIGNMENT_COS = 0.35;
export const PUSHABLE_AWAKE_SPEED_EPSILON = 0.012;
export const PUSHABLE_SETTLE_DISPLACEMENT_EPSILON = 0.002;
const REFERENCE_WALK_STEP_METERS = 0.051;

/**
 * Tuned native Rapier dynamic-body parameters for pushable voxel props:
 * - Natural ground friction + moderate linear damping so sustained walking pushes smoothly
 *   and releasing movement keys settles cleanly to rest without ice-sliding.
 * - Native Rapier sleeping enabled (explicitly woken on push) and CCD enabled to prevent
 *   tunneling through thin static walls.
 */
export function pushableBodyTuning(): PushableBodyTuning {
  return {
    linearDamping: 2.4,
    angularDamping: 8.0,
    lockRotation: true,
    canSleep: true,
    ccdEnabled: true,
    friction: 0.32,
    restitution: 0.02,
  };
}

/**
 * Pure, deterministic per-fixed-tick push coupling calculation.
 * Returns a plain JS 3-tuple `[ix, 0, iz]` compatible with `@forgeax/engine-physics-rapier3d`
 * `applyBodyImpulse` (`finitePhysicsVector` rejects `Float32Array`).
 */
export function computePushableImpulse(input: PushCouplingInput): PushCouplingResult {
  const zero: PushCouplingResult = {
    shouldPush: false,
    impulse: [0, 0, 0],
    targetSpeedMps: 0,
    alignmentCos: 0,
    horizontalDistanceMeters: Infinity,
  };

  const desiredHoriz = Math.hypot(input.moveDx, input.moveDz);
  if (!(desiredHoriz > 1e-4)) return zero;

  const [px, py, pz] = input.playerPos;
  const [bx, by, bz] = input.propPos;
  const [hx, hy, hz] = input.propHalfExtents;

  const pFootY = py - (input.playerRadius + input.playerHalfHeight);
  const pTopY = py + (input.playerRadius + input.playerHalfHeight);
  const yOverlap = pFootY < by + hy - 0.06 && pTopY > by - hy + 0.04;
  if (!yOverlap) return zero;

  const clampedX = Math.max(bx - hx, Math.min(px, bx + hx));
  const clampedZ = Math.max(bz - hz, Math.min(pz, bz + hz));
  const toFaceX = clampedX - px;
  const toFaceZ = clampedZ - pz;
  const dist = Math.hypot(toFaceX, toFaceZ);
  if (dist > input.playerRadius + PUSHABLE_CONTACT_MARGIN_METERS) {
    return { ...zero, horizontalDistanceMeters: dist };
  }

  const moveDirX = input.moveDx / desiredHoriz;
  const moveDirZ = input.moveDz / desiredHoriz;

  let contactNormalX: number;
  let contactNormalZ: number;
  if (dist > 1e-4) {
    contactNormalX = toFaceX / dist;
    contactNormalZ = toFaceZ / dist;
  } else {
    const toCenterX = bx - px;
    const toCenterZ = bz - pz;
    const centerDist = Math.hypot(toCenterX, toCenterZ);
    if (centerDist <= 1e-4) return { ...zero, horizontalDistanceMeters: dist };
    contactNormalX = toCenterX / centerDist;
    contactNormalZ = toCenterZ / centerDist;
  }

  const alignmentCos = moveDirX * contactNormalX + moveDirZ * contactNormalZ;
  if (alignmentCos < PUSHABLE_MIN_ALIGNMENT_COS) {
    return { ...zero, alignmentCos, horizontalDistanceMeters: dist };
  }

  // Blend player travel direction with contact face normal so off-center contact stays aligned and predictable.
  const blendX = moveDirX * 0.72 + contactNormalX * 0.28;
  const blendZ = moveDirZ * 0.72 + contactNormalZ * 0.28;
  const blendMag = Math.hypot(blendX, blendZ);
  if (!(blendMag > 1e-4)) return { ...zero, alignmentCos, horizontalDistanceMeters: dist };
  const dirX = blendX / blendMag;
  const dirZ = blendZ / blendMag;

  const massKg = Math.max(4, Number.isFinite(input.propMassKg) ? input.propMassKg : 22);
  const speedRatio = Math.min(1, desiredHoriz / REFERENCE_WALK_STEP_METERS);
  const baseTargetSpeed = Math.max(0.85, Math.min(2.05, 2.1 - (massKg - 8) * 0.015));
  const targetSpeedMps = baseTargetSpeed * speedRatio * Math.min(1, 0.65 + 0.35 * alignmentCos);

  const curAlong = input.propLinearVelocity[0] * dirX + input.propLinearVelocity[2] * dirZ;
  const deficit = targetSpeedMps - curAlong;
  if (deficit <= 0.015) {
    return {
      shouldPush: false,
      impulse: [0, 0, 0],
      targetSpeedMps,
      alignmentCos,
      horizontalDistanceMeters: dist,
    };
  }

  // Compensate single fixed-step ground friction + linear damping while bounding per-tick velocity jump.
  const deltaV = Math.min(deficit + 0.16, 0.75);
  const impulseMag = Math.min(massKg * deltaV, 48);
  return {
    shouldPush: true,
    impulse: [dirX * impulseMag, 0, dirZ * impulseMag],
    targetSpeedMps,
    alignmentCos,
    horizontalDistanceMeters: dist,
  };
}
