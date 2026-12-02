import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FrameMetadata } from '../contracts/capture.ts';
import { CaptureChannels, CaptureService } from '../contracts/services/capture.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

test('capture service finds extensions and rejects incomplete or misaligned output', async () => {
  const frame: FrameMetadata = {
    candidateId: 'fixture-candidate', episodeId: 'fixture-episode', frameId: 1,
    simTick: 2, worldRevision: 3, width: 1280, height: 720,
  };
  const host = await bootstrap([{
    id: 'rgb-extension',
    requires: [CaptureService],
    install(ctx) {
      for (const channel of ['rgb', 'albedo']) {
        ctx.extend(CaptureChannels, channel, {
          async capture(input) {
            return { metadata: { ...input, channel, encoding: 'png' }, bytes: Uint8Array.of(1) };
          },
        });
      }
      ctx.extend(CaptureChannels, 'absent', { async capture() { return null; } });
      ctx.extend(CaptureChannels, 'bad-tick', {
        async capture(input) {
          return { metadata: { ...input, channel: 'bad-tick', encoding: 'png', simTick: input.simTick + 1 },
            bytes: Uint8Array.of(1) };
        },
      });
      ctx.extend(CaptureChannels, 'empty', {
        async capture(input) {
          return { metadata: { ...input, channel: 'empty', encoding: 'png' }, bytes: new Uint8Array(0) };
        },
      });
    },
  }, module]);

  try {
    const capture = host.read(CaptureService);
    assert.deepEqual(capture.channels(), ['absent', 'albedo', 'bad-tick', 'empty', 'rgb']);
    const result = await capture.capture('albedo', frame);
    assert.deepEqual(result, { metadata: { ...frame, channel: 'albedo', encoding: 'png' }, bytes: Uint8Array.of(1) });
    assert.equal(await capture.capture('missing', frame), null);
    assert.equal(await capture.capture('absent', frame), null);
    await assert.rejects(capture.capture('bad-tick', frame), /mismatched simTick/);
    await assert.rejects(capture.capture('empty', frame), /Invalid capture result/);
  } finally {
    host.dispose();
  }
});
