import assert from 'node:assert/strict';
import test from 'node:test';
import { RobocraftService } from '../contracts/services/robocraft.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as robocraftModule } from './index.ts';

test('RC-01..12 34 atomic prefabs, blueprint connectivity, boarding cooldown, flight ground effect, and island severing', async () => {
  const rt = await bootstrap([robocraftModule], { seed: 3 });
  const rc = rt.read(RobocraftService);

  // RC-01: Exact 34 atomic prefabs
  assert.equal(rc.listPrefabs().length, 34);

  // RC-02 & RC-10: Valid preset vs disconnected island detection
  const presets = rc.listPresets();
  assert.ok(presets.length >= 4);
  const validCheck = rc.validateBlueprint(presets[0]!.parts);
  assert.equal(validCheck.valid, true);

  const floatingGun = rc.validateBlueprint([
    ...presets[0]!.parts,
    { partId: 'floating-weapon', prefabId: 'weapon-rail-cannon', minCell: [10, 10, 10], yawQuarter: 0 },
  ]);
  assert.equal(floatingGun.valid, false);
  assert.deepEqual(floatingGun.disconnectedPartIds, ['floating-weapon']);

  // RC-03: Hollow 5x5 frame interior clearance
  const hollow = rc.checkClearance(
    [{ partId: 'frame', prefabId: 'chassis-hollow-frame-5x5', minCell: [0, 0, 0], yawQuarter: 0 }],
    2.0,
    2.0,
  );
  assert.equal(hollow.passesOuterGap, true);
  assert.equal(hollow.passesHollowInterior, true);

  // RC-04..08: Spawn VTOL, board, blocked dismount, cooldown, and ground effect decay
  rc.spawnPreset('vtol-1', 'falcon-vtol', [0, 0.2, 0]);
  assert.equal(rc.boardVehicle('vtol-1', 'pilot-1', 10).ok, true);
  assert.equal(rc.dismountVehicle('vtol-1', [], 20).reason, 'COOLDOWN');
  assert.equal(rc.dismountVehicle('vtol-1', ['left', 'right', 'front', 'back'], 50).reason, 'ALL_EXITS_BLOCKED');

  const lowFlight = rc.driveVehicle('vtol-1', { throttle: 1, steer: 0, lift: 1 }, 60)!;
  rc.spawnPreset('vtol-high', 'falcon-vtol', [0, 15, 0]);
  const highFlight = rc.driveVehicle('vtol-high', { throttle: 1, steer: 0, lift: 1 }, 60)!;
  assert.ok(lowFlight.groundEffectFactor > highFlight.groundEffectFactor);

  // RC-09, RC-11 & RC-12: Walker joint IK & weapon hit severing limbs -> mobility loss
  rc.spawnPreset('mech-1', 'strider-mech', [0, 0, 0]);
  const walked = rc.driveVehicle('mech-1', { throttle: 1, steer: 0.2, lift: 0 }, 10)!;
  assert.ok(Object.keys(walked.jointPhasesRadians).length >= 2);

  // Destroy pelvis connecting both walker legs to cockpit -> legs sever -> mobility lost!
  const dmg = rc.applyWeaponDamage('mech-1', [1, 2, 1], 900, 1.2)!;
  assert.ok(dmg.destroyedPartIds.includes('pelvis'));
  assert.ok(dmg.severedPartIds.includes('leg-l') && dmg.severedPartIds.includes('leg-r'));
  assert.ok(dmg.lostCapabilities.includes('mobility'));
});
