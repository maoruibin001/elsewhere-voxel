import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { mat4 } from '@forgeax/engine/math';
import { Camera, type FrameDomainObservation, type FrameReceipt } from '@forgeax/engine/render';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import type { FrameMetadata } from '../contracts/capture.ts';
import { createForgeaxAttachmentCapture } from './forgeax-attachments.ts';

const width = 4;
const height = 2;
const domains = ['final-display', 'feature-texture', 'visible-surface'] as const;
const frame: FrameMetadata = {
  candidateId: 'mock-host', episodeId: 'mock-episode', frameId: 1, simTick: 6, worldRevision: 1, width, height,
};

function pendingRead() {
  let resolve!: () => void;
  const promise = new Promise<void>(ready => { resolve = ready; });
  return { promise, resolve };
}

async function fixture(options: {
  editObservations?: (observations: FrameDomainObservation[]) => void;
  holdReads?: Promise<unknown>;
  holdReady?: Promise<unknown>;
  pendingDraws?: number;
} = {}) {
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const fov = Math.PI / 3;
  const camera = world.spawn(
    { component: Transform, data: { pos: [0, 0, 4] } },
    { component: Camera, data: { fov, aspect: width / height, projection: 0, antialias: 0, near: .1, far: 50 } },
  ).unwrap();
  propagateTransforms(world).unwrap();
  const profile = createForgeaxAttachmentCapture({ width, height });
  const [depthFeature, temporalFeature] = profile.rendererOptions.features;
  const sceneSource = {} as Parameters<typeof profile.bind>[0]['source'];
  const context = { world, frameNumber: 0, views: [] };
  const events: string[] = [];
  const submittedHistoryVersions: number[] = [];
  let lastFrame = 10;
  let pendingDraws = options.pendingDraws ?? 0;
  const capturedBytes = new Map<number, Uint8Array[]>();
  const source = profile.bind({
    world, camera, source: sceneSource, canvas: { width, height },
    prepare: () => { events.push('prepare'); },
    renderer: {
      requestObservation(requested) {
        assert.deepEqual(requested, domains);
        assert.ok(profile.rendererOptions.features.every(feature => feature.extract(context).unwrap() === false));
        events.push('arm');
        return { ok: true, value: undefined };
      },
      draw(input) {
        assert.ok('source' in input && input.source === sceneSource);
        assert.equal(input.camera?.entityKey, camera);
        assert.equal(input.sampleTimeSeconds, .1);
        assert.ok(profile.rendererOptions.features.every(feature => feature.extract(context).unwrap() === true));
        events.push('draw');
        submittedHistoryVersions.push(world.get(camera, Camera).unwrap().historyVersion);
        const pending = pendingDraws > 0;
        if (pending) pendingDraws--;
        const projectionMatrix = mat4.create();
        projectionMatrix[0] = 1 / (width / height * Math.tan(fov / 2));
        projectionMatrix[5] = 1 / Math.tan(fov / 2);
        projectionMatrix[10] = 0;
        projectionMatrix[11] = -1;
        projectionMatrix[14] = .1;
        projectionMatrix[15] = 0;
        const viewMatrix = mat4.identity(mat4.create());
        viewMatrix[14] = -4;
        const receipt: FrameReceipt = {
          frameId: ++lastFrame, deviceGeneration: 3, graphGeneration: 4, backendId: 'webgpu',
          presentation: pending ? 'pending' : 'ready', observationDomains: pending ? [] : domains,
          barrelDistortion: {
            width, height, aspect: width / height, strength: 0, centerX: .5, centerY: .5, radiusSquared: 1,
            camera: { projection: 'perspective', viewMatrix, projectionMatrix, far: 50 },
          },
          completed: Promise.resolve({ ok: true, value: undefined }),
        };
        return { ok: true, value: receipt };
      },
      async observe(receipt, request) {
        assert.deepEqual(request.include, domains);
        assert.ok(profile.rendererOptions.features.every(feature => feature.extract(context).unwrap() === false));
        events.push('observe');
        await options.holdReads;
        await options.holdReady;
        const attachment = (format: FrameDomainObservation['metadata']['format'], readbackIdentity: number) => ({
          metadata: {
            format, readbackIdentity, backendId: 'webgpu' as const, frameId: receipt.frameId, deviceGeneration: 3,
            graphGeneration: 4, textureIdentity: readbackIdentity, width, height, bytesPerRow: 256,
            footprint: { resourceCount: 1, bindGroupCount: 0 },
          },
          bytes: new Uint8Array(height * 256),
        });
        const observations: FrameDomainObservation[] = [
          { ...attachment('bgra8unorm', 5), domain: 'final-display', colorSpace: 'srgb' },
          { ...attachment('r32float', 6), domain: 'feature-texture', featureIdentity: depthFeature.identity,
            name: 'standard-depth-readback', targetName: 'standard-depth-readback' },
          { ...attachment('rgba16float', 7), domain: 'feature-texture', featureIdentity: temporalFeature.identity,
            name: 'standard-temporal-readback', targetName: 'standard-temporal-readback' },
          { ...attachment('rgba32uint', 8), domain: 'visible-surface', records: new Uint32Array(16) },
        ];
        options.editObservations?.(observations);
        capturedBytes.set(receipt.frameId, observations.map(item => item.bytes));
        return { ok: true, value: { frameId: receipt.frameId, deviceGeneration: 3, include: domains, observations } };
      },
    },
  });
  return { profile, source, events, capturedBytes, submittedHistoryVersions };
}

test('host arms two copies only for its own single draw and returns untouched receipt-bound bytes', async () => {
  const { profile, source, events, capturedBytes } = await fixture();
  assert.equal(profile.rendererOptions.standardProfile.visibleSurface, true);
  assert.equal(profile.rendererOptions.featureTextureReadbackBudgetBytes, 2 * height * (256 + 256));
  const sample = await source.sample(frame);
  assert.deepEqual(events, ['prepare', 'arm', 'draw', 'observe']);
  assert.deepEqual(sample.receipt, { frameId: 11, deviceGeneration: 3, graphGeneration: 4 });
  assert.equal(sample.camera.frameId, frame.frameId);
  assert.equal(sample.camera.cameraToWorld[14], 4);
  assert.equal(sample.projectionMatrix[11], -1);
  assert.equal(sample.bytes, sample.rgb.bytes);
  [sample.rgb, sample.depth, sample.temporal, sample.visible].forEach((item, index) => {
    assert.equal(item.bytes.buffer, capturedBytes.get(11)?.[index].buffer);
  });
  assert.equal(sample.depth.metadata.format, 'r32float');
  assert.equal(sample.depth.metadata.bytesPerRow, 256);
  assert.equal(sample.visible.records.length, 16);
});

test('host rejects same-format bytes from an older graph and duplicate buffer ownership', async () => {
  const stale = await fixture({ editObservations(observations) {
    const depth = observations[1];
    observations[1] = { ...depth, metadata: { ...depth.metadata, graphGeneration: 3 } };
  } });
  await assert.rejects(stale.source.sample(frame), /Depth.*ready WebGPU receipt/);
  const aliased = await fixture({ editObservations(observations) {
    observations[1] = { ...observations[1], bytes: observations[0].bytes };
  } });
  await assert.rejects(aliased.source.sample(frame), /independent transferable ownership/);
});

test('host bounds reads to two outstanding receipts and returns their independent observations', async () => {
  const { promise, resolve } = pendingRead();
  const { source } = await fixture({ holdReads: promise });
  const first = source.sample(frame);
  const second = source.sample({ ...frame, frameId: 2 });
  await assert.rejects(source.sample({ ...frame, frameId: 3 }), /two unfinished frames/);
  resolve();
  const [left, right] = await Promise.all([first, second]);
  assert.equal(left.receipt.frameId + 1, right.receipt.frameId);
  assert.notEqual(left.rgb.bytes.buffer, right.rgb.bytes.buffer);
});

test('host warmup timeout does not reopen occupied GPU slots until the pending read settles', async () => {
  const { promise, resolve } = pendingRead();
  const { source, events } = await fixture({ holdReady: promise });
  const keepAlive = setTimeout(() => resolve(), 1000);
  try {
    await assert.rejects(source.warmup(frame, { timeoutMs: 10 }), /warmup did not produce/);
    await assert.rejects(source.sample(frame), /two unfinished frames/);
    resolve();
    await new Promise<void>(resumed => setImmediate(resumed));
    assert.equal((await source.sample(frame)).receipt.frameId, 12);
    assert.deepEqual(events, ['prepare', 'arm', 'draw', 'observe', 'prepare', 'arm', 'draw', 'observe']);
  } finally {
    clearTimeout(keepAlive);
  }
});

test('normal warmup keeps camera history and explicit pre-roll declares one ready draw with a new version', async () => {
  const { source, events, submittedHistoryVersions } = await fixture({ pendingDraws: 1 });
  const warmup = await source.warmup(frame);
  assert.deepEqual(submittedHistoryVersions, [0, 0]);
  assert.equal(warmup.historyVersion, 0);
  assert.equal(warmup.receipt.frameId, 12);
  const preRoll = await source.warmup(frame, { historyVersion: 1 });
  assert.deepEqual(submittedHistoryVersions, [0, 0, 1]);
  assert.deepEqual(preRoll.receipt, { frameId: 13, deviceGeneration: 3, graphGeneration: 4 });
  assert.equal(preRoll.historyVersion, 1);
  assert.equal(preRoll.camera.simTick, frame.simTick);
  assert.deepEqual(preRoll.camera.cameraToWorld, warmup.camera.cameraToWorld);
  await assert.rejects(source.warmup(frame, { historyVersion: 1 }), /new camera history version/);
  await assert.rejects(source.warmup(frame, { historyVersion: 2 ** 32 }), /must be a uint32/);
  assert.equal(events.filter(event => event === 'draw').length, 3);
  const firstFrame = await source.sample(frame);
  assert.equal(firstFrame.receipt.frameId, preRoll.receipt.frameId + 1);
  assert.deepEqual(submittedHistoryVersions, [0, 0, 1, 1]);
});

test('explicit pre-roll fails a pending render instead of resubmitting a different history frame', async () => {
  const { source, events, submittedHistoryVersions } = await fixture({ pendingDraws: 1 });
  await assert.rejects(source.warmup(frame, { historyVersion: 1 }), /not a ready WebGPU submission/);
  assert.deepEqual(events, ['prepare', 'arm', 'draw']);
  assert.deepEqual(submittedHistoryVersions, [1]);
});
