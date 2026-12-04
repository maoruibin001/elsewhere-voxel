import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlayerInputService, type PlayerInputLog } from '../contracts/services/player-input.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as playerModule } from './index.ts';

async function fixture() {
  const kernel = await bootstrap([playerModule], { clock: () => 0 });
  const input = kernel.read(PlayerInputService);
  let x = 0;
  let z = 0;
  let jump = 0;
  let yaw = 0;
  let pitch = 0;
  const trace: number[][] = [];
  input.bindMotion({
    turn(dx, dy) {
      yaw -= dx;
      pitch = Math.min(2, Math.max(-2, pitch - dy));
    },
    move(keys) {
      const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 0.24 : 1;
      x += (Number(keys.has('KeyD')) - Number(keys.has('KeyA'))) * speed;
      z += (Number(keys.has('KeyS')) - Number(keys.has('KeyW'))) * speed;
      jump += Number(keys.has('Space'));
      trace.push([x, z, jump, yaw, pitch]);
      return keys.has('KeyD') || keys.has('KeyA') || keys.has('KeyS') || keys.has('KeyW') || keys.has('Space');
    },
  });
  return { kernel, input, trace };
}

test('samples once per fixed tick and preserves the order of saturating look events', async () => {
  const { kernel, input, trace } = await fixture();
  try {
    assert.equal(input.setKey('F9', true), false);
    assert.equal(input.setKey('KeyW', true), true);
    input.addLookDelta(1, -10);
    input.addLookDelta(2, 5);
    assert.equal(kernel.advanceFrame(5).steps, 0);
    assert.deepEqual(trace, []);
    assert.equal(input.consumeMotionChange(), false);

    assert.equal(kernel.advanceFrame(12).steps, 1);
    assert.deepEqual(trace, [[0, -1, 0, -3, -2]]);
    assert.equal(input.consumeMotionChange(), true);
    assert.equal(input.consumeMotionChange(), false);
    assert.deepEqual(input.readInputLog(), {
      schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: [{ simTick: 1, buttons: 1, look: [1, -10, 2, 5], paused: false }],
    });
  } finally {
    kernel.dispose();
  }
});

test('normal input is identical across display cadences and replays at the same ticks', async () => {
  const fast = await fixture();
  const slow = await fixture();
  const replay = await fixture();

  function drive(host: typeof fast, framesPer100ms: number) {
    const { input, kernel } = host;
    input.setKey('KeyW', true);
    for (let frame = 0; frame < framesPer100ms; frame++) kernel.advanceFrame(100 / framesPer100ms);
    input.setKey('KeyW', false);
    input.setKey('KeyA', true);
    input.setKey('Space', true);
    input.addLookDelta(4, -12);
    input.addLookDelta(2, 6);
    for (let frame = 0; frame < framesPer100ms; frame++) kernel.advanceFrame(100 / framesPer100ms);
    return input.readInputLog();
  }

  try {
    const log = drive(fast, 12);
    assert.deepEqual(drive(slow, 3), log);
    assert.equal(fast.kernel.simTick, 12);
    assert.equal(slow.kernel.simTick, 12);
    assert.deepEqual(slow.trace, fast.trace);

    const source = structuredClone(log);
    replay.input.startReplay(source);
    (source.samples[0] as { buttons: number }).buttons = 4;
    replay.input.setKey('KeyD', true);
    replay.input.addLookDelta(100, 100);
    replay.kernel.advanceFrame(40);
    replay.kernel.stepTo(12);
    assert.deepEqual(replay.input.readInputLog(), log);
    assert.deepEqual(replay.trace, fast.trace);

    replay.kernel.stepTo(13);
    assert.equal(replay.trace.length, 12);
    assert.deepEqual(replay.input.readInputLog().samples.at(-1), {
      simTick: 13, buttons: 0, look: [], paused: true,
    });
    replay.input.stopReplay();
    replay.input.setKey('KeyS', true);
    replay.kernel.stepTo(14);
    assert.equal(replay.trace.length, 13);
  } finally {
    fast.kernel.dispose();
    slow.kernel.dispose();
    replay.kernel.dispose();
  }
});

test('live Space records one fixed-step edge per press, including a tap between ticks', async () => {
  const live = await fixture();
  const replay = await fixture();
  try {
    live.input.setKey('Space', true);
    live.input.setKey('KeyW', true);
    live.input.setKey('ShiftRight', true);
    live.kernel.stepTo(2);
    live.input.setKey('Space', true);
    live.kernel.stepTo(4);
    live.input.setKey('Space', false);
    live.input.setKey('Space', true);
    live.input.setKey('Space', false);
    live.kernel.stepTo(6);

    const log = live.input.readInputLog();
    assert.deepEqual(log.samples.map(sample => sample.buttons), [81, 65, 65, 65, 81, 65]);
    assert.deepEqual(live.trace.map(row => row[2]), [1, 1, 1, 1, 2, 2]);
    replay.input.startReplay(log);
    replay.kernel.stepTo(6);
    assert.deepEqual(replay.trace, live.trace);
    assert.deepEqual(replay.input.readInputLog(), log);
  } finally {
    live.kernel.dispose();
    replay.kernel.dispose();
  }
});

test('an older v1 replay preserves its originally recorded held Space samples', async () => {
  const { kernel, input, trace } = await fixture();
  try {
    const log: PlayerInputLog = {
      schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
      samples: [1, 2, 3, 4].map(simTick => ({ simTick, buttons: simTick < 4 ? 16 : 0, look: [], paused: false })),
    };
    input.startReplay(log);
    kernel.stepTo(4);
    assert.deepEqual(trace.map(row => row[2]), [1, 2, 3, 3]);
    assert.deepEqual(input.readInputLog(), log);
  } finally {
    kernel.dispose();
  }
});

test('samples both Shift keys independently and replays each held state', async () => {
  const live = await fixture();
  const replay = await fixture();
  try {
    const { input, kernel } = live;
    input.setKey('KeyW', true);
    kernel.stepTo(1);
    assert.equal(input.setKey('ShiftLeft', true), true);
    kernel.stepTo(2);
    assert.equal(input.setKey('ShiftRight', true), true);
    kernel.stepTo(3);
    input.setKey('ShiftLeft', false);
    kernel.stepTo(4);
    input.setKey('ShiftRight', false);
    kernel.stepTo(5);
    const log = input.readInputLog();

    assert.deepEqual(log.samples.map(sample => sample.buttons), [1, 33, 97, 65, 1]);
    let priorZ = 0;
    const steps = live.trace.map(([, z]) => {
      const distance = priorZ - z!;
      priorZ = z!;
      return distance;
    });
    const expected = [1, 0.24, 0.24, 0.24, 1];
    for (const [index, step] of steps.entries()) assert.ok(Math.abs(step - expected[index]!) < 1e-12);

    replay.input.startReplay(log);
    replay.kernel.stepTo(5);
    assert.deepEqual(replay.trace, live.trace);
    assert.deepEqual(replay.input.readInputLog(), log);
  } finally {
    live.kernel.dispose();
    replay.kernel.dispose();
  }
});

test('replays a version 1 trace recorded before the Shift bits existed', async () => {
  const { kernel, input, trace } = await fixture();
  const log: PlayerInputLog = {
    schemaVersion: 1,
    discardedTicks: 0,
    discardedLookEvents: 0,
    samples: [
      { simTick: 1, buttons: 1, look: [], paused: false },
      { simTick: 2, buttons: 20, look: [2, -1], paused: false },
      { simTick: 3, buttons: 0, look: [], paused: true },
    ],
  };

  try {
    input.startReplay(log);
    kernel.stepTo(3);
    assert.deepEqual(trace, [[0, -1, 0, 0, 0], [0, 0, 1, -2, 1]]);
    assert.deepEqual(input.readInputLog(), log);
  } finally {
    kernel.dispose();
  }
});

test('clears pending controls during busy steps and retains the kernel catch-up cap', async () => {
  const { kernel, input, trace } = await fixture();
  try {
    input.setKey('KeyW', true);
    input.addLookDelta(12, 6);
    input.setPaused(true);
    input.setKey('KeyW', true);
    input.addLookDelta(7, 2);
    const frame = kernel.advanceFrame(1000);
    assert.equal(frame.steps, 5);
    assert.equal(frame.droppedSteps, 55);
    assert.equal(kernel.simTick, 5);
    assert.deepEqual(trace, []);
    assert.deepEqual(input.readInputLog().samples, Array.from({ length: 5 }, (_, i) => ({
      simTick: i + 1, buttons: 0, look: [], paused: true,
    })));

    input.setPaused(false);
    input.setKey('Space', true);
    input.addLookDelta(5, 6);
    input.clearLiveInput();
    kernel.stepTo(6);
    assert.deepEqual(trace, [[0, 0, 0, 0, 0]]);
    assert.equal(input.consumeMotionChange(), false);
  } finally {
    kernel.dispose();
  }
});

test('reports input history eviction and excess look events', async () => {
  const { kernel, input } = await fixture();
  try {
    for (let index = 0; index < 65; index++) input.addLookDelta(1, 2);
    kernel.stepTo(1);
    const first = input.readInputLog();
    assert.equal(first.discardedLookEvents, 1);
    assert.equal(first.samples[0]?.look.length, 128);

    kernel.stepTo(4100);
    const window = input.readInputLog();
    assert.equal(window.discardedTicks, 4);
    assert.equal(window.samples.length, 4096);
    assert.equal(window.samples[0]?.simTick, 5);
    assert.equal(window.samples.at(-1)?.simTick, 4100);
  } finally {
    kernel.dispose();
  }
});

test('rejects gaps and malformed samples before switching to replay', async () => {
  const { kernel, input, trace } = await fixture();
  const valid = { simTick: 1, buttons: 0, paused: false, look: [] };
  const header = { schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0 } as const;
  const invalid: PlayerInputLog[] = [
    { ...header, samples: [{ ...valid, simTick: 2 }] },
    { ...header, samples: [{ ...valid, look: [NaN, 0] }] },
    { ...header, samples: [{ ...valid, look: [undefined, 0] as unknown as number[] }] },
    { ...header, samples: [{ ...valid, buttons: 128 }] },
    { ...header, samples: [{ ...valid, paused: true, buttons: 1 }] },
    { ...header, samples: new Array(1) },
  ];

  try {
    input.setKey('KeyW', true);
    for (const log of invalid) assert.throws(() => input.startReplay(log), /Invalid/);
    kernel.stepTo(1);
    assert.deepEqual(trace, [[0, -1, 0, 0, 0]]);
  } finally {
    kernel.dispose();
  }
});
