import { createHash } from 'node:crypto';
import type { FrameMetadata } from '../../src/contracts/capture.ts';
import {
  tickForFrame, validateEpisode, type CaptureEpisode, type CapturedFrame, type PixelChannel,
} from '../../src/capture/internal/episode.ts';
import {
  indexRawFrame, rawFrameFiles, validateRawFrame, type RawEpisodeFrame, type RawEpisodeIdMap,
} from '../../src/capture/raw-episode-format.ts';
import { encodeRawFrameChannels } from './raw-frame-encoder.ts';
import { writeEpisodeWebDataset, type WebDatasetExportOptions } from './webdataset.ts';

interface StreamOptions {
  readonly episode: CaptureEpisode;
  readonly idMap: RawEpisodeIdMap;
  /** Step/replay at the next expected tick only when the iterator is pulled. */
  readonly frames: AsyncIterable<RawEpisodeFrame>;
}

const files = {
  rgb: 'rgb.png', depth: 'depth.png', normal: 'normal.png', instanceId: 'instanceId.png', partId: 'partId.png',
  semanticId: 'semanticId.png', motionVector: 'motionVector.exr',
} as const;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Validate and encode one real draw per pull. No intermediate archive or media directory is written. */
export async function* encodeRawEpisodeFrames({ episode, idMap, frames }: StreamOptions): AsyncGenerator<CapturedFrame> {
  validateEpisode(episode);
  if (episode.tickRateHz !== 60) throw new Error('Raw replay requires the 60 Hz simulation clock');
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error('Raw records require a little-endian host');

  let frameId = 0;
  let previousRevision = 0;
  let previousRendererFrame = 0;
  let deviceGeneration: number | undefined;
  for await (const raw of frames) {
    if (frameId >= episode.frameCount) throw new Error('More raw frames than declared in the episode');
    const { camera, receipt, visible } = raw;
    if (!Number.isSafeInteger(camera.worldRevision) || camera.worldRevision < previousRevision) {
      throw new Error(`Raw frame ${frameId} world revision is invalid or moved backwards`);
    }
    const expected: FrameMetadata = {
      candidateId: episode.candidate.candidateId, episodeId: episode.episodeId, frameId,
      simTick: tickForFrame(episode, frameId), worldRevision: camera.worldRevision,
      width: episode.profile.width, height: episode.profile.height,
    };
    const bytes = [raw.rgb.bytes, raw.depth.bytes, raw.temporal.bytes, visible.bytes,
      new Uint8Array(visible.records.buffer, visible.records.byteOffset, visible.records.byteLength)];
    const index = indexRawFrame(raw);
    validateRawFrame(expected, index, bytes.map(view => view.byteLength));
    if (deviceGeneration !== undefined && (receipt.frameId !== previousRendererFrame + 1 || receipt.deviceGeneration !== deviceGeneration)) {
      throw new Error(`Raw frame ${frameId} is not the next renderer receipt on the same device`);
    }
    const { outputs, covered } = encodeRawFrameChannels(index, bytes, idMap, 'zip');
    const encoded = (channel: PixelChannel): CapturedFrame['channels'][PixelChannel] => ({
      metadata: { ...expected, channel, encoding: channel === 'motionVector' ? 'exr' : 'png' },
      bytes: outputs[files[channel]],
    });
    const channels = {
      rgb: encoded('rgb'), depth: encoded('depth'), normal: encoded('normal'),
      instanceId: encoded('instanceId'), partId: encoded('partId'), semanticId: encoded('semanticId'),
      motionVector: encoded('motionVector'),
    };
    const sourceSha256 = Object.fromEntries(rawFrameFiles.map((name, at) => [name, sha256(bytes[at])])) as
      NonNullable<CapturedFrame['provenance']>['sourceSha256'];
    previousRevision = camera.worldRevision;
    previousRendererFrame = receipt.frameId;
    deviceGeneration = receipt.deviceGeneration;
    frameId++;
    yield { camera, channels, provenance: { renderer: receipt, covered, sourceSha256,
      readbacks: { rgb: index.rgb, depth: index.depth, temporal: index.temporal, visible: index.visible },
    } };
  }
  if (frameId !== episode.frameCount) throw new Error(`Expected ${episode.frameCount} raw frames but received ${frameId}`);
}

/** Formal packaging still requires real replay evidence before the generator is pulled. */
export function writeRawEpisodeWebDataset(options: Omit<WebDatasetExportOptions, 'frames'> & StreamOptions) {
  return writeEpisodeWebDataset({ ...options, frames: encodeRawEpisodeFrames(options) });
}
