import assert from 'node:assert/strict';
import test from 'node:test';
import { eulerYXZQuat, evaluatePlayerIdlePose, PLAYER_IDLE_CYCLE_TICKS } from './player-idle-motion.ts';

test('evaluatePlayerIdlePose cycles deterministically through breathe, look-around, scratch-head, stretch-fidget, and sit-down', () => {
  const breathe = evaluatePlayerIdlePose(30);
  const look = evaluatePlayerIdlePose(Math.round(3.2 * 60));
  const scratch = evaluatePlayerIdlePose(Math.round(7.5 * 60));
  const stretch = evaluatePlayerIdlePose(Math.round(11.6 * 60));
  const sit = evaluatePlayerIdlePose(Math.round(19.0 * 60));

  assert.equal(breathe.action, 'breathe');
  assert.equal(look.action, 'look-around');
  assert.equal(scratch.action, 'scratch-head');
  assert.equal(stretch.action, 'stretch-fidget');
  assert.equal(sit.action, 'sit-down');

  // Scratch-head raises right arm high and angles inward toward head
  assert.ok(scratch.rightArmPitch < -1.8, `expected raised rightArmPitch < -1.8, got ${scratch.rightArmPitch}`);
  assert.ok(scratch.rightArmRoll < -0.25, `expected inward rightArmRoll < -0.25, got ${scratch.rightArmRoll}`);

  // Stretch raises both arms overhead
  assert.ok(stretch.leftArmPitch < -2.0 && stretch.rightArmPitch < -2.0);

  // Sit-down lowers body onto ground and swings both legs forward ~84 deg
  assert.ok(sit.rigYOffset < -0.22, `expected lowered sit rigYOffset < -0.22, got ${sit.rigYOffset}`);
  assert.ok(sit.leftLegPitch > 1.2 && sit.rightLegPitch > 1.2);

  // Deterministic across full cycle wrap
  assert.deepEqual(evaluatePlayerIdlePose(0), evaluatePlayerIdlePose(PLAYER_IDLE_CYCLE_TICKS));

  // Unit quaternion check
  const q = eulerYXZQuat(0.4, -0.3, 0.2);
  const norm = Math.hypot(q[0], q[1], q[2], q[3]);
  assert.ok(Math.abs(norm - 1) < 1e-6);
});
