import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FrameMetadata } from '../contracts/capture.ts';
import type { CaptureService, EncodedCaptureChannel } from '../contracts/services/capture.ts';
import { createRgbCameraSession } from './rgb-camera-session.ts';

const options = { candidateId: 'candidate', episodeId: 'episode', width: 1280, height: 720, startTick: 4, frameCount: 2 };
const channel = (name: string, frame: FrameMetadata): EncodedCaptureChannel => ({
  metadata: { ...frame, channel: name, encoding: name === 'rgb' ? 'png' : 'jsonl' }, bytes: Uint8Array.of(1),
});
const microtasksSettled = () => new Promise<void>(resolve => setImmediate(resolve));

test('captures after the start tick and reserves exactly one draw every two fixed ticks', async () => {
  const calls: (readonly [string, FrameMetadata])[] = [];
  const capture: CaptureService = {
    channels: () => ['rgb', 'camera'],
    async capture(name, frame) {
      calls.push([name, frame]);
      return channel(name, frame);
    },
  };
  const session = createRgbCameraSession({ ...options, capture });
  assert.equal(session.advance(4, 2), false);
  assert.equal(session.advance(5, 2), false);
  assert.equal(session.advance(6, 2), true);
  assert.equal(calls.length, 2, 'the source was entered synchronously');
  assert.equal(session.advance(6, 2), false);
  await microtasksSettled();
  assert.equal(session.advance(7, 3), false);
  assert.equal(session.advance(8, 3), true);
  assert.equal(session.advance(30, 3), false, 'a final in-flight frame has no later deadline');
  const result = await session.result;
  assert.deepEqual(calls.map(([name]) => name), ['rgb', 'camera', 'rgb', 'camera']);
  assert.strictEqual(calls[0][1], calls[1][1]);
  assert.strictEqual(calls[2][1], calls[3][1]);
  assert.deepEqual(result.map(({ rgb, camera }) => [
    rgb.metadata.frameId, rgb.metadata.worldRevision, rgb.metadata.simTick, camera.metadata.simTick,
  ]), [[0, 2, 6, 6], [1, 3, 8, 8]]);
});

test('fails a missed tick or a full queue without filling the gap', async () => {
  let calls = 0;
  const capture: CaptureService = {
    channels: () => ['rgb', 'camera'],
    capture() {
      calls++;
      return new Promise(() => {});
    },
  };
  const skipped = createRgbCameraSession({ ...options, startTick: 5, capture });
  const skippedResult = assert.rejects(skipped.result, /Missed RGB and camera capture tick 6/);
  assert.equal(skipped.advance(7, 0), false);
  assert.equal(calls, 0);
  await skippedResult;

  const busy = createRgbCameraSession({ ...options, capture, frameCount: 4 });
  const busyResult = assert.rejects(busy.result, /capture queue is full at tick 10/);
  assert.equal(busy.advance(6, 0), true);
  assert.equal(busy.advance(8, 0), true);
  assert.equal(busy.advance(10, 0), false);
  assert.equal(busy.advance(12, 0), false);
  assert.equal(calls, 4);
  await busyResult;
});

test('holds a complete result until both pending frames settle and returns tick order', async () => {
  const finishes = new Map<string, () => void>();
  const capture: CaptureService = {
    channels: () => ['rgb', 'camera'],
    capture(name, input) {
      return new Promise(resolve => finishes.set(`${input.frameId}-${name}`, () => resolve(channel(name, input))));
    },
  };
  const session = createRgbCameraSession({ ...options, capture });
  let finished = false;
  void session.result.then(() => { finished = true; });
  assert.equal(session.advance(6, 0), true);
  assert.equal(session.advance(8, 0), true);
  finishes.get('1-rgb')!();
  finishes.get('1-camera')!();
  await microtasksSettled();
  assert.equal(finished, false);
  finishes.get('0-camera')!();
  finishes.get('0-rgb')!();
  assert.deepEqual((await session.result).map(pair => pair.rgb.metadata.simTick), [6, 8]);
});

test('reports unavailable channels, explicit cancellation and invalid episode bounds', async () => {
  const capture: CaptureService = {
    channels: () => ['rgb', 'camera'],
    async capture(name, frame) { return name === 'rgb' ? channel(name, frame) : null; },
  };
  assert.throws(() => createRgbCameraSession({ ...options, capture, frameCount: 61 }), /Invalid/);
  assert.throws(() => createRgbCameraSession({ ...options, capture: { ...capture, channels: () => ['rgb'] } }), /unavailable/);
  const unavailable = createRgbCameraSession({ ...options, capture });
  const unavailableResult = assert.rejects(unavailable.result, /readback was unavailable at tick 6/);
  assert.equal(unavailable.advance(6, 0), true);
  await unavailableResult;

  const cancelled = createRgbCameraSession({ ...options, capture });
  const cancelledResult = assert.rejects(cancelled.result, /world transaction started/);
  assert.equal(cancelled.advance(6, 0), true);
  cancelled.cancel('world transaction started');
  assert.equal(cancelled.advance(8, 1), false);
  await cancelledResult;
});
