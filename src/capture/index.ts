import type { ModuleDef } from '../contracts/kernel.ts';
import { CaptureChannels, CaptureService } from '../contracts/services/capture.ts';

const frameFields = ['candidateId', 'episodeId', 'frameId', 'simTick', 'worldRevision', 'width', 'height'] as const;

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
        for (const field of frameFields) {
          if (result.metadata[field] !== frame[field]) {
            throw new Error(`Capture channel ${channel}: mismatched ${field}`);
          }
        }
        return result;
      },
    });
  },
};
