import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeStructureInteriorBounds,
  INDOOR_FILL_A_DIRECTION,
  INDOOR_FILL_B_DIRECTION,
  indoorLightLevels,
  isPlayerIndoors,
  resolveFollowCameraPose,
  type CameraRaycastFn,
  type WorldBoxMeters,
} from './internal/indoor-camera.ts';

function rayVsAabb(
  origin: readonly [number, number, number],
  dir: readonly [number, number, number],
  maxDist: number,
  box: WorldBoxMeters,
): number | null {
  let tmin = 0;
  let tmax = maxDist;
  for (let i = 0; i < 3; i++) {
    const o = origin[i]!;
    const d = dir[i]!;
    const bmin = box.min[i]!;
    const bmax = box.max[i]!;
    if (Math.abs(d) < 1e-8) {
      if (o < bmin || o > bmax) return null;
    } else {
      let t1 = (bmin - o) / d;
      let t2 = (bmax - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin >= 0 && tmin <= maxDist ? tmin : null;
}

function makeBoxRaycaster(boxes: readonly WorldBoxMeters[]): CameraRaycastFn {
  return (origin, direction, maxDist) => {
    let best: number | null = null;
    for (const box of boxes) {
      const t = rayVsAabb(origin, direction, maxDist, box);
      if (t !== null && (best === null || t < best)) best = t;
    }
    return best === null ? null : { distanceMeters: best };
  };
}

/**
 * Exact world-meter geometry of the two-storey wood-stone inn anchored at (0.25, 0, 1.50):
 * - Exterior bounds: x:[-1.75, 2.25], y:[0, 5.50], z:[0, 3.00]
 * - Walls 0.25m thick, 2F floor y:[2.50, 2.75], roof y:[4.75, 5.50]
 * - Front doorway on 1F: x:[-0.50, 1.00], y:[0.25, 2.25], z:[2.75, 3.00]
 */
function inn2FWallBoxes(): WorldBoxMeters[] {
  return [
    // Ground
    { min: [-64, -0.25, -64], max: [64, 0, 64] },
    // 1F foundation
    { min: [-1.75, 0, 0], max: [2.25, 0.25, 3.0] },
    // 1F front wall left & right of doorway (x:[-0.50, 1.00] open)
    { min: [-1.75, 0.25, 2.75], max: [-0.50, 2.50, 3.0] },
    { min: [1.00, 0.25, 2.75], max: [2.25, 2.50, 3.0] },
    { min: [-0.50, 2.25, 2.75], max: [1.00, 2.50, 3.0] },
    // 2F floor slab (main + front)
    { min: [-1.50, 2.50, 1.00], max: [1.00, 2.75, 2.75] },
    { min: [1.00, 2.50, 1.75], max: [2.00, 2.75, 2.75] },
    // 2F exterior walls (solid except windows)
    { min: [-1.75, 2.75, 2.75], max: [2.25, 4.75, 3.00] }, // 2F south wall
    { min: [-1.75, 2.75, 0.00], max: [2.25, 4.75, 0.25] }, // 2F north wall
    { min: [-1.75, 2.75, 0.25], max: [-1.50, 4.75, 2.75] }, // 2F west wall
    { min: [2.00, 2.75, 0.25], max: [2.25, 4.75, 2.75] }, // 2F east wall
    // Roof
    { min: [-1.75, 4.75, 0.00], max: [2.25, 5.50, 3.00] },
  ];
}

test('outdoors preserves exact original follow camera and keeps indoor bounce lights at zero', () => {
  const structureBounds: WorldBoxMeters[] = [{ min: [-1.75, 0, 0], max: [2.25, 5.5, 3.0] }];
  const outdoorPlayer = { x: 0.125, y: 0.54, z: 6.5 };
  const indoors = isPlayerIndoors(outdoorPlayer, [], structureBounds);
  assert.equal(indoors, false);
  assert.deepEqual(indoorLightLevels(indoors), { fillAIntensity: 0, fillBIntensity: 0 });

  const raycast = makeBoxRaycaster(inn2FWallBoxes());
  const pose = resolveFollowCameraPose({
    player: outdoorPlayer,
    lookingYaw: 0,
    pointerPitch: 0,
    indoors,
    raycast,
  });
  assert.equal(pose.usedLateralFallback, false);
  assert.deepEqual(pose.pos, [0.125, 0.54 + 1.46, 6.5 + 3.25]);
  assert.equal(pose.yaw, 0);
  assert.equal(pose.pitch, -0.27);
});

test('model structure interior triggers indoor lighting covering all 6 interior face normals (zero pitch-black walls)', () => {
  const bounds = computeStructureInteriorBounds([{
    ops: [{ aabb: { min: [-7, 0, 0], max: [9, 22, 12] } }],
  }]);
  assert.equal(bounds.length, 1);
  assert.deepEqual(bounds[0], { min: [-1.75, 0, 0], max: [2.25, 5.5, 3.0] });

  assert.equal(isPlayerIndoors({ x: 0.125, y: 0.74, z: 2.34 }, [], bounds), true, '1F foyer must be indoors');
  assert.equal(isPlayerIndoors({ x: -1.26, y: 3.24, z: 2.51 }, [], bounds), true, '2F deck must be indoors');

  const levels = indoorLightLevels(true);
  assert.ok(levels.fillAIntensity > 0 && levels.fillBIntensity > 0);

  // Verify every axis-aligned interior face normal receives positive irradiance even in 100% sun shadow
  const lights = [
    { dir: [0.6, -0.48, 0.68], intensity: 0.9 }, // existing scene fill light
    { dir: INDOOR_FILL_A_DIRECTION, intensity: levels.fillAIntensity },
    { dir: INDOOR_FILL_B_DIRECTION, intensity: levels.fillBIntensity },
  ];
  const normals: readonly [string, readonly [number, number, number]][] = [
    ['floor (+Y)', [0, 1, 0]],
    ['ceiling (-Y)', [0, -1, 0]],
    ['west inner wall (+X)', [1, 0, 0]],
    ['east inner wall (-X)', [-1, 0, 0]],
    ['north inner wall (+Z)', [0, 0, 1]],
    ['south inner wall (-Z)', [0, 0, -1]],
  ];
  for (const [label, n] of normals) {
    let irradiance = 0;
    for (const l of lights) {
      const len = Math.hypot(l.dir[0]!, l.dir[1]!, l.dir[2]!);
      const dot = Math.max(0, -(n[0] * l.dir[0]! + n[1] * l.dir[1]! + n[2] * l.dir[2]!) / len);
      irradiance += dot * l.intensity;
    }
    assert.ok(irradiance >= 0.35, `expected ${label} to receive >= 0.35 indoor bounce irradiance, got ${irradiance.toFixed(3)}`);
  }
});

test('2F settled corner and ordinary drag never collapse into player body or clip behind 2F south wall', () => {
  const boxes = inn2FWallBoxes();
  const raycast = makeBoxRaycaster(boxes);
  const player2F = { x: -1.26, y: 3.24, z: 2.51 };

  // 1. Settled default look (lookingYaw = 0, pointerPitch = 0)
  const settled = resolveFollowCameraPose({
    player: player2F,
    lookingYaw: 0,
    pointerPitch: 0,
    indoors: true,
    raycast,
  });
  assert.equal(settled.usedLateralFallback, true, 'corner-backed 2F player must use lateral clearance');
  assert.ok(settled.clearDistanceMeters >= 1.0, `expected >= 1.0m camera clearance, got ${settled.clearDistanceMeters}`);
  // Camera must stay strictly inside 2F cavity: x in (-1.50, 2.00), y in (2.75, 4.65), z in (0.25, 2.75)
  assert.ok(settled.pos[0] > -1.50 && settled.pos[0] < 2.00, `camera X outside 2F cavity: ${settled.pos[0]}`);
  assert.ok(settled.pos[1] > 3.50 && settled.pos[1] < 4.62, `camera Y outside safe 2F band: ${settled.pos[1]}`);
  assert.ok(settled.pos[2] > 0.25 && settled.pos[2] < 2.60, `camera Z too close to south wall: ${settled.pos[2]}`);
  const distToPlayer = Math.hypot(settled.pos[0] - player2F.x, settled.pos[1] - player2F.y, settled.pos[2] - player2F.z);
  assert.ok(distToPlayer >= 1.0, `camera collapsed too close to player: ${distToPlayer}`);

  // 2. After ordinary mouse drag (+110px X, +24px Y -> yaw = -0.33, pitch = -0.072)
  const dragged = resolveFollowCameraPose({
    player: player2F,
    lookingYaw: -0.33,
    pointerPitch: -0.072,
    indoors: true,
    raycast,
  });
  assert.ok(dragged.clearDistanceMeters >= 1.0, `dragged 2F camera must stay clear, got ${dragged.clearDistanceMeters}`);
  assert.ok(dragged.pos[0] > -1.50 && dragged.pos[0] < 2.00);
  assert.ok(dragged.pos[1] > 3.50 && dragged.pos[1] < 4.62);
  assert.ok(dragged.pos[2] > 0.25 && dragged.pos[2] < 2.60);

  // 3. 1F foyer aligned with doorway stays straight behind through open doorway
  const foyer1F = resolveFollowCameraPose({
    player: { x: 0.125, y: 0.74, z: 2.34 },
    lookingYaw: 0,
    pointerPitch: 0,
    indoors: true,
    raycast,
  });
  assert.equal(foyer1F.usedLateralFallback, false, '1F foyer should keep straight-behind camera through open doorway');
  assert.ok(foyer1F.clearDistanceMeters >= 1.4);
});

test('procedural house remains indoors and supported alongside model structures', () => {
  assert.equal(isPlayerIndoors({ x: 0.25, y: 2.8, z: -4.5 }, [{ x: 0.25, z: -4.5 }], []), true);
  assert.equal(isPlayerIndoors({ x: 6.0, y: 0.54, z: 6.5 }, [{ x: 0.25, z: -4.5 }], []), false);
});
