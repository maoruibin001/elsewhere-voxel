import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlayerInputService, type PlayerInputSample } from '../contracts/services/player-input.ts';
import { bootstrap, decodePlayerInputEpisode, encodePlayerInputEpisode } from '../kernel/index.ts';
import { module as playerModule } from './index.ts';
import type { createPlayerInput } from './internal/input.ts';

const seed = 0x707;
const episodeTicks = 36_000;

async function fixture(tickRateHz = 60) {
  const kernel = await bootstrap([playerModule], { seed, tickRateHz, clock: () => 0 });
  // The C contract request publishes these additive methods on the existing service.
  const input = kernel.read(PlayerInputService) as ReturnType<typeof createPlayerInput>['service'];
  return { kernel, input };
}

function traceMotion(input: ReturnType<typeof createPlayerInput>['service']) {
  const records: number[][] = [];
  let x = 0;
  let z = 0;
  let yaw = 0;
  let pitch = 0;
  input.bindMotion({
    move(keys) {
      const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 0.24 : 1;
      if (keys.has('KeyA')) x -= speed;
      if (keys.has('KeyW')) z -= speed;
      records.push([x, z, yaw, pitch]);
    },
    turn(dx, dy) {
      yaw -= dx;
      pitch = Math.max(-3, Math.min(3, pitch - dy));
    },
  });
  return records;
}

function burstLook(input: ReturnType<typeof createPlayerInput>['service']): void {
  for (let index = 0; index < 65; index++) input.addLookDelta(1, -1);
}

test('records 36,000 live fixed steps, encodes an episode and replays every sample', async () => {
  const live = await fixture();
  const replay = await fixture();
  try {
    const initialTick = 37;
    live.kernel.stepTo(initialTick);
    replay.kernel.stepTo(initialTick);
    const livePath = traceMotion(live.input);
    const replayPath = traceMotion(replay.input);
    live.input.setKey('KeyA', true);
    live.input.addLookDelta(3, -2);
    const range = live.input.startEpisodeRecording();
    assert.deepEqual(range, { firstTick: 38, endTick: 36_037, tickRateHz: 60 });
    assert.throws(() => live.input.startEpisodeRecording(), /already recording/);
    assert.throws(() => live.input.finishEpisodeRecording(), /incomplete/);

    const expected: PlayerInputSample[] = [];
    let jumpHeld = false;
    for (let index = 0; index < episodeTicks; index++) {
      const paused = index % 91 === 45;
      live.input.setPaused(paused);
      const forward = index % 2 === 1;
      const left = index % 3 === 0;
      const slowLeft = index % 5 === 1;
      const slowRight = index % 7 === 3;
      const jump = index % 9 < 2;
      live.input.setKey('KeyW', forward);
      live.input.setKey('KeyA', left);
      live.input.setKey('ShiftLeft', slowLeft);
      live.input.setKey('ShiftRight', slowRight);
      live.input.setKey('Space', jump);
      const look: number[] = index === 0 ? [3, -2] : [];
      if (!paused && index % 6 === 0) {
        const dx = index % 9 + 1;
        const dy = (index % 5) - 2;
        live.input.addLookDelta(dx, dy);
        live.input.addLookDelta(-dx, -dy);
        look.push(dx, dy, -dx, -dy);
      }
      const buttons = (forward ? 1 : 0) | (left ? 2 : 0) | (jump && !jumpHeld ? 16 : 0) |
        (slowLeft ? 32 : 0) | (slowRight ? 64 : 0);
      jumpHeld = jump && !paused;
      const frame = live.kernel.advanceFrame(1000 / 60);
      assert.equal(frame.steps, 1);
      assert.equal(frame.droppedSteps, 0);
      expected.push({ simTick: range.firstTick + index, buttons: paused ? 0 : buttons, look, paused });
    }
    assert.equal(live.kernel.simTick, range.endTick);
    const history = live.input.readInputLog();
    assert.deepEqual(history.samples, expected.slice(-4096));
    assert.equal(history.discardedTicks, range.endTick - 4096);

    const trajectory = livePath.slice();
    burstLook(live.input);
    assert.equal(live.kernel.advanceFrame(1000).droppedSteps, 55);
    const log = live.input.finishEpisodeRecording();
    assert.deepEqual(log, { schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0, samples: expected });
    assert.throws(() => live.input.finishEpisodeRecording(), /No player input episode/);
    const metadata = { candidateId: 'd2-live-input-test', seed, ...range };
    const blob = encodePlayerInputEpisode(metadata, log);
    const decoded = await decodePlayerInputEpisode(blob);
    assert.deepEqual(decoded, { metadata, log });

    replay.input.startReplay(decoded.log);
    assert.throws(() => replay.input.startEpisodeRecording(), /during replay/);
    for (let frame = 0; frame < episodeTicks / 2; frame++) replay.kernel.advanceFrame(1000 / 30);
    assert.equal(replay.kernel.simTick, range.endTick);
    assert.deepEqual(replay.input.readInputLog().samples, expected.slice(-4096));
    assert.deepEqual(replayPath, trajectory);
  } finally {
    replay.kernel.dispose();
    live.kernel.dispose();
  }
});

test('episodes fail closed on mouse overflow before or during the recorded range', async () => {
  const { kernel, input } = await fixture();
  try {
    burstLook(input);
    const preStart = input.startEpisodeRecording();
    kernel.stepTo(preStart.endTick);
    assert.throws(() => input.finishEpisodeRecording(), /discarded look events/);

    const during = input.startEpisodeRecording();
    kernel.stepTo(during.firstTick);
    burstLook(input);
    input.setPaused(true);
    input.setPaused(false);
    kernel.stepTo(during.endTick);
    assert.throws(() => input.finishEpisodeRecording(), /discarded look events/);

    input.startEpisodeRecording();
    input.cancelEpisodeRecording();
    input.cancelEpisodeRecording();
    assert.throws(() => input.finishEpisodeRecording(), /No player input episode/);
  } finally {
    kernel.dispose();
  }
});

test('episodes reject dropped fixed steps including the frame that reaches the end', async () => {
  const { kernel, input } = await fixture();
  try {
    const range = input.startEpisodeRecording();
    kernel.stepTo(range.endTick - 4);
    const lastFrame = kernel.advanceFrame(1000);
    assert.equal(lastFrame.steps, 5);
    assert.equal(lastFrame.droppedSteps, 55);
    assert.equal(kernel.simTick, range.endTick + 1);
    assert.throws(() => input.finishEpisodeRecording(), /discarded fixed steps/);

    input.startEpisodeRecording();
    assert.equal(kernel.advanceFrame(1000).droppedSteps, 55);
    assert.throws(() => input.finishEpisodeRecording(), /discarded fixed steps/);
  } finally {
    kernel.dispose();
  }
});

test('only 60 Hz episodes can be recorded, and replay cannot replace an active recording', async () => {
  const live = await fixture();
  const differentRate = await fixture(30);
  try {
    const range = live.input.startEpisodeRecording();
    assert.throws(() => live.input.startReplay({
      schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: [{ simTick: range.firstTick, buttons: 0, look: [], paused: false }],
    }), /while recording/);
    live.input.cancelEpisodeRecording();

    differentRate.input.startEpisodeRecording();
    differentRate.kernel.stepTo(1);
    assert.throws(() => differentRate.input.finishEpisodeRecording(), /other than 60 Hz/);
  } finally {
    differentRate.kernel.dispose();
    live.kernel.dispose();
  }
});
