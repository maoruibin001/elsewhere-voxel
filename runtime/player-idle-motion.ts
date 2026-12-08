export type PlayerIdleAction =
  | 'breathe'
  | 'look-around'
  | 'scratch-head'
  | 'stretch-fidget'
  | 'sit-down';

export interface PlayerIdlePose {
  readonly action: PlayerIdleAction;
  readonly rigYOffset: number;
  readonly rigPitch: number;
  readonly rigRoll: number;
  readonly headPitch: number;
  readonly headYaw: number;
  readonly headRoll: number;
  readonly leftArmPitch: number;
  readonly leftArmRoll: number;
  readonly rightArmPitch: number;
  readonly rightArmRoll: number;
  readonly leftLegPitch: number;
  readonly leftLegRoll: number;
  readonly rightLegPitch: number;
  readonly rightLegRoll: number;
}

export const PLAYER_IDLE_CYCLE_TICKS = 1440; // 24.0 seconds @ 60 Hz

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Smooth 0 -> 1 -> 0 envelope over [startSec, endSec] with easeInSec / easeOutSec transitions. */
function windowEnvelope(sec: number, startSec: number, endSec: number, easeInSec: number, easeOutSec: number): number {
  if (sec <= startSec || sec >= endSec) return 0;
  return smoothstep(startSec, startSec + easeInSec, sec) * (1 - smoothstep(endSec - easeOutSec, endSec, sec));
}

/** Composes intrinsic Y -> X -> Z Euler angles into a unit quaternion [x, y, z, w]. */
export function eulerYXZQuat(yawY: number, pitchX: number, rollZ: number): [number, number, number, number] {
  const cy = Math.cos(yawY * 0.5);
  const sy = Math.sin(yawY * 0.5);
  const cx = Math.cos(pitchX * 0.5);
  const sx = Math.sin(pitchX * 0.5);
  const cz = Math.cos(rollZ * 0.5);
  const sz = Math.sin(rollZ * 0.5);
  return [
    cy * sx * cz + sy * cx * sz,
    sy * cx * cz - cy * sx * sz,
    cy * cx * sz - sy * sx * cz,
    cy * cx * cz + sy * sx * sz,
  ];
}

/**
 * Computes a deterministic 60 Hz protagonist idle pose cycling smoothly through:
 * - gentle breathing & limb sway (always on)
 * - look-around (2.0..5.2 s)
 * - scratch-head (5.8..9.6 s)
 * - stretch-fidget / limb shake & foot tap (10.4..14.2 s)
 * - sit-down rest on ground with dangling boots (15.2..23.4 s)
 */
export function evaluatePlayerIdlePose(idleTicks: number): PlayerIdlePose {
  const ticks = Math.max(0, Math.floor(idleTicks));
  const sec = (ticks % PLAYER_IDLE_CYCLE_TICKS) / 60;

  // Base living breathing & subtle natural sway (exact harmonics of the 24s cycle for seamless looping)
  const w = (Math.PI * 2) / 24;
  const breath = Math.sin(sec * w * 8);
  let rigYOffset = breath * 0.011;
  let rigPitch = 0;
  let rigRoll = Math.sin(sec * w * 4) * 0.025;
  let headPitch = breath * 0.035;
  let headYaw = Math.sin(sec * w * 3) * 0.06;
  let headRoll = Math.sin(sec * w * 4) * 0.03;
  let leftArmPitch = Math.sin(sec * w * 5) * 0.07;
  let leftArmRoll = -0.07 - breath * 0.025;
  let rightArmPitch = -Math.sin(sec * w * 5) * 0.07;
  let rightArmRoll = 0.07 + breath * 0.025;
  let leftLegPitch = 0;
  let leftLegRoll = -0.02;
  let rightLegPitch = 0;
  let rightLegRoll = 0.02;
  let action: PlayerIdleAction = 'breathe';

  // 1. Look around curiously + gentle toe tap (2.0s .. 5.2s)
  const lookEnv = windowEnvelope(sec, 2.0, 5.2, 0.45, 0.45);
  if (lookEnv > 0) {
    action = 'look-around';
    const local = (sec - 2.0) / 3.2;
    const gaze = Math.sin(local * Math.PI * 2);
    headYaw += gaze * 0.56 * lookEnv;
    headRoll += gaze * 0.12 * lookEnv;
    headPitch += -0.06 * lookEnv;
    rigRoll += gaze * 0.04 * lookEnv;
    leftArmPitch += gaze * 0.14 * lookEnv;
    rightArmPitch += -gaze * 0.14 * lookEnv;
    rightLegPitch += Math.max(0, Math.sin(local * Math.PI * 6)) * 0.20 * lookEnv;
  }

  // 2. Scratch head with right hand (visible clearly from third-person rear & side cameras) (5.8s .. 9.6s)
  const scratchEnv = windowEnvelope(sec, 5.8, 9.6, 0.55, 0.55);
  if (scratchEnv > 0) {
    action = 'scratch-head';
    const scratchPhase = (sec - 5.8) * 24;
    const rub = Math.sin(scratchPhase);
    // Lift right arm up and slightly back (+Z) & inward toward the back-right of the cap
    rightArmPitch = rightArmPitch * (1 - scratchEnv) + (-2.42 + rub * 0.22) * scratchEnv;
    rightArmRoll = rightArmRoll * (1 - scratchEnv) + (-0.42 + rub * 0.09) * scratchEnv;
    // Left hand rests casually slightly back near hip
    leftArmPitch = leftArmPitch * (1 - scratchEnv) + (-0.28) * scratchEnv;
    leftArmRoll = leftArmRoll * (1 - scratchEnv) + (-0.24) * scratchEnv;
    // Head tilts slightly toward the scratching hand
    headYaw += -0.26 * scratchEnv;
    headPitch += 0.14 * scratchEnv;
    headRoll += (-0.18 + rub * 0.04) * scratchEnv;
    rigRoll += -0.04 * scratchEnv;
  }

  // 3. Big overhead stretch + shake arms & kick/tap legs (10.4s .. 14.2s)
  const stretchEnv = windowEnvelope(sec, 10.4, 14.2, 0.45, 0.45);
  if (stretchEnv > 0) {
    action = 'stretch-fidget';
    const local = sec - 10.4;
    // First 2.0s: big overhead stretch; last 1.8s: limb shake & playful foot kicks
    const raiseEnv = windowEnvelope(local, 0, 2.2, 0.45, 0.45);
    const kickEnv = windowEnvelope(local, 1.9, 3.8, 0.3, 0.35);
    if (raiseEnv > 0) {
      rigYOffset += 0.026 * raiseEnv;
      rigPitch += 0.06 * raiseEnv;
      headPitch += -0.26 * raiseEnv;
      leftArmPitch = leftArmPitch * (1 - raiseEnv) + (-2.72) * raiseEnv;
      rightArmPitch = rightArmPitch * (1 - raiseEnv) + (-2.72) * raiseEnv;
      leftArmRoll = leftArmRoll * (1 - raiseEnv) + (-0.34) * raiseEnv;
      rightArmRoll = rightArmRoll * (1 - raiseEnv) + (0.34) * raiseEnv;
    }
    if (kickEnv > 0) {
      const shake = Math.sin((local - 1.9) * 16);
      leftArmPitch += shake * 0.32 * kickEnv;
      rightArmPitch += -shake * 0.32 * kickEnv;
      leftArmRoll += -0.22 * kickEnv;
      rightArmRoll += 0.22 * kickEnv;
      const rightKick = Math.max(0, Math.sin((local - 1.9) * 5.5));
      const leftKick = Math.max(0, -Math.sin((local - 1.9) * 5.5));
      rightLegPitch += rightKick * 0.44 * kickEnv;
      leftLegPitch += leftKick * 0.44 * kickEnv;
      rigRoll += (leftKick - rightKick) * 0.06 * kickEnv;
    }
  }

  // 4. Sit down on the ground to rest, swinging boots gently & looking around (15.2s .. 23.4s)
  const sitEnv = windowEnvelope(sec, 15.2, 23.4, 0.85, 0.85);
  if (sitEnv > 0) {
    action = 'sit-down';
    const sitSec = sec - 15.2;
    const bootSwing = Math.sin(sitSec * 3.0) * 0.14;
    const sitGaze = Math.sin(sitSec * 1.1) * 0.34;
    rigYOffset = rigYOffset * (1 - sitEnv) + (-0.265 + breath * 0.008) * sitEnv;
    rigPitch = rigPitch * (1 - sitEnv) + 0.11 * sitEnv;
    rigRoll = rigRoll * (1 - sitEnv) + Math.sin(sitSec * 0.9) * 0.03 * sitEnv;
    // Legs stretched forward horizontally onto the ground, slightly splayed
    leftLegPitch = leftLegPitch * (1 - sitEnv) + (1.44 + bootSwing) * sitEnv;
    rightLegPitch = rightLegPitch * (1 - sitEnv) + (1.44 - bootSwing) * sitEnv;
    leftLegRoll = leftLegRoll * (1 - sitEnv) + (-0.18) * sitEnv;
    rightLegRoll = rightLegRoll * (1 - sitEnv) + (0.18) * sitEnv;
    // Arms propped casually back beside hips to support sitting
    leftArmPitch = leftArmPitch * (1 - sitEnv) + (-0.36 + breath * 0.03) * sitEnv;
    rightArmPitch = rightArmPitch * (1 - sitEnv) + (-0.36 + breath * 0.03) * sitEnv;
    leftArmRoll = leftArmRoll * (1 - sitEnv) + (-0.28) * sitEnv;
    rightArmRoll = rightArmRoll * (1 - sitEnv) + (0.28) * sitEnv;
    headYaw += sitGaze * sitEnv;
    headPitch += (0.06 + breath * 0.03) * sitEnv;
    headRoll += sitGaze * 0.15 * sitEnv;
  }

  return {
    action,
    rigYOffset,
    rigPitch,
    rigRoll,
    headPitch,
    headYaw,
    headRoll,
    leftArmPitch,
    leftArmRoll,
    rightArmPitch,
    rightArmRoll,
    leftLegPitch,
    leftLegRoll,
    rightLegPitch,
    rightLegRoll,
  };
}
