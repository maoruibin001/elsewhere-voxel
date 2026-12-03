import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { open, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { liveWireLimit, openLiveWebDatasetCapture } from '../../src/capture/live-webdataset-capture.ts';
import type { FrameMetadata } from '../../src/contracts/capture.ts';
import { createRawEpisodeSession, describeStableSurfaceBindings, type RawEpisodeFrame, type RawEpisodeProgress } from '../../src/capture/raw-episode.ts';
import { encodeRawEpisode } from './encode-raw-episode.ts';
import { encodeRawEpisodeFrames, writeRawEpisodeWebDataset } from './raw-episode-webdataset.ts';
import { packReplayFrame, unpackReplayFrame, type ReplayRawFrame } from '../../src/capture/replay-frame-wire.ts';
import { startReplayLoopback } from './replay-loopback.ts';
import { createLiveWebDatasetSink } from './live-webdataset-sink.ts';
import type { CaptureEpisode } from '../../src/capture/internal/episode.ts';

const plan = { candidateId: 'a'.repeat(40), episodeId: 'fixture', width: 4, height: 2, worldRevision: 7, startTick: 3, frameCount: 2 };
const named = [{ entityKey: 21, instance: 'synthetic/house', part: 'synthetic/shell', semantic: 'structure/shell',
  draws: [{ drawItemIndex: 2, part: 'synthetic/frame', semantic: 'structure/frame' }] }];
const { idMap, entries } = describeStableSurfaceBindings(named);

function rawFrame(frame: FrameMetadata, fillPixels = true): RawEpisodeFrame {
  const { width, height } = frame;
  const nearMeters = .1;
  const farMeters = 50;
  const z = nearMeters / (farMeters - nearMeters);
  const inv = (farMeters * nearMeters) / (farMeters - nearMeters);
  const receipt = { frameId: 20 + frame.frameId, deviceGeneration: 0, graphGeneration: 2 };
  function attachment(format: RawEpisodeFrame['rgb']['metadata']['format'], pixelBytes: number, id: number) {
    return { metadata: { ...receipt, width, height, bytesPerRow: width * pixelBytes, format, backendId: 'webgpu' as const,
      readbackIdentity: id, textureIdentity: id, footprint: { resourceCount: 1, bindGroupCount: 0 } }, bytes: Buffer.alloc(width * height * pixelBytes) };
  }
  const rgb = attachment('bgra8unorm', 4, 1);
  rgb.bytes.set([17, 25, 30, 255]);
  const depth = attachment('r32float', 4, 2);
  depth.bytes.writeFloatLE(inv / 3 - z);
  const temporal = attachment('rgba16float', 8, 3);
  temporal.bytes.writeUInt16LE(0x4000, 4);
  if (fillPixels) for (let i = 1; i < width * height; i++) temporal.bytes.writeUInt16LE(0xbc00, i * 8 + 4);
  const visible = attachment('rgba32uint', 16, 4);
  visible.bytes.writeUInt32LE(1);
  visible.bytes.writeUInt32LE(8390656, 8);
  visible.bytes.writeUInt32LE(3, 12);
  const records = Uint32Array.from([0, 0, 0, 21, 0, 0, 2, 2, 1, 0, 3, 0, 1, 0, 0, 0]);
  return {
    camera: { ...frame, intrinsics: { fx: width / 2, fy: height / 2, cx: width / 2, cy: height / 2 },
      nearMeters, farMeters, cameraToWorld: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 4, 1] },
    receipt, projectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, z, -1, 0, 0, inv, 0],
    rgb: { ...rgb, colorSpace: 'srgb' }, depth, temporal, visible: { ...visible, records },
    bindings: { frame, receipt: visible.metadata, entries },
  };
}

async function temporary(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'elsewhere-raw-episode-'));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

test('offline loopback accepts only a demanded binary frame within budget and preserves every attachment', async () => {
  const first = rawFrame({ ...plan, frameId: 0, simTick: 4 });
  const second = rawFrame({ ...plan, frameId: 1, simTick: 6 });
  const firstPacket = packReplayFrame(first);
  const server = await startReplayLoopback({ stagePort: 1, browserModule: new Uint8Array(), uploadLimit: firstPacket.size });
  const post = async (id: number, body: Blob, origin = server.origin) =>
    fetch(`${server.origin}${server.uploadPath}/${id}`, { method: 'POST', headers: { Origin: origin }, body });
  try {
    assert.equal((await post(0, firstPacket)).status, 404);
    const received = await server.receive(0, async () => {
      assert.equal((await post(0, firstPacket, 'http://127.0.0.1:1')).status, 404);
      assert.equal((await post(1, packReplayFrame(second))).status, 404);
      assert.equal((await post(0, firstPacket)).status, 204);
      assert.equal((await post(0, firstPacket)).status, 404);
    });
    assert.deepEqual(received.camera, first.camera);
    assert.deepEqual(received.visible.records, first.visible.records);
    assert.deepEqual(received.bindings, first.bindings);
    for (const channel of ['rgb', 'depth', 'temporal', 'visible'] as const) {
      assert.deepEqual(received[channel].metadata, first[channel].metadata);
      assert.deepEqual(Buffer.from(received[channel].bytes), first[channel].bytes);
    }
    await assert.rejects(() => server.receive(1, async () => {
      assert.equal((await post(1, new Blob([firstPacket, 'x']))).status, 400);
      throw new Error('browser wrapper');
    }), /upload length/);
    await assert.rejects(() => server.receive(1, async () => {}), /No binary replay upload/);
    const chopped = new Uint8Array(await firstPacket.slice(0, -1).arrayBuffer());
    assert.throws(() => unpackReplayFrame(chopped), /attachment lengths/);
  } finally { await server.close(); }
});

test('named world-role IDs survive handle changes and rejects a known same-kind hash collision', () => {
  const renamedHandle = describeStableSurfaceBindings([{ ...named[0], entityKey: 8 }]);
  assert.deepEqual(renamedHandle.idMap, idMap);
  assert.deepEqual(renamedHandle.entries[0].ids, entries[0].ids);
  assert.deepEqual(renamedHandle.entries[0].draws, entries[0].draws);
  assert.throws(() => describeStableSurfaceBindings([
    { ...named[0], entityKey: 1, instance: 'test/15zlqau' }, { ...named[0], entityKey: 2, instance: 'test/75lsn0' },
  ]), /instance ID collision/);
});

test('records two ordered frames even if readback settles in reverse and encodes all outputs', async () => {
  await temporary(async (dir) => {
    const rawPath = join(dir, 'capture.tar');
    const file = await open(rawPath, 'wx');
    const waiting: (() => void)[] = [];
    const session = createRawEpisodeSession({ ...plan, idMap,
      sample(frame) { return new Promise(resolve => waiting.push(() => resolve(rawFrame(frame)))); },
    }, { write: bytes => file.writeFile(bytes), close: () => file.close(), abort: () => file.close() });
    assert.equal(session.advance(3, 7), false);
    assert.equal(session.advance(4, 7), true);
    assert.equal(session.advance(6, 7), true);
    assert.equal(waiting.length, 2);
    waiting[1]();
    waiting[0]();
    await session.result;
    const directory = join(dir, 'encoded');
    const encoded = await encodeRawEpisode(rawPath, directory);
    assert.deepEqual(encoded.frames.map(frame => [frame.simTick, frame.receipt.frameId, frame.covered]), [[4, 20, 1], [6, 21, 1]]);
    assert.equal(encoded.replayVerification, 'pending');
    for (const id of ['00000000', '00000001']) {
      assert.deepEqual((await readdir(join(directory, 'frames', id))).sort(),
        ['camera.jsonl', 'depth.png', 'frame.json', 'instanceId.png', 'motionVector.exr', 'normal.png', 'partId.png', 'rgb.png', 'semanticId.png']);
    }
    assert.deepEqual(JSON.parse(await readFile(join(directory, 'id-map.json'), 'utf8')), idMap);
  });
});

test('backpressure stops without a third source submission or a committed archive', async () => {
  let scheduled = 0;
  let closed = false;
  let aborted = false;
  const session = createRawEpisodeSession({ ...plan, frameCount: 3, idMap,
    sample() { scheduled++; return new Promise(() => {}); },
  }, { async write() {}, async close() { closed = true; }, async abort() { aborted = true; } });
  const failure = assert.rejects(session.result, /queue full/);
  assert.equal(session.advance(4, 7), true);
  assert.equal(session.advance(6, 7), true);
  assert.equal(session.advance(8, 7), false);
  await failure;
  assert.equal(scheduled, 2);
  assert.equal(closed, false);
  assert.equal(aborted, true);
});

test('two readback slots are independent of a bounded storage queue and writer progress is reported', async () => {
  const progress: { stage: string; simTick: number; gpuPending: number; pending: number; bytes?: number }[] = [];
  let writes = 0;
  let aborted = false;
  let unblock: (() => void) | undefined;
  const session = createRawEpisodeSession({ ...plan, frameCount: 5, idMap,
    async sample(frame) { return rawFrame(frame); },
    onProgress: event => progress.push(event),
  }, {
    async write() { throw new Error('batch sink should be preferred'); },
    async writeBatch() {
      writes++;
      if (writes > 1) await new Promise<void>(resolve => { unblock = resolve; });
    },
    async close() { throw new Error('partial raw episode should not close'); },
    async abort() { aborted = true; },
  });
  const failure = assert.rejects(session.result, /storage queue full at tick 12/);
  for (const tick of [4, 6, 8, 10]) {
    assert.equal(session.advance(tick, 7), true);
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  assert.equal(session.advance(12, 7), false);
  await failure;
  assert.equal(aborted, true);
  assert.deepEqual(progress.filter(event => event.stage === 'gpu-start').map(event => event.pending), [1, 2, 3, 4]);
  assert.equal(Math.max(...progress.map(event => event.gpuPending)), 1);
  assert.deepEqual(progress.filter(event => event.stage === 'write-start').map(event => event.simTick), [4]);
  unblock!();
});

test('opt-in 720p burst buffers eight frames across a blocked writer and accounts for every TAR byte', async () => {
  const progress: RawEpisodeProgress[] = [];
  let writes = 0;
  let bytesWritten = 0;
  let unblock: (() => void) | undefined;
  const session = createRawEpisodeSession({ ...plan, width: 1280, height: 720, frameCount: 8, liveBurst: true, idMap,
    async sample(frame) { return rawFrame(frame, false); }, onProgress: event => progress.push(event),
  }, {
    async write(bytes) { bytesWritten += bytes.byteLength; },
    async writeBatch(chunks) {
      if (++writes === 2) await new Promise<void>(resolve => { unblock = resolve; });
      for (const chunk of chunks) bytesWritten += chunk.byteLength;
    },
    async close() {}, async abort() { throw new Error('valid burst aborted'); },
  });
  for (let tick = 4; tick <= 18; tick += 2) {
    assert.equal(session.advance(tick, 7), true);
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  assert.equal(session.advance(20, 7), false);
  assert.deepEqual(progress.filter(event => event.stage === 'gpu-start').map(event => event.pending), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(Math.max(...progress.map(event => event.gpuPending)), 1);
  assert.equal(progress.filter(event => event.stage === 'write-settled').length, 0);
  unblock!();
  await session.result;
  assert.deepEqual(progress.filter(event => event.stage === 'write-settled').map(event => event.simTick), [4, 6, 8, 10, 12, 14, 16, 18]);
  const last = progress.at(-1)!;
  assert.equal(last.bufferedBytes, 0);
  assert.equal(last.pending, 0);
  assert.equal(last.archiveBytes, bytesWritten);
  const peak = Math.max(...progress.filter(event => event.stage === 'buffered').map(event => event.bufferedBytes));
  assert.ok(peak > 8 * 29_491_200 && peak < bytesWritten);
  assert.ok(bytesWritten > 8 * 29_491_200 && bytesWritten < 256 * 1024 * 1024);
});

test('burst refuses a ninth configured frame, a third GPU readback, and oversized record ownership', async () => {
  const burst = { ...plan, width: 1280, height: 720, liveBurst: true as const, frameCount: 8, idMap };
  const sink = { async write() {}, async close() { throw new Error('invalid burst closed'); }, async abort() {} };
  const sample = () => new Promise<RawEpisodeFrame>(() => {});
  assert.throws(() => createRawEpisodeSession({ ...burst, frameCount: 9, sample }, sink), /at most eight frames/);
  assert.throws(() => createRawEpisodeSession({ ...burst, width: 1920, sample }, sink), /requires 1280×720/);
  const gpu = createRawEpisodeSession({ ...burst, sample }, sink);
  const missed = assert.rejects(gpu.result, /GPU capture queue full at tick 8/);
  assert.equal(gpu.advance(4, 7), true);
  assert.equal(gpu.advance(6, 7), true);
  assert.equal(gpu.advance(8, 7), false);
  await missed;
  const oversize = createRawEpisodeSession({ ...burst, frameCount: 1,
    async sample(frame) {
      const raw = rawFrame(frame, false);
      const records = new Uint32Array(512 * 1024 / 4 + 16).subarray(0, 16);
      return { ...raw, visible: { ...raw.visible, records } };
    },
  }, sink);
  assert.equal(oversize.advance(4, 7), true);
  await assert.rejects(oversize.result, /owned buffer limit/);
});

test('wrong attachment receipt aborts, and coverage or missing draw rejects offline publication', async () => {
  let aborted = false;
  const wrongReceipt = createRawEpisodeSession({ ...plan, frameCount: 1, idMap,
    async sample(frame) {
      const raw = rawFrame(frame);
      return { ...raw, rgb: { ...raw.rgb, metadata: { ...raw.rgb.metadata, frameId: 91 } } };
    },
  }, { async write() {}, async close() { throw new Error('should not close'); }, async abort() { aborted = true; } });
  assert.equal(wrongReceipt.advance(4, 7), true);
  await assert.rejects(wrongReceipt.result, /rgb readback does not match/);
  assert.equal(aborted, true);

  for (const failure of ['coverage', 'draw'] as const) {
    await temporary(async dir => {
      const rawPath = join(dir, 'archive.tar');
      const file = await open(rawPath, 'wx');
      const session = createRawEpisodeSession({ ...plan, frameCount: 1, idMap,
        async sample(frame) {
          const raw = rawFrame(frame);
          if (failure === 'coverage') raw.depth.bytes.fill(0);
          else raw.visible.records[6] = 3;
          return raw;
        },
      }, { write: bytes => file.writeFile(bytes), close: () => file.close(), abort: () => file.close() });
      assert.equal(session.advance(4, 7), true);
      await session.result;
      await assert.rejects(encodeRawEpisode(rawPath, join(dir, 'output')),
        failure === 'coverage' ? /coverage disagree/ : /Unmapped visible draw/);
      assert.deepEqual(await readdir(dir), ['archive.tar']);
    });
  }
});

test('writes synthetic raw frames directly into shards without prefetch and preserves raw receipt provenance', async () => {
  await temporary(async dir => {
    const episode = {
      episodeId: 'synthetic-direct', candidate: { candidateId: plan.candidateId, gameSha: plan.candidateId,
        engineSha: 'b'.repeat(40), modelingGitlink: 'c'.repeat(40), lockDigest: 'd'.repeat(64), sdkDigest: 'e'.repeat(64),
        cliIdentity: 'synthetic', wasmDigests: {}, packDigests: {}, browserBackend: 'synthetic' },
      source: 'synthetic-fixture', kind: 'procedural', result: 'success', scene: {}, platformClass: 'test',
      instructionCategory: 'test', seed: 0, profile: { width: 1280, height: 720, fps: 30 }, tickRateHz: 60,
      firstTick: 28, frameCount: 2, planning: [],
    } satisfies CaptureEpisode;
    const fixture = (number: number) => rawFrame({ ...plan, episodeId: episode.episodeId, frameId: number,
      simTick: 28 + 2 * number, width: 1280, height: 720 });
    let pulled = 0;
    async function* frames() {
      pulled++;
      yield fixture(0);
      const [staged] = await readdir(dir);
      assert.ok(staged.startsWith('.dataset-partial-'));
      assert.deepEqual(await readdir(join(dir, staged)), ['shard-000000.tar']);
      pulled++;
      yield fixture(1);
    }
    const hashes = Array.from({ length: 5 }, (_, offset) => ({ simTick: 26 + offset,
      sha256: createHash('sha256').update('synthetic:' + offset).digest('hex') }));
    const replay = { snapshot: Uint8Array.of(1), inputs: Uint8Array.of(2), poses: Uint8Array.of(3), commands: '', receipts: '',
      capturedHashes: hashes, replayedHashes: hashes.map(value => ({ ...value })),
      hashWindow: { firstInputTick: 27, endTick: 30, scope: 'authoritative-world' as const } };
    const destination = join(dir, 'dataset');
    await assert.rejects(writeRawEpisodeWebDataset({ episode, idMap, frames: frames(), destination, framesPerShard: 1,
      replay: { ...replay, replayedHashes: [] },
    }), /Replay tick count mismatch/);
    assert.equal(pulled, 0);
    await writeRawEpisodeWebDataset({ episode, idMap, replay, frames: frames(), destination, framesPerShard: 1 });
    assert.equal(pulled, 2);
    assert.deepEqual(await readdir(dir), ['dataset']);
    const read = (number: string, name: string) => execFileSync('tar', ['-xOf', join(destination, 'shard-00000' + number + '.tar'), name]);
    const record = JSON.parse(read('1', 'synthetic-direct-00000001.frame.json').toString());
    assert.equal(record.simTick, 30);
    assert.equal(record.provenance.renderer.frameId, 21);
    assert.equal(record.provenance.readbacks.depth.readbackIdentity, 2);
    assert.equal(record.provenance.covered, 1);
    assert.match(record.provenance.sourceSha256['rgb.bin'], /^[a-f0-9]{64}$/);
    const flow = read('1', 'synthetic-direct-00000001.motionVector.exr');
    const compression = Buffer.from('compression\0compression\0');
    assert.equal(flow[flow.indexOf(compression) + compression.length + 4], 3);

    async function* framesWithGap(structurePreparationFrames?: ReplayRawFrame['structurePreparationFrames'],
      materialPreparationFrames?: ReplayRawFrame['materialPreparationFrames']) {
      yield fixture(0);
      const raw = fixture(1);
      const receipt = { ...raw.receipt, frameId: 22 };
      const visible = { ...raw.visible, metadata: { ...raw.visible.metadata, ...receipt } };
      yield { ...raw, receipt, visible, structurePreparationFrames, materialPreparationFrames, bindings: { ...raw.bindings, receipt: visible.metadata },
        rgb: { ...raw.rgb, metadata: { ...raw.rgb.metadata, ...receipt } },
        depth: { ...raw.depth, metadata: { ...raw.depth.metadata, ...receipt } },
        temporal: { ...raw.temporal, metadata: { ...raw.temporal.metadata, ...receipt } } };
    }
    const dropout = encodeRawEpisodeFrames({ episode, idMap, frames: framesWithGap() });
    assert.equal((await dropout.next()).done, false);
    await assert.rejects(dropout.next(), /not the next renderer receipt/);

    const transition = { admittedTick: 29, requestId: 'fixture-structure', transitionRevision: 7 };
    const preparations = [{ frameId: 21, graphGeneration: 2, deviceGeneration: 0, ...transition }];
    const structureReplay = { preRoll: { frameId: 19, graphGeneration: 2, deviceGeneration: 0 }, initialTick: 26,
      transitions: new Map([[transition.transitionRevision, transition]]) };
    async function* wireFrames() {
      for await (const sample of framesWithGap(preparations)) yield unpackReplayFrame(new Uint8Array(await packReplayFrame(sample).arrayBuffer()));
    }
    const unknownPreparation = encodeRawEpisodeFrames({ episode, idMap, frames: framesWithGap(preparations) });
    await unknownPreparation.next();
    await assert.rejects(unknownPreparation.next(), /not the next renderer receipt/);
    const structured = join(dir, 'structured');
    await assert.rejects(writeRawEpisodeWebDataset({ episode, idMap, replay, frames: wireFrames(),
      structureReplay: { ...structureReplay, initialTick: 25 }, destination: structured }), /same authoritative replay window/);
    await writeRawEpisodeWebDataset({ episode, idMap, replay, frames: wireFrames(), structureReplay, destination: structured });
    const structureRecord = JSON.parse(execFileSync('tar', ['-xOf', join(structured, 'shard-000000.tar'),
      'synthetic-direct-00000001.frame.json']).toString());
    assert.equal(structureRecord.simTick, 30);
    assert.equal(structureRecord.provenance.renderer.frameId, 22);
    assert.deepEqual(structureRecord.provenance.structurePreparationFrames, preparations);
    const surface = { ...transition, requestId: 'fixture-material' };
    const materialFrames = [{ frameId: 21, graphGeneration: 2, deviceGeneration: 0, presentation: 'ready' as const, ...surface }];
    const materialReplay = { preRoll: structureReplay.preRoll, initialTick: 26, transitions: new Map([[surface.transitionRevision, surface]]) };
    async function* materialWire() {
      for await (const sample of framesWithGap(undefined, materialFrames)) {
        yield unpackReplayFrame(new Uint8Array(await packReplayFrame(sample).arrayBuffer()));
      }
    }
    const painted = join(dir, 'painted');
    await assert.rejects(writeRawEpisodeWebDataset({ episode, idMap, replay, frames: materialWire(),
      structureReplay, destination: painted }), /unexpected preparation source/);
    await writeRawEpisodeWebDataset({ episode, idMap, replay, frames: materialWire(), materialReplay, destination: painted });
    const materialRecord = JSON.parse(execFileSync('tar', ['-xOf', join(painted, 'shard-000000.tar'),
      'synthetic-direct-00000001.frame.json']).toString());
    assert.deepEqual(materialRecord.provenance.materialPreparationFrames, materialFrames);
  });
});

const liveEpisode = {
  episodeId: plan.episodeId, candidate: { candidateId: plan.candidateId, gameSha: plan.candidateId,
    engineSha: 'b'.repeat(40), modelingGitlink: 'c'.repeat(40), lockDigest: 'd'.repeat(64), sdkDigest: 'e'.repeat(64),
    cliIdentity: 'synthetic', wasmDigests: {}, packDigests: {}, browserBackend: 'synthetic' },
  source: 'synthetic-fixture', kind: 'procedural', result: 'success', scene: {}, platformClass: 'test',
  instructionCategory: 'test', seed: 0, profile: { width: 1280, height: 720, fps: 30 }, tickRateHz: 60,
  firstTick: 28, frameCount: 2, planning: [],
} satisfies CaptureEpisode;
const livePlan = { candidateId: plan.candidateId, episodeId: plan.episodeId, firstTick: 28, frameCount: 2 };
const liveFixture = (frameId: number) => rawFrame({ ...plan, ...liveEpisode.profile, frameId, simTick: 28 + 2 * frameId });
const liveHashes = Array.from({ length: 5 }, (_, i) => ({ simTick: 26 + i,
  sha256: createHash('sha256').update('synthetic:' + i).digest('hex') }));
const liveProof = {
  snapshot: Uint8Array.of(1), inputs: Uint8Array.of(2), poses: new Uint8Array(), commands: '', receipts: '',
  capturedHashes: liveHashes, replayedHashes: liveHashes.map(value => ({ ...value })),
  hashWindow: { firstInputTick: 27, endTick: 30, scope: 'authoritative-world' as const },
};

async function withLiveSink(dir: string, run: (
  sink: ReturnType<typeof createLiveWebDatasetSink>,
  post: (path: string, body?: BodyInit, sameOrigin?: boolean) => Promise<Response>,
  stages: string[],
) => Promise<void>, timeouts?: Parameters<typeof createLiveWebDatasetSink>[0]['timeouts']) {
  let sink: ReturnType<typeof createLiveWebDatasetSink>;
  const server = createServer((req, res) => { if (!sink.handle(req, res)) res.writeHead(404).end(); });
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const stages: string[] = [];
  sink = createLiveWebDatasetSink({ origin, destination: join(dir, 'online'), episode: liveEpisode, idMap, timeouts,
    framesPerShard: 1, onProgress: event => stages.push(event.stage + ':' + event.frameId) });
  const post = (path: string, body?: BodyInit, sameOrigin = true) => fetch(origin + sink.sessionPath + path, { method: 'POST', body,
    headers: { Origin: sameOrigin ? origin : 'http://127.0.0.1:1',
      'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream' } });
  try { await run(sink, post, stages); }
  finally {
    sink.abort(new Error('Test cleanup'));
    await sink.result.catch(() => {});
    const done = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await done;
  }
}

test('live loopback ACKs validated staged writes and publishes the identical WDS only when replay proof is supplied', async () => {
  await temporary(async dir => {
    await withLiveSink(dir, async (sink, post, stages) => {
      assert.equal((await post('/start', JSON.stringify(livePlan), false)).status, 403);
      assert.equal((await post('/start', JSON.stringify(livePlan))).status, 204);
      for (let i = 0; i < 2; i++) {
        const packet = packReplayFrame(liveFixture(i));
        assert.ok(packet.size < liveWireLimit);
        assert.equal((await post('/frames/' + i, packet)).status, 204);
        assert.equal(stages.at(-1), 'frame-staged:' + i);
        assert.ok((await readdir(dir)).every(path => path.startsWith('.online-partial-')));
      }
      await sink.framesWritten;
      assert.deepEqual(stages, ['packet-received:0', 'frame-staged:0', 'packet-received:1', 'frame-staged:1']);
      const index = await sink.finish(liveProof);
      assert.equal(index.frameCount, 2);
      async function* offline() { for (let i = 0; i < 2; i++) yield liveFixture(i); }
      const direct = join(dir, 'direct');
      await writeRawEpisodeWebDataset({ destination: direct, episode: liveEpisode, frames: offline(), idMap, replay: liveProof, framesPerShard: 1 });
      for (const path of ['index.json', ...index.shards.map(shard => shard.path)]) {
        assert.deepEqual(await readFile(join(dir, 'online', path)), await readFile(join(direct, path)));
      }
    });
  });
});

test('live loopback rejects missing and corrupt raw attachments, timeout and mismatched replay without publishing', async () => {
  await temporary(async dir => {
    await withLiveSink(dir, async (sink, post) => {
      assert.equal((await post('/start', JSON.stringify(livePlan))).status, 204);
      assert.equal((await post('/frames/0', new Blob([Uint8Array.of(0, 0, 0, 0)]))).status, 422);
      await assert.rejects(sink.result, /Invalid raw replay frame header/);
    });
    await withLiveSink(dir, async (sink, post) => {
      assert.equal((await post('/start', JSON.stringify(livePlan))).status, 204);
      const raw = liveFixture(0);
      const wrong = { ...raw, visible: { ...raw.visible, metadata: { ...raw.visible.metadata, frameId: raw.receipt.frameId + 1 } } };
      assert.equal((await post('/frames/0', packReplayFrame(wrong))).status, 422);
      await assert.rejects(sink.result, /visible readback does not match/);
    });
    await withLiveSink(dir, async (sink, post) => {
      assert.equal((await post('/start', JSON.stringify(livePlan))).status, 204);
      await assert.rejects(sink.result, /timed out waiting for the first frame/);
    }, { frameMs: 75 });
    await withLiveSink(dir, async (sink, post) => {
      assert.equal((await post('/start', JSON.stringify(livePlan))).status, 204);
      for (let i = 0; i < 2; i++) assert.equal((await post('/frames/' + i, packReplayFrame(liveFixture(i)))).status, 204);
      await sink.framesWritten;
      await assert.rejects(sink.finish({ ...liveProof, replayedHashes: [] }), /Replay tick count mismatch/);
    });
    assert.deepEqual(await readdir(dir), []);
  });
});

test('browser live queue stops on backpressure and a missed tick without inventing further draws', async t => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'http://127.0.0.1:6789' } });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'location', saved);
    else Reflect.deleteProperty(globalThis, 'location');
  });
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', (input: string, init: RequestInit) => {
    seen.push(input);
    if (!input.includes('/frames/')) return Promise.resolve(new Response(null, { status: 204 }));
    return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
  });
  const sample = liveFixture(0);
  const draws: number[] = [];
  const args = { ...livePlan, frameCount: 8, sessionPath: '/capture-live-' + 'b'.repeat(32),
    sample: async (frame: FrameMetadata) => {
      draws.push(frame.simTick);
      return { ...sample, camera: { ...sample.camera, ...frame }, bindings: { ...sample.bindings, frame } };
    },
  };
  const session = await openLiveWebDatasetCapture(args);
  assert.equal(session.advance(27, 7), false);
  for (const tick of [28, 30, 32, 34]) {
    assert.ok(session.advance(tick, 7));
    await nextTurn();
  }
  assert.equal(session.advance(36, 7), false);
  await assert.rejects(session.framesWritten, /backpressure at tick 36/);
  assert.deepEqual(draws, [28, 30, 32, 34]);
  assert.equal(seen.filter(url => url.includes('/frames/')).length, 1);
  assert.ok(seen.at(-1)?.endsWith('/abort'));

  const missed = await openLiveWebDatasetCapture(args);
  assert.equal(missed.advance(29, 7), false);
  await assert.rejects(missed.framesWritten, /Missed live capture tick 28/);
  assert.deepEqual(draws, [28, 30, 32, 34]);

  const unavailable = await openLiveWebDatasetCapture({
    ...args, sample: async () => { throw new Error('Capture profile unavailable'); },
  });
  assert.equal(unavailable.advance(28, 7), true);
  await assert.rejects(unavailable.framesWritten, /Capture profile unavailable/);
  assert.equal(seen.filter(url => url.includes('/frames/')).length, 1);
});
