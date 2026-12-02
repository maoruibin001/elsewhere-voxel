import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, rename, rm, rmdir, writeFile, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { TickHash } from '../../src/contracts/index.ts';
import type { RawEpisodeIdMap as IdMap } from '../../src/capture/raw-episode-format.ts';
import {
  assertMatchingReplayHashes, pixelChannels, tickForFrame, validateEpisode, validateFrame,
  type CaptureEpisode, type CapturedFrame,
} from '../../src/capture/internal/episode.ts';
import { checkMediaHeader } from './media-headers.ts';
import { validatePlayerKinematicEvidence } from './player-kinematic-evidence.ts';

interface ReplayEvidence {
  readonly snapshot: Uint8Array;
  readonly inputs: Uint8Array;
  readonly poses: Uint8Array;
  readonly commands: string;
  readonly receipts: string;
  readonly capturedHashes: readonly TickHash[];
  readonly replayedHashes: readonly TickHash[];
  readonly playerKinematicProof?: Uint8Array;
  readonly constructionPresentation?: { readonly bytes: Uint8Array; readonly sha256: string };
  readonly hashWindow?: {
    readonly firstInputTick: number;
    readonly endTick: number;
    readonly scope: 'authoritative-world';
  };
}

export type { IdMap };

export interface WebDatasetExportOptions {
  readonly destination: string;
  readonly episode: CaptureEpisode;
  readonly idMap: IdMap;
  readonly replay: ReplayEvidence;
  readonly frames: AsyncIterable<CapturedFrame> | Iterable<CapturedFrame>;
  readonly framesPerShard?: number;
}

const blockSize = 512;
const jsonLine = (data: unknown) => Buffer.from(JSON.stringify(data) + '\n', 'utf8');
const jsonLines = (items: readonly unknown[]) => Buffer.from(items.map((item) => JSON.stringify(item) + '\n').join(''));
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function writeTarEntry(file: FileHandle, name: string, bytes: Uint8Array): Promise<void> {
  const size = bytes.byteLength.toString(8);
  if (size.length > 11 || name.length > 100) throw new Error(`TAR entry exceeds ustar limits: ${name}`);
  const header = Buffer.alloc(blockSize);
  header.write(name, 0, 100, 'ascii');
  header.write('0000644\0' + '0000000\0' + '0000000\0', 100, 'ascii');
  header.write(size.padStart(11, '0') + '\0', 124, 'ascii');
  header.write('00000000000\0', 136, 'ascii');
  header.fill(0x20, 148, 156);
  header.write('0', 156, 'ascii');
  header.write('ustar\0' + '00', 257, 'ascii');
  const checksum = header.reduce((sum, value) => sum + value, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
  await file.writeFile(header);
  await file.writeFile(bytes);
  const padding = (blockSize - bytes.byteLength % blockSize) % blockSize;
  if (padding > 0) await file.writeFile(Buffer.alloc(padding));
}

async function closeShard(file: FileHandle): Promise<void> {
  try {
    await file.writeFile(Buffer.alloc(2 * blockSize));
    await file.sync();
  } finally {
    await file.close();
  }
}

/** Stream one complete episode into deterministic, frame-keyed WebDataset shards. */
export async function writeEpisodeWebDataset(options: WebDatasetExportOptions) {
  const { episode, frames, idMap, replay, framesPerShard = 32 } = options;
  validateEpisode(episode);
  if (!Number.isSafeInteger(framesPerShard) || framesPerShard < 1) {
    throw new Error('framesPerShard must be a positive integer');
  }
  if (replay.snapshot.byteLength === 0 || replay.inputs.byteLength === 0) {
    throw new Error('Supply both the initial snapshot and the encoded tick input log');
  }
  const finalFrameTick = tickForFrame(episode, episode.frameCount - 1);
  const hashWindow = replay.hashWindow;
  if (hashWindow) {
    if (hashWindow.scope !== 'authoritative-world' || !Number.isSafeInteger(hashWindow.firstInputTick) ||
        hashWindow.firstInputTick < 1 || hashWindow.firstInputTick > episode.firstTick) {
      throw new Error('Expected an authoritative-world initial hash before the first sampled tick');
    }
    if (!Number.isSafeInteger(hashWindow.endTick) || hashWindow.endTick < finalFrameTick) {
      throw new Error('Replay hashes do not cover the final frame tick');
    }
    assertMatchingReplayHashes(replay.capturedHashes, replay.replayedHashes,
      { initialTick: hashWindow.firstInputTick - 1, endTick: hashWindow.endTick });
  } else {
    assertMatchingReplayHashes(replay.capturedHashes, replay.replayedHashes);
    if (replay.capturedHashes.length <= finalFrameTick) throw new Error('Replay hashes do not cover the final frame tick');
  }
  const playerProof = replay.playerKinematicProof;
  const construction = replay.constructionPresentation;
  const capture = episode.scene.constructionCapture;
  if (construction && (!hashWindow || !capture || typeof capture !== 'object' ||
      !('traceSha256' in capture) || capture.traceSha256 !== construction.sha256 || sha256(construction.bytes) !== construction.sha256)) {
    throw new Error('Construction trace archive bytes are not bound to the replay manifest');
  }
  const sourceWorldSha256 = episode.scene.replaySourceSha256;
  if (playerProof && (!hashWindow || typeof sourceWorldSha256 !== 'string')) {
    throw new Error('Player kinematic evidence requires an authoritative tick window and a world log digest');
  }
  const playerKinematics = playerProof && hashWindow && typeof sourceWorldSha256 === 'string' ?
    validatePlayerKinematicEvidence(replay.poses, playerProof, { sourceWorldSha256, candidateId: episode.candidate.gameSha,
      sdkSha256: episode.candidate.sdkDigest, initialTick: hashWindow.firstInputTick - 1, endTick: hashWindow.endTick,
      worldRows: replay.capturedHashes.length }) : undefined;

  const destination = resolve(options.destination);
  const staged = await mkdtemp(join(dirname(destination), `.${basename(destination)}-partial-`));
  const shards: { path: string; firstFrame: number; frameCount: number }[] = [];
  let file: FileHandle | undefined;
  let destinationReserved = false;
  let frameCount = 0;
  let previousRevision = 0;
  const manifest = {
    schemaVersion: 1,
    ...episode,
    channels: [...pixelChannels, 'camera'],
    dataUse: { status: 'internal-evaluation-only', decision: 'D-29', legalReview: 'pending' },
    ...(hashWindow ? { replayVerification: { ...hashWindow, initialTick: hashWindow.firstInputTick - 1,
      physics: 'unverified', onlineOfflinePixels: 'unverified', ...(playerKinematics ? { playerKinematics } : {}) } } : {}),
  };
  try {
    for await (const frame of frames) {
      if (frameCount >= episode.frameCount) throw new Error('More frames than declared in the episode');
      validateFrame(episode, frame, frameCount, previousRevision);
      for (const channel of pixelChannels) {
        try {
          checkMediaHeader(channel, frame.channels[channel].bytes, episode.profile.width, episode.profile.height);
        } catch (cause) {
          throw new Error(`Frame ${frameCount} ${channel}: ${(cause as Error).message}`, { cause });
        }
      }
      if (!file) {
        const shardName = `shard-${String(shards.length).padStart(6, '0')}.tar`;
        file = await open(join(staged, shardName), 'wx');
        shards.push({ path: shardName, firstFrame: frameCount, frameCount: 0 });
      }
      if (frameCount === 0) {
        const prefix = `${episode.episodeId}-meta.`;
        const metadata = [
          ['manifest.json', jsonLine(manifest)],
          ['id-map.json', jsonLine(idMap)],
          ['replay.snapshot.bin', replay.snapshot],
          ['replay.inputs.bin', replay.inputs],
          ['replay.poses.bin', replay.poses],
          ...(playerProof ? [['replay.poses-evidence.json', playerProof] as const] : []),
          ...(construction ? [['replay.construction.json', construction.bytes] as const] : []),
          ['replay.commands.jsonl', Buffer.from(replay.commands)],
          ['replay.receipts.jsonl', Buffer.from(replay.receipts)],
          ['replay.planner.jsonl', jsonLines(episode.planning)],
          ['replay.hashes.jsonl', jsonLines(replay.capturedHashes)],
        ] as const;
        for (const [name, bytes] of metadata) await writeTarEntry(file, prefix + name, bytes);
      }

      const prefix = `${episode.episodeId}-${String(frameCount).padStart(8, '0')}.`;
      const camera = jsonLine(frame.provenance ? { ...frame.camera, renderer: frame.provenance.renderer } : frame.camera);
      const channelSha256: Record<string, string> = { camera: sha256(camera) };
      await writeTarEntry(file, prefix + 'camera.jsonl', camera);
      for (const channel of pixelChannels) {
        const { metadata, bytes } = frame.channels[channel];
        channelSha256[channel] = sha256(bytes);
        await writeTarEntry(file, prefix + channel + '.' + metadata.encoding, bytes);
      }
      await writeTarEntry(file, prefix + 'frame.json', jsonLine({ ...frame.camera, channelSha256,
        ...(frame.provenance ? { provenance: frame.provenance } : {}),
      }));
      previousRevision = frame.camera.worldRevision;
      frameCount += 1;
      shards[shards.length - 1].frameCount += 1;
      if (frameCount % framesPerShard === 0) {
        const openShard = file;
        file = undefined;
        await closeShard(openShard);
      }
    }
    if (frameCount !== episode.frameCount) {
      throw new Error(`Expected ${episode.frameCount} frames but received ${frameCount}`);
    }
    if (file) {
      const openShard = file;
      file = undefined;
      await closeShard(openShard);
    }

    const index = {
      schemaVersion: 1,
      episodeId: episode.episodeId,
      candidateId: episode.candidate.candidateId,
      source: episode.source,
      kind: episode.kind,
      result: episode.result,
      instructionCategory: episode.instructionCategory,
      scene: episode.scene,
      frameCount,
      shards,
    };
    await writeFile(join(staged, 'index.json'), jsonLine(index), { flag: 'wx' });
    // Reserve the final path without overwriting another export, then publish the
    // complete directory in one rename on the same filesystem.
    await mkdir(destination);
    destinationReserved = true;
    await rename(staged, destination);
    return index;
  } catch (error) {
    const cleanupErrors: unknown[] = [];
    try {
      await file?.close();
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    const paths = destinationReserved ? [rm(staged, { recursive: true, force: true }), rmdir(destination)]
      : [rm(staged, { recursive: true, force: true })];
    for (const result of await Promise.allSettled(paths)) {
      if (result.status === 'rejected') cleanupErrors.push(result.reason);
    }
    if (cleanupErrors.length) throw new AggregateError([error, ...cleanupErrors], 'Export cleanup failed');
    throw error;
  }
}
