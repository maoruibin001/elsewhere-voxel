import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { assertMatchingFrameDigests, pixelChannels, type CaptureEpisode, type CapturedFrame, type FrameDigest } from '../../src/capture/internal/episode.ts';
import { encodePlayerTeleportEpisodeCompanion } from '../../src/kernel/index.ts';
import { encodeDepthPng, encodeTemporalMotionExr } from './channel-encoders.ts';
import { validatePlayerKinematicEvidence } from './player-kinematic-evidence.ts';
import { collectReplayPlanning } from './replay-planning.ts';
import { writeEpisodeWebDataset } from './webdataset.ts';

const width = 1280;
const height = 720;

function pngChunk(type: string, contents: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(contents.length);
  const body = Buffer.concat([Buffer.from(type), contents]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, checksum]);
}

function flatRgbPng(value: number, changeOnePixel = false): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3 + 1;
  const image = Buffer.alloc(stride * height, value);
  for (let y = 0; y < height; y += 1) image[y * stride] = 0;
  if (changeOnePixel) image[1] ^= 1;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(image)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const media = {
  rgb: flatRgbPng(32),
  depth: encodeDepthPng(Buffer.alloc(width * height * 4), { width, height, nearMeters: 0.1, farMeters: 500 }),
  normal: flatRgbPng(127),
  instanceId: flatRgbPng(0),
  partId: flatRgbPng(0),
  semanticId: flatRgbPng(0),
  motionVector: encodeTemporalMotionExr(Buffer.alloc(width * height * 8), { width, height, bytesPerRow: width * 8 }),
};

const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const episode = {
  episodeId: 'synthetic-planes',
  candidate: {
    candidateId: 'synthetic-candidate-v1',
    gameSha: '1'.repeat(40), engineSha: '2'.repeat(40), modelingGitlink: '3'.repeat(40),
    lockDigest: '4'.repeat(64), sdkDigest: '5'.repeat(64), cliIdentity: 'synthetic',
    wasmDigests: {}, packDigests: {}, browserBackend: 'synthetic',
  },
  platformClass: 'offline-fixture',
  source: 'synthetic-fixture',
  kind: 'procedural',
  result: 'rejected',
  instructionCategory: 'synthetic-check',
  scene: { empty: true },
  seed: 9,
  profile: { width, height, fps: 30 },
  tickRateHz: 60,
  firstTick: 0,
  frameCount: 2,
  planning: [],
} satisfies CaptureEpisode;

function frame(frameId: number): CapturedFrame {
  const metadata = {
    candidateId: episode.candidate.candidateId, episodeId: episode.episodeId, frameId,
    simTick: frameId * 2, worldRevision: frameId, width, height,
  };
  const channels = Object.fromEntries(pixelChannels.map((channel) => [
    channel, { metadata: { ...metadata, channel, encoding: channel === 'motionVector' ? 'exr' : 'png' },
      bytes: media[channel] },
  ])) as unknown as CapturedFrame['channels'];
  return {
    camera: {
      ...metadata,
      intrinsics: { fx: 500, fy: 500, cx: 640, cy: 360 },
      cameraToWorld: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      nearMeters: 0.1, farMeters: 500,
    },
    channels,
  };
}

function exportOptions(destination: string) {
  const capturedHashes = [0, 1, 2].map((simTick) => ({ simTick, sha256: digest(String(simTick)) }));
  return {
    destination, episode, framesPerShard: 1, frames: [frame(0), frame(1)],
    idMap: { instance: {}, part: {}, semantic: {} },
    replay: {
      snapshot: Buffer.from([1]), inputs: Buffer.from([2]), poses: Buffer.from([3]),
      commands: '', receipts: '', capturedHashes, replayedHashes: capturedHashes.map((row) => ({ ...row })),
    },
  };
}

function playerProofFixture(initialTick: number, endTick: number) {
  const worldRows = endTick - initialTick + 1;
  const poses = Buffer.alloc(24 + 81 * worldRows);
  poses.write('EWPS', 0);
  poses.writeUInt16LE(1, 4);
  poses.writeUInt16LE(81, 6);
  poses.writeDoubleLE(initialTick, 8);
  poses.writeDoubleLE(endTick, 16);
  const expected = { candidateId: episode.candidate.gameSha, sdkSha256: episode.candidate.sdkDigest,
    sourceWorldSha256: digest('synthetic real-shaped world log'), worldRows, initialTick, endTick };
  const run = { comparison: { equal: true, comparedTicks: worldRows }, traceSha256: digest(poses), finalRevision: 3,
    finalPosition: { x: 0, y: 0, z: 0 } };
  const report = { scope: 'actual on-screen player trace compared against two offline Rapier scene replays',
    candidate: expected.candidateId, sdkSha256: expected.sdkSha256, chrome: '158.0.8127.108',
    sourcePoseSha256: digest(poses), sourceWorldSha256: expected.sourceWorldSha256, hashRows: worldRows, first: run, second: { ...run } };
  const encode = (value = report) => Buffer.from(JSON.stringify(value) + '\n');
  return { poses, expected, report, encode };
}

async function withTemporaryRoot(callback: (path: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'elsewhere-capture-test-'));
  try {
    await callback(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('external tar reader extracts complete, byte-reproducible 720p30 WebDataset shards', async () => {
  await withTemporaryRoot(async (root) => {
    const dest = join(root, 'dataset');
    const index = await writeEpisodeWebDataset(exportOptions(dest));
    assert.equal(index.frameCount, 2);
    assert.deepEqual(index.shards.map((shard) => [shard.firstFrame, shard.frameCount]), [[0, 1], [1, 1]]);
    assert.deepEqual(JSON.parse(await readFile(join(dest, 'index.json'), 'utf8')), index);

    const firstShard = join(dest, index.shards[0].path);
    const extract = (name: string) => execFileSync('tar', ['-xOf', firstShard, name], { maxBuffer: 8 * 1024 * 1024 });
    const manifest = JSON.parse(extract('synthetic-planes-meta.manifest.json').toString());
    assert.equal(manifest.source, 'synthetic-fixture');
    assert.equal(manifest.result, 'rejected');
    assert.deepEqual(manifest.channels, [...pixelChannels, 'camera']);
    assert.equal(manifest.dataUse.status, 'internal-evaluation-only');
    const frameRecord = JSON.parse(extract('synthetic-planes-00000000.frame.json').toString());
    for (const channel of pixelChannels) {
      const extension = channel === 'motionVector' ? 'exr' : 'png';
      const contents = extract(`synthetic-planes-00000000.${channel}.${extension}`);
      assert.equal(digest(contents), digest(media[channel]));
      assert.equal(frameRecord.channelSha256[channel], digest(contents));
    }
    assert.equal(JSON.parse(extract('synthetic-planes-00000000.camera.jsonl').toString()).simTick, 0);
    const repeat = join(root, 'repeat');
    await writeEpisodeWebDataset(exportOptions(repeat));
    for (const { path } of index.shards) {
      assert.equal(digest(await readFile(join(dest, path))), digest(await readFile(join(repeat, path))));
    }
  });
});

test('missing channel, mismatched tick and incorrect encoded size reject export without residue', async () => {
  await withTemporaryRoot(async (root) => {
    const options = exportOptions(join(root, 'dataset'));
    const first = frame(0);
    const { semanticId: omitted, ...partial } = first.channels;
    await assert.rejects(writeEpisodeWebDataset({ ...options, frames: [
      { ...first, channels: partial as CapturedFrame['channels'] },
    ] }), /seven pixel channels/);
    await assert.rejects(writeEpisodeWebDataset({ ...options, frames: [
      { ...first, camera: { ...first.camera, simTick: 1 } },
    ] }), /camera: mismatched simTick/);
    const incorrect = Buffer.from(first.channels.rgb.bytes);
    incorrect.writeUInt32BE(1279, 16);
    await assert.rejects(writeEpisodeWebDataset({ ...options, frames: [
      { ...first, channels: { ...first.channels, rgb: { ...first.channels.rgb, bytes: incorrect } } },
    ] }), /rgb: PNG dimensions/);
    assert.deepEqual(await readdir(root), []);
  });
});

test('teleport manifest indexes source bytes while the corresponding planner record preserves the originals', async () => {
  await withTemporaryRoot(async root => {
    const options = exportOptions(join(root, 'dataset'));
    const fixture = playerProofFixture(0, 4);
    const input = ' 现在把我送到喷泉边\r\n';
    const rawOutput = ' \n{"action":"teleport","teleport":{"targetRef":"t1"}}\r\n';
    const route = { kind: 'codex', provider: 'openai', model: 'loopback-fixture', threadId: 'same-origin', turnId: 'turn-1' } as const;
    const worldId = 'prairie';
    const sessionEpoch = 1;
    const events = [{ requestId: 'turn-1', simTick: 2, worldRevision: 0, target: { worldId, entityId: 'house-1' },
      centerMeters: [0, .5, 0], landedFeetMeters: [0, .5 - .49, 0], rotation: [0, 0, 0, 1], grounded: true,
      planning: { input, rawOutput, route } }] as const;
    const raw = encodePlayerTeleportEpisodeCompanion({ schemaVersion: 1, kind: 'player-teleport-episode', events,
      metadata: { candidateId: episode.candidate.gameSha, sdkSha256: episode.candidate.sdkDigest,
        sourceWorldSha256: fixture.report.sourceWorldSha256, sourcePoseSha256: fixture.report.sourcePoseSha256,
        worldId, sessionEpoch, firstTick: 1, endTick: 4, tickRateHz: 60, seed: 9 } });
    const bytes = Buffer.from(await raw.arrayBuffer());
    const sha256 = digest(bytes);
    const planning = collectReplayPlanning([], events);
    const frames = options.frames.map(frame => {
      const simTick = frame.camera.simTick + 2;
      const channels = Object.fromEntries(pixelChannels.map(channel => {
        const source = frame.channels[channel];
        return [channel, { ...source, metadata: { ...source.metadata, simTick } }];
      })) as CapturedFrame['channels'];
      return { ...frame, camera: { ...frame.camera, simTick }, channels };
    });
    const hashes = Array.from({ length: 5 }, (_, simTick) => ({ simTick, sha256: digest(String(simTick)) }));
    const replay = { ...options.replay, poses: fixture.poses, playerKinematicProof: Buffer.from(JSON.stringify({
      ...fixture.report, worldId, sessionEpoch, teleportTraceSha256: sha256,
    })), capturedHashes: hashes, replayedHashes: hashes, playerTeleportTrace: { bytes, sha256 },
    hashWindow: { firstInputTick: 1, endTick: 4, scope: 'authoritative-world' as const } };
    const episodeWithActor = { ...episode, firstTick: 2, scene: { replaySourceSha256: fixture.report.sourceWorldSha256,
      teleportCapture: { traceSha256: sha256 } }, planning };
    const forged = planning.map(record => ({ ...record, output: record.output + 'altered' }));
    await assert.rejects(writeEpisodeWebDataset({ ...options, frames, replay, episode: { ...episodeWithActor, planning: forged } }),
      /does not match the original validated companion source/);
    assert.deepEqual(await readdir(root), []);
    await writeEpisodeWebDataset({ ...options, frames, replay, episode: episodeWithActor });
    const read = (file: string) => execFileSync('tar', ['-xOf', join(options.destination, 'shard-000000.tar'), `synthetic-planes-meta.${file}`]);
    const manifest = JSON.parse(read('manifest.json').toString());
    assert.deepEqual(manifest.planning, [{
      requestId: 'turn-1', simTick: 2, source: 'player-teleport', provider: 'codex', model: route.model, route: JSON.stringify(route),
      promptSha256: digest(input), outputSha256: digest(rawOutput),
    }]);
    assert.deepEqual(JSON.parse(read('replay.planner.jsonl').toString()), planning[0]);
    assert.deepEqual(read('replay.teleport.json'), bytes);
    assert.equal(read('replay.commands.jsonl').length, 0);
  });
});

test('readback failure, dropped frames and divergent tick hashes prevent publication', async () => {
  await withTemporaryRoot(async (root) => {
    const options = exportOptions(join(root, 'dataset'));
    async function* interruptedFrames() {
      yield frame(0);
      throw new Error('fixture readback failure');
    }
    await assert.rejects(writeEpisodeWebDataset({ ...options, frames: interruptedFrames() }), /readback failure/);
    await assert.rejects(writeEpisodeWebDataset({ ...options, frames: [frame(0)] }), /Expected 2 frames but received 1/);
    const divergent = [...options.replay.replayedHashes];
    divergent[1] = { simTick: 1, sha256: digest('different') };
    await assert.rejects(writeEpisodeWebDataset({
      ...options, replay: { ...options.replay, replayedHashes: divergent },
    }), /Replay hash mismatch at tick 1/);
    assert.deepEqual(await readdir(root), []);
  });
});

test('absolute authoritative hashes require the initial boundary, continuity, and final sampled tick', async () => {
  await withTemporaryRoot(async (root) => {
    const firstTick = 101;
    const options = exportOptions(join(root, 'dataset'));
    const frames = options.frames.map(frame => ({
      camera: { ...frame.camera, simTick: frame.camera.simTick + firstTick },
      channels: Object.fromEntries(pixelChannels.map(channel => {
        const source = frame.channels[channel];
        return [channel, { ...source, metadata: { ...source.metadata, simTick: source.metadata.simTick + firstTick } }];
      })) as CapturedFrame['channels'],
    }));
    const hashes = Array.from({ length: 6 }, (_, offset) => ({ simTick: offset + 98, sha256: digest(String(offset)) }));
    const replay = {
      ...options.replay, capturedHashes: hashes, replayedHashes: hashes.map(value => ({ ...value })),
      hashWindow: { firstInputTick: 99, endTick: 103, scope: 'authoritative-world' as const },
    };
    const absolute = { ...options, episode: { ...options.episode, firstTick }, frames, replay };
    await assert.rejects(writeEpisodeWebDataset({ ...absolute, replay: { ...replay,
      hashWindow: { ...replay.hashWindow, firstInputTick: 102 },
    } }), /initial hash before the first sampled tick/);
    await assert.rejects(writeEpisodeWebDataset({ ...absolute, replay: { ...replay,
      hashWindow: { ...replay.hashWindow, endTick: 102 },
    } }), /cover the final frame tick/);
    await assert.rejects(writeEpisodeWebDataset({ ...absolute, replay: { ...replay,
      capturedHashes: hashes.slice(1), replayedHashes: hashes.slice(1),
    } }), /declared absolute tick window/);
    const gap = hashes.map((hash, index) => index === 2 ? { ...hash, simTick: 101 } : hash);
    await assert.rejects(writeEpisodeWebDataset({ ...absolute, replay: { ...replay,
      capturedHashes: gap, replayedHashes: gap,
    } }), /Replay hash mismatch at tick 100/);
    assert.deepEqual(await readdir(root), []);

    await writeEpisodeWebDataset(absolute);
    const manifest = JSON.parse(execFileSync('tar', ['-xOf', join(absolute.destination, 'shard-000000.tar'),
      'synthetic-planes-meta.manifest.json'], { encoding: 'utf8' }));
    assert.deepEqual(manifest.replayVerification, { firstInputTick: 99, endTick: 103, initialTick: 98,
      scope: 'authoritative-world', physics: 'unverified', onlineOfflinePixels: 'unverified' });

    const player = playerProofFixture(98, 103);
    const playerProof = player.encode();
    const withPlayer = { ...absolute, destination: join(root, 'motion'),
      episode: { ...absolute.episode, scene: { replaySourceSha256: player.expected.sourceWorldSha256 } },
      replay: { ...replay, poses: player.poses, playerKinematicProof: playerProof } };
    const wrongPose = Buffer.from(player.poses);
    wrongPose.writeDoubleLE(1, 24);
    let requestedFrame = false;
    async function* waitingFrames() { requestedFrame = true; yield frames[0]; }
    await assert.rejects(writeEpisodeWebDataset({ ...withPlayer, frames: waitingFrames(),
      replay: { ...withPlayer.replay, poses: wrongPose } }), /supplied EWPS bytes/);
    assert.equal(requestedFrame, false);
    assert.deepEqual(await readdir(root), ['dataset']);

    await writeEpisodeWebDataset(withPlayer);
    const firstShard = join(withPlayer.destination, 'shard-000000.tar');
    const extract = (member: string) => execFileSync('tar', ['-xOf', firstShard, `synthetic-planes-meta.${member}`]);
    assert.deepEqual(extract('replay.poses.bin'), player.poses);
    assert.deepEqual(extract('replay.poses-evidence.json'), playerProof);
    const motionManifest = JSON.parse(extract('manifest.json').toString());
    assert.deepEqual(motionManifest.replayVerification, { ...manifest.replayVerification,
      playerKinematics: validatePlayerKinematicEvidence(player.poses, playerProof, player.expected) });
    assert.deepEqual(motionManifest.dataUse, { status: 'internal-evaluation-only', decision: 'D-29', legalReview: 'pending' });

    const constructionBytes = Buffer.from('{"kind":"synthetic-fixture"}\n');
    const constructionDigest = digest(constructionBytes);
    const withConstruction = { ...absolute, destination: join(root, 'construction'),
      episode: { ...absolute.episode, scene: { constructionCapture: { traceSha256: constructionDigest, profile: 'native-scene-geometry' } } },
      replay: { ...replay, constructionPresentation: { bytes: constructionBytes, sha256: constructionDigest } } };
    await assert.rejects(writeEpisodeWebDataset({ ...withConstruction, replay: { ...withConstruction.replay,
      constructionPresentation: { bytes: Buffer.from('changed'), sha256: constructionDigest },
    } }), /not bound to the replay manifest/);
    await writeEpisodeWebDataset(withConstruction);
    const extractConstruction = (member: string) => execFileSync('tar', ['-xOf', join(withConstruction.destination, 'shard-000000.tar'),
      `synthetic-planes-meta.${member}`]);
    assert.deepEqual(extractConstruction('replay.construction.json'), constructionBytes);
    const constructionManifest = JSON.parse(extractConstruction('manifest.json').toString());
    assert.deepEqual(constructionManifest.channels, [...pixelChannels, 'camera']);
    assert.equal(constructionManifest.replayVerification.onlineOfflinePixels, 'unverified');
  });
});

test('EWPS evidence rejects bad absolute ticks, bad rows and mismatched proof identity or replay results', () => {
  const { poses, expected, report, encode } = playerProofFixture(18, 20);
  assert.deepEqual(validatePlayerKinematicEvidence(poses, encode(), expected).replayTraceSha256,
    [report.sourcePoseSha256, report.sourcePoseSha256]);
  const shifted = Buffer.from(poses);
  shifted.writeDoubleLE(19, 8);
  assert.throws(() => validatePlayerKinematicEvidence(shifted, encode(), expected), /absolute ticks/);
  assert.throws(() => validatePlayerKinematicEvidence(poses.subarray(0, -1), encode(), expected), /length/);
  const nonfinite = Buffer.from(poses);
  nonfinite.writeDoubleLE(Number.NaN, 24);
  assert.throws(() => validatePlayerKinematicEvidence(nonfinite, encode(), expected), /nonfinite scalar/);
  const invalidFlag = Buffer.from(poses);
  invalidFlag[24 + 80] = 2;
  assert.throws(() => validatePlayerKinematicEvidence(invalidFlag, encode(), expected), /grounded flag/);
  for (const difference of [{ candidate: 'wrong' }, { sdkSha256: digest('other sdk') }, { hashRows: 2 },
    { sourceWorldSha256: digest('other world') }, { scope: 'all physics' }]) {
    assert.throws(() => validatePlayerKinematicEvidence(poses, encode({ ...report, ...difference }), expected), /same world/);
  }
  for (const second of [{ ...report.second, traceSha256: digest('different offline replay') },
    { ...report.second, comparison: { equal: false, comparedTicks: 3 } },
    { ...report.second, comparison: { equal: true, comparedTicks: 2 } }]) {
    assert.throws(() => validatePlayerKinematicEvidence(poses, encode({ ...report, second }), expected), /two exact comparisons/);
  }
  assert.throws(() => validatePlayerKinematicEvidence(poses, encode({ ...report,
    second: { ...report.second, finalRevision: 4 },
  }), expected), /revisions differ/);
});

test('another writer cannot replace an already published episode', async () => {
  await withTemporaryRoot(async (root) => {
    const dest = join(root, 'dataset');
    const outcomes = await Promise.allSettled([
      writeEpisodeWebDataset(exportOptions(dest)),
      writeEpisodeWebDataset(exportOptions(dest)),
    ]);
    assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
    assert.deepEqual(await readdir(root), ['dataset']);
    assert.equal(JSON.parse(await readFile(join(dest, 'index.json'), 'utf8')).frameCount, 2);
  });
});

test('two independent frame digest records agree until a single RGB pixel changes', async () => {
  await withTemporaryRoot(async (root) => {
    const candidates = ['recorded', 'replayed', 'changed'].map((name) => join(root, name));
    const first = frame(0);
    const changed = { ...first, channels: {
      ...first.channels,
      rgb: { ...first.channels.rgb, bytes: flatRgbPng(32, true) },
    } };
    await Promise.all(candidates.map(async (dest, index) => {
      const options = exportOptions(dest);
      return writeEpisodeWebDataset({ ...options, frames: [index === 2 ? changed : frame(0), frame(1)] });
    }));

    const records: FrameDigest[] = candidates.map((dest) => JSON.parse(execFileSync('tar', [
      '-xOf', join(dest, 'shard-000000.tar'), 'synthetic-planes-00000000.frame.json',
    ], { encoding: 'utf8' })));
    assertMatchingFrameDigests(records[0], records[1]);
    assert.throws(() => assertMatchingFrameDigests(records[0], records[2]), /rgb digest mismatch/);
  });
});

if (process.env.EW_CAPTURE_BENCH === '1') {
  test('offline export timing for two synthetic 720p30 frames', async () => {
    await withTemporaryRoot(async (root) => {
      const samplesMs: number[] = [];
      for (let i = 0; i < 20; i += 1) {
        const destination = join(root, `run-${i}`);
        const options = exportOptions(destination);
        const start = performance.now();
        await writeEpisodeWebDataset(options);
        samplesMs.push(Number((performance.now() - start).toFixed(3)));
        await rm(destination, { recursive: true });
      }
      const ordered = [...samplesMs].sort((left, right) => left - right);
      console.log(JSON.stringify({ samplesMs, p50Ms: ordered[9], p95Ms: ordered[18] }));
    });
  });
}
