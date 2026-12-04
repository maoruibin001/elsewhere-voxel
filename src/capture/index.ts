import type { ModuleDef } from '../contracts/kernel.ts';
import {
  CaptureChannels,
  CaptureService,
  LiveEightChannelCaptureService,
  SceneCaptureEncoder,
} from '../contracts/services/capture.ts';
import { frameMismatch } from './internal/frame-identity.ts';
import { openLiveEightChannelSession } from './internal/live-eight-channel-session.ts';
import { createSceneEncoder } from './internal/scene-frames.ts';

export const module: ModuleDef = {
  id: 'capture',
  provides: [CaptureService, SceneCaptureEncoder, LiveEightChannelCaptureService],
  deterministic: true,

  install(ctx) {
    const registry = ctx.registry(CaptureChannels);

    ctx.provide(SceneCaptureEncoder, {
      pair(source) {
        const script = new URL('./internal/scene-png-worker.js', typeof location !== 'undefined' ? new URL('/src/capture/index.js', location.href) : import.meta.url);
        return createSceneEncoder(ctx.workers, script).pair(source);
      },
    });

    ctx.provide(LiveEightChannelCaptureService, {
      openSession(options) {
        return openLiveEightChannelSession(options);
      },
    });

    ctx.provide(CaptureService, {
      channels() { return registry.list().map(([channel]) => channel); },

      async capture(channel, frame) {
        const source = registry.get(channel);
        if (!source) return null;
        const result = await source.capture(frame);
        if (!result) return null;

        if (result.metadata.channel !== channel || result.bytes.byteLength === 0) {
          throw new Error(`Invalid capture result for channel ${channel}`);
        }
        const mismatch = frameMismatch(frame, result.metadata);
        if (mismatch) throw new Error(`Capture channel ${channel}: mismatched ${mismatch}`);
        return result;
      },
    });
  },
};
