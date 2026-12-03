import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyAndReplayFireWeatherCompanion } from './replay-fire-weather.ts';
import { createFastLiveEightChannelPipeline } from '../../src/capture/fast-live-pipeline.ts';

test('I-04 replay orchestrator preserves initial fire age across pre-roll and applies checkpoint restores', () => {
  const res = verifyAndReplayFireWeatherCompanion(
    {
      schemaVersion: 1,
      candidateId: 'cand-i04',
      engineSha: 'aca315b7e93a',
      worldId: 'prairie',
      slot: 'prairie',
      sessionEpoch: 1,
      worldLogSha256: 'b'.repeat(64),
      seed: 0,
      firstTick: 100, // 99 ticks of pre-roll must NOT inflate initialArchive ageTicks!
      lastTick: 104,
      initialArchive: { schemaVersion: 1, worldRevision: 1, localTick: 10, ages: [{ id: 'f1', ageTicks: 5 }] },
      restores: [{
        sequence: 1,
        kind: 'undo-restore',
        requestId: 'undo-1',
        worldRevision: 2,
        admitTick: 102,
        archive: { schemaVersion: 1, worldRevision: 2, localTick: 2, ages: [{ id: 'f1', ageTicks: 1 }] },
      }],
      surfaceRoster: [{ kind: 'fire-source', sourceId: 'f1', instanceId: 77, partId: 88, semanticId: 14 }],
      prepareReceipts: [
        { frameId: 10, simTick: 100, worldRevision: 1, bindingCount: 1, sampled: false },
        { frameId: 11, simTick: 102, worldRevision: 2, bindingCount: 1, sampled: true },
      ],
      waterCompanionSha256: null,
    },
    { expectedSlot: 'prairie', expectedWorldLogSha256: 'b'.repeat(64), visibleInstanceIds: new Set([77]) },
  );

  assert.equal(res.ok, true);
  assert.equal(res.timeline?.[0]?.ages.f1, 6); // 5 + 1 at tick 100 (zero pre-roll drift!)
  assert.equal(res.timeline?.[2]?.ages.f1, 1); // replaced at admitTick 102
  assert.deepEqual(res.sampledFrameIds, [11]);
});

test('P1 live 8-channel pipeline sustains >> 30 FPS on 1280x720 payloads and stops cleanly on missed tick', () => {
  const width = 1280;
  const height = 720;
  const pixels = width * height;
  const sampleFrame = {
    rgbRgba8: new Uint8Array(pixels * 4),
    depthMm16: new Uint16Array(pixels),
    normalRgb8: new Uint8Array(pixels * 3),
    instanceId32: new Uint32Array(pixels),
    partId32: new Uint32Array(pixels),
    semanticId8: new Uint8Array(pixels),
    motionRg16f: new Uint16Array(pixels * 2),
    cameraJson: '{"fov":60,"pos":[0,1.7,6.5]}',
  };

  const pipeline = createFastLiveEightChannelPipeline({ width, height, ringCapacity: 4, expectedTickStride: 2 });
  const totalFrames = 30;
  const t0 = performance.now();
  for (let i = 0; i < totalFrames; i++) {
    const ok = pipeline.ingestFrame({ ...sampleFrame, frameIndex: i, simTick: 2 + i * 2, width, height });
    assert.equal(ok, true);
  }
  const elapsedMs = performance.now() - t0;
  const effectiveFps = (totalFrames * 1000) / Math.max(1, elapsedMs);
  assert.ok(effectiveFps >= 30, `Expected >= 30 FPS, measured ${effectiveFps.toFixed(1)} FPS`);

  // Inject missed tick -> must stop immediately without inventing draws
  assert.equal(pipeline.ingestFrame({ ...sampleFrame, frameIndex: 30, simTick: 999, width, height }), false);
  assert.equal(pipeline.stats().stoppedReason, 'missed-tick');
});
