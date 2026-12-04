import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleDef } from '../contracts/kernel.ts';
import { PlayerCameraService, type PlayerOverviewPose } from '../contracts/services/player-camera.ts';
import { PlayerInputService, type PlayerInputLog } from '../contracts/services/player-input.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as playerModule } from './index.ts';

const degree = Math.PI / 180;

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} differs from ${expected}`);
}

async function cameraFixture(host?: ModuleDef) {
  const kernel = await bootstrap(host ? [playerModule, host] : [playerModule], { clock: () => 0 });
  const input = kernel.read(PlayerInputService);
  const camera = kernel.read(PlayerCameraService);
  const actor = { x: 4, y: 3, z: 8, yawRadians: Math.PI / 2, pitchRadians: 0 };
  const acts: string[] = [];
  let physicsSteps = 0;
  input.bindMotion({
    readCameraAnchor(out) {
      out.x = actor.x;
      out.y = actor.y;
      out.z = actor.z;
      out.yawRadians = actor.yawRadians;
      return true;
    },
    turn(dx, dy) {
      acts.push('turn');
      actor.yawRadians -= dx * 0.01;
      actor.pitchRadians -= dy * 0.01;
    },
    move(keys) {
      physicsSteps++;
      const moved = keys.has('KeyW') || keys.has('KeyA') || keys.has('KeyS') || keys.has('KeyD') || keys.has('Space');
      if (moved) {
        actor.x += Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
        actor.z += Number(keys.has('KeyS')) - Number(keys.has('KeyW'));
        actor.y += Number(keys.has('Space'));
        acts.push('move');
      }
      return moved;
    },
  });
  function view() {
    const out: PlayerOverviewPose = { x: NaN, y: NaN, z: NaN, yawRadians: NaN, pitchRadians: NaN, horizontalFovRadians: NaN };
    return camera.readOverview(out) ? out : undefined;
  }
  function toggle() {
    input.setKey('F6', false);
    input.setKey('F6', true);
  }
  function wheel(steps: number) {
    return input.addWheelSteps!(steps);
  }
  return { kernel, input, camera, actor, acts, view, toggle, wheel, physicsSteps: () => physicsSteps };
}

test('F6, overview pan and bounded zoom keep avatar inputs isolated across both transitions', async () => {
  const { kernel, input, camera, actor, acts, view, toggle, wheel } = await cameraFixture();
  try {
    const original = { ...actor };
    assert.equal(wheel(1), false);
    assert.equal(input.setKey('F6', true), true);
    assert.equal(camera.mode(), 'player');
    assert.equal(view(), undefined);
    kernel.stepTo(1);
    const initial = view();
    assert.ok(initial);
    near(initial.x, 39);
    near(initial.y, 30);
    near(initial.z, 8);
    near(initial.yawRadians, original.yawRadians);
    near(initial.pitchRadians, -Math.atan2(27, 35));
    near(initial.horizontalFovRadians, 90 * degree);

    input.setKey('F6', true);
    input.setKey('KeyW', true);
    input.setKey('KeyD', true);
    input.setKey('Space', true);
    input.setKey('ShiftLeft', true);
    input.addLookDelta(50, 12);
    assert.equal(wheel(2), true);
    assert.equal(wheel(0), false);
    assert.equal(wheel(0.5), false);
    assert.equal(wheel(65), false);
    kernel.stepTo(2);
    const panned = view();
    assert.ok(panned);
    near(panned.x, 39 - 40 / 60);
    near(panned.z, 8 - 40 / 60);
    near(panned.horizontalFovRadians, 82 * degree);
    assert.deepEqual(actor, original);
    assert.deepEqual(acts, []);

    wheel(64);
    kernel.stepTo(3);
    near(view()!.horizontalFovRadians, 24 * degree);
    wheel(-64);
    kernel.stepTo(4);
    near(view()!.horizontalFovRadians, 108 * degree);

    toggle();
    input.addLookDelta(30, 40);
    kernel.stepTo(6);
    assert.equal(view(), undefined);
    assert.deepEqual(actor, original);
    assert.deepEqual(acts, []);
    input.setKey('KeyD', false);
    input.setKey('Space', false);
    input.setKey('KeyW', false);
    input.setKey('KeyW', true);
    input.addLookDelta(3, 4);
    kernel.stepTo(7);
    assert.deepEqual(acts, ['turn', 'move']);
    near(actor.yawRadians, original.yawRadians - 0.03);
    assert.equal(actor.z, original.z - 1);

    input.setKey('KeyW', false);
    toggle();
    kernel.stepTo(8);
    near(view()!.horizontalFovRadians, 108 * degree);
    near(view()!.x, actor.x + 35 * Math.sin(actor.yawRadians));
    assert.equal(input.consumeMotionChange(), true);
    assert.equal(input.consumeMotionChange(), false);
    assert.deepEqual(input.readInputLog().samples.filter(row => row.overviewToggle).map(row => row.simTick), [1, 5, 8]);
  } finally {
    kernel.dispose();
  }
});

test('the fixed motion port advances once in either view and only freezes on explicit pause', async () => {
  const { kernel, input, actor, acts, toggle, physicsSteps } = await cameraFixture();
  try {
    const original = { ...actor };
    kernel.stepTo(2);
    assert.equal(physicsSteps(), 2);
    toggle();
    input.setKey('KeyW', true);
    input.setKey('Space', true);
    input.addLookDelta(12, 18);
    kernel.stepTo(5);
    assert.equal(physicsSteps(), 5);
    assert.deepEqual(actor, original);
    assert.deepEqual(acts, []);
    input.setPaused(true);
    kernel.stepTo(7);
    assert.equal(physicsSteps(), 5);
    assert.equal(input.readInputLog().samples.at(-1)?.paused, true);
    input.setPaused(false);
    toggle();
    kernel.stepTo(8);
    assert.equal(physicsSteps(), 6);
    assert.deepEqual(actor, original);
  } finally {
    kernel.dispose();
  }
});

test('complete overview input reproduces the camera and actor across display cadences', async () => {
  const live = await cameraFixture();
  const replay = await cameraFixture();
  try {
    live.toggle();
    live.kernel.stepTo(2);
    live.input.setKey('KeyA', true);
    live.wheel(3);
    live.kernel.stepTo(4);
    const panned = live.view();
    live.input.setKey('KeyA', false);
    live.toggle();
    live.kernel.stepTo(6);
    live.input.addLookDelta(5, -7);
    live.input.setKey('KeyD', true);
    live.kernel.stepTo(8);

    const log = live.input.readInputLog();
    replay.input.startReplay(log);
    replay.input.setKey('F6', true);
    for (let frame = 0; frame < 2; frame++) replay.kernel.advanceFrame(1000 / 30);
    assert.deepEqual(replay.view(), panned);
    for (let frame = 0; frame < 8; frame++) replay.kernel.advanceFrame(1000 / 120);
    assert.equal(replay.camera.mode(), 'player');
    assert.deepEqual(replay.actor, live.actor);
    assert.deepEqual(replay.input.readInputLog(), log);
  } finally {
    live.kernel.dispose();
    replay.kernel.dispose();
  }
});

test('ring and ten-minute recording preserve an already panned and zoomed starting overview', async () => {
  const live = await cameraFixture();
  const replay = await cameraFixture();
  try {
    live.toggle();
    live.input.setKey('KeyS', true);
    live.wheel(2);
    live.kernel.stepTo(4);
    live.input.setKey('KeyS', false);
    live.kernel.stepTo(5);
    const viewOnRecord = live.view();
    assert.ok(viewOnRecord);

    const timing = live.input.startEpisodeRecording();
    live.kernel.stepTo(timing.endTick);
    const recorded = live.input.finishEpisodeRecording();
    const ring = live.input.readInputLog();
    const expected = { mode: 'overview', horizontalFovDegrees: 82, positionMeters: [viewOnRecord.x, viewOnRecord.y, viewOnRecord.z],
      yawRadians: viewOnRecord.yawRadians };
    assert.deepEqual(recorded.initialCamera, expected);
    assert.deepEqual(ring.initialCamera, expected);
    assert.equal(recorded.samples.length, 36_000);
    assert.equal(ring.samples.length, 4096);

    replay.kernel.stepTo(timing.firstTick - 1);
    const actorBefore = { ...replay.actor };
    replay.input.startReplay(recorded);
    assert.equal(replay.kernel.simTick, timing.firstTick - 1);
    assert.equal(replay.camera.mode(), 'overview');
    assert.deepEqual(replay.view(), viewOnRecord);
    assert.deepEqual(replay.actor, actorBefore);
    assert.deepEqual(replay.acts, []);
    replay.kernel.stepTo(timing.firstTick);
    assert.deepEqual(replay.view(), viewOnRecord);
  } finally {
    live.kernel.dispose();
    replay.kernel.dispose();
  }
});

test('replay initialization validates before changing the camera and consumes each overview control once', async () => {
  const { kernel, input, camera, actor, acts, view } = await cameraFixture();
  const baseline = { mode: 'overview', horizontalFovDegrees: 82, positionMeters: [20, 24, 18], yawRadians: 0 } as const;
  const log: PlayerInputLog = { schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0, initialCamera: baseline,
    samples: [
      { simTick: 1, buttons: 1, look: [], paused: false, overviewWheel: 1 },
      { simTick: 2, buttons: 1, look: [], paused: false, overviewWheel: 1 },
    ] };
  try {
    assert.throws(() => input.startReplay({ ...log, samples: [{ ...log.samples[0]!, simTick: 2 }] }), /Invalid or nonconsecutive/);
    assert.equal(view(), undefined);
    assert.equal(kernel.simTick, 0);

    const originalActor = { ...actor };
    input.startReplay(log);
    assert.equal(kernel.simTick, 0);
    assert.equal(view()!.z, 18);
    near(view()!.horizontalFovRadians, 82 * degree);
    kernel.stepTo(1);
    near(view()!.z, 18 - 40 / 60);
    near(view()!.horizontalFovRadians, 78 * degree);
    kernel.stepTo(2);
    near(view()!.z, 18 - 2 * 40 / 60);
    near(view()!.horizontalFovRadians, 74 * degree);
    assert.deepEqual(actor, originalActor);
    assert.deepEqual(acts, []);

    const legacy: PlayerInputLog = { schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: [{ simTick: 3, buttons: 1, look: [], paused: false }] };
    input.startReplay(legacy);
    assert.equal(camera.mode(), 'player');
    assert.equal(kernel.simTick, 2);
    assert.deepEqual(actor, originalActor);
    kernel.stepTo(3);
    assert.equal(actor.z, originalActor.z - 1);
    assert.deepEqual(acts, ['move']);
  } finally {
    kernel.dispose();
  }
});

test('Space pressed in overview, during pause or before a scene reset cannot leak into gameplay', async () => {
  const { kernel, input, actor, toggle, camera } = await cameraFixture();
  try {
    const original = actor.y;
    toggle();
    kernel.stepTo(1);
    input.setKey('Space', true);
    kernel.stepTo(2);
    assert.equal(input.readInputLog().samples.at(-1)?.buttons, 0);
    toggle();
    kernel.stepTo(4);
    assert.equal(actor.y, original);

    input.setPaused(true);
    input.setKey('Space', true);
    kernel.stepTo(5);
    input.setPaused(false);
    kernel.stepTo(6);
    assert.equal(actor.y, original);

    input.setKey('Space', true);
    camera.resetForScene?.();
    kernel.stepTo(7);
    assert.equal(actor.y, original);
    input.setKey('Space', false);
    input.setKey('Space', true);
    kernel.stepTo(9);
    assert.equal(actor.y, original + 1);
  } finally {
    kernel.dispose();
  }
});

test('paused F6 is ignored and malformed replay controls are rejected', async () => {
  const { kernel, input, camera, toggle, wheel } = await cameraFixture();
  const log: PlayerInputLog = { schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
    samples: [{ simTick: 1, buttons: 0, look: [], paused: false, overviewWheel: 65 }] };
  try {
    assert.throws(() => input.startReplay(log), /Invalid or nonconsecutive/);
    const validTick = { simTick: 1, buttons: 0, look: [], paused: false };
    assert.throws(() => input.startReplay({ ...log, samples: [validTick],
      initialCamera: { mode: 'player', horizontalFovDegrees: 2 } }), /initial camera field of view/);
    toggle();
    input.setPaused(true);
    assert.equal(wheel(2), false);
    kernel.stepTo(1);
    assert.equal(camera.mode(), 'player');
    assert.deepEqual(input.readInputLog().samples, [{ simTick: 1, buttons: 0, look: [], paused: true }]);
  } finally {
    kernel.dispose();
  }
});

test('successful fixed scene admission clears the old view and queued controls before follow input resumes', async () => {
  const fixture = await cameraFixture({
    id: 'scene-admit-fixture', requires: [PlayerInputService, PlayerCameraService],
    install(ctx) {
      const input = ctx.use(PlayerInputService);
      const camera = ctx.use(PlayerCameraService);
      const resetForScene = camera.resetForScene;
      assert.ok(resetForScene);
      ctx.schedule({ id: 'scene-admit-fixture.publish', phase: 'admit', run({ simTick }) {
        if (simTick === 7) resetForScene();
        if (simTick !== 2) return;
        input.setKey('F6', false);
        input.setKey('F6', true);
        input.setKey('KeyA', true);
        input.addWheelSteps?.(5);
        input.addLookDelta(10, 20);
        resetForScene();
      } });
    },
  });
  const { kernel, input, actor, acts, view, camera, wheel, toggle } = fixture;
  try {
    const before = { ...actor };
    toggle();
    input.setKey('KeyW', true);
    wheel(2);
    kernel.stepTo(1);
    near(view()!.horizontalFovRadians, 82 * degree);
    kernel.stepTo(2);
    assert.equal(camera.mode(), 'player');
    assert.equal(view(), undefined);
    assert.deepEqual(actor, before);
    assert.equal(kernel.simTick, 2);
    assert.equal(input.consumeMotionChange(), true);

    kernel.stepTo(3);
    assert.equal(camera.mode(), 'player');
    assert.deepEqual(acts, []);
    assert.deepEqual(input.readInputLog().samples.at(-1), { simTick: 3, buttons: 0, look: [], paused: false });

    input.setKey('KeyW', true);
    input.addLookDelta(2, 3);
    kernel.stepTo(4);
    assert.deepEqual(acts, ['turn', 'move']);
    toggle();
    kernel.stepTo(5);
    near(view()!.horizontalFovRadians, 90 * degree);

    input.setPaused(true);
    kernel.stepTo(8);
    assert.equal(camera.mode(), 'player');
    assert.deepEqual(input.readInputLog().samples.at(-1), { simTick: 8, buttons: 0, look: [], paused: true });
  } finally {
    kernel.dispose();
  }
});
