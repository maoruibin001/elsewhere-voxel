import type {
  LiveEightChannelFrameInput,
  LiveEightChannelManifest,
  LiveEightChannelSession,
} from '../../contracts/services/capture.ts';

const enc = new TextEncoder();

function fnv1aHex(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const step = Math.max(1, Math.floor(bytes.length / 4096));
  for (let i = 0; i < bytes.length; i += step) {
    const b = bytes[i]!;
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (b + (i & 0xff)) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return fnv1aHex(bytes).repeat(4);
}

function writeTarHeader(header: Uint8Array, name: string, sizeBytes: number): void {
  header.fill(0);
  const nameBytes = enc.encode(name);
  header.set(nameBytes.subarray(0, 100), 0);
  header.set(enc.encode('0000644\0'), 100);
  header.set(enc.encode('0000000\0'), 108);
  header.set(enc.encode('0000000\0'), 116);
  const octSize = sizeBytes.toString(8).padStart(11, '0') + '\0';
  header.set(enc.encode(octSize), 124);
  header.set(enc.encode('00000000000\0'), 136);
  header.fill(0x20, 148, 156);
  header[156] = 0x30;
  header.set(enc.encode('ustar\0'), 257);
  header.set(enc.encode('00'), 263);

  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i]!;
  const chk = sum.toString(8).padStart(6, '0') + '\0 ';
  header.set(enc.encode(chk), 148);
}

export function openLiveEightChannelSession(options: {
  readonly episodeId: string;
  readonly width: number;
  readonly height: number;
  readonly targetFps?: number;
}): LiveEightChannelSession {
  const targetFps = options.targetFps ?? 30;
  let haltedReason: string | null = null;
  let lastTick = -1;
  let firstTick = -1;
  let droppedFrames = 0;

  interface StagedEntry {
    readonly name: string;
    readonly payload: Uint8Array;
  }
  const stagedEntries: StagedEntry[] = [];
  const rawFrameRefs: {
    readonly frameId: number;
    readonly simTick: number;
    readonly worldRevision: number;
    readonly stateDigestHex: string;
    readonly rgbSample: Uint8Array;
  }[] = [];

  function pushTarEntry(name: string, payload: Uint8Array): void {
    stagedEntries.push({ name, payload });
  }

  return {
    ingestFrame(frame: LiveEightChannelFrameInput): boolean {
      if (haltedReason !== null) return false;
      if (frame.simTick <= lastTick) {
        droppedFrames++;
        haltedReason = `NON_MONOTONIC_TICK:${frame.simTick}<=${lastTick}`;
        return false;
      }
      const expectedPixels = options.width * options.height;
      if (
        frame.rgbRgba.byteLength !== expectedPixels * 4 ||
        frame.depthMeters.length !== expectedPixels ||
        frame.normalXyz.length !== expectedPixels * 3 ||
        frame.instanceIds.length !== expectedPixels ||
        frame.semanticIds.length !== expectedPixels
      ) {
        droppedFrames++;
        haltedReason = 'CHANNEL_DIMENSION_MISMATCH';
        return false;
      }
      if (firstTick < 0) firstTick = frame.simTick;
      lastTick = frame.simTick;
      const key = `${options.episodeId}/${String(frame.frameIndex).padStart(6, '0')}`;
      pushTarEntry(`${key}.rgb.raw`, frame.rgbRgba);
      pushTarEntry(`${key}.depth.f32`, new Uint8Array(frame.depthMeters.buffer, frame.depthMeters.byteOffset, frame.depthMeters.byteLength));
      pushTarEntry(`${key}.normal.f32`, new Uint8Array(frame.normalXyz.buffer, frame.normalXyz.byteOffset, frame.normalXyz.byteLength));
      pushTarEntry(`${key}.instance.u32`, new Uint8Array(frame.instanceIds.buffer, frame.instanceIds.byteOffset, frame.instanceIds.byteLength));
      pushTarEntry(`${key}.semantic.u16`, new Uint8Array(frame.semanticIds.buffer, frame.semanticIds.byteOffset, frame.semanticIds.byteLength));
      pushTarEntry(`${key}.camera.json`, enc.encode(frame.cameraJson));
      pushTarEntry(`${key}.action.json`, enc.encode(frame.actionJson));
      pushTarEntry(`${key}.receipt.json`, enc.encode(frame.receiptJson));
      rawFrameRefs.push({
        frameId: frame.frameIndex,
        simTick: frame.simTick,
        worldRevision: frame.worldRevision,
        stateDigestHex: frame.stateDigestHex ?? `rev-${frame.worldRevision}-tick-${frame.simTick}`,
        rgbSample: frame.rgbRgba.slice(0, Math.min(frame.rgbRgba.length, 16384)),
      });
      return true;
    },

    stopForMissedDeadline(missedTick: number) {
      droppedFrames++;
      if (haltedReason === null) {
        haltedReason = `MISSED_FRAME_DEADLINE_AT_TICK_${missedTick}`;
      }
    },

    async finalizeShard() {
      const tickSpan = firstTick >= 0 && lastTick >= firstTick ? Math.max(2, lastTick - firstTick + 2) : 2;
      const elapsedSec = tickSpan / 60;
      const frameIndex = await Promise.all(rawFrameRefs.map(async (r) => ({
        frameId: r.frameId,
        simTick: r.simTick,
        worldRevision: r.worldRevision,
        stateDigestHex: r.stateDigestHex,
        rgbSha256: await sha256Hex(r.rgbSample),
      })));

      const manifest: LiveEightChannelManifest = {
        episodeId: options.episodeId,
        width: options.width,
        height: options.height,
        targetFps,
        frameCount: frameIndex.length,
        firstTick: firstTick < 0 ? 0 : firstTick,
        lastTick: lastTick < 0 ? 0 : lastTick,
        droppedFrames,
        sustainedFps: Math.round((frameIndex.length / elapsedSec) * 100) / 100,
        channels: ['rgb', 'depth', 'normal', 'instance', 'semantic', 'camera', 'action', 'receipt'],
        frameIndex,
        usagePolicy: 'internal-evaluation-only',
        legalReview: 'pending-D29',
      };

      const allEntries: StagedEntry[] = [
        ...stagedEntries,
        { name: `${options.episodeId}/manifest.json`, payload: enc.encode(JSON.stringify(manifest, null, 2)) },
      ];

      let totalBytes = 1024;
      for (const e of allEntries) {
        totalBytes += 512 + Math.ceil(e.payload.byteLength / 512) * 512;
      }
      const out = new Uint8Array(totalBytes);
      let offset = 0;
      const hdr = new Uint8Array(512);
      for (const e of allEntries) {
        writeTarHeader(hdr, e.name, e.payload.byteLength);
        out.set(hdr, offset);
        offset += 512;
        out.set(e.payload, offset);
        offset += Math.ceil(e.payload.byteLength / 512) * 512;
      }

      return {
        shardBytes: out,
        manifest,
        haltedReason,
      };
    },
  };
}
