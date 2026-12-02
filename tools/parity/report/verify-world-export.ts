import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { CameraMetadata, CaptureChannelId, StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../../../src/contracts/index.ts';
import type { RawCaptureReceipt } from '../../../src/capture/raw-episode-format.ts';
import type { CaptureEpisode, CapturedFrame } from '../../../src/capture/internal/episode.ts';
import { decodeWorldEditEpisode, encodePlayerInputEpisode } from '../../../src/kernel/index.ts';
import { checkMediaHeader } from '../../batch/media-headers.ts';

interface ExportManifest extends CaptureEpisode {
  readonly channels: readonly CaptureChannelId[];
  readonly dataUse: { status: string; decision: string; legalReview: string };
  readonly replayVerification: { scope: string; initialTick: number; endTick: number; physics: string; onlineOfflinePixels: string };
}

interface ExportIndex {
  readonly schemaVersion: number;
  readonly candidateId: string;
  readonly episodeId: string;
  readonly source: string;
  readonly kind: string;
  readonly frameCount: number;
  readonly shards: readonly { path: string; firstFrame: number; frameCount: number }[];
}

interface ExportFrame extends CameraMetadata {
  readonly channelSha256: Readonly<Record<CaptureChannelId, string>>;
  readonly provenance: NonNullable<CapturedFrame['provenance']>;
}

const encodings = {
  rgb: 'png', depth: 'png', normal: 'png', instanceId: 'png', partId: 'png', semanticId: 'png',
  motionVector: 'exr', camera: 'jsonl',
} as const;
const channels = Object.keys(encodings).sort();
const tarBlockBytes = 512;
const sdk = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const json = <T>(bytes: Buffer): T => JSON.parse(bytes.toString('utf8'));
const jsonLines = (bytes: Buffer): unknown[] => bytes.toString('utf8').trimEnd().split('\n').filter(Boolean).map(line => JSON.parse(line));
const cString = (bytes: Buffer) => bytes.toString('ascii').split('\0', 1)[0];

function* readShard(bytes: Buffer) {
  for (let offset = 0; offset < bytes.length;) {
    const header = bytes.subarray(offset, offset + tarBlockBytes);
    assert.equal(header.length, tarBlockBytes, 'Incomplete tar header');
    if (header.every(byte => byte === 0)) {
      assert.ok(bytes.length - offset >= 2 * tarBlockBytes && bytes.subarray(offset).every(byte => byte === 0), 'Invalid tar footer');
      return;
    }
    assert.equal(header.toString('ascii', 257, 265), 'ustar\x0000');
    assert.equal(header[156], 48, 'Expected a regular tar file');
    const statedChecksum = Number.parseInt(cString(header.subarray(148, 156)), 8);
    const actualChecksum = header.reduce((total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte), 0);
    assert.equal(statedChecksum, actualChecksum, 'Incorrect tar header checksum');
    const length = Number.parseInt(cString(header.subarray(124, 136)), 8);
    assert.ok(Number.isSafeInteger(length) && length >= 0);
    const begin = offset + tarBlockBytes;
    offset = begin + Math.ceil(length / tarBlockBytes) * tarBlockBytes;
    assert.ok(offset <= bytes.length, 'Incomplete tar member');
    yield { name: cString(header.subarray(0, 100)), data: bytes.subarray(begin, begin + length) };
  }
  throw new Error('Missing tar footer');
}

const [root, source, frameArg] = process.argv.slice(2);
assert.ok(root && source && /^\d+$/.test(frameArg ?? ''), 'Use: node tools/parity/report/verify-world-export.ts WDS_DIRECTORY WORLD_JSON_OR_GZ FRAME_COUNT');
const expected = Number(frameArg);
assert.ok(Number.isSafeInteger(expected) && expected > 0);
const inputFile = readFileSync(source);
const sourceBytes = source.endsWith('.gz') ? gunzipSync(inputFile) : inputFile;
const sourceSha256 = sha256(sourceBytes);
const journey = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(new Blob([new Uint8Array(sourceBytes)]));
const index = json<ExportIndex>(readFileSync(join(root, 'index.json')));
assert.equal(index.schemaVersion, 1);
assert.equal(index.candidateId, journey.metadata.candidateId);
assert.equal(index.frameCount, expected);
assert.equal(index.kind, 'play');
assert.equal(index.source, 'game');
const initialTick = journey.metadata.firstTick - 1;
const firstTick = journey.metadata.firstTick + journey.metadata.firstTick % 2;
const transactions = journey.transactions;
const inputLog = encodePlayerInputEpisode(journey.metadata, journey.playerInput);
const rawInput = Buffer.from(await inputLog.arrayBuffer());
const receipts = transactions.map(({ kind, admittedTick, requestId, payload }) => ({
  kind, admittedTick, requestId, receipt: 'receipt' in payload ? payload.receipt : payload.checkpoint,
}));
const metaKeys = ['manifest.json', 'id-map.json', 'replay.snapshot.bin', 'replay.inputs.bin', 'replay.poses.bin',
  'replay.commands.jsonl', 'replay.receipts.jsonl', 'replay.planner.jsonl', 'replay.hashes.jsonl'];
const meta = new Map<string, Buffer>();
const prefix = index.episodeId + '-';
const revisions: Record<number, number> = {};
let renderer: RawCaptureReceipt | undefined;
let camera: (CameraMetadata & { renderer: RawCaptureReceipt }) | undefined;
let channelHashes: Partial<Record<CaptureChannelId, string>> = {};
let verifiedFrames = 0;
let mediaBytes = 0;
let transactionIndex = 0;
let revision = journey.metadata.initialRevision;
let verifiedManifest: ExportManifest | undefined;

function verifyManifest() {
  assert.deepEqual([...meta.keys()].sort(), [...metaKeys].sort());
  const saved = (key: string) => meta.get(key)!;
  const manifest = json<ExportManifest>(saved('manifest.json'));
  assert.deepEqual(manifest.profile, { width: 1280, height: 720, fps: 30 });
  assert.deepEqual([...manifest.channels].sort(), channels);
  assert.equal(manifest.episodeId, index.episodeId);
  assert.equal(manifest.candidate.candidateId, index.candidateId);
  assert.equal(manifest.candidate.gameSha, index.candidateId);
  assert.equal(manifest.candidate.sdkDigest, sdk);
  assert.equal(manifest.scene.replaySourceSha256, sourceSha256);
  assert.equal(manifest.seed, journey.metadata.seed);
  assert.equal(manifest.tickRateHz, 60);
  assert.equal(manifest.firstTick, firstTick);
  assert.equal(manifest.frameCount, expected);
  assert.deepEqual(manifest.dataUse, { status: 'internal-evaluation-only', decision: 'D-29', legalReview: 'pending' });
  assert.deepEqual(manifest.replayVerification, { scope: 'authoritative-world', firstInputTick: initialTick + 1, initialTick,
    endTick: journey.metadata.endTick, physics: 'unverified', onlineOfflinePixels: 'unverified' });
  assert.deepEqual(json(saved('replay.snapshot.bin')), journey.initialState);
  assert.equal(rawInput.compare(saved('replay.inputs.bin')), 0, 'Stored raw input differs');
  assert.deepEqual(jsonLines(saved('replay.commands.jsonl')), transactions);
  assert.deepEqual(jsonLines(saved('replay.receipts.jsonl')), receipts);
  assert.deepEqual(jsonLines(saved('replay.hashes.jsonl')), journey.hashes);
  assert.deepEqual(jsonLines(saved('replay.planner.jsonl')), manifest.planning);
  assert.equal(saved('replay.poses.bin').length, 0, 'An observed pose stream did not belong to this source');
  assert.ok(Object.keys(json<object>(saved('id-map.json'))).length > 0);
  meta.clear();
  return manifest;
}

for (const [shardIndex, shard] of index.shards.entries()) {
  assert.equal(shard.path, 'shard-' + String(shardIndex).padStart(6, '0') + '.tar');
  assert.equal(shard.firstFrame, verifiedFrames);
  assert.ok(Number.isSafeInteger(shard.frameCount) && shard.frameCount > 0);
  for (const { name, data } of readShard(readFileSync(join(root, shard.path)))) {
    if (name.startsWith(prefix + 'meta.')) {
      const key = name.slice(prefix.length + 'meta.'.length);
      assert.ok(shardIndex === 0 && !verifiedManifest && !meta.has(key));
      meta.set(key, data);
      continue;
    }
    verifiedManifest ??= verifyManifest();
    const frameKey = prefix + String(verifiedFrames).padStart(8, '0') + '.';
    assert.ok(name.startsWith(frameKey), 'Frame membership or order differs: ' + name);
    const suffix = name.slice(frameKey.length);
    if (suffix === 'frame.json') {
      const frame = json<ExportFrame>(data);
      const tick = firstTick + 2 * verifiedFrames;
      while ((transactions[transactionIndex]?.admittedTick ?? Infinity) <= tick) revision = transactions[transactionIndex++].worldRevision;
      assert.equal(frame.simTick, tick);
      assert.equal(frame.episodeId, index.episodeId);
      assert.equal(frame.candidateId, index.candidateId);
      assert.equal(frame.frameId, verifiedFrames);
      assert.equal(frame.worldRevision, revision);
      assert.equal(frame.width, 1280);
      assert.equal(frame.height, 720);
      const { channelSha256, provenance, ...frameCamera } = frame;
      assert.deepEqual(Object.keys(channelHashes).sort(), channels);
      assert.deepEqual(channelSha256, channelHashes);
      const next = provenance.renderer;
      assert.deepEqual(camera, { ...frameCamera, renderer: next });
      assert.ok(frame.cameraToWorld.length === 16 && frame.cameraToWorld.every(Number.isFinite));
      assert.deepEqual(Object.keys(provenance.readbacks).sort(), ['depth', 'rgb', 'temporal', 'visible']);
      for (const attachment of Object.values(provenance.readbacks)) {
        assert.equal(attachment.frameId, next.frameId);
        assert.equal(attachment.deviceGeneration, next.deviceGeneration);
        assert.equal(attachment.graphGeneration, next.graphGeneration);
      }
      if (renderer) {
        assert.equal(next.frameId, renderer.frameId + 1);
        assert.equal(next.deviceGeneration, renderer.deviceGeneration);
      }
      renderer = next;
      revisions[revision] = (revisions[revision] ?? 0) + 1;
      verifiedFrames++;
      channelHashes = {};
      camera = undefined;
    } else {
      const channel = suffix.split('.', 1)[0] as CaptureChannelId;
      assert.ok(Object.hasOwn(encodings, channel) && suffix === channel + '.' + encodings[channel] && !channelHashes[channel]);
      if (channel === 'camera') camera = json(data);
      else checkMediaHeader(channel, data, 1280, 720);
      channelHashes[channel] = sha256(data);
      mediaBytes += data.length;
    }
  }
  assert.equal(verifiedFrames, shard.firstFrame + shard.frameCount);
  assert.equal(Object.keys(channelHashes).length, 0);
}
assert.ok(verifiedManifest);
assert.equal(verifiedFrames, expected);
console.log(JSON.stringify({ candidate: index.candidateId, frames: verifiedFrames, channels: channels.length,
  channelRecords: verifiedFrames * channels.length, shards: index.shards.length, mediaBytes, firstTick,
  lastTick: firstTick + (verifiedFrames - 1) * 2, revisions, hashRows: journey.hashes.length,
  inputRows: journey.playerInput.samples.length, sourceSha256, scope: 'authoritative-world',
  dataUse: verifiedManifest.dataUse,
}, null, 2));
