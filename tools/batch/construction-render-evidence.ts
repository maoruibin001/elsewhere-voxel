import { assertMatchingFrameDigests, digestPattern, type FrameDigest } from '../../src/capture/internal/episode.ts';
import type { RawCaptureReceipt } from '../../src/capture/raw-episode-format.ts';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { ConstructionPresentationRow, ConstructionPresentationTrace } from './construction-presentation-trace.ts';

const domains = ['cleanRgb', 'constructionRgb', 'depth', 'temporal', 'visible'] as const;
const roles = ['online', 'offline-first', 'offline-second'] as const;
const profile = { width: 1280, height: 720, fps: 30 };
export const maxConstructionEvidenceBytes = 64 * 1024 * 1024;

type FrameReadback = RawCaptureReceipt & { readonly readbackIdentity: number };

export interface ConstructionRenderFrame extends FrameDigest {
  readonly renderer: RawCaptureReceipt;
  /** The camera digest hashes calibration and pose, excluding the renderer receipt and frame ordinal. */
  readonly cameraReceipt: RawCaptureReceipt;
  readonly readbacks: Readonly<Record<(typeof domains)[number], FrameReadback>>;
  readonly constructionRgbSha256: string;
  readonly presentation: { readonly requestId: string; readonly phase: ConstructionPresentationRow['phase'] } | null;
}

export interface ConstructionRenderEvidence {
  readonly schemaVersion: 1;
  readonly kind: 'construction-render-evidence';
  readonly role: (typeof roles)[number];
  readonly channelProfile: 'clean-world-and-construction-composite';
  readonly platformClass: string;
  readonly candidateId: string;
  readonly episodeId: string;
  readonly sdkSha256: string;
  readonly worldSha256: string;
  readonly constructionTraceSha256: string;
  readonly width: 1280;
  readonly height: 720;
  readonly fps: 30;
  readonly firstSampleTick: number;
  readonly frames: readonly ConstructionRenderFrame[];
}

function sameReceipt(first: RawCaptureReceipt, second: RawCaptureReceipt): boolean {
  return Boolean(second) && first.frameId === second.frameId && first.deviceGeneration === second.deviceGeneration &&
    first.graphGeneration === second.graphGeneration;
}

function checkFrame(run: ConstructionRenderEvidence, frame: ConstructionRenderFrame, index: number) {
  const renderer = frame?.renderer;
  if (!renderer || !Number.isSafeInteger(renderer.frameId) || renderer.frameId < 1 ||
      !Number.isSafeInteger(renderer.deviceGeneration) || renderer.deviceGeneration < 0 ||
      !Number.isSafeInteger(renderer.graphGeneration) || renderer.graphGeneration < 0 ||
      !sameReceipt(renderer, frame.cameraReceipt) || frame.candidateId !== run.candidateId || frame.episodeId !== run.episodeId ||
      frame.frameId !== index || frame.simTick !== run.firstSampleTick + 2 * index || frame.width !== run.width || frame.height !== run.height ||
      !Number.isSafeInteger(frame.worldRevision) || frame.worldRevision < 0 ||
      !frame.channelSha256 || typeof frame.constructionRgbSha256 !== 'string' || !digestPattern.test(frame.constructionRgbSha256)) {
    throw new Error(`Invalid construction render frame ${run.role}/${index}`);
  }
  const previous = run.frames[index - 1]?.renderer;
  if (previous && (renderer.frameId <= previous.frameId || renderer.deviceGeneration !== previous.deviceGeneration)) {
    throw new Error(`Construction render repeated a receipt or changed devices at tick ${frame.simTick}`);
  }
  const readbackIds = new Set<number>();
  for (const domain of domains) {
    const attachment = frame.readbacks?.[domain];
    if (!sameReceipt(renderer, attachment) || !Number.isSafeInteger(attachment.readbackIdentity) || attachment.readbackIdentity < 1 ||
        readbackIds.has(attachment.readbackIdentity)) throw new Error(`Construction render ${domain} readback differs at tick ${frame.simTick}`);
    readbackIds.add(attachment.readbackIdentity);
  }
  if (frame.presentation === null && frame.constructionRgbSha256 !== frame.channelSha256?.rgb) {
    throw new Error(`Inactive construction changed RGB at tick ${frame.simTick}`);
  }
  assertMatchingFrameDigests(frame, frame);
}

/** Compare digest records bound to the same source, and preserve scope and missing rollback coverage. */
export function compareConstructionRenderEvidence(runs: readonly ConstructionRenderEvidence[],
  expected: { readonly world: StoredWorldEpisode; readonly trace: ConstructionPresentationTrace;
    readonly traceSha256: string; readonly sdkSha256: string }) {
  const [online, ...replays] = runs;
  const { trace, traceSha256, sdkSha256 } = expected;
  if (runs.length !== roles.length || !online || !digestPattern.test(traceSha256) || !digestPattern.test(sdkSha256)) {
    throw new Error('Construction render comparison requires one online clip and two offline clips');
  }
  for (const [index, run] of runs.entries()) {
    if (!run || run.schemaVersion !== 1 || run.kind !== 'construction-render-evidence' || run.role !== roles[index] ||
        run.channelProfile !== 'clean-world-and-construction-composite' || run.candidateId !== trace.candidateId ||
        run.sdkSha256 !== sdkSha256 || run.worldSha256 !== trace.sourceWorldSha256 || run.constructionTraceSha256 !== traceSha256 ||
        typeof run.platformClass !== 'string' || !run.platformClass.trim() || run.platformClass !== online.platformClass ||
        typeof run.episodeId !== 'string' || !run.episodeId.trim() || run.episodeId !== online.episodeId ||
        run.width !== profile.width || run.height !== profile.height || run.fps !== profile.fps ||
        !Number.isSafeInteger(run.firstSampleTick) || run.firstSampleTick < trace.initialTick || run.firstSampleTick !== online.firstSampleTick ||
        !Array.isArray(run.frames) || run.frames.length === 0 || run.frames.length !== online.frames.length ||
        run.firstSampleTick + 2 * (run.frames.length - 1) > trace.endTick) {
      throw new Error(`Construction render proof does not match the source, platform and frame window (${roles[index]})`);
    }
  }
  let next = 0;
  let nextEdit = 0;
  let revision = expected.world.metadata.initialRevision;
  const { transactions } = expected.world;
  const sampledPhases = { preview: 0, building: 0, completed: 0, clear: 0 };
  const activeCompositeChanges = { preview: 0, building: 0, completed: 0 };
  for (let index = 0; index < online.frames.length; index++) {
    for (const run of runs) checkFrame(run, run.frames[index], index);
    const frame = online.frames[index];
    while (transactions[nextEdit] && transactions[nextEdit].admittedTick <= frame.simTick) revision = transactions[nextEdit++].worldRevision;
    if (frame.worldRevision !== revision) throw new Error(`Construction render does not match the authoritative revision at tick ${frame.simTick}`);
    let presentation = trace.presentations[next];
    while (presentation && frame.simTick >= presentation.endTick) presentation = trace.presentations[++next];
    const active = presentation && frame.simTick >= presentation.startTick ? presentation : undefined;
    const row = active?.rows[frame.simTick - active.startTick];
    sampledPhases[row?.phase ?? 'clear']++;
    if (row && frame.constructionRgbSha256 !== frame.channelSha256.rgb) activeCompositeChanges[row.phase]++;
    for (const run of runs) {
      const checked = run.frames[index];
      if (row ? !checked.presentation || checked.presentation.requestId !== active?.requestId || checked.presentation.phase !== row.phase : checked.presentation !== null) {
        throw new Error(`Construction render uses the wrong presentation at tick ${frame.simTick}`);
      }
    }
    for (const replay of replays) {
      const replayed = replay.frames[index];
      assertMatchingFrameDigests(frame, replayed);
      if (replayed.constructionRgbSha256 !== frame.constructionRgbSha256) throw new Error(`Construction composite digest mismatch at tick ${frame.simTick}`);
    }
  }
  const rollback = trace.presentations.filter(value => value.outcome.kind !== 'committed').map(value => {
    const before = online.frames[Math.floor((value.startTick - 1 - online.firstSampleTick) / 2)];
    const after = online.frames[Math.ceil((value.endTick - online.firstSampleTick) / 2)];
    const proof = { requestId: value.requestId, beforeTick: before?.simTick, afterTick: after?.simTick };
    if (!before || !after || before.presentation !== null || after.presentation !== null) return { ...proof, status: 'not-sampled' };
    if (before.worldRevision !== after.worldRevision || before.channelSha256.camera !== after.channelSha256.camera) {
      return { ...proof, status: 'camera-or-world-changed' };
    }
    if (before.channelSha256.rgb !== after.channelSha256.rgb) throw new Error(`Construction rollback changed the reference RGB for ${value.requestId}`);
    return { ...proof, status: 'matched' };
  });
  return { comparedFrames: online.frames.length, comparedFrameChannels: online.frames.length * 8 * replays.length,
    comparedConstructionComposites: online.frames.length * replays.length, sampledPhases, activeCompositeChanges, rollback };
}
