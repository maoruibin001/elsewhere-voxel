import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { assertMatchingFrameDigests, pixelChannels, type CaptureEpisode, type CapturedFrame, type FrameDigest } from '../../src/capture/internal/episode.ts';
import { writeEpisodeWebDataset } from './webdataset.ts';

const width = 1280;
const height = 720;
const word = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};

function pngChunk(type: string, contents: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(contents.length);
  const body = Buffer.concat([Buffer.from(type), contents]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, checksum]);
}

function flatPng(bitDepth: 8 | 16, colorType: 0 | 2, value: number, changeOnePixel = false): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = bitDepth;
  header[9] = colorType;
  const stride = width * (colorType === 2 ? 3 : 2) + 1;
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

function flatMotionExr(): Buffer {
  const cstr = (value: string) => Buffer.from(value + '\0', 'ascii');
  const attribute = (name: string, type: string, payload: Buffer) =>
    Buffer.concat([cstr(name), cstr(type), word(payload.length), payload]);
  const windows = Buffer.concat([word(0), word(0), word(width - 1), word(height - 1)]);
  const channels = Buffer.concat([
    cstr('X'), word(1), word(0), word(1), word(1),
    cstr('Y'), word(1), word(0), word(1), word(1), Buffer.from([0]),
  ]);
  const one = Buffer.alloc(4);
  one.writeFloatLE(1);
  const header = Buffer.concat([
    word(20000630), word(2),
    attribute('channels', 'chlist', channels),
    attribute('compression', 'compression', Buffer.from([0])),
    attribute('dataWindow', 'box2i', windows),
    attribute('displayWindow', 'box2i', windows),
    attribute('lineOrder', 'lineOrder', Buffer.from([0])),
    attribute('pixelAspectRatio', 'float', one),
    attribute('screenWindowCenter', 'v2f', Buffer.alloc(8)),
    attribute('screenWindowWidth', 'float', one),
    Buffer.from([0]),
  ]);
  const table = Buffer.alloc(height * 8);
  const scanlines = Buffer.alloc(height * (8 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const offset = y * (8 + width * 4);
    table.writeBigUInt64LE(BigInt(header.length + table.length + offset), y * 8);
    scanlines.writeUInt32LE(y, offset);
    scanlines.writeUInt32LE(width * 4, offset + 4);
  }
  return Buffer.concat([header, table, scanlines]);
}

const media = {
  rgb: flatPng(8, 2, 32),
  depth: flatPng(16, 0, 99),
  normal: flatPng(8, 2, 127),
  instanceId: flatPng(8, 2, 0),
  partId: flatPng(8, 2, 0),
  semanticId: flatPng(8, 2, 0),
  motionVector: flatMotionExr(),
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
      rgb: { ...first.channels.rgb, bytes: flatPng(8, 2, 32, true) },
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
