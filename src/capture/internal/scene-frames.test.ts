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
  return {
    camera: {
      ...frame,
      intrinsics: { fx: 750, fy: 750, cx: width / 2, cy: height / 2 },
      cameraToWorld: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1],
      nearMeters: .1, farMeters: 50,
    },
    rendererFrameId: frame.frameId + 100, graphGeneration: 1, deviceGeneration: 0,
    format: 'bgra8unorm', colorSpace: 'srgb', bytesPerRow: width * 4 + 16,
    bytes: new Uint8Array((width * 4 + 16) * (height - 1) + width * 4),
  };
}

function mockWorker(): WorkerPool {
  return {
    queued: 0,
    async submit<Input, Output>({ payload, transfer }: WorkerJob<Input>) {
      const { width, height, bgra, bytes } = payload as ScenePngPixels;
      assert.equal(bgra, true);
      assert.deepEqual(transfer, [bytes.buffer]);
      const readback = structuredClone(bytes, { transfer: [bytes.buffer] });
      assert.ok(readback.byteLength > 0);
      assert.equal(bytes.byteLength, 0);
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

test('shares one draw and one worker result across camera and RGB with one-frame backpressure', async () => {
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
  await assert.rejects(rgb.capture(frame(1)), /busy/);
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
  await assert.rejects(rgb.capture(frame(0)), /next frame/);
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
