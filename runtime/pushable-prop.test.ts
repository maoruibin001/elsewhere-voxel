import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computePushableImpulse, pushableBodyTuning } from './pushable-prop.ts';

describe('pushable-prop', () => {
  it('returns stable dynamic body tuning with rotation lock and CCD enabled', () => {
    const tuning = pushableBodyTuning();
    assert.deepEqual(tuning.lockRotation, [true, false, true]);
    assert.equal(tuning.ccdEnabled, true);
    assert.equal(tuning.canSleep, true);
    assert.ok(tuning.linearDamping > 0);
  });

  it('computes forward horizontal impulse when player pushes into a nearby crate', () => {
    const res = computePushableImpulse({
      playerPos: [0, 0.54, 1.0],
      playerRadius: 0.23,
      playerHalfHeight: 0.26,
      moveDx: 0,
      moveDz: -0.051,
      propPos: [0, 0.5, 0.2],
      propHalfExtents: [0.5, 0.5, 0.5],
      propMassKg: 24,
      propLinearVelocity: [0, 0, 0],
    });
    assert.equal(res.shouldPush, true);
    assert.ok(res.impulse[2] < 0);
    assert.equal(res.impulse[1], 0);
  });

  it('does not push when player is too far away or moving away from the crate', () => {
    const far = computePushableImpulse({
      playerPos: [0, 0.54, 4.0],
      playerRadius: 0.23,
      playerHalfHeight: 0.26,
      moveDx: 0,
      moveDz: -0.051,
      propPos: [0, 0.5, 0.2],
      propHalfExtents: [0.5, 0.5, 0.5],
      propMassKg: 24,
      propLinearVelocity: [0, 0, 0],
    });
    assert.equal(far.shouldPush, false);

    const movingAway = computePushableImpulse({
      playerPos: [0, 0.54, 1.0],
      playerRadius: 0.23,
      playerHalfHeight: 0.26,
      moveDx: 0,
      moveDz: 0.051,
      propPos: [0, 0.5, 0.2],
      propHalfExtents: [0, 0.5, 0.5],
      propMassKg: 24,
      propLinearVelocity: [0, 0, 0],
    });
    assert.equal(movingAway.shouldPush, false);
  });
});
