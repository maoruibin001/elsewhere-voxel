import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FrameMetadata } from '../../contracts/capture.ts';
import type { SceneCaptureFrame } from '../../contracts/services/capture.ts';
import type { WorkerJob, WorkerPool } from '../../contracts/workers.ts';
import { createSceneEncoder } from './scene-frames.ts';
import type { ScenePngPixels } from './scene-png-worker.ts';

const profile = { width: 1280, height: 720 };
const script = new URL('file:///fixture-worker.js');
const frame = (frameId: number, episodeId = 'episode'): FrameMetadata => ({
  candidateId: 'candidate', episodeId, frameId, simTick: frameId * 2, worldRevision: 0, ...profile,
});

function raster(frame: FrameMetadata): SceneCaptureFrame {
  const { width, height } = frame;
  const bytes = new Uint8Array((width * 4 + 16) * (height - 1) + width * 4);
  bytes[0] = frame.frameId;
  return {
    camera: {
      ...frame,
      intrinsics: { fx: 750, fy: 750, cx: width / 2, cy: height / 2 },
      cameraToWorld: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1],
      nearMeters: .1, farMeters: 50,
    },
    rendererFrameId: frame.frameId + 100, graphGeneration: 1, deviceGeneration: 0,
    format: 'bgra8unorm', colorSpace: 'srgb', bytesPerRow: width * 4 + 16,
    bytes,
  };
}

function mockWorker(beforeEncode?: (frame: number) => Promise<void>): WorkerPool {
  return {
    queued: 0,
    async submit<Input, Output>({ payload, transfer }: WorkerJob<Input>) {
      const { width, height, bgra, bytes } = payload as ScenePngPixels;
      assert.equal(bgra, true);
      assert.deepEqual(transfer, [bytes.buffer]);
      const readback = structuredClone(bytes, { transfer: [bytes.buffer] });
      assert.ok(readback.byteLength > 0);
      assert.equal(bytes.byteLength, 0);
      await beforeEncode?.(readback[0]);
      const fakePngHeader = new ArrayBuffer(24);
      const header = new DataView(fakePngHeader);
      header.setUint32(0, 0x89504e47);
      header.setUint32(4, 0x0d0a1a0a);
      header.setUint32(16, width);
      header.setUint32(20, height);
      return fakePngHeader as Output;
    },
  };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test('shares one draw and one worker result across camera and RGB', async () => {
  let submissions = 0;
  let finish: ((sample: SceneCaptureFrame) => void) | undefined;
  const { rgb, camera } = createSceneEncoder(mockWorker(), script).pair({
    sample() {
      submissions++;
      return new Promise(resolve => { finish = resolve; });
    },
  });

  const firstRgb = rgb.capture(frame(0));
  const firstCamera = camera.capture(frame(0));
  assert.equal(submissions, 1);
  finish!(raster(frame(0)));
  const [png, row] = await Promise.all([firstRgb, firstCamera]);
  assert.equal(png?.metadata.encoding, 'png');
  assert.equal(row?.metadata.encoding, 'jsonl');
  const cameraJson = JSON.parse(new TextDecoder().decode(row?.bytes));
  assert.equal(cameraJson.simTick, 0);
  assert.equal(cameraJson.renderer.frameId, 100);
  assert.strictEqual(await rgb.capture(frame(0)), png);
  await assert.rejects(rgb.capture(frame(2)), /next frame/);

  const second = rgb.capture(frame(1));
  assert.equal(submissions, 2);
  finish!(raster(frame(1)));
  assert.equal((await second)?.metadata.simTick, 2);
  assert.strictEqual(await rgb.capture(frame(0)), png);
  await assert.rejects(rgb.capture({ ...frame(0), worldRevision: 1 }), /next frame/);
});

test('allows the next GPU readback while an earlier PNG is pending, then encodes in FIFO order', async () => {
  const draws: number[] = [];
  const work: number[] = [];
  const finish = new Map<number, () => void>();
  const worker = mockWorker(async id => {
    work.push(id);
    await new Promise<void>(resolve => finish.set(id, resolve));
  });
  const { rgb, camera } = createSceneEncoder(worker, script).pair({
    async sample(input) {
      draws.push(input.frameId);
      return raster(input);
    },
  });

  const first = rgb.capture(frame(0));
  await settle();
  assert.deepEqual(work, [0]);
  const second = Promise.all([rgb.capture(frame(1)), camera.capture(frame(1))]);
  const firstCamera = camera.capture(frame(0));
  assert.deepEqual(draws, [0, 1]);
  await settle();
  assert.deepEqual(work, [0], 'the second worker must wait');

  finish.get(0)!();
  assert.equal((await first)?.metadata.frameId, 0);
  assert.equal((await firstCamera)?.metadata.frameId, 0);
  assert.deepEqual(work, [0, 1]);
  finish.get(1)!();
  assert.deepEqual((await second).map(channel => channel?.metadata.simTick), [2, 2]);
});

test('submits both target ticks before either GPU result and validates and encodes in submission order', async () => {
  const draws: number[] = [];
  const work: number[] = [];
  const finish = new Map<number, (sample: SceneCaptureFrame) => void>();
  const { rgb, camera } = createSceneEncoder(mockWorker(async id => { work.push(id); }), script).pair({
    sample(input) {
      draws.push(input.frameId);
      return new Promise(resolve => { finish.set(input.frameId, resolve); });
    },
  });

  const first = Promise.all([rgb.capture(frame(0)), camera.capture(frame(0))]);
  const second = Promise.all([rgb.capture(frame(1)), camera.capture(frame(1))]);
  assert.deepEqual(draws, [0, 1]);
  finish.get(1)!(raster(frame(1)));
  await settle();
  assert.deepEqual(work, []);
  finish.get(0)!(raster(frame(0)));
  const [firstPair, secondPair] = await Promise.all([first, second]);
  assert.deepEqual(work, [0, 1]);
  const rows = [firstPair[1], secondPair[1]].map(row => JSON.parse(new TextDecoder().decode(row?.bytes)));
  assert.deepEqual(rows.map(row => [row.simTick, row.renderer.frameId]), [[0, 100], [2, 101]]);
});

test('rejects a third GPU submission and drains the failed episode before admitting a new one', async () => {
  const draws: number[] = [];
  const finish = new Map<number, (sample: SceneCaptureFrame) => void>();
  const { rgb } = createSceneEncoder(mockWorker(), script).pair({
    sample(input) {
      draws.push(input.frameId);
      return new Promise(resolve => { finish.set(input.frameId, resolve); });
    },
  });

  const first = assert.rejects(rgb.capture(frame(0)), /episode failed/);
  const second = assert.rejects(rgb.capture(frame(1)), /episode failed/);
  await assert.rejects(rgb.capture(frame(2)), /capture queue is full at tick 4/);
  assert.deepEqual(draws, [0, 1]);
  await assert.rejects(rgb.capture(frame(0, 'too-early')), /previous episode/);
  finish.get(1)!(raster(frame(1)));
  finish.get(0)!(raster(frame(0)));
  await Promise.all([first, second]);
  await assert.rejects(rgb.capture(frame(2)), /healthy episode/);
  const next = rgb.capture(frame(0, 'fresh'));
  assert.deepEqual(draws, [0, 1, 0]);
  finish.get(0)!(raster(frame(0, 'fresh')));
  assert.equal((await next)?.metadata.episodeId, 'fresh');
});

test('a later GPU failure rejects immediately and prevents the older pending sample from encoding', async () => {
  const work: number[] = [];
  let finishFirst: ((sample: SceneCaptureFrame) => void) | undefined;
  let failSecond: ((error: Error) => void) | undefined;
  const { rgb } = createSceneEncoder(mockWorker(async id => { work.push(id); }), script).pair({
    sample(input) {
      return new Promise((resolve, reject) => {
        if (input.frameId === 0) finishFirst = resolve;
        else failSecond = reject;
      });
    },
  });

  const first = assert.rejects(rgb.capture(frame(0)), /episode failed/);
  const second = assert.rejects(rgb.capture(frame(1)), /GPU fixture error/);
  failSecond!(new Error('GPU fixture error'));
  await second;
  await assert.rejects(rgb.capture(frame(0, 'too-early')), /previous episode/);
  finishFirst!(raster(frame(0)));
  await first;
  await settle();
  assert.deepEqual(work, []);
});

test('limits the total to two unfinished frames and stops on a PNG failure', async () => {
  const draws: number[] = [];
  const work: number[] = [];
  let rejectWorker: ((reason: Error) => void) | undefined;
  const worker = mockWorker(async id => {
    work.push(id);
    await new Promise<void>((_resolve, reject) => { rejectWorker = reject; });
  });
  const { rgb } = createSceneEncoder(worker, script).pair({
    async sample(input) {
      draws.push(input.frameId);
      return raster(input);
    },
  });

  const first = assert.rejects(rgb.capture(frame(0)), /PNG test failure/);
  await settle();
  const second = assert.rejects(rgb.capture(frame(1)), /episode failed/);
  await settle();
  await assert.rejects(rgb.capture(frame(2)), /capture queue is full at tick 4/);
  assert.deepEqual(draws, [0, 1]);
  rejectWorker!(new Error('PNG test failure'));
  await Promise.all([first, second]);
  assert.deepEqual(work, [0]);
});

test('rejects stale metadata, poisoned episodes, reused receipts, and malformed readbacks', async () => {
  const { rgb, camera } = createSceneEncoder(mockWorker(), script).pair({
    async sample(frame) {
      const sample = raster(frame);
      if (frame.episodeId === 'stale') return { ...sample, camera: { ...sample.camera, simTick: 99 } };
      if (frame.episodeId === 'short') return { ...sample, bytes: Uint8Array.of(1) };
      return { ...sample, rendererFrameId: 900 };
    },
  });

  await assert.rejects(rgb.capture(frame(0, 'stale')), /mismatched simTick/);
  await assert.rejects(camera.capture(frame(0, 'stale')), /mismatched simTick/);
  await assert.rejects(rgb.capture(frame(1, 'stale')), /healthy episode/);
  await assert.rejects(rgb.capture(frame(0, 'short')), /byte length/);
  assert.ok(await rgb.capture(frame(0, 'next')));
  await assert.rejects(camera.capture(frame(1, 'next')), /reused a renderer frame/);
});
