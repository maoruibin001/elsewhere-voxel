import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comparePlayerStateTraces, createPlayerStateTrace, type PlayerKinematicState } from './internal/state-trace.ts';

function state(x = 0, grounded = true): PlayerKinematicState {
  return {
    x, y: 0.54, z: 3, rotationX: 0, rotationY: 0, rotationZ: 0, rotationW: 1,
    verticalSpeed: 0, yaw: 0, pitch: 0, grounded,
  };
}

function trace(firstTick: number, states: readonly PlayerKinematicState[]): Blob {
  const recorder = createPlayerStateTrace(firstTick, firstTick + states.length - 1);
  for (const [index, sample] of states.entries()) recorder.append(firstTick + index, sample);
  return recorder.finish();
}

test('preserves all finite values including signed zero and captures the initial tick', async () => {
  const sample = state(-0);
  sample.yaw = Number.MIN_VALUE;
  sample.pitch = -Number.MAX_VALUE;
  const recorder = createPlayerStateTrace(0, 1);
  recorder.append(0, sample);
  sample.x = 0;
  sample.grounded = false;
  recorder.append(1, sample);
  const actual = recorder.finish();

  const original = { ...sample, x: -0, grounded: true };
  const expected = trace(0, [original, sample]);
  const actualBytes = await actual.arrayBuffer();
  assert.equal(new DataView(actualBytes).getBigUint64(24, true), 0x8000000000000000n);
  assert.deepEqual(new Uint8Array(actualBytes), new Uint8Array(await expected.arrayBuffer()));
  assert.deepEqual(await comparePlayerStateTraces(expected, actual), { equal: true, comparedTicks: 2 });
  const unsigned = trace(0, [{ ...original, x: 0 }, sample]);
  assert.deepEqual(await comparePlayerStateTraces(expected, unsigned), {
    equal: false, divergence: { simTick: 0, field: 'x', expected: -0, actual: 0 },
  });
  assert.throws(() => recorder.append(2, sample), /already finished/);
  assert.throws(() => recorder.finish(), /already finished/);
});

test('rejects missing, duplicate and out-of-range ticks and invalid host values', () => {
  assert.throws(() => createPlayerStateTrace(-1, 1), /tick range/);
  assert.throws(() => createPlayerStateTrace(2, 1), /tick range/);
  assert.throws(() => createPlayerStateTrace(0, 36_001), /tick range/);
  const recorder = createPlayerStateTrace(11, 12);
  const sample = state();
  assert.throws(() => recorder.append(12, sample), /missing, repeated/);
  assert.throws(() => recorder.finish(), /incomplete/);
  recorder.append(11, sample);
  assert.throws(() => recorder.append(11, sample), /missing, repeated/);
  for (const yaw of [NaN, Infinity, -Infinity]) {
    assert.throws(() => recorder.append(12, { ...sample, yaw }), /finite/);
  }
  assert.throws(() => recorder.append(12, { ...sample, grounded: 1 as unknown as boolean }), /boolean/);
  recorder.append(12, sample);
  assert.throws(() => recorder.append(13, sample), /outside the range/);
  assert.ok(recorder.finish().size > 0);
});

test('reports the earliest different component before checking a missing tail', async () => {
  const expected = trace(5, [state(), state(0, false), state()]);
  const changed = trace(5, [state(), state()]);
  assert.deepEqual(await comparePlayerStateTraces(expected, changed), {
    equal: false, divergence: { simTick: 6, field: 'grounded', expected: false, actual: true },
  });
  const shorter = trace(5, [state(), state(0, false)]);
  assert.deepEqual(await comparePlayerStateTraces(expected, shorter), {
    equal: false, divergence: { simTick: 7, field: 'endTick', expected: 7, actual: 6 },
  });
  assert.deepEqual(await comparePlayerStateTraces(expected, trace(6, [state()])), {
    equal: false, divergence: { simTick: 5, field: 'firstTick', expected: 5, actual: 6 },
  });
});

test('writes and compares a full 36,000-step trace with one base tick', async () => {
  const recorder = createPlayerStateTrace(0, 36_000);
  const sample = state();
  for (let tick = 0; tick <= 36_000; tick++) {
    sample.verticalSpeed = tick % 10 === 0 ? -0 : tick / -60;
    recorder.append(tick, sample);
  }
  const blob = recorder.finish();
  assert.equal(blob.size, 2_916_105);
  assert.deepEqual(await comparePlayerStateTraces(blob, blob), { equal: true, comparedTicks: 36_001 });
});

test('validates the entire binary archive before comparing it', async () => {
  const good = trace(0, [state(), state()]);
  await assert.rejects(comparePlayerStateTraces(good, good.slice(0, -1)), /length differs/);
  await assert.rejects(comparePlayerStateTraces(good, new Blob([good, new Uint8Array(1)])), /length differs/);
  const bytes = await good.arrayBuffer();
  const data = new DataView(bytes);
  data.setUint16(4, 2, true);
  await assert.rejects(comparePlayerStateTraces(good, new Blob([bytes])), /header/);
  data.setUint16(4, 1, true);
  data.setUint8(good.size - 1, 2);
  await assert.rejects(comparePlayerStateTraces(good, new Blob([bytes])), /grounded flag/);
  data.setUint8(good.size - 1, 0);
  data.setFloat64(24 + 81, -Infinity, true);
  await assert.rejects(comparePlayerStateTraces(good, new Blob([bytes])), /nonfinite scalar/);
});
