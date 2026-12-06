import type { Vec3 } from '../src/contracts/world.ts';

export const PUSHABLE_AWAKE_SPEED_EPSILON = 0.015;
export const PUSHABLE_SETTLE_DISPLACEMENT_EPSILON = 0.02;

export interface PushableBodyTuning {
  readonly linearDamping: number;
  readonly angularDamping: number;
  readonly lockRotation: readonly [boolean, boolean, boolean];
  readonly canSleep: boolean;
  readonly ccdEnabled: boolean;
  readonly friction: number;
  readonly restitution: number;
}

export function pushableBodyTuning(): PushableBodyTuning {
  return {
    linearDamping: 4.5,
    angularDamping: 6.0,
    lockRotation: [true, false, true],
    canSleep: true,
    ccdEnabled: true,
    friction: 0.72,
    restitution: 0.02,
  };
}

export interface PushableImpulseInput {
  readonly playerPos: Vec3;
  readonly playerRadius: number;
  readonly playerHalfHeight: number;
  readonly moveDx: number;
  readonly moveDz: number;
  readonly propPos: Vec3;
  readonly propHalfExtents: Vec3;
  readonly propMassKg: number;
  readonly propLinearVelocity: Vec3;
}

export interface PushableImpulseResult {
  readonly shouldPush: boolean;
  readonly impulse: [number, number, number];
}

/**
 * Computes a bounded horizontal push impulse when the player's KCC capsule presses
 * against a dynamic pushable rigidbody (e.g. a wooden crate).
 */
export function computePushableImpulse(input: PushableImpulseInput): PushableImpulseResult {
  const moveLen = Math.hypot(input.moveDx, input.moveDz);
  if (!(moveLen > 1e-4)) return { shouldPush: false, impulse: [0, 0, 0] };

  const playerBottom = input.playerPos[1] - (input.playerRadius + input.playerHalfHeight);
  const playerTop = input.playerPos[1] + (input.playerRadius + input.playerHalfHeight);
  const propBottom = input.propPos[1] - input.propHalfExtents[1];
  const propTop = input.propPos[1] + input.propHalfExtents[1];
  if (playerTop <= propBottom + 0.05 || playerBottom >= propTop - 0.05) {
    return { shouldPush: false, impulse: [0, 0, 0] };
  }

  const dx = input.propPos[0] - input.playerPos[0];
  const dz = input.propPos[2] - input.playerPos[2];
  const reachX = input.propHalfExtents[0] + input.playerRadius + 0.14;
  const reachZ = input.propHalfExtents[2] + input.playerRadius + 0.14;
  if (Math.abs(dx) > reachX || Math.abs(dz) > reachZ) {
    return { shouldPush: false, impulse: [0, 0, 0] };
  }

  const dirX = input.moveDx / moveLen;
  const dirZ = input.moveDz / moveLen;
  const dist = Math.hypot(dx, dz);
  if (dist > 1e-4) {
    const alignment = (dx * dirX + dz * dirZ) / dist;
    if (alignment < 0.25) return { shouldPush: false, impulse: [0, 0, 0] };
  }

  const targetSpeed = Math.min(2.1, Math.max(0.55, moveLen * 60 * 0.72));
  const currentAlong = input.propLinearVelocity[0] * dirX + input.propLinearVelocity[2] * dirZ;
  const deltaV = Math.max(0, targetSpeed - currentAlong);
  if (deltaV <= 0.01) return { shouldPush: false, impulse: [0, 0, 0] };

  const mass = Math.min(500, Math.max(4, input.propMassKg));
  const impulseMag = Math.min(mass * 0.45, mass * deltaV * 0.42);
  return {
    shouldPush: true,
    impulse: [dirX * impulseMag, 0, dirZ * impulseMag],
  };
}
