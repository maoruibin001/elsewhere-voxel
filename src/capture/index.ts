import type { ModuleDef } from '../contracts/kernel.ts';
import { CaptureChannels, CaptureService } from '../contracts/services/capture.ts';
import { frameMismatch } from './internal/frame-identity.ts';

export const module: ModuleDef = {
  id: 'capture',
  provides: [CaptureService],
  deterministic: true,

  install(ctx) {
    const registry = ctx.registry(CaptureChannels);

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
