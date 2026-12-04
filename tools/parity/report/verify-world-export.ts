import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, inflateSync } from 'node:zlib';
import type { CameraMetadata, CaptureChannelId, ConstructionPresentationRun, StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../../../src/contracts/index.ts';
import type { RawCaptureReceipt, RawEpisodeIdMap } from '../../../src/capture/raw-episode-format.ts';
import type { CaptureEpisode, CapturedFrame } from '../../../src/capture/internal/episode.ts';
import { decodeWorldEditEpisode, encodePlayerInputEpisode } from '../../../src/kernel/index.ts';
import { decodeConstructionPresentationTrace } from '../../batch/construction-presentation-trace.ts';
import { checkMediaHeader } from '../../batch/media-headers.ts';

interface ExportManifest extends CaptureEpisode {
  readonly channels: readonly CaptureChannelId[];
  readonly dataUse: { status: string; decision: string; legalReview: string };
  readonly replayVerification: {
    scope: string; initialTick: number; endTick: number; physics: string; onlineOfflinePixels: string;
    playerKinematics?: {
      status: string; comparedTicks: number; sourceWorldSha256: string; sourcePoseSha256: string; proofSha256: string;
      initialTick: number; endTick: number; replayTraceSha256: readonly string[];
    };
  };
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
  readonly provenance: NonNullable<CapturedFrame['provenance']> & { structurePreparationFrames?: readonly PreparationReceipt[] };
}

interface PreparationReceipt extends RawCaptureReceipt {
  readonly transitionRevision: number;
  readonly admittedTick: number;
  readonly requestId: string | null;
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

const [root, source, frameArg, posesPath, proofPath, constructionPath] = process.argv.slice(2);
assert.ok(root && source && /^\d+$/.test(frameArg ?? '') && Boolean(posesPath) === Boolean(proofPath),
  'Use: node tools/parity/report/verify-world-export.ts WDS_DIRECTORY WORLD_JSON_OR_GZ FRAME_COUNT [POSES_EWPS_OR_GZ PROOF_JSON [CONSTRUCTION_JSON_OR_GZ]]');
const expected = Number(frameArg);
assert.ok(Number.isSafeInteger(expected) && expected > 0);
function readOriginal(path: string) {
  const input = readFileSync(path);
  return path.endsWith('.gz') ? gunzipSync(input) : input;
}
const sourceBytes = readOriginal(source);
const poses = posesPath ? readOriginal(posesPath) : undefined;
const proof = proofPath ? readFileSync(proofPath) : undefined;
const sourceSha256 = sha256(sourceBytes);
const journey = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(new Blob([new Uint8Array(sourceBytes)]));
const constructionBytes = constructionPath ? readOriginal(constructionPath) : undefined;
const construction = constructionBytes ? decodeConstructionPresentationTrace(constructionBytes, { world: journey, worldSha256: sourceSha256 }) : undefined;
const index = json<ExportIndex>(readFileSync(join(root, 'index.json')));
assert.equal(index.schemaVersion, 1);
assert.equal(index.candidateId, journey.metadata.candidateId);
assert.equal(index.frameCount, expected);
assert.equal(index.kind, 'play');
assert.equal(index.source, 'game');
const initialTick = journey.metadata.firstTick - 1;
const firstTick = journey.metadata.firstTick + journey.metadata.firstTick % 2;
const transactions = journey.transactions;
const transactionForRevision = new Map(transactions.filter(edit => edit.kind === 'commit').map(edit => [edit.worldRevision, edit]));
const inputLog = encodePlayerInputEpisode(journey.metadata, journey.playerInput);
const rawInput = Buffer.from(await inputLog.arrayBuffer());
const receipts = transactions.map(({ kind, admittedTick, requestId, payload }) => ({
  kind, admittedTick, requestId, receipt: 'receipt' in payload ? payload.receipt : payload.checkpoint,
}));
const metaKeys = ['manifest.json', 'id-map.json', 'replay.snapshot.bin', 'replay.inputs.bin', 'replay.poses.bin',
  'replay.commands.jsonl', 'replay.receipts.jsonl', 'replay.planner.jsonl', 'replay.hashes.jsonl'];
if (poses && proof) metaKeys.push('replay.poses-evidence.json');
if (construction) metaKeys.push('replay.construction.json');
const meta = new Map<string, Buffer>();
const prefix = index.episodeId + '-';
const revisions: Record<number, number> = {};
const mappedConstruction = new Map<number, { run: ConstructionPresentationRun; module: number; bottom: number }>();
const constructionPixels = new Map<string, { frames: number; pixels: number }>();
let renderer: RawCaptureReceipt | undefined;
let lastSampleTick = initialTick;
let camera: (CameraMetadata & { renderer: RawCaptureReceipt }) | undefined;
let partImage: Buffer | undefined;
let channelHashes: Partial<Record<CaptureChannelId, string>> = {};
let verifiedFrames = 0;
let initialPreparationFrames = 0;
let preparationFrames = 0;
let mediaBytes = 0;
let transactionIndex = 0;
let revision = journey.metadata.initialRevision;
let verifiedManifest: ExportManifest | undefined;

function verifyConstructionManifest(manifest: ExportManifest, idMap: RawEpisodeIdMap) {
  if (!construction || !constructionBytes) {
    assert.equal(manifest.scene.constructionCapture, undefined);
    return;
  }
  assert.deepEqual(meta.get('replay.construction.json'), constructionBytes);
  assert.deepEqual(manifest.scene.constructionCapture, { traceSha256: sha256(constructionBytes),
    profile: 'native-scene-geometry', presentations: construction.presentations.length });
  const digestName = (name: string) => sha256(Buffer.from(JSON.stringify(name)));
  const partByName = new Map(Object.entries(idMap.part).map(([id, name]) => [name, Number(id)]));
  for (const run of construction.presentations) {
    if (!run.geometry) continue;
    const instance = `prairie/construction/request-${digestName(run.requestId)}`;
    assert.ok(Object.values(idMap.instance).includes(instance));
    for (const [module, { moduleId, occupiedLocalCells }] of run.geometry.modules.entries()) {
      const prefix = `${instance}/module-${digestName(moduleId)}`;
      for (const [box, bounds] of occupiedLocalCells.entries()) {
        const part = partByName.get(`${prefix}/box-${box}`);
        assert.ok(part && !mappedConstruction.has(part));
        mappedConstruction.set(part, { run, module, bottom: bounds.min[1] });
      }
    }
  }
  if (mappedConstruction.size) assert.ok(Object.values(idMap.semantic).includes('structure/construction'));
}

function verifyConstructionPixels(image: Buffer, tick: number) {
  const compressed: Buffer[] = [];
  for (let offset = 8; offset < image.length;) {
    const size = image.readUInt32BE(offset);
    if (image.toString('ascii', offset + 4, offset + 8) === 'IDAT') compressed.push(image.subarray(offset + 8, offset + 8 + size));
    offset += size + 12;
  }
  const rows = inflateSync(Buffer.concat(compressed));
  const stride = 1280 * 6 + 1;
  assert.equal(rows.length, stride * 720);
  const permitted = new Map<number, string>();
  for (const [part, { run, module, bottom }] of mappedConstruction) {
    const row = run.rows[tick - run.startTick];
    if (!row || row.simTick !== tick) continue;
    const { min, max } = run.modules[module].bounds;
    if (row.progress[module] > 0 && min[1] + (max[1] - min[1]) * row.progress[module] > bottom) {
      permitted.set(part, run.requestId);
    }
  }
  const counted = new Map<string, number>();
  for (let y = 0; y < 720; y++) {
    const first = y * stride + 1;
    assert.equal(rows[first - 1], 0, 'ID PNG uses an unexpected filter');
    const end = (y + 1) * stride;
    for (let offset = first; offset < end; offset += 6) {
      const part = rows.readUInt32BE(offset);
      if (!mappedConstruction.has(part)) continue;
      const requestId = permitted.get(part);
      assert.ok(requestId, 'A temporary part appeared outside its recorded growth at tick ' + tick);
      counted.set(requestId, (counted.get(requestId) ?? 0) + 1);
    }
  }
  for (const [requestId, pixels] of counted) {
    const sample = constructionPixels.get(requestId) ?? { frames: 0, pixels: 0 };
    sample.frames++;
    sample.pixels += pixels;
    constructionPixels.set(requestId, sample);
  }
}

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
  const { playerKinematics, ...worldVerification } = manifest.replayVerification;
  assert.deepEqual(worldVerification, { scope: 'authoritative-world', firstInputTick: initialTick + 1, initialTick,
    endTick: journey.metadata.endTick, physics: 'unverified', onlineOfflinePixels: 'unverified' });
  if (poses && proof) {
    assert.ok(playerKinematics);
    assert.equal(playerKinematics.status, 'verified');
    assert.equal(playerKinematics.sourceWorldSha256, sourceSha256);
    assert.equal(playerKinematics.sourcePoseSha256, sha256(poses));
    assert.equal(playerKinematics.proofSha256, sha256(proof));
    assert.equal(playerKinematics.initialTick, initialTick);
    assert.equal(playerKinematics.endTick, journey.metadata.endTick);
    assert.equal(playerKinematics.comparedTicks, journey.hashes.length);
    assert.deepEqual(playerKinematics.replayTraceSha256, [sha256(poses), sha256(poses)]);
    assert.deepEqual(saved('replay.poses.bin'), poses);
    assert.deepEqual(saved('replay.poses-evidence.json'), proof);
  } else {
    assert.equal(playerKinematics, undefined);
    assert.equal(saved('replay.poses.bin').length, 0, 'A pose stream was not part of this source');
  }
  assert.deepEqual(json(saved('replay.snapshot.bin')), journey.initialState);
  assert.equal(rawInput.compare(saved('replay.inputs.bin')), 0, 'Stored raw input differs');
  assert.deepEqual(jsonLines(saved('replay.commands.jsonl')), transactions);
  assert.deepEqual(jsonLines(saved('replay.receipts.jsonl')), receipts);
  assert.deepEqual(jsonLines(saved('replay.hashes.jsonl')), journey.hashes);
  assert.deepEqual(jsonLines(saved('replay.planner.jsonl')), manifest.planning);
  const idMap = json<RawEpisodeIdMap>(saved('id-map.json'));
  assert.ok(Object.keys(idMap).length > 0);
  verifyConstructionManifest(manifest, idMap);
  const preRoll = manifest.scene.preRoll as unknown as { receipt?: RawCaptureReceipt } | undefined;
  assert.ok(preRoll?.receipt && Number.isSafeInteger(preRoll.receipt.frameId));
  renderer = preRoll.receipt;
  const initial = manifest.scene.initialStructurePreparationFrames as unknown as readonly PreparationReceipt[] | undefined;
  if (initial) {
    assert.ok(Array.isArray(initial));
    let previous = 0;
    for (const auxiliary of initial) {
      assert.ok(journey.initialState.world.levelBase || journey.initialState.world.structureState);
      assert.equal(auxiliary.requestId, null);
      assert.equal(auxiliary.admittedTick, initialTick);
      assert.equal(auxiliary.transitionRevision, journey.metadata.initialRevision);
      assert.equal(auxiliary.deviceGeneration, renderer.deviceGeneration);
      assert.ok(Number.isSafeInteger(auxiliary.graphGeneration) && auxiliary.graphGeneration >= 0);
      assert.ok(Number.isSafeInteger(auxiliary.frameId) && auxiliary.frameId > previous && auxiliary.frameId < renderer.frameId);
      previous = auxiliary.frameId;
    }
    initialPreparationFrames = initial.length;
  }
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
      if (construction) {
        assert.ok(partImage);
        verifyConstructionPixels(partImage, tick);
      }
      const next = provenance.renderer;
      assert.deepEqual(camera, { ...frameCamera, renderer: next });
      assert.ok(frame.cameraToWorld.length === 16 && frame.cameraToWorld.every(Number.isFinite));
      assert.deepEqual(Object.keys(provenance.readbacks).sort(), ['depth', 'rgb', 'temporal', 'visible']);
      for (const attachment of Object.values(provenance.readbacks)) {
        assert.equal(attachment.frameId, next.frameId);
        assert.equal(attachment.deviceGeneration, next.deviceGeneration);
        assert.equal(attachment.graphGeneration, next.graphGeneration);
      }
      assert.ok(renderer);
      let frameId = renderer.frameId;
      for (const auxiliary of provenance.structurePreparationFrames ?? []) {
        const edit = transactionForRevision.get(auxiliary.transitionRevision);
        assert.ok(edit && 'state' in edit.payload);
        assert.equal(edit.requestId, auxiliary.requestId);
        assert.equal(edit.admittedTick, auxiliary.admittedTick);
        assert.ok(auxiliary.admittedTick > lastSampleTick && auxiliary.admittedTick <= tick);
        assert.ok(Number.isSafeInteger(auxiliary.graphGeneration) && auxiliary.graphGeneration >= 0);
        assert.equal(auxiliary.deviceGeneration, renderer.deviceGeneration);
        assert.equal(auxiliary.frameId, ++frameId);
        preparationFrames++;
      }
      assert.equal(next.frameId, frameId + 1);
      assert.equal(next.deviceGeneration, renderer.deviceGeneration);
      renderer = next;
      lastSampleTick = tick;
      revisions[revision] = (revisions[revision] ?? 0) + 1;
      verifiedFrames++;
      channelHashes = {};
      camera = undefined;
      partImage = undefined;
    } else {
      const channel = suffix.split('.', 1)[0] as CaptureChannelId;
      assert.ok(Object.hasOwn(encodings, channel) && suffix === channel + '.' + encodings[channel] && !channelHashes[channel]);
      if (channel === 'camera') camera = json(data);
      else checkMediaHeader(channel, data, 1280, 720);
      if (construction && channel === 'partId') partImage = data;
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
  lastTick: firstTick + (verifiedFrames - 1) * 2, revisions, initialPreparationFrames, preparationFrames, hashRows: journey.hashes.length,
  inputRows: journey.playerInput.samples.length, sourceSha256, scope: 'authoritative-world',
  dataUse: verifiedManifest.dataUse,
  ...(constructionBytes ? { constructionTraceSha256: sha256(constructionBytes),
    constructionPixels: Object.fromEntries(constructionPixels) } : {}),
}, null, 2));
