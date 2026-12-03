import type {
  CameraMetadata, CandidateManifest, CaptureChannelId, FrameChannelMetadata, FrameMetadata, JsonObject, TickHash,
} from '../../contracts/index.ts';
import type { RawCaptureReceipt, RawFrameIndex, RawMaterialPreparationReceipt, RawStructurePreparationReceipt, rawFrameFiles } from '../raw-episode-format.ts';

export const pixelChannels = [
  'rgb', 'depth', 'normal', 'instanceId', 'partId', 'semanticId', 'motionVector',
] as const satisfies readonly CaptureChannelId[];
export type PixelChannel = (typeof pixelChannels)[number];

interface EncodedChannel {
  readonly metadata: FrameChannelMetadata;
  readonly bytes: Uint8Array;
}

export interface CapturedFrame {
  readonly camera: CameraMetadata;
  readonly channels: Readonly<Record<PixelChannel, EncodedChannel>>;
  readonly provenance?: {
    readonly renderer: RawCaptureReceipt;
    readonly readbacks: Pick<RawFrameIndex, 'rgb' | 'depth' | 'temporal' | 'visible'>;
    readonly sourceSha256: Readonly<Record<typeof rawFrameFiles[number], string>>;
    readonly covered: number;
    readonly structurePreparationFrames?: readonly RawStructurePreparationReceipt[];
    readonly materialPreparationFrames?: readonly RawMaterialPreparationReceipt[];
  };
}

export type CapturePlanningRecord = {
  readonly requestId: string;
  readonly provider: 'codex';
  readonly model: string;
  readonly route: string;
  readonly prompt: string;
  readonly output: string;
} & ({ readonly source?: never; readonly simTick?: never } |
  { readonly source: 'player-teleport'; readonly simTick: number });

export interface CaptureEpisode {
  readonly episodeId: string;
  readonly candidate: CandidateManifest;
  readonly platformClass: string;
  readonly source: 'game' | 'synthetic-fixture';
  readonly kind: 'play' | 'procedural';
  readonly result: 'success' | 'clarified' | 'rejected' | 'failed';
  readonly instructionCategory: string;
  readonly scene: JsonObject;
  readonly seed: number;
  readonly profile: {
    readonly width: 1280 | 1920;
    readonly height: 720 | 1080;
    readonly fps: 30;
  };
  readonly tickRateHz: number;
  readonly firstTick: number;
  readonly frameCount: number;
  readonly planning: readonly CapturePlanningRecord[];
}

export interface FrameDigest extends FrameMetadata {
  readonly channelSha256: Readonly<Partial<Record<CaptureChannelId, string>>>;
}

export const digestPattern = /^[a-f0-9]{64}$/;

export function validateEpisode(episode: CaptureEpisode): void {
  const { candidate, profile, firstTick, tickRateHz, frameCount, seed } = episode;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(episode.episodeId)) {
    throw new Error('Episode ID must be 1–48 archive-safe characters');
  }
  if (![candidate.candidateId, episode.platformClass, candidate.browserBackend, candidate.cliIdentity]
    .every((value) => value.trim().length > 0)) {
    throw new Error('Candidate, platform, CLI and backend identities are required');
  }
  const commits = [candidate.gameSha, candidate.engineSha, candidate.modelingGitlink];
  const digests = [candidate.lockDigest, candidate.sdkDigest,
    ...Object.values(candidate.wasmDigests), ...Object.values(candidate.packDigests)];
  if (!commits.every((sha) => /^[a-f0-9]{40}$/.test(sha)) || !digests.every((sha) => digestPattern.test(sha))) {
    throw new Error('Candidate commit or content digest is invalid');
  }
  const knownResolution = (profile.width === 1280 && profile.height === 720) ||
    (profile.width === 1920 && profile.height === 1080);
  if (!knownResolution || profile.fps !== 30) throw new Error('Expected 720p30 or 1080p30 profile');
  if (!Number.isSafeInteger(firstTick) || firstTick < 0 || !Number.isSafeInteger(tickRateHz) ||
      tickRateHz < profile.fps || !Number.isSafeInteger(frameCount) || frameCount < 1 ||
      !Number.isSafeInteger(tickRateHz * (frameCount - 1)) ||
      !Number.isSafeInteger(tickForFrame(episode, frameCount - 1))) {
    throw new Error('Invalid frame count or simulation clock');
  }
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Invalid replay seed');
  for (const plan of episode.planning) {
    if (plan.provider !== 'codex' || ![plan.requestId, plan.model, plan.route, plan.prompt]
      .every((value) => value.trim().length > 0) || typeof plan.output !== 'string') {
      throw new Error('Each planned request needs its actual Codex route, model, prompt and output record');
    }
    if ((plan.source !== undefined || plan.simTick !== undefined) &&
        (plan.source !== 'player-teleport' || !Number.isSafeInteger(plan.simTick) || plan.simTick < 1)) {
      throw new Error('Actor planning requires a known action source and an absolute admitted tick');
    }
  }
}

export function tickForFrame(episode: CaptureEpisode, frameId: number): number {
  return episode.firstTick + Math.floor(frameId * episode.tickRateHz / episode.profile.fps);
}

export function validateFrame(
  episode: CaptureEpisode,
  frame: CapturedFrame,
  frameId: number,
  previousWorldRevision: number,
): void {
  const { camera, channels } = frame;
  const { candidate, profile } = episode;
  const expected: FrameMetadata = {
    candidateId: candidate.candidateId, episodeId: episode.episodeId, frameId,
    simTick: tickForFrame(episode, frameId), worldRevision: camera.worldRevision,
    width: profile.width, height: profile.height,
  };
  const fields = Object.keys(expected) as (keyof FrameMetadata)[];
  function validateMetadata(source: string, metadata: FrameMetadata): void {
    for (const field of fields) {
      if (metadata[field] !== expected[field]) throw new Error(`Frame ${frameId} ${source}: mismatched ${field}`);
    }
  }

  validateMetadata('camera', camera);
  if (!Number.isSafeInteger(camera.worldRevision) || camera.worldRevision < Math.max(0, previousWorldRevision)) {
    throw new Error(`Frame ${frameId}: invalid world revision`);
  }
  const { fx, fy, cx, cy } = camera.intrinsics;
  if (![fx, fy, cx, cy, camera.nearMeters, camera.farMeters].every(Number.isFinite) ||
      fx <= 0 || fy <= 0 || camera.nearMeters <= 0 || camera.farMeters <= camera.nearMeters ||
      camera.cameraToWorld.length !== 16 || !camera.cameraToWorld.every(Number.isFinite)) {
    throw new Error(`Frame ${frameId}: invalid camera calibration`);
  }
  if (Object.keys(channels).length !== pixelChannels.length) {
    throw new Error(`Frame ${frameId}: expected all seven pixel channels`);
  }
  for (const channel of pixelChannels) {
    const input = channels[channel];
    if (!input || input.metadata.channel !== channel || input.bytes.byteLength === 0) {
      throw new Error(`Frame ${frameId}: missing or empty ${channel} channel`);
    }
    validateMetadata(channel, input.metadata);
    if (input.metadata.encoding !== (channel === 'motionVector' ? 'exr' : 'png')) {
      throw new Error(`Frame ${frameId}: unexpected ${channel} encoding`);
    }
  }
}

/** Compare every sampled logical tick. With no window the legacy replay starts at tick zero. */
export function assertMatchingReplayHashes(capture: readonly TickHash[], replay: readonly TickHash[],
  window?: { readonly initialTick: number; readonly endTick: number }): void {
  if (capture.length === 0 || capture.length !== replay.length) throw new Error('Replay tick count mismatch');
  const start = window?.initialTick ?? 0;
  if (window && (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(window.endTick) ||
      window.endTick < start || window.endTick - start + 1 !== capture.length)) {
    throw new Error('Replay hashes do not cover the declared absolute tick window');
  }
  for (let index = 0; index < capture.length; index++) {
    const tick = start + index;
    const recorded = capture[index];
    const rerendered = replay[index];
    if (recorded.simTick !== tick || rerendered.simTick !== tick ||
        !digestPattern.test(recorded.sha256) || recorded.sha256 !== rerendered.sha256) {
      throw new Error(`Replay hash mismatch at tick ${tick}`);
    }
  }
}

/** Compare encodings for one frame after both traces use the same capture profile. */
export function assertMatchingFrameDigests(capture: FrameDigest, replay: FrameDigest): void {
  const fields = ['candidateId', 'episodeId', 'frameId', 'simTick', 'worldRevision', 'width', 'height'] as const;
  for (const field of fields) {
    if (capture[field] !== replay[field]) throw new Error(`Frame ${capture.frameId}: mismatched ${field}`);
  }
  for (const channel of [...pixelChannels, 'camera'] as const) {
    const recorded = capture.channelSha256[channel];
    if (!recorded || !digestPattern.test(recorded) || recorded !== replay.channelSha256[channel]) {
      throw new Error(`Frame ${capture.frameId}: ${channel} digest mismatch`);
    }
  }
}
