export const PLAYER_FIXED_DT_SECONDS = 1 / 60;

/** Aligned with original UE default walking cap (500 cm/s = 5.0 m/s). */
export const PLAYER_WALK_SPEED_MPS = 5.0;
export const PLAYER_WALK_STEP_METERS = PLAYER_WALK_SPEED_MPS * PLAYER_FIXED_DT_SECONDS;

/** Aligned with original UE PL-01 Shift slow-walk ratio (24%). */
export const PLAYER_SLOW_MULTIPLIER = 0.24;

/** Aligned with original UE jump Z velocity (500 cm/s = 5.0 m/s). */
export const PLAYER_JUMP_VELOCITY_MPS = 5.0;

/** Aligned with original UE gravity (-980 cm/s² = -9.8 m/s²). */
export const PLAYER_GRAVITY_MPS2 = 9.8;
export const PLAYER_GRAVITY_STEP_MPS = PLAYER_GRAVITY_MPS2 * PLAYER_FIXED_DT_SECONDS;

export const PLAYER_GROUNDED_STICK_SPEED_MPS = -0.4;
export const PLAYER_TERMINAL_FALL_SPEED_MPS = -12.0;

export interface PlayerLocomotionStepInput {
  readonly forward: number;
  readonly lateral: number;
  readonly lookingYaw: number;
  readonly slowing: boolean;
  readonly horizontalSpeedScale: number;
  readonly grounded: boolean;
  readonly jump: boolean;
  readonly verticalSpeed: number;
}

export interface PlayerLocomotionStepOutput {
  readonly dx: number;
  readonly dz: number;
  readonly nextVerticalSpeed: number;
}

/**
 * Pure deterministic fixed-step (1/60s) locomotion kinematics for the voxel player.
 * Preserves voxel axis convention (-Z forward at yaw 0, +X right), Shift 24% slow walk,
 * and external water/surface speed multipliers (`horizontalSpeedScale`).
 */
export function computePlayerLocomotionStep(input: PlayerLocomotionStepInput): PlayerLocomotionStepOutput {
  const magnitude = Math.max(1, Math.hypot(input.forward, input.lateral));
  let nextVerticalSpeed = input.jump && input.grounded ? PLAYER_JUMP_VELOCITY_MPS : input.verticalSpeed;
  nextVerticalSpeed = Math.max(nextVerticalSpeed - PLAYER_GRAVITY_STEP_MPS, PLAYER_TERMINAL_FALL_SPEED_MPS);
  if (input.grounded) {
    nextVerticalSpeed = Math.max(nextVerticalSpeed, PLAYER_GROUNDED_STICK_SPEED_MPS);
  }
  const baseStep = input.slowing ? PLAYER_WALK_STEP_METERS * PLAYER_SLOW_MULTIPLIER : PLAYER_WALK_STEP_METERS;
  const speed = baseStep * input.horizontalSpeedScale / magnitude;
  const dx = (input.lateral * Math.cos(input.lookingYaw) - input.forward * Math.sin(input.lookingYaw)) * speed;
  const dz = (-input.forward * Math.cos(input.lookingYaw) - input.lateral * Math.sin(input.lookingYaw)) * speed;
  return { dx, dz, nextVerticalSpeed };
}
